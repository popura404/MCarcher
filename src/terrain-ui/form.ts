import {check,field,get,icon,input,num,number,pair,select,val} from '../ui'
import {$,escapeHtml as esc,invoke} from '../api'
import {checkArea} from '../terrain/archive'
import type {Bounds,Project} from '../model'
import type {NatureRequest} from '../terrain/plan'
import type {Recipe,ExtractOptions} from '../terrain/recipe-types'
import type {HeightSource,Mask,SnapshotSource,SourceSpec} from '../terrain/source-types'
import {defaultRecipe,parseRecipe,exportRecipe} from '../terrain/recipes'
import {editRecipe} from './recipe-editor'

export const f=(id:string,name:string,n:number,min=-29999983,max=29999983)=>field(name,number('nt'+id,n,min,max))
export const row=(label:string,html:string)=>'<section class="ntFields"><h3>'+esc(label)+'</h3>'+html+'</section>'
export const button=(key:string,text:string,glyph='')=>'<button type="button" id="nt'+key+'" class="bordered">'+icon(glyph)+esc(text)+'</button>'
export function region(a:Bounds){
 return '<div class="ntRegion">'+(['X','Z','Y'] as const).map(k=>
  '<span>'+k+'</span>'+number('ntMin'+k,a['min'+k as keyof Bounds])+'<span>至</span>'+number('ntMax'+k,a['max'+k as keyof Bounds])).join('')+'</div>'
}
export function extent(){
 const a={minX:num('ntMinX'),maxX:num('ntMaxX'),minY:num('ntMinY'),maxY:num('ntMaxY'),minZ:num('ntMinZ'),maxZ:num('ntMaxZ')}
 checkArea(a)
 return a
}
export function range(a:Bounds){
 for(const key of ['minX','minY','minZ','maxX','maxY','maxZ'] as const)get('nt'+key[0].toUpperCase()+key.slice(1)).value=String(a[key])
}
type SourceImage=Mask&{name:string}
export const readImage=async():Promise<SourceImage|null>=>invoke('load',{kind:'height'})
type MaskKey='zone'|'wet'|'preserve'|'weight'
const maskNames={zone:'分区标签',wet:'湿区水域',preserve:'禁止改动',weight:'混合权重'}
export const sources={snapshot:'从存档取地形 · 三维原貌',surface:'从存档取地形 · 指定深度',heightmap:'从高度图生成',strata:'按原高程重绘地层'}
export type FormActions={
 change:()=>void
 notice:(text:string)=>void
 run:(work:()=>Promise<unknown>)=>void
 extract:(o:ExtractOptions)=>Promise<Recipe|undefined>
 sample:()=>string|undefined
}
export function sourceForm(project:Project,initial:NatureRequest|undefined,act:FormActions){
 const spec=initial?.spec
 const image=spec?.kind==='heightmap'?spec:undefined
 const origin=spec?.kind==='surface'||spec?.kind==='snapshot'?spec:undefined
 const roles=spec?.kind==='strata'?spec.roles:undefined
 let recipe=spec&&'recipe' in spec&&spec.recipe||defaultRecipe()
 let png:SourceImage|undefined
 if(image){
  const h=image.field
  png={width:h.sourceWidth??h.width,depth:h.sourceDepth??h.depth,heights:h.heights,name:'工程内嵌图'}
 }
 const masks:Partial<Record<MaskKey,Mask>>={}
 const keys=Object.keys(maskNames) as MaskKey[]
 if(spec?.kind==='heightmap'||spec?.kind==='strata')for(const k of keys)if(spec[k])masks[k]=spec[k]
 const a=extent(),h=image?.field
 const independent=initial?.independent??(!!project.world&&!initial?.replaceId)
 const html=row('目标与保真范围',
  field('提取到',select('ntTarget',independent?'copy':'same',{same:'当前工程 · 新图层',...(!initial?.replaceId?{copy:'独立工程 · 另存副本'}:{})}))+
  pair(f('OffsetX','偏移 X',origin?.offset?.x??0),f('OffsetZ','偏移 Z',origin?.offset?.z??0))+
  f('OffsetY','偏移 Y',origin?.offset?.y??0,-4095,4095)+
  field('复制群系',check('ntBiomes',origin?.copyBiomes??true))+
  '<div id="ntSurface">'+f('Depth','下挖深度',origin?.depth??8,1,4096)+
  field('保留水体',check('ntKeepWater',origin?.keepWater!==false))+
  field('保留植被',check('ntKeepTrees',origin?.keepVegetation!==false))+
  field('排除人工结构',check('ntSkipBuilt',!!origin?.excludeArtificial))+'</div>'+
  field('仅接受无损提取',check('ntLossless',origin?.lossless??true))+
  '<p>群系偏移须为 4 的倍数。容器、实体和私有 NBT 不复制。原存档以只读方式打开。</p>')
 const crop=image?.crop
 const dims=pair(f('Width','宽',h?.width??a.maxX-a.minX+1,1,1024),f('Height','深',h?.depth??a.maxZ-a.minZ+1,1,1024))
 const elevation=pair(f('Low','黑点 Y',h?.min??Math.max(a.minY,project.ground-6),-2048,2047),f('High','白点 Y',h?.max??Math.min(a.maxY,project.ground+16),-2048,2047))
 const imageFields=row('灰度 PNG · 8 或 16 位',
  button('LoadHeight','打开高度图','ImagePlus')+'<output id="ntImage"></output><canvas id="ntGray" hidden aria-label="原始灰度图，悬停查看源像素和 16 位灰度值"></canvas>'+
  pair(f('X','西北 X',h?.x??a.minX),f('Z','西北 Z',h?.z??a.minZ))+dims+
  '<div class="ntScale">'+field('格 / 像素',input('ntScale',1,'number','min="0.001" max="1024" step="any"'))+button('FitScale','按比例定位')+'</div>'+
  elevation+field('高程',select('ntRelative',image?.relative?'relative':'absolute',{absolute:'绝对 Y',relative:'相对原地面高差'}))+
  field('采样',select('ntSampling',h?.sampling??'linear',{linear:'双线性',nearest:'最近邻'}))+
  pair(field('东西翻转',check('ntFlipX',!!h?.flipX)),field('南北翻转',check('ntFlipZ',!!h?.flipZ)))+
  field('反相',check('ntInvert',!!h?.invert))+
  '<details'+(crop?' open':'')+'><summary>像素裁剪</summary>'+field('启用裁剪',check('ntCrop',!!crop))+
  pair(f('CropX','像素 X',crop?.x??0,0),f('CropZ','像素 Z',crop?.z??0,0))+
  pair(f('CropW','宽',crop?.width??png?.width??1,1),f('CropH','高',crop?.depth??png?.depth??1,1))+'</details>'+
  '<p>调整尺寸可单独缩放两轴。未指定湿区的低地保持干燥，洞穴与河道需另外提供。</p>')
 const materials=row('材料与地层',
  '<output id="ntRecipeName"></output>'+pair(button('EditRecipe','编辑配方','Layers2'),button('Extract','选区取样','MapPin'))+
  pair(button('OpenRecipe','导入 JSON','FolderOpen'),button('SaveRecipe','导出 JSON','FileOutput'))+
  '<details><summary>取样和重绘设置</summary>'+f('SampleDepth','取样深度',12,1,128)+
  field('按群系分组',check('ntSampleBiome',false))+
  ['elevation','slope','depth','distance'].map((k,i)=>field(['海拔分界','坡度分界','水深分界','距水分界'][i],
    input('ntBin'+k,'','text','placeholder="用逗号分隔"'))).join('')+
  field('提取水体',check('ntSampleWet',true))+field('提取人工结构',check('ntSampleBuilt',false))+
  field('重绘层',select('ntRole',roles?.length===1?roles[0]:'',{'':'全部层',surface:'表层',cover:'覆盖物',rock:'岩层',soil:'土层',bed:'河床',bank:'岸线',deep:'深层',water:'水体'}))+'</details>')
 const layers=row('底界与遮罩',f('Base','填充底界 Y',spec&&'baseY' in spec?spec.baseY:a.minY,-2048,2047)+
  '<div id="ntMasks"></div><div id="ntWater">'+f('Level','湿区水位 Y',image?.waterY??project.ground,-2048,2047)+'</div>'+
  '<p>分区、湿区与保护图用最近邻。混合权重可插值。黑色表示不选中。</p>')
 $('ntSourceForm').innerHTML='<div id="ntCopy">'+html+'</div><div id="ntImageFields">'+imageFields+'</div><div id="ntMats">'+materials+'</div><div id="ntLayers">'+layers+'</div>'
 function showRecipe(){
  $('ntRecipeName').textContent=recipe.name+' · 修订 '+recipe.revision+' · '+recipe.layers.length+' 层'
 }
 function showSource(kind:string){
  $('ntCopy').hidden=kind!=='snapshot'&&kind!=='surface'
  $('ntSurface').hidden=kind!=='surface'
  $('ntImageFields').hidden=kind!=='heightmap'
  $('ntLayers').hidden=kind!=='heightmap'&&kind!=='strata'
  $('ntMats').hidden=!['heightmap','strata','river','lake','coast','shore'].includes(kind)
 }
 function showImage(){
  const label=$('ntImage'),canvas=$<HTMLCanvasElement>('ntGray')
  const title=png?png.name+' · '+png.width+' × '+png.depth:'请先选择 PNG 文件'
  label.textContent=title;canvas.hidden=!png
  if(!png)return
  const {width,depth,heights}=png,k=Math.min(2,560/width,236/depth)
  const w=canvas.width=Math.max(1,Math.round(width*k)),h=canvas.height=Math.max(1,Math.round(depth*k))
  const ctx=canvas.getContext('2d')!,img=ctx.createImageData(w,h)
  for(let z=0,i=0;z<h;z++)for(let x=0;x<w;x++,i+=4){
   const q=heights[Math.floor((z+.5)*depth/h)*width+Math.floor((x+.5)*width/w)]/257
   img.data[i]=img.data[i+1]=img.data[i+2]=q;img.data[i+3]=255
  }
  ctx.putImageData(img,0,0)
  canvas.onpointermove=e=>{
   const x=Math.min(width-1,Math.floor(e.offsetX*width/canvas.clientWidth)),z=Math.min(depth-1,Math.floor(e.offsetY*depth/canvas.clientHeight))
   label.textContent='原像素 '+x+' / '+z+'　灰度 '+heights[z*width+x]+' / 65535'
  }
  canvas.onpointerleave=()=>{label.textContent=title}
 }
 function updateMasks(){
  $('ntWater').hidden=!masks.wet
  $('ntMasks').innerHTML=keys.map(k=>{
   const m=masks[k]
   return '<div class="ntMask">'+button('Load'+k,maskNames[k],m?'RefreshCw':'Plus')+
   (m?'<span>'+m.width+' × '+m.depth+'</span>'+button('Clear'+k,'移除','X'):'<span>未启用</span>')+'</div>'+
   (m?field('未知灰度',input('ntUnknown'+k,m.unknown??'','number','min="0" max="65535" placeholder="无"')):'')+
   (m&&k==='weight'?field('权重采样',select('ntMix',m.sampling??'linear',{linear:'双线性',nearest:'最近邻'})):'')
  }).join('')
  for(const k of keys){
   $('ntLoad'+k).onclick=()=>act.run(async()=>{
    const m=await readImage()
    if(!m)return
    masks[k]={width:m.width,depth:m.depth,heights:m.heights};act.change();updateMasks()
   })
   if(masks[k])$('ntClear'+k).onclick=()=>{delete masks[k];act.change();updateMasks()}
  }
 }
 function fitScale(){
  if(!png)throw Error('请先载入高度图')
  const k=get('ntScale').valueAsNumber
  if(!Number.isFinite(k)||k<=0)throw Error('请输入正的像素比例')
  const crop=get('ntCrop').checked
  const w=Math.max(1,Math.round((crop?num('ntCropW'):png.width)*k)),d=Math.max(1,Math.round((crop?num('ntCropH'):png.depth)*k))
  const x=num('ntX'),z=num('ntZ')
  const a={...extent(),minX:x,minZ:z,maxX:x+w-1,maxZ:z+d-1}
  checkArea(a)
  range(a);get('ntWidth').value=String(w);get('ntHeight').value=String(d);act.change()
 }
 $('ntLoadHeight').onclick=()=>act.run(async()=>{
  const m=await readImage()
  if(!m)return
  png=m;showImage();act.change()
  get('ntCrop').checked=false
  get('ntCropW').value=String(m.width);get('ntCropH').value=String(m.depth)
  if(!initial?.replaceId&&m.width<=1024&&m.depth<=1024&&m.width*m.depth<=393216)fitScale()
 })
 $('ntFitScale').onclick=()=>act.run(async()=>fitScale())
 const setRecipe=(r:Recipe)=>{recipe=r;showRecipe();act.change()}
 $('ntEditRecipe').onclick=()=>act.run(async()=>{
  const next=await editRecipe(project,recipe,act.sample())
  if(next)setRecipe(next)
 })
 $('ntOpenRecipe').onclick=()=>act.run(async()=>{
  const file=await invoke<{bytes:Uint8Array}|null>('load',{kind:'recipe'})
  if(!file)return
  setRecipe(parseRecipe(JSON.parse(new TextDecoder().decode(file.bytes)),project.catalog?.blocks))
 })
 $('ntSaveRecipe').onclick=()=>act.run(async()=>{
  const dst=await invoke<string|null>('export',{kind:'recipe',name:recipe.id+'.json',bytes:exportRecipe(recipe,project.catalog?.blocks)})
  if(dst)act.notice('地层配方已保存至 '+dst)
 })
 $('ntExtract').onclick=()=>act.run(async()=>{
  const bins:ExtractOptions['bins']={}
  for(const k of ['slope','depth','elevation','distance'] as const){
   const raw=val('ntBin'+k)
   if(raw)bins[k]=raw.split(/[,，\s]+/).map(Number)
  }
  const next=await act.extract({depth:num('ntSampleDepth'),seed:recipe.seed,bins,byBiome:get('ntSampleBiome').checked,
   includeArtificial:get('ntSampleBuilt').checked,includeWater:get('ntSampleWet').checked,extendLast:true})
  if(next){setRecipe(next);act.notice('已取样 '+next.layers.length+' 层，可打开编辑配方检查比例')}
 })
 showRecipe();showImage();updateMasks()
 function read(kind:string):Pick<NatureRequest,'area'|'spec'|'independent'>{
  let area=extent()
  if(kind==='snapshot'||kind==='surface'){
   const offset={x:num('ntOffsetX'),y:num('ntOffsetY'),z:num('ntOffsetZ')}
   const spec:SnapshotSource={kind,bounds:area,offset,copyBiomes:get('ntBiomes').checked,lossless:get('ntLossless').checked}
   if(kind==='surface')Object.assign(spec,{depth:num('ntDepth'),keepWater:get('ntKeepWater').checked,keepVegetation:get('ntKeepTrees').checked,excludeArtificial:get('ntSkipBuilt').checked})
   area={minX:area.minX+offset.x,minY:area.minY+offset.y,minZ:area.minZ+offset.z,maxX:area.maxX+offset.x,maxY:area.maxY+offset.y,maxZ:area.maxZ+offset.z}
   return {area,spec,independent:val('ntTarget')==='copy'}
  }
  if(kind==='extension'&&spec?.kind==='extension')return {area,spec}
  const common:Partial<Record<MaskKey,Mask>>={}
  for(const k of keys){
   const m=masks[k]
   if(!m)continue
   const unknown=val('ntUnknown'+k)?num('ntUnknown'+k):undefined
   common[k]={...m,unknown,...(k==='weight'?{sampling:val('ntMix') as 'linear'|'nearest'}:{})}
  }
  const baseY=num('ntBase')
  if(kind==='strata'){
   const role=val('ntRole') as Recipe['layers'][number]['role']
   return {area,spec:{...common,kind,recipe,baseY,...(role?{roles:[role]}:roles&&roles.length>1?{roles}:{})}}
  }
  if(!png)throw Error('请先载入高度图 PNG')
  const field:HeightSource['field']={
   x:num('ntX'),z:num('ntZ'),width:num('ntWidth'),depth:num('ntHeight'),
   sourceWidth:png.width,sourceDepth:png.depth,heights:png.heights,min:num('ntLow'),max:num('ntHigh'),
   invert:get('ntInvert').checked,flipX:get('ntFlipX').checked,flipZ:get('ntFlipZ').checked,
   sampling:val('ntSampling') as 'nearest'|'linear'
  }
  const source:HeightSource={...common,kind:'heightmap',field,recipe,baseY,relative:val('ntRelative')==='relative'}
  if(get('ntCrop').checked)source.crop={x:num('ntCropX'),z:num('ntCropZ'),width:num('ntCropW'),depth:num('ntCropH')}
  if(masks.wet)source.waterY=num('ntLevel')
  return {area,spec:source}
 }
 return {read,showSource,get recipe(){return recipe}}
}
