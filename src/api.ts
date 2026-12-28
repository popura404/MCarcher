import type {World,Chunk} from './model'
declare global{
 interface Window{studio:{listenPack:(handler:(file:any,error?:string)=>void)=>void,call:(op:string,p?:unknown)=>Promise<any>,dirty:(v:boolean)=>void,listenAgent:(handler:(message:{id:string,session:string,name:string,args:Record<string,any>})=>Promise<unknown>,cancel:(id:string)=>void)=>void,closeAfterSave:(f:()=>void)=>void}}
}
export const invoke=<T=any>(op:string,p?:unknown):Promise<T>=>window.studio.call(op,p)
export async function readChunks(w:World,coords:readonly (readonly number[])[],detail:boolean):Promise<(Chunk|null|{error:string})[]>{
 return invoke('chunks',{coords,detail,serial:w.serial})
}
export const errorText=(e:any)=>String(e?.message||e).replace(/^Error invoking remote method '[^']+': Error: /,'')
export const escapeHtml=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
export const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
