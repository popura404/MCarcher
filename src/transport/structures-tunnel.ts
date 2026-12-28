import {fault,sides,type Deck,type Reach,type Site} from './structures-site'
import {contour} from './structures-sides'

const brick='minecraft:stone_bricks',arch='minecraft:polished_andesite'
const drain='minecraft:polished_basalt[axis=y]'

// Ceiling lights use their own spacing from road chainage zero. Keep
// fractional progress through every section of this bore, independent of
// the outdoor posts. A span end is exclusive. Short bores get one light.
function lights({cells,from,to,sections,road}:Reach){
 const targets:number[]=[]
 let phase=from/(sections[0].lampSpacing??road.lampSpacing??12)
 for(const s of sections){
  const spacing=s.lampSpacing??road.lampSpacing??12
  const next=phase+(s.to-s.from)/spacing
  for(let n=Math.ceil(phase-.5-1e-7);n+.5<next-1e-7;n++)
   targets.push(s.from+(n+.5-phase)*spacing)
  phase=next
 }
 if(!targets.length)targets.push((from+to)/2)
 const best=new Map<number,{d:Deck,error:number}>()
 for(const d of cells){
  let a=0,b=targets.length-1
  while(a<b){
   const mid=(a+b)>>1
   if(2*d.along>targets[mid]+targets[mid+1])a=mid+1
   else b=mid
  }
  const target=targets[a]
  const error=(target-d.along)**2+d.lateral**2
  const old=best.get(target)
  if(!old||error<old.error||error===old.error&&(d.x<old.d.x||d.x===old.d.x&&d.z<old.d.z))
   best.set(target,{d,error})
 }
 return new Set([...best.values()].map(v=>v.d))
}

function base(site:Site,d:Deck,x:number,z:number,y:number){
 const ground=site.grid.column(x,z).ground
 if(ground===null){
  site.fail(d,fault('ROAD_UNKNOWN','洞口及衬砌下方地层未知',{x,y,z},'请补勘洞口和边墙外的地形'))
  return
 }
 if(y-ground>(d.span?.maxFill??2)){
  site.fail(d,fault('ROAD_PORTAL','洞口或侧墙基础悬空，接坡填高超限',{x,y,z},'请延长接坡或下调隧道标高'))
  return
 }
 const top=Math.min(y-2,ground)
 site.footing(d,x,z,top)
 site.put(d,x,z,top+1,y-2,d.span?.foundation??brick,'foundation','tunnel')
}

/** Full rectangular sealed bore, including the underside, and two open
 * portals. The dark, nonporous wall toe is the drainage boundary on both
 * sides. Water in the excavation OR immediately outside is a refusal. */
export function tunnel(site:Site,reach:Reach){
 const lamps=lights(reach)
 for(const d of reach.cells){
  const {x,y,z,span,clearance,profile}=d
  const roof=y+clearance+1,lining=span?.lining??brick
  const end=Math.min(d.along-reach.from,reach.to-d.along)
  const portal=end<1.5
  const g=profile.ground
  const groundProblem=g!==null&&g<roof+1&&end>Math.max(2,clearance)
  if(groundProblem)site.fail(d,fault('ROAD_COVER','洞身上方缺少完整覆盖层',{x,y:roof+1,z},
   '请降低洞身或把山体外的路段改为地面接坡'))
  const issue=site.inspect(x,roof+1,z,'halo')
  if(issue)site.fail(d,issue)
  base(site,d,x,z,y)
  site.put(d,x,z,y-1,y-1,span?.foundation??lining,'tunnel-floor','tunnel')
  const lamp=lamps.has(d)
  const ceiling=lamp?span?.light??'minecraft:sea_lantern':portal?span?.lining??arch:lining
  site.put(d,x,z,roof,roof,ceiling,lamp?'light':portal?'portal':'roof','tunnel')
  // A taller adjacent section can expose several vertical faces in the
  // step between the two ceilings. Line those faces above the lower roof.
  let shoulder=roof
  for(const [dx,dz] of sides)for(const near of site.at(x+dx,z+dz)){
   if(near.road===d.road&&near.structure==='tunnel'&&Math.abs(near.y-y)<=1)
    shoulder=Math.max(shoulder,near.y+near.clearance)
  }
  if(shoulder>roof){
   site.put(d,x,z,roof+1,shoulder,lining,'lining','tunnel')
   const cap=site.inspect(x,shoulder+1,z,'halo')
   if(cap)site.fail(d,cap)
   for(const [dx,dz] of sides){
    const wall=site.range(x+dx,z+dz,roof+1,shoulder,'halo')
    if(wall)site.fail(d,wall)
   }
  }
  // Count the material actually excavated for the clear opening, not the
  // entire thickness of the mountain retained above the lining.
  profile.cut=Math.min(clearance,Math.max(0,(g??y)-y))
  profile.fill=Math.max(0,y-(g??y))
  profile.support??=(portal?'洞口接坡':'隧道底板')+' Y'+(y-1)+' · 拱顶 Y'+roof
 }
 for(const {x,z,bottom,roof,d,portal} of contour(site,reach,true)){
  const lining=portal?d.span?.lining??arch:d.span?.lining??brick
  base(site,d,x,z,bottom)
  site.put(d,x,z,bottom-1,bottom,lining,'tunnel-floor','tunnel')
  site.put(d,x,z,bottom+1,bottom+1,drain,'drain','tunnel')
  site.put(d,x,z,bottom+2,roof,lining,portal?'portal':'lining','tunnel')
  const cap=site.inspect(x,roof+1,z,'halo')
  if(cap)site.fail(d,cap)
  for(const [dx,dz] of sides){
   const check=site.range(x+dx,z+dz,bottom-1,roof,'halo')
   if(check)site.fail(d,check)
  }
 }
}
