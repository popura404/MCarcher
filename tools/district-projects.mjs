import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'

const {parseProject,serialize,districtProject,keys}=bundle(`
 export {parseProject,serialize} from './src/model'
 export {districtProject,keys} from './src/districts/projects'
`)
export {districtProject,keys}

export function writeProjects(folder){
 const dir=path.resolve(folder)
 // Never replace a user's edited project or reuse an existing directory.
 mkdirSync(dir)
 for(const [n,key] of keys.entries()){
  const {project,view}=districtProject(key)
  const text=serialize(project,view),bytes=gzipSync(text,{level:9})
  const reopened=parseProject(gunzipSync(bytes).toString())
  assert.equal(serialize(reopened,reopened.view),text)
  const file=String(n).padStart(2,'0')+'-'+project.name+'.mcs'
  writeFileSync(path.join(dir,file),bytes,{flag:'wx'})
  console.log(file,project.objects.length,'个对象',project.marks.length,'个书签')
 }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  npm run districts -- <新目录>')
 writeProjects(process.argv[2])
}
