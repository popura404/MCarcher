import {span,uid,type Point,type Zone} from './model'
export type Clash=Point&{actual:string;previous?:string;next:string;kind:'entity'|'changed'|'door';biome?:boolean}
export type Clashes={count:number;rows:Clash[]}
export type Confirmed=Record<string,string>

// Plain vanilla doors follow this two-state contract. Modded machines do not.
function half(s:string){
 if(!/^minecraft:[a-z_0-9]+_door\[/.test(s))return 0
 return s.includes('half=lower')?1:s.includes('half=upper')?-1:0
}
export function breaksDoor(current:string,next:string,adjacent:(dy:number)=>string){
 const before=half(current),after=half(next)
 if(after){
  const pair=next.replace(after===1?'half=lower':'half=upper',after===1?'half=upper':'half=lower')
  if(adjacent(after)!==pair)return true
 }
 if(before&&before!==after&&half(adjacent(before))===-before)return true
 return false
}
export function keepZone(row:Clash):Zone{
 if(row.biome)return {...span(row,{x:row.x+3,y:row.y+3,z:row.z+3}),id:uid(),name:'保留群系 '+[row.x,row.y,row.z].join(', ')}
 const sides=[0,half(row.actual),half(row.next)]
 const b=span({x:row.x,y:row.y+Math.min(...sides),z:row.z},{x:row.x,y:row.y+Math.max(...sides),z:row.z})
 return {...b,id:uid(),name:'保留存档 '+[row.x,row.y,row.z].join(', ')}
}
