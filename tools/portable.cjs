'use strict'
// Assemble an offline Windows folder from the installed, locked Electron.
// No installer, registry changes, bundled game files or profile directory.
const path=require('node:path')
const fs=require('node:fs/promises')
const assert=require('node:assert/strict')
const pkg=require('../desktop/package.json')
const root=path.resolve(__dirname,'..')
const runtime=path.dirname(require('../desktop/node_modules/electron'))
const name='MCarcher-'+pkg.version+'-win-'+process.arch
const trial=process.argv.find(s=>/^--trial=\d+$/.test(s))
const folder=trial?path.join(root,'.qa','portable-'+trial.slice(8),name):path.join(root,'release',name)
const app=path.join(folder,'resources','app')
const output=file=>path.join(app,file)
const copy=(src,dest=output(src))=>fs.copyFile(path.resolve(root,src),dest,fs.constants.COPYFILE_EXCL)
const write=(file,text)=>fs.writeFile(file,text,{flag:'wx'})
async function group(dir,pattern,where=output(dir)){
 await fs.mkdir(where,{recursive:true})
 for(const entry of await fs.readdir(path.join(root,dir),{withFileTypes:true})){
  if(entry.isFile()&&pattern.test(entry.name))await copy(path.join(dir,entry.name),path.join(where,entry.name))
 }
}
async function assemble(){
 assert.equal(process.platform,'win32','请在已安装 Windows 版 Electron 的环境运行')
 assert.equal(require('../package.json').version,pkg.version,'桌面和主程序版本不一致')
 assert.equal((await fs.readFile(path.join(runtime,'version'),'utf8')).trim(),pkg.devDependencies.electron)
 await fs.mkdir(path.dirname(folder),{recursive:true})
 // Never replace a previously delivered folder or an edited sample.
 await fs.mkdir(folder)
 for(const e of await fs.readdir(runtime,{withFileTypes:true})){
  if(e.name==='resources')continue
  const dst=path.join(folder,e.name==='electron.exe'?'MCarcher.exe':e.name)
  await fs.cp(path.join(runtime,e.name),dst,{recursive:true,force:false,errorOnExist:true})
 }
 await fs.mkdir(app,{recursive:true})
 const info={name:pkg.name,productName:pkg.productName,version:pkg.version,main:'desktop/main.cjs',private:true}
 await write(output('package.json'),JSON.stringify(info,null,2)+'\n')
 await group('desktop',/^(agent|main|preload|project-file|io-worker)\.cjs$/)
 await group('mcp',/^[a-z-]+\.cjs$/)
 await group('world',/^(?!benchmark)[a-z-]+\.cjs$|^SessionLock\.java$/)
 await group('data',/^(blocks|biomes)-1\.20\.1\.json$/)
 await group('dist',/^(index\.html|session\.cjs|app\.js|[a-z-]+-worker\.js|[a-z-]+\.css)$/)
 await group('dist/terrain-ui',/^recipe\.css$/)
 await group('dist/planning',/^worker\.js$/)
 await group('dist/districts',/^[a-z]+(-near|-street)?\.jpg$/)
 for(const lib of ['three','lucide'])await copy('desktop/node_modules/'+lib+'/LICENSE',path.join(folder,'LICENSE-'+lib+'.txt'))
 await group('docs/examples',/^v0\.[4-9]-[a-z0-9-]+\.(mcs|zip|json|png)$/,path.join(folder,'示例'))
 await write(path.join(folder,'使用说明.txt'),'\ufeff'+[
  '方域 MCarcher '+pkg.version+'　适用 Minecraft Java 1.20.1','',
  '双击 MCarcher.exe 启动。移动或复制时保留整个目录。','',
  '按 Ctrl + Shift + O 打开“示例”中的工程，先另存一份再编辑。',
  'v0.8-network.mcs　青湾自动路网。在“多级道路”中按等级或层筛选，巡检仓库、住宅和公园路线。',
  'v0.8-crossing.mcs　岚江桥隧。巡检时范围填 X -160 至 159、Z -96 至 95、Y 56 至 119，查看纵断面。',
  'v0.8-atlas.mcs　七级道路图册。各主题的 -site.mcs 为建路前场地。',
  '分级道路使用 v4 工程。旧路不会自动改动，首次升级请另存。',
  'v0.7-mixed.mcs　云脊河湾，选中图层后进入“编辑及重新试算”，可改河道、岸带和林地。',
  'v0.7-comparison.mcs　左侧为存档原貌，右侧为高度图与地层规则重建。',
  'v0.7-site.mcs　空白场地。自然环境中可导入 v0.7-heightmap.png、v0.7-wet.png 与 v0.7-recipe.json。',
  '存档原貌、灰度地形和三维群系使用 v3 工程。含群系的施工包请使用 0.2.0 版 Forge 模组或兼容版本。',
  'v0.6-eastbank.mcs　东港一厂展示版，后期补充厂区细节、绿化和三套配色。',
  'v0.6-river.mcs　原始自动规划方案，v0.6-sparse.mcs 为疏化结果。',
  'v0.6-site.mcs　沿河起点，选区 X -224 到 223，Z -144 到 143，Y -64 到 319。',
  'v0.6-scale.mcs　128 栋街区。',
  '打开“规划街区”，可用本地中文理解或手填。试算后核对道路、地块和建筑。',
  '确认后一次撤销可以还原整片。保存工程、生成世界和关联存档施工需另行操作。','',
  'ZIP 为完整 Java 世界。在游戏关闭时解压到新的存档目录，保留含 level.dat 的一层文件夹，避免覆盖同名世界。',
  '外部 MCP 客户端需要 Node.js 22.13 或更高版本，独立服务入口在 resources/app/mcp/stdio.cjs。',
  'Forge 施工需独立安装配套模组，区块管理的文件锁检查需本机 Java 17。',
  '运行目录未附带 Minecraft 客户端或第三方模组。'
 ].join('\r\n')+'\r\n')
 console.log(path.join(folder,'MCarcher.exe'))
}
if(require.main===module)assemble().catch(e=>{console.error(e.message);process.exitCode=1})
module.exports={folder}
