'use strict'
// Shared by the private desktop channel and standalone stdio. Coordinates
// are supporting surface blocks. Never accept precomputed writes or graphs.
const obj=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false})
const int=(minimum,maximum)=>({type:'integer',minimum,maximum})
const num=(minimum,maximum)=>({type:'number',minimum,maximum})
const str=maxLength=>({type:'string',minLength:1,maxLength})
const one=(...values)=>({type:'string',enum:values})
const list=(items,maxItems,minItems=0)=>({type:'array',items,minItems,maxItems})
const xy=['x','y','z'],x=int(-29999983,29999983),y=int(-2048,2047),z=x,xyz={x,y,z}
const point=obj(xyz,xy),id=str(96),bool={type:'boolean'}
const area=require('./district-schema.cjs').parameters.area
const grades=['L1','L2','L3','L4','L5','L6','L7'],grade=one(...grades)
const direction=one('both','forward','reverse'),material=str(256),layer=int(-4096,4096)
const end=one('open','external','reserve','end','circle','tee')
const style=obj({id,revision:int(1,2147483647)},['id','revision'])
const section=list(obj({
 kind:one('lane','median','shoulder','cycle','sidewalk','green','path','shared'),width:int(1,255),material,direction
},['kind','width']),64,1)
const clearance=int(0,64),lampSpacing=int(4,1024),metres=num(0,1000000)
const spans=list(obj({from:metres,to:metres,kind:one('ground','bridge','viaduct','tunnel','ramp'),
 section,lampSpacing,material,clearance,pierSpacing:int(1,4096),keepWater:bool,maxCut:int(0,4096),maxFill:int(0,4096),
 lining:material,rail:material,light:material,foundation:material},['from','to','kind']),512)
const options=obj({
 name:str(80),material,markingMaterial:material,sidewalkMaterial:material,poleMaterial:material,plinthMaterial:material,
 lampMaterial:material,markings:bool,lamps:bool,lampSpacing,clearance,foundation:int(0,64),
 shape:one('line','arc','smooth','rounded','circle','loop','roundabout'),radius:num(1,30000000),layer,direction,
 minRadius:num(1,30000000),maxSlope:{...num(0,1),description:'Rise per horizontal block. 1:6 is 0.16666666666666666.'},
 ports:list(obj({...xyz,id,end,layer},[...xy,'id','layer']),512),
 crossings:list(obj({...xyz,id,width:int(1,64)},[...xy,'id']),512),
 turns:list(obj({at:point,to:id,allow:bool},['at','to','allow']),512),
 section,spans,vehicles:bool,pedestrians:bool,freight:bool,connector:one('ramp'),style
})
const roads=list(obj({id,grade,controls:list(point,512,2),replace:bool,reset:bool,options,
 ends:list(end,2,2),endLayers:list(layer,2,2)},['id','grade']),128)
const routes=list(obj({id,mode:one('vehicle','freight','walk'),from:point,to:point,fromRoad:id,toRoad:id,building:id,
 required:bool},['id','mode','from','to']),256)
const targets=list(obj({...xyz,kind:one('freight','home','park','village'),building:id},[...xy,'kind']),128)
const auto=obj({connections:list(point,8,2),targets,seed:int(-2147483647,2147483647),rampDirection:direction,
 keepWater:bool,prefer:one('direct','detour','bridge','tunnel'),maxSlope:num(1/256,1),
 grades:obj(Object.fromEntries(grades.map(g=>[g,obj({spacing:int(0,1024),style})])))},['connections','grades'])
const spec=obj({area,noBuild:list(area,64),keepIds:list(id,4096),roads,remove:list(id,128),auto,routes},['area'])
const inspect={area,routes,topic:one('roads','nodes','edges','issues','profile','path','controls','spans','ports','section','turns','crossings'),
 grade,layer,roadId:id,routeId:id,offset:int(0,10000000),limit:int(1,128)}
module.exports={spec,inspect}
