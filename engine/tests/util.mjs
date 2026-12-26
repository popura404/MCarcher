import assert from 'node:assert/strict'
import { generate, inBounds, objectBounds, AIR } from '../index.ts'

export const p=(x,z,y=64)=>({x,y,z})
export const key=(x,y,z)=>x+','+y+','+z
export const parse=k=>k.split(',').map(Number)
export function baked(objects,clip,unique=false){
  const map=new Map()
  generate(objects,(x,y,z,state)=>{
    const k=key(x,y,z)
    if(unique)assert.ok(!map.has(k),'duplicate '+k)
    map.set(k,state)
  },clip)
  return map
}
export const read=(map,x,y,z)=>map.get(key(x,y,z))
export function verifyClipped(os,bounds){
  const a=baked(os)
  for(const b of bounds){
    const actual=baked(os,b)
    const expected=new Map([...a].filter(([k])=>inBounds(b,...parse(k))))
    assert.equal(actual.size,expected.size,JSON.stringify(b))
    for(const [k,state] of expected)assert.equal(actual.get(k),state,'bad clip at '+k+' '+JSON.stringify(b))
  }
}
export function verifySingle(object){
  const b=objectBounds(object)
  const scene=baked([object],undefined,true)
  for(const [k,s] of scene){
    assert.ok(inBounds(b,...parse(k)),k+' outside '+JSON.stringify(b))
    assert.equal(typeof s,'string')
  }
  return scene
}
export const occupied=map=>[...map.values()].filter(n=>n!==AIR).length
