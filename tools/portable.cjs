'use strict'
// Assemble an offline Windows folder from the installed, locked Electron.
// Both the assembler and the read-only audit use the same distribution list.
const path=require('node:path')
const fs=require('node:fs/promises')
const assert=require('node:assert/strict')
const pkg=require('../desktop/package.json')
const root=path.resolve(__dirname,'..')
const builtins=require('../packs/builtins.cjs')
const {readPack}=require('../world/pack-files.cjs')
const name='MCarcher-'+pkg.version+'-win-'+process.arch
const trial=process.argv.find(s=>s.startsWith('--trial'))
if(trial)assert.match(trial,/^--trial=\d+$/,'试装目录编号须为数字')
const folder=trial?path.join(root,'.qa','portable-'+trial.slice(8),name):path.join(root,'release',name)
const mods=[
 {file:'mapstudio-forge-1.20.1-0.2.0.jar',id:'mapstudio',version:'0.2.0',entry:'dev/mapstudio/MapStudio.class'},
 {file:'mcarcher-strata-1.20.1-0.1.0.jar',id:'mcarcher_strata',version:'0.1.0',entry:'dev/mcarcher/strata/Strata.class'}
]
// Local world exports must not leak into a portable build.
const examples=/^(?:v0\.3-city\.mcs|v0\.[4-9]-[a-z0-9-]+\.(mcs|json|png)|v0\.7-source\.zip|v0\.9-strata-source\.zip|v0\.10-(?:angled\.mcs|rivers\.mcs|river-design\.mcs|river-presets\.zip))$/
const screenshots=/^(?:v0\.9-[a-z0-9-]+|v0\.10-river-(?:design|section))\.png$/

