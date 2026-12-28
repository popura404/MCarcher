#requires -Version 7.2
# Build the report without network access. -ArchiveImages can point at the
# original docs/images folder to include the full v0.7 and v0.8 galleries.
[CmdletBinding()]
param([string]$OutputDirectory, [string]$ArchiveImages)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$docs = Join-Path $root 'docs'
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $root "release/MCarcher-$version-reports" }
$folder = [IO.Path]::GetFullPath($OutputDirectory)
$zip = "$folder.zip"
if ((Test-Path -LiteralPath $folder) -or (Test-Path -LiteralPath $zip)) { throw "Choose a new path for $folder" }

$chapters = [ordered]@{
    'verification/v0.9.md' = @('city','联合规划')
    'verification/v0.9-game.md' = @('forge','游戏复核')
    'verification/v0.8.md' = @('roads','多级道路')
    'verification/v0.7.md' = @('land','地形复原')
    '联合规划.md' = @('city-guide','规划操作')
    '多级道路.md' = @('road-guide','道路操作')
    '自然环境.md' = @('land-guide','地形操作')
}
$releases = foreach ($v in '0.9','0.8','0.7') {
    $r = Get-Content -Raw -LiteralPath (Join-Path $docs "verification/v$v.0.json") | ConvertFrom-Json
    $cmd = @($r.core) + @($r.desktop) + @($r.scenes) + @($r.forge)
    if ($r.version -cne "$v.0" -or ($cmd | Where-Object exit -ne 0)) { throw "Incomplete v$v verification" }
    foreach ($t in $r.tests.test,$r.tests.'desktop-test',$r.tests.smoke) {
        if ($t.pass -ne $t.tests -or $t.fail -or $t.cancelled -or $t.skipped -or $t.todo) { throw "Review v$v tests" }
    }
    if ($r.distinctPassed -ne $r.tests.test.pass + $r.tests.'desktop-test'.pass) { throw "Incorrect v$v test total" }
    $r
}

if ($releases[0].version -cne $version) { throw 'Wrong build version' }
$portable = Get-Content -Raw -LiteralPath (Join-Path $docs 'verification/v0.9-portable.json') | ConvertFrom-Json
$unpacked = Get-Content -Raw -LiteralPath (Join-Path $docs 'verification/v0.9-zip-portable.json') | ConvertFrom-Json
$distribution = Get-Content -Raw -LiteralPath (Join-Path $docs 'verification/v0.9-distribution.json') | ConvertFrom-Json
if (-not $portable.filesUnchanged -or $portable.version -cne $version -or
    $distribution.filesCompared -ne $portable.files -or $distribution.filesSHA256 -cne $portable.filesSHA256) {
    throw 'Incomplete distribution audit'
}
foreach ($audit in $portable,$unpacked) {
    $city = $audit.desktop.'city-planning'
    if (-not $audit.filesUnchanged -or $audit.version -cne $version -or $audit.files -ne $portable.files -or
        $audit.filesSHA256 -cne $portable.filesSHA256 -or $city.project -cne $releases[0].cityPlanning.project -or
        $city.manual -cne $city.project -or $city.errors.Count -or $city.resumed.Count -ne 2 -or
        ($city.resumed | Where-Object changes -ne 0) -or -not ($city.undo -and $city.redo -and $city.reopen)) {
        throw 'Incomplete portable application test'
    }
}
foreach ($item in $releases[0].cityPlanning.screenshots) {
    $photo = Join-Path $docs ('images/v0.9-'+$item.name)
    if ((Get-FileHash -LiteralPath $photo).Hash -ne $item.sha256) { throw "Mismatched photo $photo" }
}
$assets = [Collections.Generic.SortedDictionary[string,string]]::new([StringComparer]::Ordinal)
foreach ($sub in 'images','verification','examples') {
    foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $docs $sub) -File)) {
        if ($file.Name -cmatch '^v0\.[789][a-z0-9.-]*\.(md|json|png|zip|mcs)$' -or
            $file.Name -cin 'v0.6-site.mcs','v0.6-perf.json') {
            $assets.Add("$sub/"+$file.Name,$file.FullName)
        }
    }
}
$archiveUrl = 'https://github.com/popura404/MCarcher/blob/b1a44f64afe6ec04e6cf22e975814c9af595045b/docs/images/'
$archivePattern = '^'+[regex]::Escape($archiveUrl)+'(v0\.[78]-[a-z0-9-]+\.png)$'
if ($ArchiveImages) {
    foreach ($file in Get-ChildItem -LiteralPath $ArchiveImages -File) {
        $key = 'images/'+$file.Name
        if ($file.Name -cmatch '^v0\.[78]-[a-z0-9-]+\.png$' -and -not $assets.ContainsKey($key)) {
            $assets.Add($key,$file.FullName)
        }
    }
}
foreach ($source in $chapters.Keys) { $assets[$source] = Join-Path $docs $source }
foreach ($file in '开发计划.md','开发与构建.md','开发进度.md','桌面编辑器.md','MCP.md') {
    $assets[$file] = Join-Path $docs $file
}
$photos = @($assets.Keys | Where-Object { $_.StartsWith('images/') })
$pages = @{}
foreach ($name in $chapters.Keys) { $pages[$name] = '#'+$chapters[$name][0] }
function ConvertTo-EscapedLabel([string]$Text) { [Net.WebUtility]::HtmlEncode($Text) }

