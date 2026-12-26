/** Rotation is clockwise on an XZ plan, north at the top. Mirror on the
 * original local X axis before turning, matching transformXZ below. */
const compass = ['north','east','south','west']
const idPart=/^[a-z0-9_.-]+:[a-z0-9_./-]+$/
const property=/^[a-z0-9_]+$/
const value=/^[a-z0-9_:./+-]+$/
const swapSide=(v:string)=>v==='left'?'right':v==='right'?'left':v

function rail(list:string[]):string {
  const n=list.includes('north'),e=list.includes('east'),s=list.includes('south'),w=list.includes('west')
  if(n&&s)return 'north_south'
  if(e&&w)return 'east_west'
  if((n||s)&&(w||e)) return (n?'north':'south')+'_'+(e?'east':'west')
  return list.join('_')
}

export function transformState(input:string,rotation=0,mirror=false):string {
  if (typeof input!=='string' || input.length>4096) throw new Error('方块状态必须是长度合理的字符串')
  const clean=input.trim()
  const pos=clean.indexOf('[')
  let id=pos===-1?clean:clean.slice(0,pos).trim()
  if (!id.includes(':')) id='minecraft:'+id
  if (!idPart.test(id)) throw new Error('无法识别的方块 ID '+id.slice(0,96))
  if (pos===-1) return id
  if (!clean.endsWith(']')) throw new Error('方块属性缺少右括号 '+id)
  const props=clean.slice(pos+1,-1).trim()
  if (!props) return id
  const rot=((Math.round(rotation/90)%4)+4)%4
  const change=(s:string)=>{
    const i=compass.indexOf(s)
    return i<0?s:compass[((mirror?4-i:i)+rot)%4]
  }
  const pairs=new Map<string,string>()
  for (const prop of props.split(',')) {
    const eq=prop.indexOf('=')
    if (eq<=0) throw new Error('方块属性缺少等号 '+id)
    const k=prop.slice(0,eq).trim()
    let v=prop.slice(eq+1).trim()
    if (!property.test(k)||!value.test(v)) throw new Error('无效的方块属性 '+prop.slice(0,96))
    const key=change(k)
    if (pairs.has(key)) throw new Error('方块属性重复 '+k)
    if (rot||mirror) {
      if (compass.includes(v)) v=change(v)
      else if ((k==='axis'||k==='horizontal_axis')&&(rot%2)) v=v==='x'?'z':v==='z'?'x':v
      else if (k==='rotation'&&/^\d+$/.test(v)&&Number(v)<=15)
        v=String(((mirror?-Number(v):Number(v))+16+rot*4)%16)
      else if (k==='shape'&&v.startsWith('ascending_')) v='ascending_'+change(v.slice(10))
      else if (k==='shape'&&v.includes('_')&&v.split('_').every(x=>compass.includes(x))) v=rail(v.split('_').map(change))
      else if (k==='orientation'||k==='facing'||k==='direction') v=v.split('_').map(change).join('_')
      else if (mirror&&(k==='hinge'||k==='type'||k==='shape')) v=v.split('_').map(swapSide).join('_')
    }
    pairs.set(key,v)
  }
  return id+'['+[...pairs.keys()].sort().map(k=>k+'='+pairs.get(k)).join(',')+']'
}
export const canonicalState=(id:string):string=>transformState(id)
export const isAir=(state:string):boolean=>state==='minecraft:air'||state==='minecraft:cave_air'||state==='minecraft:void_air'

/** Quarter turns, not degrees. Kept internal to avoid mixing conventions. */
export function transformXZ(x:number,z:number,width:number,depth:number,turns:number,mirror:boolean):[number,number]{
  if(mirror)x=width-1-x
  if(turns===1)return [depth-1-z,x]
  if(turns===2)return [width-1-x,depth-1-z]
  if(turns===3)return [z,width-1-x]
  return [x,z]
}

export function inverseXZ(x:number,z:number,width:number,depth:number,turns:number,mirror:boolean):[number,number]{
  if(turns===1)[x,z]=[z,depth-1-x]
  else if(turns===2)[x,z]=[width-1-x,depth-1-z]
  else if(turns===3)[x,z]=[width-1-z,x]
  return [mirror?width-1-x:x,z]
}
