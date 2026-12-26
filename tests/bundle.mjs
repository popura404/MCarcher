import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {existsSync,readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import vm from 'node:vm'
const req=createRequire(import.meta.url)
const root=fileURLToPath(new URL('..',import.meta.url))
export function bundle(contents){
 const wasm=root+'dist/mesh.wasm'
 const bytes=existsSync(wasm)?readFileSync(wasm).toString('base64'):''
 const {outputFiles}=buildSync({stdin:{loader:'ts',resolveDir:root,contents},bundle:true,loader:{'.md':'text'},write:false,platform:'node',format:'cjs',target:'node22',define:{WASM_BYTES:JSON.stringify(bytes)}})
 const m={exports:{}}
 vm.compileFunction(outputFiles[0].text,['exports','module','require'],{filename:'test-bundle.cjs'})(m.exports,m,req)
 return m.exports
}
