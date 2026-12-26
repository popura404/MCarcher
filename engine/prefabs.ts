import type { Bounds,Template,ReadBlock,Emit,Prefab } from './model.ts'
import { point, quarter, TEMPLATE_LIMIT } from './model.ts'
import { canonicalState, transformState, isAir, transformXZ, inverseXZ } from './states.ts'

/** Limit applies to a single imported asset, never to world coordinates. */
export function templateVolume(w:number,h:number,d:number):number{
  if(![w,h,d].every(n=>Number.isInteger(n)&&n>0&&n<=65535))
    throw new Error('建筑尺寸无效，单边应为 1 到 65535 格')
  const size=w*h*d
  if(size>TEMPLATE_LIMIT)throw new Error('单个投影超过 '+TEMPLATE_LIMIT.toLocaleString('en-US')+' 格，请分区导入')
  return size
}
export function validateTemplate(template:Template):void {
  if(!template||typeof template.name!=='string'||!Array.isArray(template.warnings)||
    !template.warnings.every(s=>typeof s==='string'))throw new Error('投影缺少名称或兼容性记录')
  const volume=templateVolume(template.width,template.height,template.depth)
  if(!Array.isArray(template.blocks)||template.blocks.length%2||template.blocks.length/2>volume)
    throw new Error('投影方块记录无效')
  if(!Array.isArray(template.palette)||template.palette.length>65536)
    throw new Error('投影调色板无效')
  template.palette.forEach(canonicalState)
  let last=-1
  for(let i=0;i<template.blocks.length;i+=2){
    const index=template.blocks[i],id=template.blocks[i+1]
    if(!Number.isInteger(index)||index<=last||index>=volume||!Number.isInteger(id)||id<0||id>=template.palette.length)
      throw new Error('投影坐标重复、未排序或调色板索引越界')
    last=index
  }
}
export function captureTemplate(name:string,b:Bounds,read:ReadBlock):Template{
  const width=b.maxX-b.minX+1,height=b.maxY-b.minY+1,depth=b.maxZ-b.minZ+1
  templateVolume(width,height,depth)
  if(![b.minX,b.minY,b.minZ].every(Number.isSafeInteger))throw new Error('投影边界必须是整数方块坐标')
  const palette:string[]=[], blocks:number[]=[], keys=new Map<string,number>(), warnings:string[]=[]
  let index=0,missing=0
  for(let y=b.minY;y<=b.maxY;y++)for(let z=b.minZ;z<=b.maxZ;z++)for(let x=b.minX;x<=b.maxX;x++,index++){
    const state=read(x,y,z)
    if(state===undefined){missing++;continue}
    let id=keys.get(state)
    if(id===undefined){
      if(palette.length>=65536)throw new Error('投影中的不同方块状态超过 65536 种')
      id=palette.length;keys.set(state,id);palette.push(canonicalState(state))
    }
    blocks.push(index,id)
  }
  if(missing)warnings.push('有 '+missing+' 格未读取，保留为不施工区域')
  if(palette.some(n=>/(_sign|_banner|_bed|_head|_skull|_shulker_box|:chest|:barrel|furnace|:hopper|:beacon|:spawner|_command_block)(\[|$)/.test(n)||!n.startsWith('minecraft:')))
    warnings.push('选区投影仅保存方块状态，容器、文本和模组方块实体数据需在游戏内复核')
  return {name,width,height,depth,palette,blocks,warnings}
}

/** Skip entire ranges of sparse template rows when regenerating a small clip. */
function lowerBound(blocks:number[],key:number,first:number):number {
  let lo=first/2,hi=blocks.length/2
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2)
    if(blocks[mid*2]<key)lo=mid+1
    else hi=mid
  }
  return lo*2
}

interface Orientation {
  code:number
  input:(string|undefined)[]
  output:(string|undefined)[]
}
// The palette is shared by every clip of the same asset. Transform only the
// states actually referenced by visible cells, and recheck edited entries.
const orientations=new WeakMap<string[],Orientation[]>()
function rotationCache(palette:string[],turn:number,mirror:boolean):Orientation{
  const code=turn+(mirror?4:0)
  const existing=orientations.get(palette)??[]
  const hit=existing.find(v=>v.code===code)
  if(hit)return hit
  if(existing.length===3)existing.shift()
  const entry={code,input:[],output:[]}
  existing.push(entry)
  orientations.set(palette,existing)
  return entry
}

export function generatePrefab(o:Prefab,emit:Emit,b:Bounds){
  const t=o.template, w=t.width,d=t.depth,turn=quarter(o.rotation)
  templateVolume(w,t.height,d)
  if(t.blocks.length%2||t.blocks.length>2*w*d*t.height)throw new Error('投影方块记录无效')
  const p=point(o)
  const [x1,z1]=inverseXZ(b.minX-p.x,b.minZ-p.z,w,d,turn,o.mirror)
  const [x2,z2]=inverseXZ(b.maxX-p.x,b.maxZ-p.z,w,d,turn,o.mirror)
  const x0=Math.min(x1,x2),x3=Math.max(x1,x2),z0=Math.min(z1,z2),z3=Math.max(z1,z2)
  const cache=rotationCache(t.palette,turn,o.mirror)
  const blocks=t.blocks
  let next=0
  for(let y=b.minY-p.y;y<=b.maxY-p.y;y++){
    for(let z=z0;z<=z3;z++){
      if(next>=blocks.length)return
      const row=(y*d+z)*w
      const min=row+x0,max=row+x3
      if(blocks[next]<min) next=lowerBound(blocks,min,next)
      while(next<blocks.length&&blocks[next]<=max){
        const x=blocks[next]-row,id=blocks[next+1];next+=2
        const input=t.palette[id]
        if(!input||!Number.isInteger(x)||x<x0)throw new Error('投影数据缺失或无效')
        let state=cache.output[id]
        if(!state||input!==cache.input[id]){
          state=transformState(input,turn*90,o.mirror)
          cache.input[id]=input;cache.output[id]=state
        }
        if(state==='minecraft:structure_void'||(!o.includeAir&&isAir(state)))continue
        const [wx,wz]=transformXZ(x,z,w,d,turn,o.mirror)
        emit(p.x+wx,p.y+y,p.z+wz,state)
      }
    }
  }
}
