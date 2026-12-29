import {escapeHtml as esc} from '../api'
import {fillStreets} from '../infill/types'
import {buildingRegions,generate,porchParts} from '../../engine/index.ts'
import {bounds,center,type Bounds,type Item,type Point} from '../model'
import type {DistrictCandidate,DistrictLot,Use} from '../urban/types'

export type Stage='site'|'land'|'banks'|'roads'|'lots'|'buildings'|'finish'
export const stages:Stage[]=['site','land','banks','roads','lots','buildings','finish']
export const titles:Record<Stage,string>={site:'场地',land:'地貌',banks:'岸带',roads:'道路',lots:'地块',buildings:'建筑',finish:'复核'}
export const lastStage=(c?:DistrictCandidate)=>c?.city?'finish':'buildings'
export const frontage={north:'北',east:'东',south:'南',west:'西'}
export const uses={warehouse:'仓库',residential:'住宅',shop:'商铺'}
// Display choices belong to this preview only, never to the district spec.
export const defaultLayers={boundary:true,walls:true,walks:true,gates:true,steps:true,landings:false,
 setbacks:false,projections:false,widths:false,routes:true,conflicts:true,canopies:true,shrubs:true,facilities:true}
export type DiagramLayers=typeof defaultLayers
export const lotLabel=(index:number)=>'地块 '+String(index+1).padStart(2,'0')
export const fillNames={frontage:'沿街楼',estate:'住宅小区',park:'口袋公园',parking:'停车场',activity:'活动场',vacant:'留白'}
const fillColors={frontage:'#edb576',estate:'#66bdb5',park:'#8ecb78',parking:'#8aabda',activity:'#cfa6ef',vacant:'#97a4b7'}
export const xyz=(p:Point)=>[p.x,p.y,p.z].join(', ')
export const useColor:Record<Use,string>={warehouse:'#d7a266',residential:'#62c7aa',shop:'#c68cdf'}
export function boxSize(b:Bounds){
 return 'x="'+b.minX+'" y="'+b.minZ+'" width="'+(b.maxX-b.minX+1)+'" height="'+(b.maxZ-b.minZ+1)+'"'
}
export function terrainMask(area:Bounds,mask:Uint8Array){
 const w=area.maxX-area.minX+1,h=area.maxZ-area.minZ+1
 if(w*h!==mask.length)throw Error('地形范围与选区不一致，请重新规划')
 const canvas=document.createElement('canvas')
 canvas.width=w;canvas.height=h
 const ctx=canvas.getContext('2d')!
 const image=ctx.createImageData(w,h)
 const colors=[[0,0,0,0],[18,20,24,255],[36,105,164,255],[47,87,90,255],[89,70,72,190],
  [52,103,76,255],[57,73,91,255],[107,137,150,255],[206,216,214,255]]
 for(let i=0;i<mask.length;i++)if(mask[i])image.data.set(colors[mask[i]],i*4)
 ctx.putImageData(image,0,0)
 return '<image style="image-rendering:pixelated" '+boxSize(area)+' href="'+canvas.toDataURL()+'"/>'
}
export function exclusionBox(b:Bounds,name:string,id=''){
 return '<g data-zone="'+esc(id)+'" fill="#ffbaaf"><title>'+esc(name)+'</title><rect '+boxSize(b)+' fill="#6b3d40" opacity=".8"/>'+
  '<rect '+boxSize(b)+' fill="url(#planKeep)" stroke="#ff9987" vector-effect="non-scaling-stroke"/></g>'
}
function point(q:Point){
 return 'cx="'+(q.x+.5)+'" cy="'+(q.z+.5)+'"'
}
export function junctions(c:DistrictCandidate,k:number){
 const mark=(p:Point,title:string,color:string)=>
  '<circle '+point(p)+' r="'+Math.max(3/k,1)+'" fill="'+color+'" stroke="#1a2734" stroke-width="1.5" vector-effect="non-scaling-stroke"><title>'+title+' · '+xyz(p)+'</title></circle>'
 return c.network.joins.map(p=>mark(p,'同高接点','#cbe7ff')).join('')+
  c.network.deadEnds.map(p=>mark(p,'断头路','#ff9866')).join('')
}
function entrance(lot:DistrictLot,k:number){
 const p=lot.entry,q=lot.sidewalk
 return '<path d="M'+(p.x+.5)+' '+(p.z+.5)+'L'+(q.x+.5)+' '+(q.z+.5)+'" stroke="#f3f6ef" stroke-width="1.5" vector-effect="non-scaling-stroke"/>'+
  '<circle '+point(p)+' r="'+Math.max(2.5/k,.6)+'" fill="#f3f6ef" stroke="#18332e" vector-effect="non-scaling-stroke"><title>入口 '+xyz(p)+'</title></circle>'
}
function route(c:DistrictCandidate,id:string,k:number){
 const check=c.access.buildings.find(b=>b.id===id)
 if(!check?.path?.length||check.pathTruncated||!check.target||check.status!=='pass')return ''
 const {entry,target}=check
 const points=[...(entry?[entry]:[]),...check.path].map(p=>(p.x+.5)+','+(p.z+.5)).join(' ')
 const line='<polyline fill="none" points="'+points+'" stroke-linejoin="round" vector-effect="non-scaling-stroke"'
 return '<g data-path="'+esc(id)+'"><title>实际通路 · '+check.distance+' 步</title>'+
  line+' stroke="#152333" stroke-width="6"/>'+line+' stroke="#ffe18b" stroke-width="3"/>'+
  [entry,target].map(p=>p?'<circle '+point(p)+' r="'+4/k+'" fill="#ffe18b" stroke="#152333" stroke-width="1.5" vector-effect="non-scaling-stroke"/>':'').join('')+'</g>'
}
// A path's bounding box can hide a whole courtyard, including in a failed revisit.
export function groundColumns(o:Extract<Item,{kind:'prefab'}>){
 let d=''
 generate([o],(x,y,z)=>{if(y===o.y)d+='M'+x+' '+z+'h1v1h-1Z'})
 return d
}
export function entranceLayer(o:Extract<Item,{kind:'building'}>,layers:DiagramLayers){
 let out=''
 for(const part of porchParts(o)){
  if(part.kind==='landing'){
   if(layers.landings)out+='<rect data-landing="" '+boxSize(part)+' fill="#5bceff" fill-opacity=".45" stroke="#a3eaff" '+
    'stroke-dasharray="3 2" stroke-width="1.5" vector-effect="non-scaling-stroke"><title>梯脚预留 · '+esc(part.key)+'</title></rect>'
  }else{
   if(layers.projections)out+='<rect data-projection="" '+boxSize(part)+' fill="#eca2fa" fill-opacity=".28" '+
    'stroke="#ffbdf2" stroke-width="2" vector-effect="non-scaling-stroke"><title>建筑外挑 · '+esc(part.key)+'</title></rect>'
   if(layers.steps)out+='<rect data-step-part="'+part.kind+'" '+boxSize(part)+' fill="'+
   (part.kind==='stair'?'#dea961':'#eedbc7')+'" stroke="#635742" stroke-width=".14"/>'
  }
 }
 return out
}
function estateLayer(c:DistrictCandidate,k:number,selected:string,layers:DiagramLayers){
 if(!c.estate)return ''
 const {record}=c.estate,paths=new Set(record.pathIds),walls=new Set(record.wallIds),colors=['#74ceb1','#8ebdeb','#e2b775','#cfa7df']
 const gates=c.estate.evidence.gates,gate=gates.find((_,i)=>selected==='@gate-'+i)
 const b=record.spec.estate.boundary
 let out=layers.boundary?'<rect data-boundary="" '+boxSize({...b,minY:0,maxY:0})+' fill="#284e45" opacity=".75"/>':''
 for(const o of c.items)if(o.kind==='prefab'){
  const path=paths.has(o.id),wall=walls.has(o.id)
  if(path&&!layers.walks||wall&&!layers.walls)continue
  out+='<path '+(path?'data-walk="" ':wall?'data-wall="" ':'')+'fill="'+(path?'#aabbb8':wall?'#d38e71':'#67bb7c')+'" d="'+groundColumns(o)+'"/>'
 }
 for(const [i,o] of c.items.entries())if(o.kind==='building'){
  const group=record.groups.findIndex(list=>list.includes(o.id))
  const body=buildingRegions(o)[0],p=center(body)
  const label='第 '+(group+1)+' 组 · '+(i+1)+' 号楼'
  out+='<g data-lot="'+esc(o.id)+'"><title>'+label+'</title><rect '+boxSize(body)+' fill="'+colors[group]+
   '" stroke="'+(o.id===selected||gate?.buildingIds.includes(o.id)?'#fff':'#162e2c')+'" stroke-width="'+(o.id===selected||gate?.buildingIds.includes(o.id)?3:1)+'" vector-effect="non-scaling-stroke"/>'
  if(layers.setbacks){
   const gap=record.spec.estate.minGap??1,h=gap/2
   const b={...body,minX:body.minX-h,maxX:body.maxX+h,minZ:body.minZ-h,maxZ:body.maxZ+h}
   out+='<rect data-setback="" '+boxSize(b)+' fill="none" stroke="#c5edff" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"><title>楼间最小净距 '+gap+' 格 · 主体各退 '+h+' 格</title></rect>'
  }
  out+=entranceLayer(o,layers)
  if(o.width*k>=20)out+='<text x="'+(p.x+.5)+'" y="'+(p.z+.5)+'" text-anchor="middle" dominant-baseline="middle" fill="#122b29" font-size="'+12/k+'">'+(i+1)+'</text>'
  out+='</g>'
 }
 if(layers.routes)out+='<g pointer-events="none">'+c.access.buildings.filter(r=>!selected||r.id===selected||gate?.buildingIds.includes(r.id))
  .map(r=>route(c,r.id,k)).join('')+'</g>'
 if(!layers.gates)return out
 const plaques=record.spec.estate.wall.plaques,inks=['#ed6054','#508de3','#ffdf49','#64bf65']
 const badge=(p:Point,i:number)=>plaques?'<circle data-plaque="" '+point(p)+' r="'+Math.max(.55,4/k)+'" fill="'+inks[i]+
  '" stroke="#182837" vector-effect="non-scaling-stroke"/>':''
 return out+gates.map((g,i)=>'<g data-gate="@gate-'+i+'" cursor="pointer"><title>'+esc(g.gateKey)+' · '+g.buildingIds.length+' 栋</title>'+
  '<circle '+point(g.gateInsideFoot)+' r="'+Math.max(1.2,8/k)+'" stroke="'+(g===gate?'white':'#182837')+'" stroke-width="2" vector-effect="non-scaling-stroke" fill="'+
  (g.status==='pass'?'#ffe18b':g.status==='fail'?'#ff856b':'#c1b5eb')+'"/>'+badge(g.gateInsideFoot,i)+'</g>').join('')
}
function fillLayer(c:DistrictCandidate,stage:Stage,k:number,selected:string){
 const objects=new Map(c.items.map(o=>[o.id,o]))
 const paths=new Set(c.fill!.estates.flatMap(r=>r.pathIds))
 const trees=new Set(c.fill!.landscapes.flatMap(r=>r.links.filter(l=>l.key.startsWith('tree-')).map(l=>l.id)))
 const yard=new Map(fillStreets(c.fill!).flatMap(s=>s.links.map(l=>[l.id,l.key] as const)))
 return c.fill!.parcels.map(({bounds:b,kind,ids,reason},i)=>{
  const p=center(b),key='parcel-'+i,color=fillColors[kind],chosen=key===selected
  const name=fillNames[kind],empty=kind==='vacant',full=stage==='buildings'&&!empty
  const width=(b.maxX-b.minX+1)*k,height=(b.maxZ-b.minZ+1)*k
  let shapes='',routes=''
  if(full)for(const id of ids){
   const o=objects.get(id)
   if(o?.kind==='building'){
    shapes+='<rect '+boxSize(buildingRegions(o)[0])+' fill="'+color+'" stroke="#152433" stroke-width=".4"/>'
    if(chosen)routes+=route(c,id,k)
   }else if(o?.kind==='prefab'&&!o.binding){
    if(trees.has(o.id)||yard.get(o.id)?.startsWith('tree-')){
     shapes+='<circle '+point(center(bounds(o)))+' r="3" fill="#77c986" stroke="#254433" stroke-width=".5"/>'
    }else if(yard.has(o.id)){
     shapes+='<circle '+point(center(bounds(o)))+' r=".95" fill="'+(yard.get(o.id)!.startsWith('bush-')?'#aed674':'#ffd18b')+'"/>'
    }else{
     const d=groundColumns(o)
     shapes+='<path d="'+d+'" fill="'+(paths.has(id)?'#d0d4be':kind==='estate'?'#c99473':color)+'" opacity=".72"/>'
    }
   }
  }
  const title=!full&&height>=18&&width>=name.length*13+8?'<text x="'+(p.x+.5)+'" y="'+(p.z+.5)+
   '" font-size="'+12/k+'" text-anchor="middle" dominant-baseline="middle" fill="#fff">'+name+'</text>':''
  return '<g data-lot="'+key+'"><title>'+lotLabel(i)+' · '+name+' · '+esc(reason)+'</title><rect '+boxSize(b)+
   ' fill="'+color+'" fill-opacity="'+(empty?.07:full?.16:.38)+'" stroke="'+(chosen?'#fff':color)+
   '" stroke-width="'+(chosen?3:1)+'" vector-effect="non-scaling-stroke"'+(empty?' stroke-dasharray="4 4"':'')+'/>'+shapes+routes+title+'</g>'
 }).join('')
}

