import {groundMaterial,materialResolver,waterloggedProperty} from './properties'
import {relief,UNKNOWN_HEIGHT} from './factors'
import {bool,items,numberIn,object} from './spec-helpers'
import {parseRecipe} from './recipes'
import type {Conditions,ExtractOptions,MaterialMix,Recipe,RecipeLayer} from './recipe-types'
import type {TerrainGrid} from './types'

type Histogram=Map<string,number>
type Bin='elevation'|'slope'|'depth'|'distance'
const domains:Record<Bin,[number,number]>={elevation:[-4096,4096],slope:[0,90],depth:[0,8192],distance:[0,1e7]}
function cuts(raw:ExtractOptions['bins']){
 if(raw===undefined)return []
 const a=object(raw,Object.keys(domains),'地层取样分组')
 const result:{name:Bin,points:number[]}[]=[]
 for(const name of Object.keys(domains) as Bin[])if(a[name]!==undefined){
  const [lo,hi]=domains[name]
  const points=items(a[name],name,16).map(v=>numberIn(v,lo,hi,name,false))
  if(points.some((v,i)=>v<=(points[i-1]??lo)||v>=hi))throw Error('分组边界应严格递增并位于范围内')
  result.push({name,points})
 }
 return result
}
function mix(h:Histogram):MaterialMix{
 return Array.from(h,([state,weight])=>({state,weight})).sort((a,b)=>a.state<b.state?-1:a.state>b.state?1:0)
}

/** Learn strata from a point, a column, or a region. A depth bin is
 * measured from dry ground (or from the bed beneath the fluid), not from
 * a canopy. The result contains state frequencies, not a live world link. */
export function extractRecipe(grid:TerrainGrid,options:ExtractOptions={},check:()=>void=()=>{}):Recipe{
 object(options,['id','name','seed','depth','bins','byBiome','includeArtificial','includeWater','extendLast'],'配方取样')
 const depth=numberIn(options.depth??8,1,128,'取样深度')
 for(const k of ['byBiome','includeArtificial','includeWater','extendLast'] as const)
  if(options[k]!==undefined)bool(options[k],k)
 const {area}=grid,{minX,minY,minZ,maxX,maxY,maxZ}=area
 const {heights,water,index,factors}=relief(area)
 const resolve=materialResolver(grid.catalog?.blocks)
 const bins=cuts(options.bins)
 const groups=new Map<string,{when:Conditions,counts:Histogram[]}>()
 const series=()=>Array.from({length:depth},():Histogram=>new Map())
 const total=series(),fluids:Histogram=new Map()
 for(let z=minZ;z<=maxZ;z++){
  check()
  for(let x=minX;x<=maxX;x++){
   const c=grid.column(x,z),i=index(x,z)
   if(c.unknown||c.ground===null)continue
   const top=options.includeArtificial&&c.artificial&&c.top!==c.water?c.top??c.ground:c.ground
   if(top<minY)continue
   heights[i]=Math.min(top,maxY)
   if(c.depth)water[i]=1
   if(options.includeWater!==false&&c.water!==null&&c.water>=minY&&c.water<=maxY){
    const s=grid.block(x,c.water,z),m=s&&resolve(s)
    if(m&&m.water&&m.paintable&&!m.blockEntity&&!m.vegetation&&!waterloggedProperty.test(m.state))
     fluids.set(m.state,(fluids.get(m.state)??0)+1)
   }
  }
 }
 for(let z=minZ;z<=maxZ;z++){
  check()
  for(let x=minX;x<=maxX;x++){
   const y=heights[index(x,z)]
   if(y===UNKNOWN_HEIGHT)continue
   let local:Histogram[]|undefined
   if(options.byBiome||bins.length){
    const when:Conditions={}
    if(options.byBiome){
     const biome=grid.biome(x,y,z)
     if(!biome)continue
     when.biome=[biome]
    }
    if(bins.length){
     const measured={...factors(x,z),depth:grid.column(x,z).depth}
     for(const {name,points} of bins){
      if(!Number.isFinite(measured[name]))continue
      const pos=points.findIndex(k=>measured[name]<k)
      const i=pos===-1?points.length:pos
      const [lo,hi]=domains[name],right=points[i]
      when[name]=[points[i-1]??lo,right===undefined?hi:right-Math.max(1,Math.abs(right))*Number.EPSILON]
     }
    }
    const id=JSON.stringify(when)
    if(!groups.has(id)){
     if(groups.size>=128)throw Error('取样分组超过 128 种，请减少条件')
     groups.set(id,{when,counts:series()})
    }
    local=groups.get(id)!.counts
   }
   for(let d=0;d<depth&&y-d>=minY;d++){
    const state=grid.block(x,y-d,z)
    if(state===undefined||grid.entity(x,y-d,z))break
    const m=resolve(state)
    if(m.air||m.fluid||!m.paintable||m.blockEntity||
       !groundMaterial(m,grid.role?.(x,y-d,z))&&!options.includeArtificial)break
    const add=(hist:Histogram)=>hist.set(m.state,(hist.get(m.state)??0)+1)
    add(total[d])
    if(local)add(local[d])
   }
  }
 }

 const layers:RecipeLayer[]=[]
 const sorted=[...groups].sort(([a],[b])=>a<b?-1:a>b?1:0)
 let previous=''
 for(let d=0;d<depth&&total[d].size;d++){
  const material=mix(total[d]),id='sample-'+d
  const local=sorted.flatMap(([,group])=>group.counts[d].size?[{when:group.when,material:mix(group.counts[d])}]:[])
  // Coalesce identical consecutive depth histograms, preserving the explicit
  // top layer even when the upper two cells happen to use the same material.
  const signature=JSON.stringify([material,local])
  if(d>1&&signature===previous){
   const last=layers.at(-1)!
   last.thickness=(last.thickness as number)+1
   continue
  }
  previous=signature
  const soil=material.every(m=>/^minecraft:(?:.*dirt|sand|gravel|clay|mud|podzol|mycelium|grass_block)(?:\[|$)/.test(m.state))
  const layer:RecipeLayer={id,role:d===0?'surface':soil?'soil':'rock',thickness:1,material}
  if(local.length)layer.rules=local.map((r,i)=>({...r,priority:1,id:id+'-group-'+i}))
  layers.push(layer)
 }
 if(!layers.length)throw Error('选区内没有可核验的地层样本，请检查高度范围、方块目录或缺失区块')
 if(options.extendLast)layers.at(-1)!.thickness='base'
 if(fluids.size)layers.unshift({id:'sample-water',role:'water',thickness:'base',material:mix(fluids)})
 return parseRecipe({format:'mc-terrain-recipe-1',id:options.id??'sampled-geology',name:options.name??'取样地层',
  revision:1,seed:options.seed??1997,layers},grid.catalog?.blocks)
}
