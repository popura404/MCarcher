import type {Adapter} from './adapters.cjs'
export const format:'mcarcher-pack-1'
export const generatorFormat:'mcarcher-pack-2'
export const packVersionPattern:RegExp
export const packDigestPattern:RegExp
export const generatorRefPattern:RegExp
export type EstateDefaults={
 era?:'factory'|'nineties'|'garden'|'tower'|'renewal'
 counts?:{warehouse?:0,residential?:number,shop?:0}
 estate?:{
  layout?:'rows'|'staggered',crowding?:number,minGap?:number,greenReservePercent?:number
  building?:{width?:number,depth?:number,floors?:number,plinthHeight?:number}
  wall?:{style?:'brick'|'rail'|'hedge',height?:number,thickness?:number,postEvery?:number}
  walk?:{mainWidth?:3|5|7,branchWidth?:2|3|4|5,surface?:'plain'|'brick'|'stone'}
 }
}
export type Generator={type:'estate',version:1,id:string,defaults:EstateDefaults}
export type EstateGenerator=Generator&{ref:string,packId:string,packVersion:string,digest:string}
export function validateGeneratorDefaults(raw:unknown):asserts raw is EstateDefaults
export function listGenerators(packs?:readonly Pack[]):EstateGenerator[]
export function resolveGenerator(ref:string,packs?:readonly Pack[]):EstateGenerator
export type RiverEntry={name:string,segment:unknown}
export function checkRiverEntries(entries:unknown):asserts entries is RiverEntry[]
export type Manifest=Partial<Omit<Adapter,'format'|'title'>> & {
 format:string,id:string,title:string,version?:string,documents?:string[]
 riverPresets?:RiverEntry[],generators?:Generator[]
}
export type Pack={manifest:Manifest,files:Record<string,string>,origin:'builtin'|'local'|'external'|'legacy',enabled:boolean,rulesLoaded?:boolean,digest?:string,conflict?:boolean}
export function setPacks(packs:Pack[]):void
export function packList():Pack[]|undefined
export function packSummary():{id:string,version?:string,namespace?:string,rulesLoaded?:boolean,digest?:string,generators?:string[]}[]
export function adapterOf(m:Manifest):Adapter|undefined
export function validateManifest(m:Manifest,files:Pack['files'],validate?:(a:unknown)=>Adapter,parse?:(s:string)=>{name:string}):string[]
