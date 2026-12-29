import type {Building,Project} from '../model'
import {paintStyle,styleMaterialIssues} from '../styles/paint'
import {resolveStyle} from '../styles/presets'
import type {StylePreset} from '../styles/types'
import type {DistrictLot,DistrictSpec,Use} from './types'

// Keep the original per-parcel tie breaker for both fitting and painting.
export function variation(seed:number,id:string){
 let n=seed
 for(let i=0;i<id.length;i++)n=Math.imul(n^id.charCodeAt(i),16777619)
 n=Math.imul(n^(n>>>16),0x7feb352d)
 return ((n^(n>>>15))>>>0)/4294967296
}

// Compare neighbours on the same straight curb. A side street, a change
// of elevation or a vacant plot breaks a run, even on the same named road.
function rows(lots:DistrictLot[],gap:number){
 const groups=new Map<string,DistrictLot[]>()
 const alongX=(l:DistrictLot)=>l.front==='north'||l.front==='south'
 const start=(l:DistrictLot)=>alongX(l)?l.bounds.minX:l.bounds.minZ
 for(const l of lots){
  if(l.status!=='built')continue
  const key=[l.roadId,l.front,l.y,alongX(l)?l.sidewalk.z:l.sidewalk.x].join()
  const group=groups.get(key)
  if(group)group.push(l)
  else groups.set(key,[l])
 }
 const runs:DistrictLot[][]=[]
 for(const group of groups.values()){
  group.sort((a,b)=>start(a)-start(b))
  let end=-Infinity
  for(const l of group){
   if(start(l)>end+gap)runs.push([])
   runs[runs.length-1].push(l)
   end=start(l)+l.width
  }
 }
 return runs
}
function signature(b:Building){
 return JSON.stringify([b.style,b.width,b.depth,b.floors,b.wall,b.glass,b.roof,b.trim,
  b.facade??'classic',b.crown??'classic',b.bay??5])
}

// Only reuse exterior fields of the two built-ins. Choosing one must
// never replace a floor plan, move a door or change a residential recipe.
function palettes(project:Project){
 const choices:StylePreset[]=[]
 for(const id of ['residential-00s','industrial-90s']){
  const preset=resolveStyle(project,{id,revision:1})
  const {wall,glass,roof,trim,facade}=preset.building!
  const exterior={...preset,road:undefined,building:{wall,glass,roof,trim,facade}}
  if(!styleMaterialIssues(project,exterior).length)choices.push(exterior)
 }
 return choices
}

/** Run after fitting legal lots and before staging. Only the newly
 * allocated suffix belongs to this pass. The original shell remains a
 * valid candidate when no alternate palette can be used. */
export function varyFrontages(project:Project,spec:DistrictSpec,lots:DistrictLot[],buildings:Building[],
 firstNew:number,seed:number){
 const index=new Map(buildings.map((b,i)=>[b.id,i]))
 const choices=palettes(project)
 for(const row of rows(lots,spec.gap)){
  let previous=''
  for(const [j,lot] of row.entries()){
   const i=index.get(lot.buildingId!)
   if(i===undefined)throw Error('地块缺少对应建筑 '+lot.id)
   const b=buildings[i],use=b.style
   if(i>=firstNew&&use!=='warehouse'&&!spec.styles?.[use]&&!lot.local?.[use]?.style){
    const candidates=[b]
    for(const preset of choices){
     const painted=paintStyle(b,preset)
     if(painted.kind==='building')candidates.push(painted)
    }
    const offset=Math.floor(variation(lot.local?.[use]?.seed??seed,'frontage-v1/'+lot.id)*candidates.length)
    // A retained neighbour on the right will not get its own paint pass.
    const next=index.get(row[j+1]?.buildingId!)
    const fixed=next!==undefined&&next<firstNew?signature(buildings[next]):''
    for(let n=0;n<candidates.length;n++){
     const option=candidates[(offset+n)%candidates.length]
     const key=signature(option)
     if(key===previous||key===fixed)continue
     buildings[i]=option
     break
    }
   }
   previous=signature(buildings[i])
  }
 }
 return choices.length
}

export function appearanceStats(lots:DistrictLot[],buildings:Building[],gap:number){
 const byId=new Map(buildings.map(b=>[b.id,b]))
 const group=()=>({count:0,pairs:0,same:0,longest:0,sizes:{} as Record<string,number>})
 const stats={warehouse:group(),residential:group(),shop:group()}
 for(const row of rows(lots,gap)){
  let previous='',use:Use|undefined,run=0
  for(const l of row){
   const b=byId.get(l.buildingId!)
   if(!b)throw Error('地块缺少对应建筑 '+l.id)
   const s=stats[b.style],size=b.width+'×'+b.depth,key=signature(b)
   s.count++
   s.sizes[size]=(s.sizes[size]??0)+1
   if(use===b.style)s.pairs++
   if(previous===key)s.same++
   run=previous===key?run+1:1
   s.longest=Math.max(s.longest,run)
   previous=key
   use=b.style
  }
 }
 return stats
}

export function appearanceSummary(lots:DistrictLot[],buildings:Building[],gap:number){
 const stats=appearanceStats(lots,buildings,gap)
 const names={residential:'住宅',shop:'商铺',warehouse:'仓库'}
 return (['residential','shop','warehouse'] as const).filter(k=>stats[k].count).map(k=>{
  const {pairs,same,longest,sizes}=stats[k]
  const profile=Object.entries(sizes).map(([size,n])=>size+' '+n+' 栋').join('、')
  return names[k]+(pairs?'临街相邻同款 '+same+'/'+pairs+'（'+Math.round(100*same/pairs)+'%）':'无相邻同类建筑')+
   '，最长连续 '+longest+' 栋。尺寸分布为 '+profile+'。'
 }).join('')
}
