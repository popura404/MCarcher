import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {writeFile} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {temporary} from '../world/test/fixtures.cjs'
import {openWorld,biomeAt,blockAt} from '../world/index.cjs'
import {buildDistrictWorld} from '../tools/district-world.mjs'
import {unpackTerrainWorld} from '../tools/nature-example.mjs'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {fixtureBeam,axisState} from './fixtures/terrain-sources.mjs'

const {fresh,serialize,initialView,baseBiomes,previewNature,natureProject}=bundle(
 "export {fresh,serialize,initialView} from './src/model';export {baseBiomes} from './src/registry';"+
 "export {previewNature,natureProject} from './src/terrain/plan'"
)
const valley='testbiomes:highland/valley'
const extent={minX:-8,maxX:7,minZ:-8,maxZ:7,minY:-4,maxY:3}
const biome=id=>({kind:'biome',mode:'column',id,required:true})

async function layer(project,area,spec){
 const trial=await previewNature(planningContext({project}),{area,spec})
 assert.ok(trial.ready,JSON.stringify(trial.stats.problems))
 return natureProject(project,trial)
}
async function save(dir,file,project){
 const path=join(dir,file+'.mcs')
 await writeFile(path,gzipSync(serialize(project,initialView())),{flag:'wx'})
 return path
}

test('街区存档导出传递自定义群系目录，独立解包回读覆盖、隐藏、保护、混合方块及缺失目录',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 let p=fresh('独立群系验收')
 p.catalog={blocks:[fixtureBeam],names:{},biomes:[...baseBiomes,valley]}
 p=await layer(p,extent,biome(valley))
 p=await layer(p,{...extent,minX:0,maxX:3,minZ:-4,maxZ:-1,maxY:-1},biome('minecraft:river'))
 p=await layer(p,extent,biome('minecraft:forest'))
 p.objects.at(-1).hidden=true
 // Protect just one block in a quart which must now stay at its original ID.
 p.zones.push({name:'保护单元',id:'keep',minX:-7,maxX:-7,minY:-2,maxY:-2,minZ:-7,maxZ:-7})
 for(const mode of ['biomes','mixed']){
  if(mode==='mixed'){
   p=await layer(p,{minX:0,maxX:3,minZ:0,maxZ:3,minY:64,maxY:68},{kind:'heightmap',baseY:64,
    field:{x:0,z:0,width:4,depth:4,min:65,max:65,invert:false,heights:new Uint16Array(16)},
    recipe:{format:'mc-terrain-recipe-1',id:'beam',revision:1,seed:0,name:'测试地层',
     layers:[{id:'beam',role:'rock',thickness:'base',material:[{state:axisState('x'),weight:1}]}]}})
  }
  const data=await buildDistrictWorld(await save(tmp.dir,mode,p))
  const zip=join(tmp.dir,mode+'.zip'),folder=join(tmp.dir,'readback-'+mode)
  await writeFile(zip,data,{flag:'wx'})
  await unpackTerrainWorld(zip,'MCarcher-Districts',folder)
  const world=await openWorld(folder)
  try{
   let changed=0
   for(let cx=-1;cx<=0;cx++)for(let cz=-1;cz<=0;cz++){
    const c=await world.getChunk(cx,cz,true)
    assert.ok(c&&!c.partial)
    for(let x=cx*16;x<cx*16+16;x+=4)for(let z=cz*16;z<cz*16+16;z+=4)for(let y=-8;y<=4;y+=4){
     const inside=x>=-8&&x<8&&z>=-8&&z<8&&y>=-4&&y<=0
     const expected=!inside||x===-8&&z===-8&&y===-4?'minecraft:plains':
      x===0&&z===-4&&y===-4?'minecraft:river':valley
     assert.equal(biomeAt(c,x+3,y+3,z+3),expected,[x,y,z].join())
     if(expected!=='minecraft:plains')changed++
    }
    if(!cx&&!cz)assert.equal(blockAt(c,0,65,0),mode==='mixed'?axisState('x'):'minecraft:air')
   }
   assert.equal(changed,31)
  }finally{await world.close()}
 }
 const missing={...p,catalog:{...p.catalog,biomes:baseBiomes}}
 await assert.rejects(buildDistrictWorld(await save(tmp.dir,'missing',missing)),/缺少群系目录依赖 testbiomes:highland\/valley/)
})
