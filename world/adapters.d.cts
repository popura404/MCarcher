export interface VariantRule {
 prefix:string
 defaults?:Record<string,string>
 repairHints?:Record<string,string>
 properties?:Record<string,{label:string,values:Record<string,string>}>
}
export interface Adapter {
 format:'mcarcher-adapter-1'
 namespace:string
 versions?:string[]
 title:string
 aliases?:string[]
 keywords?:Record<string,string[]>
 suggestions?:Record<string,string[]>
 naming?:{templates:string,materials?:string,templateKind:string,materialKind:string,trim:string,testSuffix?:string,combinePairs?:boolean,listField?:string,kindField?:string,idField?:string,labelType?:string}
 variants?:VariantRule[]
}
export function validateAdapter(data:unknown):Adapter
export function installAdapters(data:unknown[],issues?:string[]):void
export function adapterSummary():{namespaces:string[],warnings:number}
export function getAdapter(namespace:string):Adapter|undefined
export function adapterWarnings():string[]
export function adapterList():Adapter[]
export function refreshPacks(parse:(s:string)=>{name:string},home?:string):unknown
export function propertyDisplay(id:string,key:string):{label:string,values:Record<string,string>}|undefined
export function previewHint(id:string,hint?:string):string
export function variantDefaults(id:string,props:Map<string,string>,variants:unknown):Record<string,string>|undefined
