import {roadRadius} from '../engine/model.ts'
import {valid,type Road,type Point,type Bounds} from './model'

type XZ=Pick<Point,'x'|'z'>
type Box=Pick<Bounds,'minX'|'maxX'|'minZ'|'maxZ'>
const EDGE=29_999_983
const MAX_OBSTACLES=100_000,MAX_ACTIVE=384,MAX_PASSES=32,MAX_WORK=5_000_000
const order=(a:XZ,b:XZ)=>a.x-b.x||a.z-b.z
const distance=(a:XZ,b:XZ)=>Math.hypot(a.x-b.x,a.z-b.z)
const overload=():never=>{throw Error('绕行计算超过上限，请增加中间路点，分段规划或缩小规划范围。')}

function near(x:number,z:number,box:Box,r2:number){
 const dx=Math.max(box.minX-x,0,x-box.maxX),dz=Math.max(box.minZ-z,0,z-box.maxZ)
 return dx*dx+dz*dz<=r2
}

// Same half-cell translation as the road rasterizer. A free-standing lamp
// is rounded to an integer after it is placed at roadRadius - 0.5, adding
// at most sqrt(2)/2. A single diagonal lane also includes touched cells.
function sweep(a:XZ,b:XZ,radius:number,shift:number){
 const dx=b.x-a.x,dz=b.z-a.z,ax=Math.abs(dx),az=Math.abs(dz)
 const len=Math.hypot(dx,dz),r=Math.max(radius,(ax+az)/(2*len)+1e-8)+1e-7
 const x=a.x+(ax<az?shift:0),z=a.z+(ax>=az?shift:0)
 return {x,z,dx,dz,r2:r*r,strip:r*len,len2:dx*dx+dz*dz,
  minX:x+Math.min(dx,0)-r,maxX:x+Math.max(dx,0)+r,
  minZ:z+Math.min(dz,0)-r,maxZ:z+Math.max(dz,0)+r}
}
type Sweep=ReturnType<typeof sweep>

// A closed capsule against an inclusive block-center rectangle. For a
// closest pair away from the two end caps, the supporting corner of the
// box must project onto the segment. This also tests diagonal shortcuts.
function crosses(s:Sweep,b:Box){
 if(s.maxX<b.minX||s.minX>b.maxX||s.maxZ<b.minZ||s.minZ>b.maxZ)return false
 const {x,z,dx,dz}=s
 const lx=(dz>0?b.maxX:b.minX)-x,lz=(dx>0?b.minZ:b.maxZ)-z
 const low=dx*lz-dz*lx
 if(low>s.strip)return false
 const hx=(dz>0?b.minX:b.maxX)-x,hz=(dx>0?b.maxZ:b.minZ)-z
 const high=dx*hz-dz*hx
 if(high< -s.strip)return false
 if(near(x,z,b,s.r2)||near(x+dx,z+dz,b,s.r2))return true
 if(low<=0&&high>=0){
  return Math.max(x,x+dx)>=b.minX&&Math.min(x,x+dx)<=b.maxX&&
   Math.max(z,z+dz)>=b.minZ&&Math.min(z,z+dz)<=b.maxZ
 }
 const dot=low>0?dx*lx+dz*lz:dx*hx+dz*hz
 return dot>=0&&dot<=s.len2
}

/** Plan only points[segment..segment+1]. The caller supplies the visible
 * footprints and protected regions. Heights of obstacles are deliberately
 * ignored. Neither the project nor the world is edited or queried here. */
