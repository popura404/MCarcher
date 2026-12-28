'use strict'
const path=require('node:path')
const fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const {buildSync}=require('esbuild')

process.chdir(path.resolve(__dirname,'..'))
fs.mkdirSync('dist',{recursive:true})
const out='dist/mesh.wasm',source='native/mesh.rs'
const force=process.argv.includes('--kernel')
function mesh(){
 if(!force&&fs.existsSync(out)&&fs.statSync(out).mtimeMs>=fs.statSync(source).mtimeMs)return true
 const kernel=spawnSync('rustc',[
  '--target','wasm32-unknown-unknown','--crate-type','cdylib','--edition','2021',
  '-O','-C','panic=abort','-C','strip=symbols',source,'-o',out
 ],{stdio:'inherit'})
 return kernel.status===0
}
const native=mesh()
if(force)process.exit(native?0:1)
if(!native)console.warn('Rust 或 wasm32 目标不可用，启用 JS 几何内核')
const modules=path.resolve('desktop/node_modules')
if(!fs.existsSync(path.join(modules,'three'))||!fs.existsSync(path.join(modules,'lucide'))){
 console.error('请先在项目根目录运行 npm --prefix desktop ci --include=dev 安装编辑器依赖。')
 process.exit(1)
}
const wasm=native?fs.readFileSync(out).toString('base64'):''
// Use the same Markdown/template parser before installation.
buildSync({entryPoints:['src/skills.ts'],bundle:true,platform:'node',format:'cjs',target:'node22',
 define:{MCARCHER_RENDERER:'true'},outfile:'dist/pack-parser.cjs'})
buildSync({
 nodePaths:[modules],
 entryPoints:[
  'src/app.ts','src/file-worker.ts','src/render-worker.ts','src/compile-worker.ts',
  'src/detour-worker.ts','src/agent-check-worker.ts','src/building-worker.ts','src/planning/worker.ts'
 ],
 bundle:true,loader:{'.md':'text'},outdir:'dist',platform:'browser',format:'iife',target:'chrome130',
 define:{MCARCHER_RENDERER:'true',WASM_BYTES:JSON.stringify(wasm)},logLevel:'info',minify:true,legalComments:'eof'
})
for(const name of ['index.html','app.css','planning.css','styles.css','nature.css','transport.css'])fs.copyFileSync('src/'+name,'dist/'+name)
fs.mkdirSync('dist/terrain-ui',{recursive:true})
if(fs.existsSync('src/terrain-ui/recipe.css'))fs.copyFileSync('src/terrain-ui/recipe.css','dist/terrain-ui/recipe.css')
fs.mkdirSync('dist/districts',{recursive:true})
for(const name of fs.readdirSync('docs/images/districts')){
 if(/^[a-z]+(-near|-street)?\.jpg$/.test(name))fs.copyFileSync('docs/images/districts/'+name,'dist/districts/'+name)
}