function ConvertTo-ReportBody([string]$Name) {
    $origin = Split-Path -Parent $assets[$Name]
    $content = (ConvertFrom-Markdown -Path $assets[$Name]).Html
    # Resolve relative links in each chapter before joining the documents.
    # Source references retain the path as a tooltip in the offline copy.
    $content = [regex]::Replace($content,'<a href="([^"]+)">([\s\S]*?)</a>',{
        param($match)
        $url = [Uri]::UnescapeDataString($match.Groups[1].Value.Split('#')[0])
        $label = $match.Groups[2].Value
        if ($url -cmatch $archivePattern) {
            $relative = 'images/'+$Matches[1]
            if (-not $assets.ContainsKey($relative)) {
                return '<a href="'+$url+'">'+$label+'（在线存档）</a>'
            }
        } elseif ($url -match '^https?://' -or -not $url) { return $label }
        else { $relative = [IO.Path]::GetRelativePath($docs,[IO.Path]::GetFullPath($url,$origin)).Replace('\','/') }
        if ($pages.ContainsKey($relative)) { $link = $pages[$relative] }
        elseif ($assets.ContainsKey($relative)) { $link = 'docs/'+$relative }
        else { return '<span class="source" title="'+(ConvertTo-EscapedLabel $relative)+'">'+$label+'</span>' }
        return '<a href="'+(ConvertTo-EscapedLabel $link)+'">'+$label+'</a>'
    })
    $content = [regex]::Replace($content,'<img src="([^"]+)"([^>]+)>',{
        param($match)
        $url = [Uri]::UnescapeDataString($match.Groups[1].Value)
        $relative = [IO.Path]::GetRelativePath($docs,[IO.Path]::GetFullPath($url,$origin)).Replace('\','/')
        if (-not $assets.ContainsKey($relative)) { throw "Missing image $url" }
        return '<a href="docs/'+$relative+'"><img loading="lazy" src="docs/'+$relative+'"'+$match.Groups[2].Value+'></a>'
    })
    $content = $content -replace '<table>','<div class="table" tabindex="0"><table>' -replace '</table>','</table></div>'
    return ($content -replace '(<h\d) id="[^"]+"','$1')
}

$nav = foreach ($ch in $chapters.Values) { '<a href="#'+$ch[0]+'">'+$ch[1]+'</a>' }
$rows = foreach ($r in $releases) {
    $total = $r.core.Count+$r.desktop.Count+$r.scenes.Count+$r.forge.Count
    '<tr><th><a href="docs/verification/v'+$r.version+'.json">v'+$r.version+'</a></th><td>'+
      $r.tests.test.pass+'</td><td>'+$r.tests.'desktop-test'.pass+'</td><td>'+$r.distinctPassed+
      '</td><td>'+$r.scenes.Count+'</td><td>'+$r.forge.Count+'</td><td>'+$total+'</td></tr>'
}
$articles = foreach ($name in $chapters.Keys) {
    $id = $chapters[$name][0]
    '<article id="'+$id+'">'+(ConvertTo-ReportBody $name)+'<footer><a href="#overview">返回总览 ↑</a>'+
      '<a href="docs/'+$name+'">原始文档</a></footer></article>'
}
$groups = foreach ($n in '9','8','7') {
    '<h2>v0.'+$n+' 运行记录</h2><div class="grid">'
    foreach ($image in $photos) {
        if ($image.StartsWith("images/v0.$n-")) {
            $label = [IO.Path]::GetFileNameWithoutExtension($image)
            '<a href="docs/'+$image+'"><img loading="lazy" src="docs/'+$image+'" alt="'+$label+'">'+$label+'</a>'
        }
    }
    '</div>'
}
$style = @'
*{box-sizing:border-box}
:root{color-scheme:dark;--bg:#101820;--line:#314351;--accent:#8acdf9}
html{scroll-padding-top:5rem}
body{margin:0;background:var(--bg);color:#dde7ed;font:16px/1.8 "Segoe UI","Microsoft YaHei UI",sans-serif}
a{color:var(--accent);text-decoration-thickness:1px;text-underline-offset:4px}
a:hover{color:white}
a:focus-visible,.table:focus-visible{outline:3px solid #fed87c;outline-offset:3px}
main,nav{max-width:1120px;margin:0 auto;padding-inline:34px}
header{position:sticky;top:0;background:#111d27;border-bottom:1px solid var(--line);z-index:1}
nav{display:flex;align-items:center;gap:22px;white-space:nowrap;overflow-x:auto;padding-block:16px;font-size:14px}
nav a{color:#e3eff4;text-decoration:none}
nav a:first-child{font-weight:700;margin-right:auto;color:#75e2c3}
h1,h2,h3{line-height:1.4;color:#f4f7fa}
h1{font-size:clamp(26px,3.25vw,38px);margin:0 0 24px}
h2{font-size:24px;margin:44px 0 14px}
p,li{max-width:86ch}
figure{margin:32px 0 24px}
figcaption,footer,.small{font-size:14px;color:#a9bdcb}
img{display:block;width:100%;height:auto;margin:8px 0 14px}
.table{max-width:100%;overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:15px}
td,th{vertical-align:top;padding:12px 16px;border-bottom:1px solid var(--line);text-align:left;font-variant-numeric:tabular-nums}
th{white-space:nowrap;color:#ebf8ff;background:#1d2c38}
td:first-child{min-width:118px}
td:only-child{min-width:0}
tr:hover{background:#172733}
code,pre{font:14px/1.7 Consolas,monospace;color:#cde8fb;overflow-wrap:anywhere}
pre{padding:16px 20px;overflow:auto;background:#182732}
article,section{padding:54px 0 48px;border-bottom:1px solid var(--line)}
footer{display:flex;gap:30px;justify-content:space-between;padding-top:24px}
.source{border-bottom:1px dotted #96a4b6;cursor:help}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,295px),1fr));gap:22px}
.grid a{font-size:14px;text-decoration:none}
.grid img{aspect-ratio:16/9;object-fit:contain;background:#0a1117;margin:0 0 6px}
blockquote{margin:24px 0;border-left:3px solid #83dabb;padding:4px 22px;color:#c4edde}
@media(max-width:870px){
  header{position:static}
  html{scroll-padding-top:0}
  nav{display:grid;grid-template-columns:repeat(4,1fr);gap:8px 4px}
  nav a:first-child{grid-column:1/-1;font-size:16px}
  main,nav{padding-inline:17px}
  section,article{padding-block:32px}
  td,th{padding:10px}
  td{min-width:115px}
  td:last-child{min-width:210px}
  .stats td{min-width:65px}
}
@media print{header,footer,#photos{display:none}body,th,td,h1,h2,a,code,pre{background:white;color:black}article{break-before:page}.table{overflow:visible}table{font-size:10pt}tr{break-inside:avoid}}
'@
$html = @"
<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' file:">
<title>方域 MCarcher $version · 交付验收</title><style>$style</style></head>
<body><header><nav aria-label="验收章节"><a href="#overview">方域 MCarcher</a>$($nav -join '')<a href="#photos">全部图像</a></nav></header>
<main><section id="overview"><h1>v$version 交付验收</h1>
<p>本版通过 $($releases[0].distinctPassed) 项测试、$($releases[0].scenes.Count) 组桌面实操。<a href="#samples">打开示例工程</a>，从一片平地开始规划滨河街区。</p>
<figure><a href="docs/images/v0.9-city-scale-3d.png"><img src="docs/images/v0.9-city-scale-3d.png" alt="松沙港三维总览"></a>
<figcaption>松沙港 · 640 × 512 格，128 栋建筑，种子 1997。桌面编辑器实拍，点击看原图。</figcaption></figure>
<div class="table stats" tabindex="0"><table><thead><tr><th>发布记录</th><th>主程序</th><th>桌面测试</th><th>通过合计</th><th>实操场景</th><th>Gradle 命令</th><th>全部命令</th></tr></thead>
<tbody>$($rows -join '')</tbody></table></div>
<p class="small">三版回归均无失败、取消、跳过或未完成项目。每版只合计主程序和桌面测试。冒烟测试已包含在主程序内。</p>
<h2 id="samples">打开交付样例</h2>
<p>南汀机厂 · 448 × 288 格，原版材料<br>
<a href="docs/examples/v0.9-city-site.mcs">原场地</a> · <a href="docs/examples/v0.9-city.mcs">自动规划</a> ·
<a href="docs/examples/v0.9-city-sparse.mcs">住宅疏化</a> · <a href="docs/examples/v0.9-city.zip">原版世界</a></p>
<p>松沙港 · 640 × 512 格，配方修订 2<br>
<a href="docs/examples/v0.9-scale-site-r2.mcs">原场地</a> · <a href="docs/examples/v0.9-scale.mcs">自动规划</a> ·
<a href="docs/examples/v0.9-scale-sparse.mcs">住宅疏化</a> · <a href="docs/examples/v0.9-scale.zip">纹层岩世界</a></p>
<p>将工程副本放在自己的项目目录中，用 MCarcher 打开。世界 ZIP 请解压到独立游戏实例，松沙港另需 <a href="#forge">Forge 与纹层岩模组</a>。应用和模组随 Windows 便携包提供。<a href="docs/verification/v0.9-distribution.json">下载文件与校验值</a></p>
<p class="small">报告正文、图像索引和示例均可离线查看。标有“在线存档”的历史截图需联网打开。悬停在点状下划线处可查源码在仓库中的位置。游戏验证采用独立 Forge 服务端，地图和界面截图均来自编辑器或 MCP。</p>
</section>
$($articles -join [Environment]::NewLine)
<section id="photos"><h1>图像索引</h1><p>共 $($photos.Count) 张。包括各版实际运行截图、规划预览与地貌对照。</p>$($groups -join '')
<footer><a href="#overview">返回总览 ↑</a></footer></section></main>
</body></html>
"@
if ($html -match '(?i)<script|[a-z]:[\\/]Users[\\/]|[a-z]:[\\/]qqqq') { throw 'Unexpected content in offline book' }
foreach ($m in [regex]::Matches($html,'(?:href|src)="([^"]+)"')) {
    $link = $m.Groups[1].Value
    if ($m.Value.StartsWith('href=') -and $link -cmatch $archivePattern) { continue }
    if ($link.StartsWith('#') -and $html.Contains('id="'+$link.Substring(1)+'"')) { continue }
    if ($link.StartsWith('docs/') -and $assets.ContainsKey($link.Substring(5))) { continue }
    throw "Bad link $link"
}

New-Item -ItemType Directory -Path $folder | Out-Null
foreach ($category in 'images','examples','verification') {
    [IO.Directory]::CreateDirectory((Join-Path $folder "docs/$category")) | Out-Null
}
[IO.File]::WriteAllText((Join-Path $folder '验收报告.html'),$html,[Text.Encoding]::UTF8)
foreach ($item in $assets.GetEnumerator()) {
    [IO.File]::Copy($item.Value,(Join-Path $folder "docs/$($item.Key)"),$false)
}
[IO.Compression.ZipFile]::CreateFromDirectory($folder,$zip,[IO.Compression.CompressionLevel]::Optimal,$true,[Text.Encoding]::UTF8)
$stream = [IO.Compression.ZipFile]::OpenRead($zip)
$prefix = [IO.Path]::GetFileName($folder)+'/'
try {
    if ($stream.Entries.Count -ne $assets.Count+1) { throw 'Wrong count of archived assets' }
    $keys = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($entry in $stream.Entries) {
        if (-not $entry.FullName.StartsWith($prefix,[StringComparison]::Ordinal)) { throw 'Unexpected report path' }
        $rel = $entry.FullName.Substring($prefix.Length)
        if (-not $keys.Add($rel)) { throw "Duplicate report $rel" }
        if ($rel -ceq '验收报告.html') { $source = Join-Path $folder $rel }
        elseif ($rel.StartsWith('docs/') -and $assets.ContainsKey($rel.Substring(5))) { $source = $assets[$rel.Substring(5)] }
        else { throw "Unexpected report $rel" }
        $data = $entry.Open()
        try { $checksum = (Get-FileHash -InputStream $data).Hash }
        finally { $data.Dispose() }
        if ($checksum -cne (Get-FileHash -LiteralPath $source).Hash) { throw "Mismatched asset $rel" }
    }
} finally { $stream.Dispose() }
Get-FileHash -LiteralPath $zip