function guide(withForge){
 const {prompt}=require('../docs/verification/v0.9-city.json')
 return '\ufeff'+[
  '方域 MCarcher '+pkg.version+'　适用 Minecraft Java 1.20.1','',
  '解压后双击 MCarcher.exe 启动，移动时保留整个目录。无需安装 Minecraft 即可编辑工程。',
  '按 Ctrl+Shift+O 打开“示例”中的 .mcs 工程，按 Ctrl+Shift+S 另存副本后编辑。',
  '在“扩展包”选择千禧年建筑的 shop-house 单栋商住楼。编辑主体可同步更新门面，支持 2–17 层和直角旋转。整街与旧档的独立门面保持原样。',
  '在“规划街区”的“用途与风格”中可选“临街立面变化”。旧工程首次加入联动商住楼或保存新版联合规划参数时，请另存新文件。',
  'v0.10-angled.mcs 收录斜街两侧的商铺和住宅。在「建筑布局」修改「朝向 °」，可输入小数和负数。沿街排布可勾选「沿道路方向旋转建筑」。旧客户端无法打开含斜向建筑的工程。',
  'v0.10-rivers.mcs 收录五种河道和一条混合河道。左侧「河流与水系」可新建，选中河道后点「编辑河段与左右岸」可续编。',
  'v0.10-river-design.mcs 展示手绘断面、阶梯岸、林荫步道与沙洲。将 v0.10-river-presets.zip 导入「扩展包」，再到「河道预设库」套用。',
  'v0.9-irregular.mcs 收录五套原版异形建筑，从左侧书签可到达各入口。在“扩展包”搜索“异形建筑”可单独放置。',
  'v0.9-shaded.mcs 是榕荫路第一人称工程，v0.3-city.mcs 是八区全景。打开后用「生成存档」创建 Java 1.20.1 原版世界。',
  '“截图”收录编辑器实际运行画面，可对照设计前后、地表水深与住宅间距。',
  '打开「扩展包」，拖入 ZIP 或含 pack.json 的文件夹。按需分享设计文档，独立 MCP 需另行启用。','',
  '一　南汀机厂 · 从空地规划滨河城区',
  'v0.9-city.mcs 是自动方案。v0.9-city-sparse.mcs 保留西侧与仓库，东侧住宅由 10 栋减为 7 栋。',
  '从头试算时打开 v0.9-city-site.mcs，进入“规划街区”。',
  '设置 X −224 至 223、Z −144 至 143、Y 36 至 155。在“规划需求”粘贴下一段文字，点“本地理解”。',
  prompt,
  '点“填入参数”，核对种子 1997、河宽 12 至 24 格、水位 Y62、18 仓、10 宅和 4 铺。',
  '试算后逐步复核地貌、道路、建筑和绿化，检查新楼与旧厂房全部 33 个入口。整片确认后按 Ctrl+Z 可撤销。',
  '确认只改变草稿。保存工程、生成世界和导出施工包均需单独操作。','',
  '二　松沙港 · 640 × 512 高度图与 128 栋建筑',
  'v0.9-scale.mcs 是自动方案，v0.9-scale-sparse.mcs 是疏化版。',
  'v0.9-scale-site.mcs 为初始场地，v0.9-scale-site-r2.mcs 为成品采用的修订 2 场地。',
  '范围为 X −320 至 319、Z −256 至 255、Y 36 至 155。成品有 48 仓、64 宅和 16 铺。',
  'v0.9-scale-heightmap.png 是 16 位灰度高度图，配套地层配方为 v0.9-scale-recipe.json 与 v0.9-scale-recipe-r2.json。',
  '配方使用纹层岩。工程内已保存材料目录，进入游戏前另按下文安装模组。','',
  '三　游戏存档与 Forge 模组',
  '打开 .mcs 工程后点「生成存档」，选择独立实例的 saves 目录。南汀机厂可用原版 Java 1.20.1 打开。',
  '两份采样用源世界 ZIP 可解压到 saves 中。请勿覆盖已有存档，出现缺失注册项警告时请退出并核对依赖。',
  withForge?'Forge 文件夹内有两个独立模组。只将所需 JAR 放到 Minecraft Java 1.20.1、Forge 47.4.0 实例的 mods 目录。':
   '本次仅打包编辑器。请另取所需 JAR 放到 Minecraft Java 1.20.1、Forge 47.4.0 实例的 mods 目录。',
  mods[1].file+'　纹层岩模组。进入松沙港和纹层岩采样世界 v0.9-strata-source.zip 时必需。联机时两端均要安装。',
  mods[0].file+'　施工模组。用于 /mapstudio 目录导出和施工。打开上述已完成世界无需施工模组。',
  '施工前完整备份目标存档，使用副本预检，再在游戏内确认。混合包使用施工模组 0.2.0，每个实例只保留一个施工版本。',
  '分包施工须按清单顺序逐包预检并应用，回退按相反顺序。区块管理的文件锁检查需要本机 Java 17。','',
  '四　往期示例与外部工具',
  'v0.8-network.mcs　青湾自动路网。在“多级道路”中按等级或层筛选，巡检仓库、住宅和公园路线。',
  'v0.8-crossing.mcs　岚江桥隧。巡检范围为 X −160 至 159、Z −96 至 95、Y 56 至 119。',
  'v0.8-atlas.mcs　七级道路图册。各主题的 -site.mcs 为建路前场地。分级道路使用 v4 工程，首次升级请另存。',
  'v0.7-mixed.mcs　云脊河湾。选中图层进入“编辑及重新试算”，可改河道、岸带和林地。',
  'v0.7-comparison.mcs　左侧为存档原貌，右侧为高度图与地层规则重建。',
  'v0.7-site.mcs　空白场地。自然环境中可导入 v0.7-heightmap.png、v0.7-wet.png 与 v0.7-recipe.json。',
  'v0.6-eastbank.mcs　东港一厂展示版，后期补充厂区细节、绿化和三套配色。',
  'v0.6-river.mcs　原始自动规划方案，v0.6-sparse.mcs 为疏化结果，v0.6-scale.mcs 为 128 栋街区。',
  'v0.6-site.mcs　沿河起点，选区 X −224 到 223，Z −144 到 143，Y −64 到 319。',
  '外部 MCP 客户端需要 Node.js 22.13 或更高版本，独立服务入口为 resources/app/mcp/stdio.cjs。',
  '运行目录未附带 Minecraft 客户端或第三方模组。'
 ].join('\r\n')+'\r\n'
}