export function detour(road:Road,segment:number,obstacles:Bounds[],gap:number):Point[]{
 valid(road)
 if('locked' in road&&road.locked)throw Error('请先解锁道路再规划绕行。')
 if(!Number.isInteger(segment)||segment<0||segment+1>=road.points.length)
  throw Error('请选择道路上两个相邻路点之间的路段。')
 if(!Number.isSafeInteger(gap)||gap<0)throw Error('绕行净距须为非负整数。')
 if(!Array.isArray(obstacles))throw Error('绕行障碍列表无效。')
 if(obstacles.length>MAX_OBSTACLES)overload()
 const a=road.points[segment],b=road.points[segment+1]
 // Canonical traversal makes both tie-breaking and grade rounding reversible.
 const reversed=order(a,b)>0,start=reversed?b:a,end=reversed?a:b
 const base=roadRadius(road),shift=road.width%2?0:.5
 const radius=base+(road.lamps&&!road.sidewalk?Math.SQRT1_2-.5:0)
 const r2=(radius+1e-7)**2
 const pending:Box[]=[],active:Box[]=[]
 let startMask=0,endMask=0,work=0
 function blocked(p:XZ,box:Box){
  return (near(p.x+shift,p.z,box,r2)?1:0)|(near(p.x,p.z+shift,box,r2)?2:0)
 }
 for(const box of obstacles){
  if(!box||![box.minX,box.minZ,box.maxX,box.maxZ].every(Number.isSafeInteger)||
     box.maxX<box.minX||box.maxZ<box.minZ)throw Error('绕行障碍的平面范围无效。')
  const minX=box.minX-gap,minZ=box.minZ-gap,maxX=box.maxX+gap,maxZ=box.maxZ+gap
  // Distant regions can span billions of cells. Keep cross products local.
  const edge=EDGE+256
  if(minX>edge||minZ>edge||maxX< -edge||maxZ< -edge)continue
  const obstacle={minX:Math.max(-edge,minX),minZ:Math.max(-edge,minZ),
   maxX:Math.min(edge,maxX),maxZ:Math.min(edge,maxZ)}
  startMask|=blocked(start,obstacle)
  endMask|=blocked(end,obstacle)
  if(startMask===3||endMask===3)throw Error('路段端点被障碍或预留净距挡住，请先移动端点或减小净距。')
  pending.push(obstacle)
 }

 // Lazy visibility graph. Only obstacles touching a proposed path need
 // vertices. Recheck the entire replacement against every remaining box
 // before accepting it, including blockers discovered on a diversion.
 function discover(path:XZ[]){
  const legs=path.slice(1).map((p,i)=>sweep(path[i],p,radius,shift))
  const previous=active.length,seen=new Set<string>()
  let write=0
  for(const box of pending){
   let hit=false
   for(const leg of legs){
    if(++work>MAX_WORK)overload()
    if(crosses(leg,box)){hit=true;break}
   }
   if(!hit){pending[write++]=box;continue}
   const key=[box.minX,box.minZ,box.maxX,box.maxZ].join(',')
   if(seen.has(key))continue
   seen.add(key)
   if(active.length>=MAX_ACTIVE)overload()
   active.push(box)
  }
  pending.length=write
  return active.length>previous
 }

 function search(){
  // Even-width roads extend one cell further on their positive side.
  const neg=Math.ceil(base+shift),pos=Math.ceil(base)
  const corners:XZ[]=[]
  for(const box of active){
   for(const x of [box.minX-neg,box.maxX+pos])for(const z of [box.minZ-neg,box.maxZ+pos]){
    if(Math.abs(x)<=EDGE&&Math.abs(z)<=EDGE)corners.push({x,z})
   }
  }
  const nodes:XZ[]=[start,end]
  for(const p of corners.sort(order)){
   if(order(p,start)&&order(p,end)&&order(p,nodes[nodes.length-1]))nodes.push(p)
  }
  const n=nodes.length,done=new Uint8Array(n),via=new Int32Array(n)
  const cost=new Float64Array(n).fill(Infinity),estimate=nodes.map(p=>distance(p,end))
  // Per-leg cost discourages nearly collinear extra handles. Straight-line
  // distance plus one remaining leg is a consistent A* lower bound.
  const turn=Math.min(3,Math.max(.75,base/4))
  cost[0]=0
  for(;;){
   if((work+=n)>MAX_WORK)overload()
   let next=-1,best=Infinity
   for(let i=0;i<n;i++){
    if(done[i]||!Number.isFinite(cost[i]))continue
    const score=cost[i]+estimate[i]+(i===1?0:turn)
    if(score<best||(score===best&&estimate[i]<estimate[next])){next=i;best=score}
   }
   if(next<0)throw Error('当前路宽和净距下找不到可通行的平面绕行路线，请调整路点或减小净距。')
   if(next===1){
    const result:XZ[]=[end]
    for(let i=1;i!==0;){i=via[i];result.push(nodes[i])}
    return result.reverse()
   }
   done[next]=1
   const p=nodes[next]
   edges:for(let i=1;i<n;i++){
    if(done[i])continue
    const q=nodes[i],score=cost[next]+distance(p,q)+turn
    if(score>=cost[i]||score+estimate[i]>=cost[1])continue
    const leg=sweep(p,q,radius,shift)
    for(const box of active){
     if(++work>MAX_WORK)overload()
     if(crosses(leg,box))continue edges
    }
    via[i]=next;cost[i]=score
   }
  }
 }

 let path:XZ[]=[start,end],passes=0
 while(discover(path)){
  if(++passes>MAX_PASSES)overload()
  path=search()
 }
 if(path.length===2)return [a,b]
 if(road.points.length+path.length-2>32768)throw Error('绕行后道路将超过 32768 个控制点，请先拆分道路。')
 const arc=[0]
 for(let i=1;i<path.length;i++)arc.push(arc[i-1]+distance(path[i-1],path[i]))
 const total=arc[arc.length-1]
 const result=path.map((p,i)=>i===0?start:i===path.length-1?end:
  {x:p.x,z:p.z,y:start.y+Math.round((end.y-start.y)*arc[i]/total)})
 return reversed?result.reverse():result
}
