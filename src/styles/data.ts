import {FACADES,FINISHES} from '../../engine/model.ts'
import {canonicalState,isAir} from '../../engine/states.ts'
import type {BuildingPalette,RoadPalette,StyleDraft,StyleKind,StylePreset,StyleRef} from './types'

export const STYLE_LIMIT=256
export const exampleIds=['industrial-90s','residential-00s'] as const
const kinds:StyleKind[]=['warehouse','residential','shop','road']
export const buildingKeys=['wall','glass','roof','trim','floor','partition'] as const
export const roadKeys=['material','sidewalkMaterial','markingMaterial','lampMaterial','poleMaterial','plinthMaterial'] as const
const draftKeys=['name','appliesTo','building','road']

function fields(value:unknown,allowed:readonly string[],label:string){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error(label+'必须为对象')
 const bad=Object.keys(value).find(k=>!allowed.includes(k))
 if(bad!==undefined)throw Error(label+'不支持字段 '+bad.slice(0,64))
 return value as Record<string,unknown>
}

export function styleName(raw:unknown){
 if(typeof raw!=='string'||!raw.trim()||raw.trim().length>80||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(raw))
  throw Error('风格名称须为 1 至 80 个可显示字符')
 return raw.trim()
}

export function checkStyleRef(ref:StyleRef){
 if(!ref||typeof ref.id!=='string'||!/^[-.\w]{1,128}$/.test(ref.id))throw Error('风格编号无效')
 if(!Number.isSafeInteger(ref.revision)||ref.revision<1)throw Error('风格修订号须为正整数')
}

// Validate structure without consulting the current catalogue. A preset may
// outlive its source server or mod pack and must remain editable offline.
function material(raw:unknown){
 if(typeof raw!=='string'||raw.length>256||/\[\s*\]$/.test(raw.trim()))throw Error('风格材质须为有效的方块状态，最多 256 个字符')
 const state=canonicalState(raw)
 if(state.length>256||isAir(state.split('[')[0]))throw Error('风格材质请使用有效的非空气方块')
 return state
}

function buildingPalette(value:unknown):BuildingPalette{
 const input=fields(value,[...buildingKeys,'facade','finish'],'建筑风格')
 const out:BuildingPalette={}
 for(const key of buildingKeys)if(input[key]!==undefined)out[key]=material(input[key])
 if(input.facade!==undefined){
  const facade=FACADES.find(v=>v===input.facade)
  if(!facade)throw Error('风格的立面形式无效')
  out.facade=facade
 }
 if(input.finish!==undefined){
  const finish=FINISHES.find(v=>v===input.finish)
  if(!finish)throw Error('风格的室内配色无效')
  out.finish=finish
 }
 return out
}

function roadPalette(value:unknown):RoadPalette{
 const input=fields(value,roadKeys,'道路风格')
 const out:RoadPalette={}
 for(const key of roadKeys)if(input[key]!==undefined)out[key]=material(input[key])
 return out
}

export function readStyleDraft(value:unknown):StyleDraft{
 const raw=fields(value,draftKeys,'风格预设')
 const name=styleName(raw.name),appliesTo:StyleKind[]=[]
 if(!Array.isArray(raw.appliesTo)||!raw.appliesTo.length||raw.appliesTo.length>kinds.length)
  throw Error('请为风格选择适用类型')
 for(const item of raw.appliesTo){
  const kind=kinds.find(k=>k===item)
  if(!kind||appliesTo.includes(kind))throw Error('风格适用类型无效或重复')
  appliesTo.push(kind)
 }
 const draft:StyleDraft={name,appliesTo}
 if(raw.building!==undefined){
  const palette=buildingPalette(raw.building)
  if(Object.keys(palette).length)draft.building=palette
 }
 if(raw.road!==undefined){
  const palette=roadPalette(raw.road)
  if(Object.keys(palette).length)draft.road=palette
 }
 if(appliesTo.some(k=>k!=='road')&&!draft.building)throw Error('请至少设置一项建筑风格参数')
 if(appliesTo.includes('road')&&!draft.road)throw Error('请至少设置一项道路风格参数')
 return draft
}

export function readStylePresets(raw:unknown):StylePreset[]{
 if(!Array.isArray(raw)||raw.length>STYLE_LIMIT)throw Error('工程风格预设必须为列表，最多 '+STYLE_LIMIT+' 项')
 const ids=new Set<string>(exampleIds),styles:StylePreset[]=[]
 for(const item of raw){
  const {id,revision,...draft}=fields(item,[...draftKeys,'id','revision'],'工程风格')
  if(typeof id!=='string'||typeof revision!=='number')throw Error('工程风格缺少有效编号或修订号')
  checkStyleRef({id,revision})
  if(ids.has(id))throw Error('风格编号重复或与内置风格冲突')
  ids.add(id)
  styles.push({id,revision,...readStyleDraft(draft)})
 }
 return styles
}
