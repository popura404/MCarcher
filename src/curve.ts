import {valid,type Item,type Road,type Point} from './model'

const same=(a:Point,b:Point)=>a.x===b.x&&a.z===b.z
const snap=(n:number)=>Math.round(n)||0
const maxNodes=32768
const turnAt=(a:Point,b:Point,c:Point)=>(b.x-a.x)*(c.z-b.z)-(b.z-a.z)*(c.x-b.x)

// A straight plan segment can still contain a change of grade. Only treat
// the sample as redundant if the elevations are also collinear.
function redundant(a:Point,b:Point,c:Point){
 const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z,u=c.x-b.x,v=c.y-b.y,w=c.z-b.z
 return x*u+z*w>0&&x*w===z*u&&x*v===y*u&&z*v===y*w
}

/** Replace only the chosen vertex with a circular fillet on the X/Z plane.
 * radius is the fitted continuous radius before snapping to the block grid.
 * node addresses the new arc midpoint, which retains the original elevation. */
export function roundCorner(road:Road,index:number,radius:number,items:Item[]):{road:Road,node:number,radius:number}{
 valid(road)
 if('locked' in road&&road.locked)throw Error('请先解锁道路再调整圆角。')
 const points=road.points
 if(!Number.isInteger(index)||index<=0||index>=points.length-1)
  throw Error('请选择道路中间的转弯路点，首尾路点不能倒圆角。')
 if(!Number.isFinite(radius)||radius<1)throw Error('圆角半径至少为 1 格，且须为有限数值。')
 const a=points[index-1],b=points[index],c=points[index+1]
 for(const item of items){
  if(item.kind==='road'&&item.id!==road.id&&item.points.some(p=>p.y===b.y&&same(p,b)))
   throw Error('此路点与其他道路相连，不能直接倒圆角。请先调整连接处。')
 }

 // Both vectors point out from b. The incoming direction is therefore -A.
 // Use the half-angle identity with a well-conditioned denominator at either
 // extreme of the turn. No world-space circle center is needed.
 const ax=a.x-b.x,az=a.z-b.z,cx=c.x-b.x,cz=c.z-b.z
 const cross=az*cx-ax*cz,dot=-(ax*cx+az*cz)
 if(!cross)throw Error(dot>0?'所选路点在直线上，无需倒圆角。':'此处原路掉头，无法确定圆角方向。')
 const la=Math.hypot(ax,az),lc=Math.hypot(cx,cz),product=la*lc
 const angle=Math.atan2(Math.abs(cross),dot),sign=Math.sign(cross)
 const tangent=dot>=0?Math.abs(cross)/(product+dot):(product-dot)/Math.abs(cross)
 const available=Math.min(la,lc)
 const fitted=Math.min(radius,available/tangent)
 if(fitted<1)throw Error('转角接近掉头或相邻路段过短，容不下 1 格半径。')
 const trim=Math.min(available,fitted*tangent)

 // The bisector construction is symmetric when the road is reversed. Round
 // local offsets so that moving the road across zero cannot shift the shape.
 const vx=ax/la+cx/lc,vz=az/la+cz/lc,bisector=Math.hypot(vx,vz)
 if(!bisector)throw Error('转弯接近直线，整格坐标下无法形成圆角。')
 const offset=trim*Math.tan(angle/4)/bisector
 const mid={x:b.x+snap(vx*offset),y:b.y,z:b.z+snap(vz*offset)}
 if(same(mid,b)){
  if(angle<Math.PI/6&&available*Math.tan(angle/4)<.5)throw Error('转弯接近直线，整格坐标下无法形成圆角。')
  if(fitted<radius)throw Error('相邻路段过短，无法在整格坐标下形成圆角。')
  throw Error('当前半径太小，圆角取整后仍落在原路点。请增大半径或拉长相邻路段。')
 }
 if(same(mid,a)||same(mid,c))throw Error('相邻路段太短，圆角取整后与相邻路点重合。')

 // Aim for 0.4 blocks of chord error before snapping. On tight bends avoid
 // dense one-cell handles. Even a world-spanning turn costs at most 257 nodes.
 const byError=Math.ceil(angle/(8*Math.asin(Math.sqrt(.4/(2*fitted)))))
 const half=Math.max(1,Math.min(128,byError,Math.floor(angle*fitted/4)))
 function branch(end:Point,length:number,turn:number){
  const dx=end.x-b.x,dz=end.z-b.z,ux=dx/length,uz=dz/length
  const samples:Point[]=[end]
  // Snapping an oblique tangent can otherwise introduce a tiny S-bend.
  // Remove backtracking handles, keeping the end and midpoint fixed.
  function append(q:Point){
   while(samples.length>=2){
    const prev=samples.at(-2)!,p=samples.at(-1)!
    if(turn*turnAt(prev,p,q)>=0&&(samples.length===2||!redundant(prev,p,q)))break
    samples.pop()
   }
   samples.push(q)
  }
  let rise=0
  for(let i=0;i<half;i++){
   const phi=angle*i/(2*half)
   const along=trim-fitted*Math.sin(phi)
   const across=2*fitted*Math.sin(phi/2)**2
   const x=snap(ux*along+turn*uz*across),z=snap(uz*along-turn*ux*across)
   // Project the snapped tangent onto the original grade, then interpolate
   // each half by arc length. A hill crest at the edited corner is retained.
   if(i===0){
    const size=dx*dx+dz*dz
    rise=(end.y-b.y)*Math.max(0,Math.min(size,x*dx+z*dz))/size
   }
   const q={x:b.x+x,y:b.y+snap(rise*(half-i)/half),z:b.z+z}
   if(same(q,a)||same(q,b)||same(q,c)||same(q,mid)||same(q,samples.at(-1)!))continue
   append(q)
  }
  append(mid)
  return samples.slice(1,-1)
 }
 const first=branch(a,la,sign),last=branch(c,lc,-sign)
 while(sign*turnAt(first.at(-1)??a,mid,last.at(-1)??c)<0){
  if(!first.length&&!last.length)throw Error('圆角取整后转向反转，请调整半径或拉长相邻路段。')
  first.pop();last.pop()
 }
 const arc=[...first,mid,...last.reverse()]
 if(new Set(arc.map(p=>p.x+','+p.z)).size!==arc.length)
  throw Error('圆角取整后出现重叠，无法保留转弯。请拉长相邻路段。')
 if(points.length-1+arc.length>maxNodes)
  throw Error('圆角会让道路超过 32768 个控制点，请先拆分道路。')
 const next={...road,points:points.slice(0,index).concat(arc,points.slice(index+1))}
 valid(next)
 return {road:next,node:index+first.length,radius:fitted}
}
