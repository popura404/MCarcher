import {buildingGeometry,type Building,type Template} from '../engine/index.ts'

/** World-space block edges for the editor. The engine projects cell centres,
 * while map coordinates put (0, 0) at the northwest corner of the first cell. */
export function buildingOutline(b:Building){
 const {project}=buildingGeometry(b)
 const corner=(u:number,v:number):[number,number]=>{
  const [x,z]=project(u-.5,v-.5)
  return [b.x+x+.5,b.z+z+.5]
 }
 return [corner(0,0),corner(b.width,0),corner(b.width,b.depth),corner(0,b.depth)]
}

// Angled attachments have already been projected into a sparse, unrotated
// template. Their bounding rectangles can cover most of the building.
const columns=new WeakMap<Template,Set<number>>()
export function attachmentColumns(t:Template){
 let footprint=columns.get(t)
 if(!footprint){
  footprint=new Set<number>()
  const area=t.width*t.depth
  for(let i=0;i<t.blocks.length;i+=2)footprint.add(t.blocks[i]%area)
  columns.set(t,footprint)
 }
 return footprint
}

export function drawAttachment(g:CanvasRenderingContext2D,t:Template,x:number,z:number,zoom:number){
 g.fillStyle='#b2cee2'
 for(const at of attachmentColumns(t))g.fillRect(x+at%t.width*zoom,z+Math.floor(at/t.width)*zoom,zoom,zoom)
}