// Only explicitly shipped documents belong in the package. Never copy
// a developer's extra packs, local version overrides or loose notes.
async function releasePackFiles(dir){
 const files=[]
 for(const expected of builtins){
  assert.match(expected.id,/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  const {manifest,files:docs}=await readPack(path.join(dir,expected.id))
  assert.deepEqual(manifest,expected,'内置扩展包清单与构建输入不一致 '+expected.id)
  for(const file of ['pack.json',...Object.keys(docs)])files.push(expected.id+'/'+file)
 }
 return files
}

async function distribution(requireForge=false){
 const runtime=path.dirname(require('../desktop/node_modules/electron'))
 assert.equal(process.platform,'win32','请在已安装 Windows 版 Electron 的环境运行')
 assert.equal(require('../package.json').version,pkg.version,'桌面和主程序版本不一致')
 assert.equal((await fs.readFile(path.join(runtime,'version'),'utf8')).trim(),pkg.devDependencies.electron)
 const files=new Map()
 function add(target,source){
  assert(!files.has(target),'重复打包 '+target)
  files.set(target,source)
 }
 async function group(dir,pattern,where='resources/app/'+dir){
  for(const e of await fs.readdir(path.join(root,dir),{withFileTypes:true}))
   if(e.isFile()&&pattern.test(e.name))add(where+'/'+e.name,path.join(root,dir,e.name))
 }
 for(const e of await fs.readdir(runtime,{withFileTypes:true})){
  if(e.name==='resources')continue
  const file=path.join(runtime,e.name)
  if(e.isDirectory()){
   for(const sub of await fs.readdir(file,{recursive:true,withFileTypes:true})){
    assert(!sub.isSymbolicLink(),sub.name)
    if(sub.isFile()){
     const p=path.join(sub.parentPath,sub.name)
     add(path.relative(runtime,p).split(path.sep).join('/'),p)
    }
   }
  }else{
   assert(e.isFile(),e.name)
   add(e.name==='electron.exe'?'MCarcher.exe':e.name,file)
  }
 }
 const info={name:pkg.name,productName:pkg.productName,version:pkg.version,main:'desktop/main.cjs',private:true}
 add('resources/app/package.json',Buffer.from(JSON.stringify(info,null,2)+'\n'))
 await group('desktop',/^(agent|main|preload|project-file|io-worker|pack-manager)\.cjs$/)
 await group('mcp',/^[a-z-]+\.cjs$/)
 await group('world',/^(?!benchmark)[a-z-]+\.cjs$|^SessionLock\.java$/)
 for(const file of ['builtins.cjs',...await releasePackFiles(path.join(root,'packs'))])
  add('resources/app/packs/'+file,path.join(root,'packs',file))
 await group('data',/^(blocks|biomes)-1\.20\.1\.json$/)
 await group('dist',/^(index\.html|session\.cjs|pack-parser\.cjs|app\.js|[a-z-]+-worker\.js|[a-z-]+\.css)$/)
 await group('dist/terrain-ui',/^(recipe|river)\.css$/)
 await group('dist/planning',/^worker\.js$/)
 await group('dist/districts',/^[a-z]+(-near|-street)?\.jpg$/)
 for(const lib of ['three','lucide'])add('LICENSE-'+lib+'.txt',path.join(root,'desktop/node_modules',lib,'LICENSE'))
 await group('docs/examples',examples,'示例')
 await group('docs/images',screenshots,'截图')
 // A desktop-only source checkout still supports npm run desktop:portable.
 // A release audit always requires both current, separately built mods.
 const libs=path.join(root,'forge/build/libs')
 const built=await fs.readdir(libs).catch(e=>{if(e.code!=='ENOENT')throw e;return []})
 const withForge=mods.every(m=>built.includes(m.file))
 if(withForge)for(const {file} of mods)add('Forge/'+file,path.join(libs,file))
 else{
  const message='未找到两份 Forge 交付文件。请在 forge 目录执行 .\\gradlew.bat build strataJar。'
  if(requireForge)throw Error(message)
  console.warn(message+'本次仅组装编辑器。')
 }
 add('使用说明.txt',Buffer.from(guide(withForge)))
 for(const file of ['desktop/main.cjs','dist/pack-parser.cjs','dist/session.cjs','dist/index.html','dist/planning/worker.js','dist/terrain-ui/recipe.css','dist/terrain-ui/river.css',
  ...['render','compile','building','file','agent-check','detour'].map(n=>'dist/'+n+'-worker.js')]){
  assert(files.has('resources/app/'+file),'请先构建 '+file)
 }
 for(const file of ['MCarcher.exe','示例/v0.9-city.mcs','示例/v0.9-scale.mcs','截图/v0.9-city-3d.png'])
  assert(files.has(file),'缺少 '+file)
 return files
}

async function assemble(){
 assert(process.argv.slice(2).every(s=>s===trial||s==='--require-forge'),'使用 --trial=数字 或 --require-forge')
 const files=await distribution(process.argv.includes('--require-forge'))
 await fs.mkdir(path.dirname(folder),{recursive:true})
 // Never replace a previously delivered folder or an edited sample.
 await fs.mkdir(folder)
 const dirs=new Set()
 for(const [relative,src] of files){
  const dst=path.join(folder,relative),dir=path.dirname(dst)
  if(!dirs.has(dir)){await fs.mkdir(dir,{recursive:true});dirs.add(dir)}
  if(Buffer.isBuffer(src))await fs.writeFile(dst,src,{flag:'wx'})
  else await fs.copyFile(src,dst,fs.constants.COPYFILE_EXCL)
 }
 console.log(path.join(folder,'MCarcher.exe'))
}
if(require.main===module)assemble().catch(e=>{console.error(e.message);process.exitCode=1})
module.exports={folder,trial,distribution,mods,releasePackFiles}
