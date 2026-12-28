import {adapterList,getAdapter,propertyDisplay} from '../world/adapters.cjs'

export function namespaceTitle(namespace:string){
 return namespace==='minecraft'?'原版':getAdapter(namespace)?.title??namespace
}

// The catalog controls which values are legal. An adapter only labels them.
export function propertyOptions(id:string,key:string,allowed:readonly string[],labels:Record<string,string>,names:Record<string,string>){
 const display=propertyDisplay(id,key)
 const title=display?.label??(Object.hasOwn(labels,key)?labels[key]:key)
 const options=Object.fromEntries(allowed.map(value=>{
  const values=display?.values&&Object.hasOwn(display.values,value)?display.values:names
  return [value,Object.hasOwn(values,value)?values[value]+' · '+value:value]
 }))
 return {title,options}
}

// Include adapter terms even when the user imported just a Forge catalog.
// These labels never create a new block or replace its canonical name.
export function materialKeywords(id:string){
 const split=id.indexOf(':'),terms=getAdapter(id.slice(0,split))?.keywords
 const key=id.slice(split+1)
 return terms&&Object.hasOwn(terms,key)?terms[key]:[]
}

// Keep namespace aliases once per search, not once per block. A single
// mod can contribute the entire 100,000-entry catalog.
export function materialIndex(clean?:(s:string)=>string){
 const join=(words:string[])=>clean?words.map(clean).join(' '):words.join(' ')
 const sources=new Map([['minecraft','原版']])
 for(const pack of adapterList()){
  sources.set(pack.namespace,join([pack.title,...(pack.aliases??[])]).toLowerCase())
 }
 function text(id:string,label:string,aliases:string[]=[]){
  return (id+' '+label+' '+join(materialKeywords(id))+' '+join(aliases)).toLowerCase()
 }
 function matches(namespace:string,text:string,query:string[]){
  const source=sources.get(namespace)
  return query.every(word=>text.includes(word)||source?.includes(word))
 }
 return {text,matches}
}
