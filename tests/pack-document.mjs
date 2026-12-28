import {readdirSync,readFileSync} from 'node:fs'

// Load fixtures from their actual manifests, independently of the bundled index.
const documents=new Map()
const packs=new URL('../packs/',import.meta.url)
for(const entry of readdirSync(packs,{withFileTypes:true})){
 if(!entry.isDirectory())continue
 const manifest=new URL(entry.name+'/pack.json',packs)
 const {documents:files=[]}=JSON.parse(readFileSync(manifest,'utf8'))
 for(const file of files){
  const name=file.slice(0,-3)
  if(documents.has(name))throw Error('重复的扩展包文档 '+file)
  documents.set(name,new URL(file,manifest))
 }
}
export function packDocument(name){
 const file=documents.get(name)
 if(!file)throw Error('未找到扩展包文档 '+name)
 return file
}
