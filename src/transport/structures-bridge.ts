import {fault,type Deck,type Reach,type Site} from './structures-site'
import {contour,type Side} from './structures-sides'

const beam='minecraft:stone_bricks',leg='minecraft:polished_andesite'
const rail='minecraft:stone_brick_wall'

function underpass(site:Site,d:Deck,x:number,z:number,y:number){
 const c=site.grid.column(x,z)
 if(c.unknown||c.ground===null)
  return site.fail(d,fault('ROAD_UNKNOWN',c.unknown??'桥下地形及水深未知',{x,y,z},'请补勘桥跨范围'))
 // A deck at Y has a girder at Y-1. Keep two open cells above the
 // surface of a retained channel, including the part below the parapet.
 if(c.water!==null&&d.span?.keepWater!==false){
  if(y-c.water-2<2)return site.fail(d,fault('ROAD_WATER_CLEARANCE','保留水道上方净空不足两格',{x,y:y-1,z},
    '请抬高桥面或改线，保证全宽不侵入水道'))
  if(!site.keepChannel(d,x,z,c.water))return false
 }
 if(c.ground-y>(d.span?.maxCut??2))
  return site.fail(d,fault('ROAD_EARTHWORK','桥头或引桥开挖深度超限',{x,y:c.ground,z},'请延长引桥过渡或抬高路面'))
 return true
}

function legBase(d:Deck){
 return Math.min(d.profile.ground??d.y-3,d.y-3)
}
function testLeg(site:Site,d:Deck,abutment:boolean){
 const {x,y,z,profile}=d
 const wet=!abutment&&d.span?.keepWater===false
 if(profile.water!==null&&!wet)return fault('ROAD_WATER','桥台或桥墩侵入保留水道',
  {x,y:profile.water,z},'请把桥台移到两岸并扩大跨径')
 const base=legBase(d)
 return site.conflict(x,z,base+1,y-2)??site.range(x,z,base+1,y-2,wet?'wet':'bridge')??site.contact(x,z,base)
}
function erect(site:Site,d:Deck,abutment:boolean){
 const {x,y,z,span}=d,base=legBase(d)
 if(!site.footing(d,x,z,base))return
 const role=abutment?'abutment':'pier'
 if(site.put(d,x,z,base+1,y-2,span?.foundation??leg,role,!abutment&&span?.keepWater===false?'wet':'bridge')){
  d.bearing=true
  d.profile.support=(abutment?'桥台':'桥墩')+' · 持力层 Y'+base
 }
}

/** Find a complete dry bearing station, not just a centre-line foothold.
 * Restrict the search to the approach so both ends cannot silently move
 * to the same bank. A ramp may join another elevated road at its tip. */
function bearings(site:Site,reach:Reach){
 const {from,to,cells}=reach
 const rows=new Map<number,Deck[]>()
 for(const d of cells){
  const i=Math.round(d.along-from)
  const row=rows.get(i)??[]
  row.push(d);rows.set(i,row)
 }
 const keys=[...rows.keys()].sort((a,b)=>a-b)
 const found:number[]=[]
 function end(reverse:boolean){
  const stations=reverse?[...keys].reverse():keys
  const first=rows.get(stations[0])![0]
  const search=Math.min((to-from)/3,Math.max(2,(first.width??3)/2+1))
  let reason:ReturnType<typeof testLeg>
  for(const k of stations){
   if(found.includes(k)||Math.abs(k-stations[0])>search)break
   const row=rows.get(k)!
   // A diagonal produces alternating row widths. Do not select a rounded
   // corner containing only the tip of a shoulder.
   if(!row.some(d=>Math.abs(d.lateral)<=1))continue
   const issue=row.reduce<ReturnType<typeof testLeg>>((f,d)=>f??testLeg(site,d,true),undefined)
   if(issue){reason??=issue;continue}
   for(const d of row)erect(site,d,true)
   found.push(k)
   return
  }
  site.fail(first,reason??fault('ROAD_ABUTMENT','桥跨缺少两端独立、完整的桥台',first,
   '请延长旱岸部分并避开下穿道路和水面'))
 }
 end(false);end(true)
 if(found.length!==2)return
 // Pier spacing is optional. A pier either fits as a whole or is omitted.
 // Neither end of a span depends on that optional intermediate support.
 const [start,finish]=found
 const occupied=new Set<number>()
 const slots=new Set<number>()
 for(const k of keys){
  const ref=rows.get(k)![0],s=ref.span,spacing=s?.pierSpacing
  if(!spacing||k<=start||k>=finish)continue
  const relative=k+from-s.from
  const slot=Math.round(relative/spacing)
  const target=s.from+slot*spacing
  // A boundary aligned at a half block can nominate both adjacent rows.
  // A successful station satisfies this slot exactly once.
  if(slot<=0||Math.abs(relative-slot*spacing)>.500001||slots.has(target))continue
  const offset=Math.min(2,Math.floor((spacing-1)/2))
  for(const shift of [0,-1,1,-2,2]){
   const j=k+shift
   if(Math.abs(shift)>offset||j<=start||j>=finish||occupied.has(j))continue
   const pier=(rows.get(j)??[]).filter(d=>Math.abs(d.lateral)<=1&&d.span===s)
   if(!pier.length||pier.some(d=>d.y-(d.profile.ground??d.y)<3||testLeg(site,d,false)))continue
   for(const d of pier)erect(site,d,false)
   occupied.add(j);slots.add(target);site.countPier()
   break
  }
 }
}

// Establish all preserved channels, including the margins under the
// parapets, before allowing any bridge to search for optional piers.
export function surveyBridge(site:Site,reach:Reach){
 const rim=contour(site,reach,false)
 for(const d of reach.cells)underpass(site,d,d.x,d.z,d.y)
 for(const {x,z,bottom,d} of rim)underpass(site,d,x,z,bottom)
 return rim
}

export function bridge(site:Site,reach:Reach,rim:Side[]){
 for(const d of reach.cells){
  const {x,y,z,profile,span}=d
  site.put(d,x,z,y-1,y-1,span?.foundation??beam,'deck','bridge')
  profile.cut=Math.max(0,(profile.ground??y)-y)
  profile.support??='梁板 Y'+(y-1)
 }
 for(const {x,z,bottom,top,d} of rim){
  site.put(d,x,z,bottom-1,top,d.span?.foundation??beam,'ledge','bridge')
  site.put(d,x,z,top+1,top+1,d.span?.rail??rail,'rail','bridge')
 }
 bearings(site,reach)
}
