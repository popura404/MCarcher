import {objectBounds,generate,canonicalState,validateSidewalk,validateSidewalkDetail,AIR} from '../engine/index.ts'
import {validateNetworkRoad} from '../engine/graded.ts'
import {validateHeightfield,sampleHeight,type Heightfield} from './heightfield'
import {validateArchitecture,validatePlans,validateFitout} from './architecture'
export {validatePlans} from './architecture'
import {validateCatalogData} from './catalog-data'
import {validateLayer,encodeLayer,decodeLayer} from './terrain/archive'
import {emitNature,natureColumn} from './terrain/store'
import type {NatureLayer} from './terrain/types'
import {validateCityPlans} from './city/records'
import {validateEstates} from './estate/records'
import {validateStreets} from './streets/spec'
import {validateFills} from './infill/record'
import {box as streetBounds} from './urban/spec'
import {readStylePresets} from './styles/data'
import type {StylePreset} from './styles/types'
import {validateTemplate} from '../engine/prefabs.ts'
import type {SceneObject,Point,Bounds,Emit,Template,Road,Building as EngineBuilding,Prefab} from '../engine/index.ts'
import {projectFormat,validateAssemblies,type Assembly,type Binding} from './assembly-data'
export {projectFormat,type Assembly,type Binding} from './assembly-data'
import type {WorldInfo,Chunk} from '../world/index.cjs'
export type {Point,Bounds,Chunk,Template,Road}
export type Building=EngineBuilding&{assembly?:Assembly}
export type World= WorldInfo & {regions:[number,number][],serial:number,path:string}
export type Terrain=Point & Heightfield & {kind:'terrain',id:string,name:string,sea:number,water:boolean,material:string,nature?:NatureLayer}
export type Item=(Road|Building|Prefab&{binding?:Binding;selectionMove?:boolean}|Terrain)&{locked?:boolean;hidden?:boolean;manual?:boolean}
export type Zone=Bounds&{name:string;id:string}
export type ChangeSet={palette:string[],changes:number[][]}
export type HistoryPatch=ChangeSet&{ids:string[],status:'pending'|'applied',biomes?:ChangeSet}
export type CatalogData={blocks:import('./registry').BlockInfo[],biomes?:string[],names:Record<string,string>,sources?:string[],hints?:Record<string,string>,aliases?:string[],terms?:Record<string,string[]>}
export interface Project{
 landscapes?:import('./streets/types').LandscapeRecord[]
 fills?:import('./infill/types').FillRecord[]
 streets?:import('./streets/types').StreetRecord[]
 estates?:import('./estate/types').EstateRecord[]
 cityPlans?:import('./city/types').CityRecord[]
 catalog?:CatalogData
 stylePresets?:StylePreset[]
 format:'mc-map-studio-1'|'mc-map-studio-2'|'mc-map-studio-3'|'mc-map-studio-4';name:string;ground:number;world?:{path:string,dimension:string,name:string,dataVersion:number,projectFolder?:string};
 objects:Item[];zones:Zone[];library:Template[];marks:(Point&{name:string})[];patches:HistoryPatch[]
}
export type View={selected?:string;node?:number;models?:boolean;x:number,y:number,z:number,zoom:number,angle:number,pitch:number,mode:'3d'|'map'|'walk',cut:number|null}
export const initialView=():View=>({x:0,y:64,z:0,zoom:10,angle:.55,pitch:.77,mode:'3d',cut:null})
export const fresh=(name='未命名工程'):Project=>({format:'mc-map-studio-1',name,ground:64,objects:[],zones:[],library:[],marks:[],patches:[]})
export const uid=()=>crypto.randomUUID().slice(0,12)
export const pt=(x:number,y:number,z:number)=>({x:Math.floor(x),y:Math.floor(y),z:Math.floor(z)})
export const limit=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x))
export const hit=(b:Bounds,x:number,z:number)=>x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ
export const touches=(a:Bounds,b:Bounds)=>a.maxX>=b.minX&&a.minX<=b.maxX&&a.maxZ>=b.minZ&&a.minZ<=b.maxZ&&a.minY<=b.maxY&&a.maxY>=b.minY
export const span=(a:Point,b:Point):Bounds=>({minX:Math.min(a.x,b.x),minY:Math.min(a.y,b.y),minZ:Math.min(a.z,b.z),maxX:Math.max(a.x,b.x),maxY:Math.max(a.y,b.y),maxZ:Math.max(a.z,b.z)})
export function bounds(o:Item):Bounds {
 if(o.kind!=='terrain')return objectBounds(o)
 return {minX:o.x,minZ:o.z,minY:Math.min(o.min,o.y),maxX:o.x+o.width-1,maxZ:o.z+o.depth-1,maxY:Math.max(o.max,o.y,o.water?o.sea:o.min)}
}
export const center=(b:Bounds)=>pt((b.minX+b.maxX+1)/2,b.minY,(b.minZ+b.maxZ+1)/2)
export const dims=(b:Bounds)=>[b.maxX-b.minX+1,b.maxY-b.minY+1,b.maxZ-b.minZ+1]
export const lengthOf=(o:Road)=>Math.round(o.points.slice(1).reduce((n,p,i)=>n+Math.hypot(p.x-o.points[i].x,p.z-o.points[i].z),0))
export function shift(o:Item,x:number,y:number,z:number):Item{
 if(o.kind==='terrain'&&o.nature)throw Error('自然图层按世界坐标取样，请在自然环境中调整落点再预览')
 const add=(p:Point)=>pt(p.x+x,p.y+y,p.z+z)
 if(o.kind==='road'&&o.network)throw Error('分级道路需重新检查桥隧和接点，请在多级道路面板中移动控制点后试算')
 if(o.kind==='road')return {...o,points:o.points.map(add)}
 if(o.kind==='terrain')return {...o,...add(o),min:o.min+y,max:o.max+y,sea:o.sea+y}
 return {...o,...add(o)}
}
const checked=new WeakSet<Template>()
function checkAsset(t:Template){
 if(!checked.has(t)){validateTemplate(t);checked.add(t)}
}
export function valid(o:Item):Item{
 if(!o?.id||typeof o.id!=='string'||!/^[-.\w]{1,128}$/.test(o.id)||typeof o.name!=='string'||o.name.length>1024)throw Error('对象缺少编号或名称')
 const coord=(p:Point)=>{if(![p.x,p.y,p.z].every(Number.isInteger)||Math.abs(p.x)>29999983||Math.abs(p.z)>29999983||Math.abs(p.y)>4096)throw Error('坐标超出范围 '+o.name)}
 if(o.kind==='road'){
  if(!Array.isArray(o.points)||o.points.length<2||o.points.length>32768)throw Error('道路需要两个或更多点')
  o.points.forEach(coord)
  if(o.network!==undefined)validateNetworkRoad(o)
  if(o.points.some((p,i)=>i&&p.x===o.points[i-1].x&&p.z===o.points[i-1].z))throw Error('相邻路点重合')
  if(!Number.isInteger(o.width)||o.width<1||o.width>255)throw Error('道路宽度无效')
  validateSidewalk(o.sidewalkProfile,o.sidewalk,o.network)
  validateSidewalkDetail(o)
  ;[o.material,o.markingMaterial,o.sidewalkMaterial].forEach(canonicalState)
  for(const material of [o.lampMaterial,o.poleMaterial,o.plinthMaterial])if(material!==undefined)canonicalState(material)
 }else{
  coord(o)
  if(o.kind==='prefab'){
   if(![0,90,180,270].includes(o.rotation))throw Error('投影朝向仅支持 0、90、180、270 度')
   if(o.selectionMove!==undefined&&(!o.manual||typeof o.selectionMove!=='boolean'))throw Error('选区移动标记无效')
   checkAsset(o.template)
  }
  else if(o.kind==='building'){
   if(!Number.isFinite(o.rotation)||o.rotation<0||o.rotation>=360)throw Error('无效建筑朝向，请使用 0 至小于 360 的角度')
   if(!['warehouse','residential','shop'].includes(o.style))throw Error('无效建筑类型')
   if(![o.depth,o.width,o.floors,o.doorOffset].every(Number.isInteger)||o.width<11||o.depth<11||o.depth>512||o.width>512||o.floors<1||o.floors>48)throw Error('有效建筑尺寸为 11–512 格、1–48 层')
   validateArchitecture(o)
   if(o.floorPlans!==undefined){validatePlans(o.floorPlans);validateFitout(o)}
   ;[o.wall,o.floor,o.roof,o.glass].forEach(canonicalState)
  }else if(o.kind==='terrain'){
   validateHeightfield(o)
   if(o.nature!==undefined)validateLayer(o)
   if(!Number.isInteger(o.sea)||o.sea< -2048||o.sea>2047)throw Error('水位超出范围')
   canonicalState(o.material)
  }else throw Error('不支持的对象')
 }
 return o
}
export function terrainHeight(o:Terrain,x:number,z:number){
 return o.nature?natureColumn(o,Math.floor(x),Math.floor(z))?.ground??NaN:sampleHeight(o,x,z)
}
export function design(items:Item[],emit:Emit,clip?:Bounds){
 const list=items.filter(o=>!o.hidden&&(!clip||touches(bounds(o),clip)))
 for(const o of list)if(o.kind==='terrain'){
  emit.source?.(o.id)
  if(o.nature){emitNature(o.nature,emit,clip);continue}
  const b=bounds(o)
  const mat=canonicalState(o.material)
  for(let z=Math.max(o.z,clip?.minZ??o.z);z<=Math.min(b.maxZ,clip?.maxZ??b.maxZ);z++)
   for(let x=Math.max(o.x,clip?.minX??o.x);x<=Math.min(b.maxX,clip?.maxX??b.maxX);x++){
    const top=terrainHeight(o,x,z)
    const end=Math.max(top,o.y,o.water?o.sea:o.min)
    for(let y=Math.max(Math.min(top,o.y),clip?.minY??-4096);y<=Math.min(end,clip?.maxY??4096);y++)
     emit(x,y,z,y>top?(o.water&&y<=o.sea?'minecraft:water[level=0]':AIR):y===top?mat:y>=top-3?'minecraft:dirt':'minecraft:stone')
   }
 }
 const objects=list.filter((o):o is SceneObject=>o.kind!=='terrain')
 const manual=objects.filter(o=>(o as Item).manual&&o.kind==='prefab')
 if(!manual.length)generate(objects,emit,clip)
 else{
  generate(objects.filter(o=>!(o as Item).manual||o.kind!=='prefab'),emit,clip)
  generate(manual,emit,clip)
 }
}
export function key(cx:number,cz:number){return cx+','+cz}
export function readBlock(c:Chunk,x:number,y:number,z:number){
 if(!c.sections)throw Error('区块没有详细数据')
 const s=c.sections.find(s=>s.y===Math.floor(y/16))
 return s?c.palette[s.blocks[(y&15)*256+(z&15)*16+(x&15)]]:AIR
}
function encode(a:Uint16Array|Int32Array){
 const bytes=new Uint8Array(a.buffer,a.byteOffset,a.byteLength)
 if((bytes as any).toBase64)return (bytes as any).toBase64() as string
 let str=''
 for(let i=0;i<bytes.length;i+=32768)str+=String.fromCharCode(...bytes.subarray(i,i+32768))
 return btoa(str)
}
function decode(str:string){
 if(typeof str!=='string'||str.length>90000000)throw Error('高度图编码超出限制')
 const a:Uint8Array=(Uint8Array as any).fromBase64?.(str)??Uint8Array.from(atob(str),c=>c.charCodeAt(0))
 if(a.byteLength%2)throw Error('高度图编码损坏')
 return new Uint16Array(a.buffer,a.byteOffset,a.byteLength/2)
}
export function serialize(p:Project,view:View){
 if(p.estates!==undefined)validateEstates(p.estates)
 if(p.cityPlans!==undefined)validateCityPlans(p.cityPlans)
 if(p.streets!==undefined||p.landscapes!==undefined)validateStreets(p,streetBounds)
 if(p.fills!==undefined)validateFills(p,streetBounds)
 const format=projectFormat(p.objects,p.patches)
 for(const o of p.objects)if(o.kind==='road'&&(o.network||o.sidewalkProfile!==undefined||o.sidewalkDetail!==undefined))valid(o)
 if(format!=='mc-map-studio-1')validateAssemblies(p.objects,format)
 const styles=p.stylePresets===undefined?{}:{stylePresets:readStylePresets(p.stylePresets)}
 const assets=new Map<Template,number>(),heights=new Map<Uint16Array,number>()
 function ref<T>(map:Map<T,number>,v:T){if(!map.has(v))map.set(v,map.size);return map.get(v)!}
 const library=p.library.map(t=>ref(assets,t))
 // Point deltas reconstruct the points array after the header. Use the
 // same order for full saves, recovery files and incremental v4 archives.
 function graded(o:Road){const {points,...head}=o;return {...head,points}}
 const objects=p.objects.map(o=>o.kind==='road'&&o.network?graded(o):o.kind==='prefab'?{...o,template:ref(assets,o.template)}:
  o.kind==='terrain'?{...o,...(o.nature?{nature:encodeLayer(o.nature,encode)}:{}),heights:ref(heights,o.heights)}:o)
 return JSON.stringify({...p,...styles,format,view,library,objects,assets:[...assets.keys()],heightmaps:[...heights.keys()].map(encode)})
}
function checkBatch(batch:HistoryPatch){
 // History can outlive a deleted object. Validate its recorded ID, not
 // membership in the current scene. biomeOnly is a transient index flag.
 if(!batch||Object.hasOwn(batch,'biomeOnly')||!Array.isArray(batch.palette)||batch.palette.length>65536||
    !Array.isArray(batch.changes)||!Array.isArray(batch.ids)||batch.ids.some(id=>typeof id!=='string'||!id.trim())||
    !['pending','applied'].includes(batch.status))throw Error('工程中的施工记录损坏')
 batch.palette.forEach(canonicalState)
 const positions=new Set<string>()
 function unique(row:number[]){
  const key=row[0]+','+row[1]+','+row[2]
  if(positions.has(key))throw Error('同一施工记录中出现重复坐标 '+key)
  positions.add(key)
 }
 if(batch.biomes!==undefined){
  const b=batch.biomes
  // Only the parent owns status and ids. Never let a nested history
  // table shadow those fields when the preview index is reconstructed.
  if(!b||Object.keys(b).length!==2||!Array.isArray(b.palette)||b.palette.length>65536||!Array.isArray(b.changes)||
   b.palette.some(s=>typeof s!=='string'||!/^[-a-z0-9_.]+:[a-z0-9_./-]+$/.test(s)))throw Error('施工群系调色板损坏')
  for(const r of b.changes){
   if(!Array.isArray(r)||r.length!==7||!r.every(Number.isSafeInteger)||
      r[0]%4||r[1]%4||r[2]%4||Math.abs(r[0])>29999983||Math.abs(r[2])>29999983||Math.abs(r[1])>4096||
      !b.palette[r[3]]||!b.palette[r[4]]||!b.palette[r[5]]||!batch.ids[r[6]])throw Error('施工群系坐标或引用无效')
   unique(r)
  }
  positions.clear() // A block and a biome can legitimately share an origin.
 }
 for(const r of batch.changes){
  if(!Array.isArray(r)||(r.length!==5&&r.length!==7)||!r.every(Number.isInteger)||Math.abs(r[0])>29999983||Math.abs(r[2])>29999983||Math.abs(r[1])>4096||
    !batch.palette[r[3]]||!batch.palette[r[4]]||!batch.ids[r[6]??0]||r.length===7&&!batch.palette[r[5]])throw Error('施工记录中的方块或坐标无效')
  unique(r)
 }
}
export function parseProject(text:string):Project&{view:View}{
 const p=JSON.parse(text)
 if(!['mc-map-studio-1','mc-map-studio-2','mc-map-studio-3','mc-map-studio-4'].includes(p?.format)||typeof p.name!=='string'||!Array.isArray(p.objects)||!Array.isArray(p.marks)||!Array.isArray(p.library)||!Array.isArray(p.zones)||!Array.isArray(p.patches)||!Number.isInteger(p.ground)||Math.abs(p.ground)>4096)throw Error('工程格式错误')
 if(p.format<'mc-map-studio-3'&&p.patches.some((h:HistoryPatch)=>h?.biomes!==undefined))throw Error('群系历史须使用 mc-map-studio-3')
 if(p.world&&(!p.world.path||!p.world.dimension||typeof p.world.path!=='string'||typeof p.world.dimension!=='string'||!Number.isInteger(p.world.dataVersion)))throw Error('关联存档信息无效')
 if(p.cityPlans!==undefined)validateCityPlans(p.cityPlans)
 if(p.catalog!==undefined)validateCatalogData(p.catalog)
 if(p.stylePresets!==undefined)p.stylePresets=readStylePresets(p.stylePresets)
 const assets=p.assets||[]
 const heightmaps=(p.heightmaps||[]).map(decode)
 const unpack=(t:Template|number)=>typeof t==='number'?assets[t]:t
 p.library=p.library.map(unpack)
 p.library.forEach(checkAsset)
 const ids=new Set<string>()
 for(const o of p.objects){
  if(o?.kind==='prefab')o.template=unpack(o.template)
  if(o?.kind==='terrain'){
   if(o.nature!==undefined)o.nature=decodeLayer(o.nature,decode,p.catalog)
   o.heights=typeof o.heights==='number'?heightmaps[o.heights]:decode(o.heights.u16)
   o.sourceWidth??=o.width;o.sourceDepth??=o.depth
  }
  valid(o);if(ids.has(o.id))throw Error('对象编号重复');ids.add(o.id)
 }
 delete p.assets;delete p.heightmaps
 if(p.estates!==undefined)validateEstates(p.estates)
 if(p.streets!==undefined||p.landscapes!==undefined)validateStreets(p,streetBounds)
 if(p.fills!==undefined)validateFills(p,streetBounds)
 validateAssemblies(p.objects,p.format)
 for(const z of p.zones){
  if(typeof z.name!=='string'||![z.minX,z.minY,z.minZ,z.maxX,z.maxY,z.maxZ].every(Number.isSafeInteger)||dims(z).some(x=>x<1))throw Error('保护区范围有误')
 }
 for(const m of p.marks)if(typeof m.name!=='string'||![m.x,m.y,m.z].every(Number.isSafeInteger))throw Error('书签坐标无效')
 p.patches.forEach(checkBatch)
 const a=p.view
 if(!a||![a.x,a.y,a.z,a.zoom,a.angle,a.pitch].every(Number.isFinite)||a.zoom<.000001||a.zoom>200||!['map','walk','3d'].includes(a.mode)||!(a.cut===null||Number.isInteger(a.cut)))throw Error('无效工程视角')
 return p
}
