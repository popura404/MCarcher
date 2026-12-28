import {Layer,type Site} from './site'

export type TreeForm='camphor'|'banyan'|'flame'
const foliage=(wood:string)=>wood+'_leaves[persistent=true]'
const trees={
 camphor:{log:'oak_wood',shade:foliage('oak'),sun:foliage('birch'),spread:3,rise:3},
 banyan:{log:'dark_oak_wood',shade:foliage('dark_oak'),sun:foliage('jungle'),spread:4,rise:2},
 flame:{log:'jungle_wood',shade:foliage('jungle'),sun:foliage('azalea'),spread:4,rise:1}
}

// Stand at the tree pit looking towards traffic (+Z). Prune the rear two
// blocks above the walk, leaving the shop awnings outside the crown.
export function streetTree(a:Layer,form:TreeForm,seed:number,extend=false){
 const {log,shade,sun,spread,rise}=trees[form]
 let state=seed
 function pick(n:number){
  state=(Math.imul(state,1664525)+1013904223)>>>0
  return Math.floor(state/4294967296*n)
 }
 const sign=pick(2)?1:-1,fork=7+pick(3),lean=pick(2)
 const flat=form==='flame',crest=fork+2+rise
 const low=spread-pick(2),high=spread-pick(2),reach=2+pick(2)
 // Thin, staggered fans leave holes between the limbs. Attach the light
 // leaves and drooping tips to the centre sheet of each fan by a face.
 function fan(x:number,y:number,z:number,wide:boolean){
  const side=pick(2)?1:-1,turn=pick(2)?1:-1,r=wide?2:1
  a.box(x-r,y,z-1,x+r,y,z+1,shade)
  a.box(x-r+1,y,z+turn*2,x+r-1,y,z+turn*2,shade)
  if(wide&&pick(3))a.box(x,y,z-turn*2,x+side,y,z-turn*2,shade)
  if(!flat||pick(2))a.box(x-1,y+1,z,x+1,y+1,z+turn,sun)
  if(y>9&&(form==='banyan'||!pick(3)))a.box(x+side*r,y-1,z,x+side*r,y-1,z+turn,shade)
 }
 fan(-sign*low,fork+2,0,true)
 fan(sign*high,fork+3,lean,true)
 fan(-sign*2,fork+3,reach,form!=='camphor'||!!pick(2))
 // Keep occasional shade over the centre of wider streets.
 const tip=extend?4:3
 fan(sign,fork+4,tip,true)
 fan(0,crest,lean,true)
 if(form==='banyan')fan(sign*high,fork+2,2,false)

 // The first fork rises above the lamps. Some leaders lean out over the
 // lane, while the first lateral branch still follows the line of the curb.
 a.ground(-1,0,1,0,'chiseled_stone_bricks')
 a.dot(0,0,0,'rooted_dirt')
 a.post(0,0,1,fork,log)
 if(pick(4))a.post(0,0,1,1+pick(2),'calcite')
 const along=log+'[axis=x]',out=log+'[axis=z]'
 if(lean)a.dot(0,fork,lean,out)
 a.post(0,lean,fork+1,crest-1,log)
 function limb(d:number,y:number,z:number,len:number){
  a.dot(d,y,z,along)
  a.box(d,y+1,z,2*d,y+1,z,along)
  a.box(2*d,y+2,z,len*d,y+2,z,along)
 }
 limb(-sign,fork,0,low)
 limb(sign,fork+1,lean,high)
 // Split the branch reaching into the street before it meets the foliage.
 a.box(0,fork+1,lean+1,0,fork+1,2,out)
 a.post(0,2,fork+2,fork+3,log)
 a.box(-sign,fork+2,2,-2*sign,fork+2,2,along)
 a.box(-2*sign,fork+3,2,-2*sign,fork+3,reach,out)
 a.box(0,fork+3,3,0,fork+3,tip,out)
 a.dot(sign,fork+3,tip,along)
}

