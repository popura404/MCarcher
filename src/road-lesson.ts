import {bounds,design,touches,type Item,type Road,type Bounds} from './model'
import {isAir} from '../engine/states.ts'
import {roadLesson,type RoadLesson} from '../world/adapters.cjs'

type Step = {pass:boolean,title:string,detail:string}
type Segment = {road:Road,left:number,right:number,y:number,z:number}
const id=(s:string)=>s.split('[',1)[0]
function property(state:string,key:string){
  const at=state.indexOf('[')
  if(at<0)return
  const prefix=key+'='
  return state.slice(at+1,-1).split(',').find(p=>p.startsWith(prefix))?.slice(prefix.length)
}
const stop=(detail:string):Step[]=>[{pass:false,title:'草稿校验 · 确定路段',detail}]
const tooMuch='草稿对象或路点过多，请缩小校验范围。'
const maxSpan=192

// Find an uninterrupted level run. Intermediate nodes on the same line and
// reversed drawing order do not change which half of the road faces north.
function target(items:Item[],selected:string,{asphalt,stripe,arrow,fence}:RoadLesson):Segment|string {
  if(items.length>8192)return tooMuch
  const active=items.find(o=>o.id===selected&&o.kind==='road')
  if(active?.hidden)return '选中的道路已隐藏，请先显示这条路。'
  const hints:Bounds[]=[]
  let points=0
  for(const o of items){
    if(o.hidden)continue
    if(o.kind==='road'&&(points+=o.points.length)>16384)return tooMuch
    // Nearby lesson props help distinguish a practice street from other
    // roads. Their names and palette alone never award a passing step.
    if(o.kind==='prefab'&&hints.length<32&&o.template.palette.slice(0,16)
      .some(s=>[stripe,arrow,fence].includes(id(s))))hints.push(bounds(o))
  }
  let roadFound=false,sloped=false,best:Segment|undefined,score=-1
  for(const road of items){
    if(road.hidden||road.kind!=='road'||(active&&road!==active))continue
    roadFound=true
    const p=road.points
    for(let i=1;i<p.length;i++){
      const a=p[i-1],b=p[i]
      if(a.z!==b.z||a.x===b.x)continue
      if(a.y!==b.y){sloped=true;continue}
      const sign=Math.sign(b.x-a.x)
      while(i+1<p.length&&p[i+1].z===a.z&&p[i+1].y===a.y&&Math.sign(p[i+1].x-p[i].x)===sign)i++
      const left=Math.min(a.x,p[i].x),right=Math.max(a.x,p[i].x),span=right-left
      const near=hints.some(h=>h.minX<=right&&h.maxX>=left&&h.minY<=a.y+1&&h.maxY>=a.y&&
        h.minZ<=a.z+5&&h.maxZ>=a.z-5)
      const rank=(span>=4&&span<=maxSpan?32:0)+(near?16:0)+(id(road.material)===asphalt?8:0)
        +(road.width===7&&road.sidewalk===2?4:0)+(span===48?2:0)+Math.min(span,48)/48
      if(rank>=score){
        score=rank
        best={road,left,right,y:a.y,z:a.z}
      }
    }
  }
  if(!roadFound)return '未找到可见道路。只检查设计草稿。'
  if(!best)return sloped?'东西向路段存在高差，要求两端 Y 相同。':'只检查东西向直线段，沿 X 轴保持 Z 不变。'
  if(best.right-best.left>maxSpan)return '直线段过长，单段校验限 192 格。'
  if(best.right-best.left<4)return '路段太短，放不下过街线和箭头。建议沿 X 轴留 48 格。'
  return best
}