/** The diagram keeps candidate-local keys. Use the ID table to locate the
 * exact reviewed footprint, including rotation, for the last stage. */
export function lotLayer(c:DistrictCandidate,stage:Stage,k:number,selected='',showLots=true,layers=defaultLayers){
 if(c.fill)return fillLayer(c,stage,k,selected)
 const planting=c.street??c.landscape
 if(planting){
  const objects=new Map(c.items.map(o=>[o.id,o]))
  return planting.record.links.slice().sort((a,b)=>Number(b.key.startsWith('path-'))-Number(a.key.startsWith('path-'))).map(({id,key})=>{
   const item=objects.get(id)
   if(!item||item.hidden)return ''
   const b=bounds(item),p=center(b),tree=key.startsWith('tree-'),bush=key.startsWith('bush-')
   const color=tree?'#66bf82':bush?'#b2cf72':key.startsWith('lamp-')?'#fff0ab':'#dba572'
   const radius=tree?Math.max(1.5,Math.min(5,(b.maxX-b.minX+b.maxZ-b.minZ)/4)):.95
   const title=esc(item.name)+(item.locked?' · 已锁定':'')+' · '+p.x+', '+p.z
   if(key.startsWith('path-')&&item.kind==='prefab'){
    const d=groundColumns(item)
    return '<path data-lot="'+esc(id)+'" fill="'+(selected===id?'#fff':key.startsWith('path-park-')?'#d6c7a9':'#417459')+
     '" d="'+d+'"><title>'+title+'</title></path>'
   }
   if(bush?!layers.shrubs:!tree&&!layers.facilities)return ''
   const mark='<circle '+(tree?'data-canopy="" ':bush?'data-shrub="" ':'data-facility="" ')+point(p)+' r="'+radius+
    '" fill="'+color+'" fill-opacity=".83" stroke="'+(selected===id?'white':'#112f2b')+'" stroke-width="'+
    (selected===id?2.5:1)+'" vector-effect="non-scaling-stroke"/>'
   return '<g data-lot="'+esc(id)+'"><title>'+title+'</title>'+(tree&&!layers.canopies?'':mark)+
    (tree?'<circle '+point(p)+' r=".65" fill="#245941"'+(layers.canopies?'':' stroke="'+(selected===id?'white':'#66bf82')+
     '" vector-effect="non-scaling-stroke"')+'/>':'')+'</g>'
  }).join('')
 }
 if(c.spec.estate)return estateLayer(c,k,selected,layers)
 if(stages.indexOf(stage)<4)return ''
 const objects=new Map(c.items.map(o=>[o.id,o]))
 return c.lots.map((l,i)=>{
  const building=l.buildingId?objects.get(c.ids[l.buildingId]):undefined
  const vacant=l.status==='blocked'||l.status==='excluded'
  const drawn=(stage==='buildings'||stage==='finish')&&building?.kind==='building'?building:undefined
  if(!drawn&&!showLots)return ''
  const b=drawn?drawn.entranceDesign?buildingRegions(drawn)[0]:bounds(drawn):l.bounds,{x,z}=center(b)
  const color=drawn?useColor[drawn.style]:vacant?'#98655f':'#92bfe9'
  const text=drawn?c.spec.shaded?'商住':uses[drawn.style]:String(i+1).padStart(2,'0')
  const trees=drawn&&l.trees?l.trees.map(t=>'<circle cx="'+(t.x+.5)+'" cy="'+(t.z+.5)+'" r="1.8" fill="#318759" stroke="#b5e490" stroke-width=".35"><title>行道树</title></circle>').join(''):''
  const room=(b.maxX-b.minX+1)*k>text.length*(drawn?13:9)&&(b.maxZ-b.minZ+1)*k>15
  const visible=stage==='lots'||drawn||selected===l.id
  const label=room&&visible?'<text x="'+x+'" y="'+z+'" text-anchor="middle" dominant-baseline="middle" fill="'+(drawn?'#181d22':'#e2eff9')+'" font-size="'+11/k+'" font-weight="600">'+text+'</text>':''
  const path=drawn&&selected===l.id?route(c,drawn.id,k):''
  return '<g data-lot="'+esc(l.id)+'" data-status="'+l.status+'" data-street="'+esc(l.roadId)+'" data-use="'+(l.use??'')+'"><title>'+esc(lotLabel(i)+' · '+frontage[l.front]+'向 · '+l.width+' × '+l.depth+' · '+(l.reason??(l.use?uses[l.use]:'空地')))+'</title>'+
   '<rect '+boxSize(b)+' opacity="'+(visible||vacant?1:.3)+'" fill="'+color+'" fill-opacity="'+(drawn?'.94':'.27')+'" stroke="'+(selected===l.id?'#fff':color)+'" stroke-width="'+(selected===l.id?2.5:1)+'" vector-effect="non-scaling-stroke"'+(vacant?' stroke-dasharray="3 3"':'')+'/>'+
   (vacant?'<rect '+boxSize(b)+' fill="url(#planKeep)"/>':'')+label+
   (drawn?.entranceDesign?porchParts(drawn).filter(p=>p.kind!=='landing').map(p=>'<rect '+boxSize(p)+' fill="#eedbc7" stroke="#635742" stroke-width=".14"/>').join(''):'')+
   trees+(path||(!vacant&&(stage==='lots'||drawn)?entrance(l,k):''))+'</g>'
 }).join('')
}
