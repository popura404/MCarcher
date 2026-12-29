#requires -Version 7.2
# Archive only the folder that actually passed portable-audit.cjs --qa.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$AuditPath,
    [ValidatePattern('^\d+$')][string]$Trial
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
$report = Get-Content -Raw -LiteralPath $AuditPath | ConvertFrom-Json
$name = "MCarcher-$version-win-x64"
if ($report.target -cne $name -or $report.version -cne $version -or $report.filesUnchanged -ne $true) {
    throw 'The portable audit does not identify an unchanged build for this version.'
}
foreach ($scene in 'smoke','road-network','mcp','city-planning','packs','skills','rivers') {
    if (-not $report.desktop.$scene) { throw "No desktop audit for $scene" }
}
$base = Join-Path $root $(if ($Trial) { ".qa/portable-$Trial" } else { 'release' })
$directory = Join-Path $base $name
$zip = Join-Path $base "$name.zip"
$checksums = Join-Path $base "SHA256SUMS-v$version.txt"
$manifest = Join-Path $base "distribution-v$version.json"
$jars = @($report.forge | ForEach-Object {
    if ($_.file -cnotmatch '^(mapstudio-forge|mcarcher-strata)-1\.20\.1-\d+\.\d+\.\d+\.jar$') {
        throw 'Unexpected Forge file name'
    }
    Join-Path $base $_.file
})
if ($jars.Count -ne 2 -or $jars[0] -eq $jars[1]) { throw 'Expected two distinct Forge JARs' }
foreach ($file in @($zip,$checksums,$manifest) + $jars) {
    if (Test-Path -LiteralPath $file) { throw "Refusing to replace $file" }
}

function Get-PortableSHA256([string]$Path) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
}

# Match JSON.stringify in the Node audit. Sort by UTF-16 code units and
# keep the names case-sensitive, including Chinese example & photo paths.
$sorted = [Collections.Generic.SortedDictionary[string,string]]::new([StringComparer]::Ordinal)
$entries = Get-ChildItem -Force -Recurse -LiteralPath $directory
foreach ($entry in $entries) {
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link $entry" }
    if ($entry.PSIsContainer) { continue }
    $relative = [IO.Path]::GetRelativePath($directory,$entry.FullName).Replace('\','/')
    $sorted.Add($relative,(Get-PortableSHA256 $entry.FullName))
}
$json = ConvertTo-Json -InputObject $sorted -Compress
$digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($json))).ToLowerInvariant()
if ($sorted.Count -ne $report.files -or $digest -cne $report.filesSHA256) {
    throw 'The portable folder has changed since the audit.'
}
foreach ($jar in $report.forge) {
    if ($sorted['Forge/'+$jar.file] -cne $jar.sha256) { throw "JAR mismatch $($jar.file)" }
}

# Include the top-level folder and explicitly mark UTF-8 file names.
[IO.Compression.ZipFile]::CreateFromDirectory($directory,$zip,[IO.Compression.CompressionLevel]::Optimal,$true,[Text.Encoding]::UTF8)
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
$seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
[long]$bytes = 0
try {
    foreach ($item in $archive.Entries) {
        $key = $item.FullName
        if (-not $key.StartsWith("$name/",[StringComparison]::Ordinal)) { throw "Unexpected ZIP path $key" }
        $relative = $key.Substring($name.Length + 1)
        if (-not $sorted.ContainsKey($relative) -or -not $seen.Add($relative)) { throw "Unexpected ZIP entry $key" }
        $stream = $item.Open()
        try { $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant() }
        finally { $stream.Dispose() }
        if ($hash -cne $sorted[$relative]) { throw "ZIP content differs for $key" }
        $bytes += $item.Length
    }
} finally { $archive.Dispose() }
if ($seen.Count -ne $sorted.Count) { throw 'Incomplete ZIP' }

foreach ($jar in $jars) {
    $file = [IO.Path]::GetFileName($jar)
    [IO.File]::Copy((Join-Path $directory "Forge/$file"),$jar,$false)
    if ((Get-PortableSHA256 $jar) -cne $sorted["Forge/$file"]) { throw "Copied JAR differs for $file" }
}
$downloads = foreach ($path in @($zip) + $jars) {
    $info = Get-Item -LiteralPath $path
    [ordered]@{name=$info.Name; bytes=$info.Length; sha256=Get-PortableSHA256 $path}
}
$result = [ordered]@{
    version=$version; target=$name; filesCompared=$seen.Count
    unpackedBytes=$bytes; filesSHA256=$digest; downloads=$downloads
}
$downloads | ForEach-Object { $_.sha256 + '  ' + $_.name } |
    Out-File -FilePath $checksums -NoClobber -Encoding utf8NoBOM
ConvertTo-Json $result -Depth 5 | Out-File -FilePath $manifest -NoClobber -Encoding utf8NoBOM
Get-Content -LiteralPath $manifest