// Only the visible draft can contribute. Unknown air above an untouched
// draft cell does not establish that an existing save has real clearance.
function inspect(items:Item[],s:Segment,rule:RoadLesson):Step[] {
  const {asphalt,stripe,arrow,fence,center,position,surfaceLabel}=rule
  const sidewalk=(block:string)=>rule.sidewalk.includes(block)
  const facing=(state:string)=>property(state,rule.facing)
  const direction=(key:'north'|'south'|'east'|'west')=>rule.directions?.[key]??key
  const curb=rule.sidewalk.join(' 或 ')
  const {road,left,right,y,z}=s
  // One extra column at either end gives the fence connection check both neighbours.
  const clip={minX:left-1,maxX:right+1,minZ:z-6,maxZ:z+6,minY:y,maxY:y+2}
  const cells=(right-left+3)*13*3
  let work=0
  for(const o of items){
    if(o.hidden||!touches(bounds(o),clip))continue
    // Road rasterization can do substantial work before the first emit.
    work+=o.kind==='road'?o.points.length-1:1
    if(work>256||work*cells>600000)return stop(tooMuch)
  }
  const blocks=new Array<string>(cells)
  const index=(x:number,dz:number,dy:number)=>((x-clip.minX)*13+6+dz)*3+dy
  design(items,(x,h,w,state)=>{blocks[index(x,w-z,h-y)]=state},clip)
  const at=(x:number,dz:number,dy=0)=>blocks[index(x,dz,dy)]??'minecraft:air'
  let lane=true,edges=road.width===7&&road.sidewalk===2,walkway=true
  let arrows=0,rails=0,arrowError='',railError='',jointError=''
  let crossing=false,pattern=true,open=true,run=0
  for(let x=left;x<=right;x++){
    let lines=0
    for(let dz=-6;dz<=6;dz++){
      const d=Math.abs(dz),under=id(at(x,dz))
      const clear=isAir(at(x,dz,1))&&isAir(at(x,dz,2))
      if(d<=3){
        if(under===stripe&&d%2===1)lines++
        else if(under!==asphalt&&!(dz===0&&under===center))lane=false
      }else if(d<=5){
        if(!sidewalk(under))edges=false
        if(d===5&&!clear)walkway=false
      }
      for(let dy=0;dy<=2;dy++){
        const state=at(x,dz,dy),block=id(state)
        if(block===arrow){
          if(d!==2||dy!==1)arrowError='箭头应在路面上方一格，距中心线两格。'
          else if(under!==asphalt)arrowError='箭头下方缺少路面支撑，请补回 '+asphalt+' 或移开箭头。'
          else if(facing(state)!==direction(dz<0?'west':'east'))arrowError='请将北半幅箭头朝西，南半幅箭头朝东。'
          else arrows|=dz<0?1:2
        }else if(block===fence){
          if(d!==4||dy!==1)railError='护栏应放在内侧路缘上方一格，距中心线四格。'
          else if(!sidewalk(under))railError='护栏应落在路缘上。可用 '+curb+'。'
          else if(facing(state)!==direction(dz<0?'south':'north'))railError='北侧护栏应朝南，南侧护栏应朝北。'
          else{
            rails|=dz<0?1:2
            const prev=id(at(x-1,dz,1))===fence,next=id(at(x+1,dz,1))===fence
            const joint=prev&&next?'middle':!prev&&!next?'none':prev===(dz<0)?'left':'right'
            const expected=rule.joins?.[joint]??joint
            const pos=property(state,position)??rule.joins?.none??'none'
            if(pos!==expected&&!jointError)jointError=(dz<0?'北':'南')+'侧 X='+x+' 的护栏连接应设为 '+position+'='+expected+'。'
          }
        }
      }
    }
    if(lines){
      crossing=true
      run++
      if(lines!==4)pattern=false
      for(let k=-5;k<=5;k++){
        const floor=id(at(x,k)),d=Math.abs(k)
        if(d<=3&&d%2===0&&floor!==asphalt&&!(d===0&&floor===center))pattern=false
        if((d>=4&&!sidewalk(floor))||!isAir(at(x,k,1))||!isAir(at(x,k,2)))open=false
      }
    }else if(run){
      if(run!==3)pattern=false
      run=0
    }
  }
  if(run&&run!==3)pattern=false
  return [
    {pass:lane,title:'草稿 · '+(surfaceLabel??'')+'车道',detail:lane?'路面 Y='+y+'，中心 Z='+z+'，检查 X='+left+' 至 '+right+'。':
      '车道用 '+asphalt+' 铺满，中心可用 '+center+' 标线。'},
    {pass:edges&&walkway,title:'横截面与路缘',detail:!edges?'车道宽 7 格，两侧各铺 2 格路缘。可用 '+curb+'。':
      walkway?'全宽 11 格，两侧都保留外侧通行带。':'清理人行道最外侧一格，留出两格净空。'},
    {pass:arrows===3&&!arrowError,title:'两支导向箭头',detail:arrowError||(arrows===3?'两侧箭头方向正确，下方都有路面支撑。':
      '在 Y='+(y+1)+' 放箭头，Z='+(z-2)+' 朝西，Z='+(z+2)+' 朝东。')},
    {pass:crossing&&pattern&&open,title:'人行横道与开口',detail:!crossing||!pattern?
      '在路面层用 '+stripe+' 铺 4 道横纹，每道沿 X 连续 3 格，沿 Z 隔一格。':
      open?'过街线连接两侧人行道，通道上方两格畅通。':'过街口两侧要有路缘，移开挡路的护栏和上方两格内的障碍。'},
    {pass:rails===3&&!railError&&!jointError,title:'两侧道路护栏',detail:railError||jointError||(rails===3?'护栏落在内侧路缘，朝向和连接正确。':
      '在 Y='+(y+1)+' 放护栏，Z='+(z-4)+' 朝南，Z='+(z+4)+' 朝北。')}
  ]
}

/** A local exercise check only. Never reads chunks, edits items or certifies a save. */
export function checkRoadLesson(items:Item[],selected='',name?:string):Step[] {
  try{
    const rule=roadLesson(name)
    if(!rule)return stop(name?'未找到该道路练习，请核对适配包中的练习编号。':'请先安装带有道路练习的适配包。')
    const segment=target(items,selected,rule)
    return typeof segment==='string'?stop(segment):inspect(items,segment,rule)
  }catch{
    return stop('无法生成这段草稿，请检查道路节点、方块状态和重叠的投影。')
  }
}
