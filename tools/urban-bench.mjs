import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {bundle} from '../tests/bundle.mjs'
import {flatSite,complexSite,riverSite,scaleSite,planningContext} from '../tests/fixtures/planning.mjs'
import {instruction} from './river-example.mjs'

const {planDistrict,replanDistrict,interpretDistrict}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {interpretDistrict} from './src/urban/intent'
`)
const round=n=>Number(n.toFixed(2))

export async function benchmark(site,options={},runs=20,revision=false){
 const {area,counts,seed,connections,project}=site
 const ctx=planningContext(site)
 const params={area,counts,seed,connections,...options}
 const initial=revision?await planDistrict(ctx,params):undefined
 const edit=initial?{...interpretDistrict(project,'只把东侧住宅改得更疏',undefined,initial).edit,
  lockLotIds:initial.lots.filter(l=>l.use==='warehouse').map(l=>l.id)}:undefined
 const elapsed=[]
 let summary,canonical
 for(let n=0;n<=runs;n++){
  const start=performance.now()
  const result=initial?await replanDistrict(ctx,initial,edit):await planDistrict(ctx,params)
  elapsed.push(performance.now()-start)
  assert.equal(result.ready,true,JSON.stringify(result.issues))
  assert.deepEqual(result.placed,revision?{...counts,residential:7}:counts)
  if(initial)assert.equal(result.diff.retained.length,41)
  const shape=JSON.stringify(result.items.map(({id,...rest})=>rest))
  if(n===0){
   canonical=shape
   summary={project:project.name,mode:revision?'revise':'plan',objects:result.items.length,batches:result.batches.length,
    passed:result.access.passed,reads:result.evidence.length,unknownColumns:result.survey.unknown,
    writes:result.construction.writes,alternatives:result.alternatives?.length??1}
  }else assert.equal(shape,canonical,'固定种子结果不一致')
 }
 const cold=elapsed.shift()
 elapsed.sort((a,b)=>a-b)
 const pick=p=>round(elapsed[Math.ceil(p*runs)-1])
 return {...summary,runs,firstMs:round(cold),medianMs:round((elapsed[Math.floor((runs-1)/2)]+elapsed[Math.floor(runs/2)])/2),
  p95Ms:pick(.95),maxMs:pick(1),peakRssMiB:round(process.resourceUsage().maxRSS/1024)}
}

const results=[]
for(const site of [flatSite(),complexSite()])results.push(await benchmark(site))
const river=riverSite(),understood=interpretDistrict(river.project,instruction,{area:river.area})
assert.deepEqual(understood.questions,[])
results.push(await benchmark(river,understood.spec))
results.push(await benchmark(river,understood.spec,20,true))
results.push(await benchmark(scaleSite()))
console.log(JSON.stringify({node:process.version,platform:process.platform,results},null,2))
