import {convention,electronics} from './commerce'
import {workers,garden} from './housing'
import {mill,industrial} from './industry'
import {middle,university} from './education'
import {shaded,shopUnit} from './shaded'
import {boulevard,sidewalk,court} from './streetscape'

// Closed catalogue of original, static scenes. No code, paths, parameters
// or mutable blocks come from a skill. All expanded operations still go
// through exercise offsets and the normal planner and its budgets.
const catalogue=new Map(Object.entries({convention,electronics,workers,garden,mill,industrial,middle,university,shaded,'shop-house':shopUnit,
 'street-boulevard':boulevard,'street-sidewalk':sidewalk,'street-court':court}))
const cache=new Map<string,string>()

export function districtTemplate(key:unknown){
 if(typeof key!=='string')throw Error('未知的街区模板 district')
 const build=catalogue.get(key)
 if(!build)throw Error('未知的街区模板 district')
 let json=cache.get(key)
 if(!json){
  json=JSON.stringify({anchor:'center',operations:build().operations()})
  cache.set(key,json)
 }
 return json
}
