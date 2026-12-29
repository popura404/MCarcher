import {buildingRegions,generate,porchParts,roadRadius,roadPath} from '../engine/index.ts'
import {bounds,dims,touches,type Item,type Project,type Bounds} from './model'

export const EDGE=29_999_983
export function cleanName(value:string){
  const s=value.slice(0,80).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
  return /[\\/@]|(?:api[_ -]?key|token|password)\s*[:=]|\bsk-[\w-]{8,}/i.test(s)?'未命名':s
}

export function cost(o:Item){
  if(o.kind==='road'){
    if(o.network){
      const n=o.network,parts=[n.section,...n.spans.map(s=>s.section??n.section)]
      const w=Math.max(...parts.map(row=>row.reduce((s,b)=>s+b.width,0)))
      const clearance=Math.max(o.clearance??0,...n.spans.map(s=>s.clearance??0))
      // Swept section plus the two end caps. Dense curve samples are
      // controls of a single sweep, not a separate wide disk per sample.
      const bulbs=n.ports.filter(p=>p.end==='tee'||p.end==='circle').length
      const top=(Math.ceil(roadPath(o.points).length)+w+1)*(w+2)+bulbs*(2*w+3)**2
      const support=(n.works??[]).reduce((s,r)=>s+r.hi-r.lo+1,0)
      return top*(1+clearance+(o.foundation??0))+support+(o.lamps?10*o.points.length:0)
    }
    const w=2*roadRadius(o)+1
    return (roadPath(o.points).length+w*o.points.length)*w*(1+(o.clearance??0)+(o.foundation??0))
  }
  if(o.kind==='prefab')return o.template.blocks.length/2
  if(o.kind==='building'&&o.entranceDesign)return buildingRegions(o).reduce((sum,b)=>sum+dims(b).reduce((a,n)=>a*n),0)
  return dims(bounds(o)).reduce((a,b)=>a*b)
}
export function checkRange(o:Item,p:Project,area?:Bounds){
  const b=bounds(o)
  if(o.kind==='building'&&o.entranceDesign){
    if(!p.world&&(b.minY< -64||b.maxY>319))throw Error('建筑台基或屋顶超出世界高度')
    for(const part of porchParts(o)){
      const clear={...part,maxY:part.maxY+2}
      if(clear.minX< -EDGE||clear.maxX>EDGE||clear.minZ< -EDGE||clear.maxZ>EDGE)
        throw Error('入口 '+part.key+' 超出世界边界')
      if(area&&(clear.minX<area.minX||clear.maxX>area.maxX||clear.minZ<area.minZ||clear.maxZ>area.maxZ))
        throw Error('超出选区，请给入口 '+part.key+' 的楼梯及落脚点预留空间')
      for(const zone of p.zones)if(touches(clear,zone))
        throw Error('入口 '+part.key+' 与保护区「'+cleanName(zone.name)+'」冲突 ('+
          [Math.max(clear.minX,zone.minX),Math.max(clear.minY,zone.minY),Math.max(clear.minZ,zone.minZ)].join(', ')+')')
    }
  }
  if(b.minX< -EDGE||b.minZ< -EDGE||b.maxX>EDGE||b.maxZ>EDGE||b.minY< -2048||b.maxY>2047)throw Error('超出世界边界')
  if(area&&(b.minX<area.minX||b.maxX>area.maxX||b.minY<area.minY||b.maxY>area.maxY||b.minZ<area.minZ||b.maxZ>area.maxZ))
    throw Error('超出选区，请检查路缘、净空、地基和屋顶')
  for(const zone of p.zones){
    if(!touches(b,zone))continue
    const conflict=():never=>{throw Error('与保护区「'+cleanName(zone.name)+'」冲突')}
    if(o.kind==='terrain'||(o.kind==='building'&&o.rotation%90===0&&!o.entranceDesign))conflict()
    else generate([o],conflict,zone)
  }
}
