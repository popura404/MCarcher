// Clip before stroking. A 30,000-block route can be hundreds of thousands of
// pixels long at editing zoom. Canvas still tessellates off-screen dash marks.
// A clipped endpoint is never a control point or a new connection.
type XY={x:number,y:number}
type Run={phase:number,points:XY[]}
const PERIOD=10 // [6, 4] in the editor
export function visibleRuns(points:XY[],w:number,h:number,margin=12):Run[]{
 const result:Run[]=[]
 let last:Run|undefined,arc=0
 const x0=0-margin,x1=w+margin,y0=0-margin,y1=h+margin
 const bound=(x:number,y:number)=>({x:Math.max(x0,Math.min(x,x1)),y:Math.max(y0,Math.min(y,y1))})
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y
  const distance=Math.sqrt(dx*dx+dy*dy)
  const base=arc;arc+=distance
  if((a.x<x0&&b.x<x0)||(a.y<y0&&b.y<y0)||(a.x>x1&&b.x>x1)||(a.y>y1&&b.y>y1)){
   last=undefined;continue
  }
  let from=0,to=1
  if(dx){
   from=Math.max(0,((dx>0?x0:x1)-a.x)/dx)
   to=Math.min(1,((dx>0?x1:x0)-a.x)/dx)
  }
  if(dy){
   from=Math.max(from,((dy>0?y0:y1)-a.y)/dy)
   to=Math.min(to,((dy>0?y1:y0)-a.y)/dy)
  }
  if(from>to){last=undefined;continue}
  if(!last||from>0){
   const first=from>0?bound(a.x+dx*from,a.y+dy*from):a
   last={phase:(base+from*distance)%PERIOD,points:[first]}
   result.push(last)
  }
  last.points.push(to<1?bound(a.x+dx*to,a.y+dy*to):b)
  if(to<1)last=undefined
 }
 return result
}
