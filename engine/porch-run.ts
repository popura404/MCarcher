// Distances are measured from the exterior door face. The last point is
// a reserved landing on the existing floor, never a generated block.
export type Approach='ramp'|'switchback'
export interface Flight {
 d:number
 u:number
 drop:number
 surface:'slab'|'out'|'back'|'turn'|'flat'|'landing'
}
export function flight(p:{depth:number,width:number,stairWidth:number,approach?:Approach},h:number){
 const run:Flight[]=[]
 if(p.approach==='ramp'){
  // A half-block rise every two cells. All heights refer to the block
  // containing the top face, including bottom slabs.
  for(let i=0;i<4*h;i++)run.push({u:0,d:p.depth+i+1,drop:Math.floor((i+2)/4),surface:i%4<2?'slab':'flat'})
  run.push({u:0,d:p.depth+4*h+1,drop:h,surface:'landing'})
 }else if(p.approach==='switchback'){
  const n=Math.ceil(h/2),d=p.depth+n+1
  const offset=(p.width>>1)+(p.stairWidth>>1)+2
  for(let i=0;i<n;i++)run.push({d:p.depth+1+i,u:0,drop:i,surface:'out'})
  for(let u=0;u<=offset;u++)run.push({d,u,drop:n,surface:'turn'})
  for(let i=0;i<h-n;i++)run.push({d:d-1-i,u:offset,drop:n+i,surface:'back'})
  run.push({d:d-1-(h-n),u:offset,drop:h,surface:'landing'})
 }
 return run
}

export const rampSlab='minecraft:smooth_stone_slab[type=bottom,waterlogged=false]'