type Side='left'|'right'
export interface TreeSpot {
 x:number; z:number; rotation:number; side:Side; station:number; form:TreeForm; seed:number
}
export interface TreeRowOptions {
 start:readonly [number,number]
 end:readonly [number,number]
 /** Offset of the trunk axis from the centreline. Left/right face the end. */
 offset:number
 sides?:readonly Side[]
 spacing?:number
 margin?:number
 forms?:readonly TreeForm[]
 seed?:number
 /** Disc radius measured to the trunk. Include the width of the tree pit. */
 avoid?:readonly {x:number,z:number,radius:number}[]
 canPlant?:(spot:TreeSpot)=>boolean
 /** Surveyed distances from the start override automatic spacing per side. */
 stations?:Partial<Record<Side,readonly number[]>>
}

/** Compute planting sites without mutating a project. On oblique segments
 * round each position individually and turn the tree to the nearest axis. */
export function planTreeRows(options:TreeRowOptions):TreeSpot[]{
 const {start:[x0,z0],end:[x1,z1],offset,sides=['left','right'],spacing=9,seed=1997,
  margin=Math.floor(spacing/2),avoid=[],forms=['camphor','banyan','camphor','flame']}=options
 const length=Math.hypot(x1-x0,z1-z0)
 if(!length||![length,offset,margin,spacing,seed].every(Number.isFinite)||offset<0||margin<0||spacing<3||!forms.length)
  throw Error('行道树需要有效的路段、树种、偏距和至少 3 格的株距')
 const dx=(x1-x0)/length,dz=(z1-z0)/length
 const heading=Math.round(Math.atan2(dz,dx)*2/Math.PI)
 const spots:TreeSpot[]=[],occupied=new Set<string>()
 for(const side of new Set(sides)){
  const k=side==='left'?-1:1
  const rotation=((heading+(k<0?4:6))%4)*90
  const fixed=options.stations?.[side]
  const count=fixed?.length??Math.floor((length-2*margin)/spacing)+1
  const shifts=fixed?[0]:[0,-1,1,-2,2]
  let last=-Infinity
  for(let i=0;i<count;i++){
   const at=fixed?fixed[i]:margin+i*spacing
   // Search around an obstructed pitch. Fixed pits keep their exact position.
   for(const shift of shifts){
    const station=at+shift
    if(!Number.isFinite(station)||station<0||station>length||
     !fixed&&(station<margin||station>length-margin||station-last<Math.max(3,spacing-2)))continue
    const x=Math.round(x0+dx*station-dz*k*offset),z=Math.round(z0+dz*station+dx*k*offset)
    const key=x+','+z
    if(occupied.has(key))break
    if(avoid.some(p=>(x-p.x)**2+(z-p.z)**2<=p.radius**2))continue
    // Removing one tree must not change the form or branches of its neighbours.
    const form=forms[(i+(k<0?0:1))%forms.length]
    const spot={x,z,side,rotation,station,form,seed:seed+Math.round(at-length/2)*733+k*149}
    if(options.canPlant&&!options.canPlant(spot))continue
    occupied.add(key)
    spots.push(spot)
    last=station
    break
   }
  }
 }
 return spots
}

/** Keep an entire tree in the same editable layer. A structure accepts at
 * most 1024 boxes, so longer roads need more than one layer. */
export function plantTreeRows(s:Site,options:TreeRowOptions){
 const spots=planTreeRows(options)
 let row:Layer|undefined
 for(const p of spots){
  const tree=new Layer()
  streetTree(tree.at(p.x,p.z,p.rotation),p.form,p.seed,options.offset>=6&&p.form!=='camphor')
  if(!row||row.boxes.length+tree.boxes.length>1024)row=s.layer('街道绿化 · 树池、分枝与林荫')
  row.boxes.push(...tree.boxes)
 }
 return spots
}

export function shadedTrees(s:Site,curb:number):void{
 const north=[-52,-42,-31,-22,-10,12,25,36,46,54]
 const south=[-54,-45,-35,-25,-14,9,22,31,42,51]
 const lamps=[-39,-19,19,39]
 plantTreeRows(s,{
  start:[-55,0],end:[55,0],offset:curb,
  stations:{left:north.map(x=>x+55),right:south.map(x=>x+55)},
  avoid:[-curb,curb].flatMap(z=>[{x:0,z,radius:7},...lamps.map(x=>({x,z,radius:2}))])
 })
}
