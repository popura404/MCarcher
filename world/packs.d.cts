import type {Adapter} from './adapters.cjs'
export type Manifest=Partial<Omit<Adapter,'format'|'title'>> & {
 format:string,id:string,title:string,version?:string,documents?:string[]
}
export type Pack={manifest:Manifest,files:Record<string,string>,origin:'builtin'|'local'|'external'|'legacy',enabled:boolean,rulesLoaded?:boolean}
export function setPacks(packs:Pack[]):void
export function packList():Pack[]|undefined
export function packSummary():{id:string,version?:string,namespace?:string,rulesLoaded?:boolean}[]
export function adapterOf(m:Manifest):Adapter|undefined
export function validateManifest(m:Manifest,files:Pack['files'],validate:(a:unknown)=>Adapter,parse?:(s:string)=>{name:string}):string[]
