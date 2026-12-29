import {variation} from '../urban/lot-appearance'
import {estateAxes} from './perimeter'
import {estatePlinth} from './spec'
import type {EstateDistrict} from './types'

/** Interpolate between preset midpoints. This is a preference, never
 * permission to reduce a caller's explicit minimum. */
export function preferredGap(crowding:number){
 const stops=[[0,30],[7.5,24],[25.5,16],[45.5,11.5],[65.5,7],[83,4],[95.5,2.5],[100,1]]
 for(let i=1;i<stops.length;i++){
  const [a,x]=stops[i-1],[b,y]=stops[i]
  if(crowding<=b)return Math.round(x+(y-x)*(crowding-a)/(b-a))
 }
 return 1
}

type Grid={
 rows:number;columns:number;u0:number;v0:number;gap:number;rowGap:number
 shift:number;cut:number;widen:number;score:number
}

/** Reserve the stair run and branch between rows. Only the central gap
 * needs room for the main walk through both phases of a staggered grid. */
export function estateGrids({estate,counts:{residential:n},seed}:EstateDistrict,approach:number){
 const {width:w,depth:d}=estate.building,{span,reach,thickness}=estateAxes(estate)
 const main=estate.walk?.mainWidth??3,branch=estate.walk?.branchWidth??3
 const min=estate.minGap??1,wanted=Math.max(min,preferredGap(estate.crowding))
 const right=variation(seed,'estate-1/'+estate.key+'/spine')>=.5
 const options:Grid[]=[]
 let missing=Infinity,reason=''
 for(let columns=1;columns<=n;columns++){
  const rows=Math.ceil(n/columns)
  if(Math.ceil(n/rows)!==columns)continue
  const stagger=estate.layout==='staggered'&&n>1
  if(stagger&&rows===1)continue
  const cut=columns===1?0:right?Math.ceil(columns/2):Math.floor(columns/2)
  const margin=thickness+1,left=margin+(rows>1&&columns===1?main-1:0)
  for(let gap=wanted;gap>=min;gap--){
   const rowGap=Math.max(gap,approach+branch)
   const depth=margin+rows*d+(rows-1)*rowGap+approach+branch+thickness
   for(let shift=stagger?Math.floor(w/3):0;shift>=Number(stagger);shift--){
    const widen=columns>1&&rows>1?Math.max(0,main+shift-gap):0
    const width=left+columns*w+(columns-1)*gap+widen+shift+margin
    const du=Math.max(0,width-span),dv=Math.max(0,depth-reach)
    if(du+dv>0){
     if(du+dv<missing){
      missing=du+dv
      reason=rows+' 排 × '+columns+' 列至少需沿院门宽 '+width+'、进深 '+depth+' 格，宽差 '+du+'、深差 '+dv+' 格'
     }
     continue
    }
    // Prefer a compact patch with proportions close to those of the lot.
    // No gate offset in the score: relocating the entrance keeps the grid.
    const score=(wanted-gap)*10+Math.abs(Math.log(width*reach/(depth*span)))
    options.push({rows,columns,u0:left+Math.floor((span-width)/2),v0:margin+Math.floor((reach-depth)/2),
     gap,rowGap,shift,cut,widen,score})
    break
   }
  }
 }
 if(!options.length)throw Error('固定院界 '+span+' × '+reach+' 未找到可容纳 '+n+' 栋的排布。'+reason+'，请扩大院界或减少栋数')
 return options.sort((a,b)=>a.score-b.score)
}

// Inclusive, disjoint pavement rectangles. Extend the last branch only
// once in each direction, even when several gates lie beyond its ends.
export type Strip=[number,number,number,number]
export function estateSites(grid:Grid,spec:EstateDistrict,doorU:number,approach:number,stops:number[]){
 const {rows,columns,u0,v0,gap,rowGap,shift,cut,widen}=grid
 const {estate,counts:{residential:n}}=spec
 const {width:w,depth:d,plinthHeight}=estate.building
 const {reach,thickness}=estateAxes(estate)
 const half=Math.floor((estate.walk?.mainWidth??3)/2),branch=estate.walk?.branchWidth??3
 const spine=columns===1?u0-half-1:u0+cut*(w+gap)-gap+Math.floor((gap+widen+shift-1)/2)
 const sites:{u:number,v:number}[]=[],core:Strip[]=[],exit:Strip[]=[]
 let next=0
 for(let i=0;i<rows;i++){
  const count=Math.floor(n/rows)+Number(i<n%rows)
  const from=count<columns&&cut*2>=columns?1:0
  // Keep the original dwelling grid when a single stair flight changes.
  // Extend only this row's path to the longest flight and add short spurs
  // from the lower landings. Do not pave over a stair or the next row.
  const v=v0+i*(d+rowGap),baseline=v+d+approach
  const landings=Array.from({length:count},(_,k)=>baseline+estatePlinth(estate,sites.length+k+1)-plinthHeight)
  const landing=Math.max(baseline,...landings)
  if(landing+branch>(i+1<rows?v+d+rowGap:reach-thickness))return
  let lo=rows===1?Infinity:spine,hi=rows===1?-Infinity:spine
  for(let j=from;j<from+count;j++){
   const u=u0+j*(w+gap)+(j>=cut?widen:0)+(i%2)*shift
   sites.push({u,v})
   const foot=landings[j-from]
   if(foot<landing)core.push([u+doorU-half,foot,u+doorU+half,landing-1])
   lo=Math.min(lo,u+doorU)
   hi=Math.max(hi,u+doorU)
  }
  if(i&&next<landing)core.push([spine-half,next,spine+half,landing-1])
  next=landing+branch
  core.push([lo-half,landing,hi+half,next-1])
  if(i===rows-1){
   const offsets=estate.gates.filter(g=>g.side===estate.gates[0].side).map(g=>g.offset),left=Math.min(...offsets),right=Math.max(...offsets)
   if(left<lo)exit.push([left-half,landing,lo-half-1,next-1])
   if(right>hi)exit.push([hi+half+1,landing,right+half,next-1])
   offsets.forEach((u,j)=>exit.push([u-half,next,u+half,stops[j]-1]))
  }
 }
 return {sites,core,exit}
}
