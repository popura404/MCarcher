import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {bundle} from '../tests/bundle.mjs'
import {flatSite,complexSite,planningContext} from '../tests/fixtures/planning.mjs'

const {planDistrict}=bundle("export {planDistrict} from './src/urban/plan'")
const round=n=>Number(n.toFixed(2))

export async function benchmark(site,options={},runs=20){
 const {area,counts,seed,connections,project}=site
 const ctx=planningContext(site)
 const params={area,counts,seed,connections,...options}
 const elapsed=[]
 let summary,canonical
 for(let n=0;n<=runs;n++){
  const start=performance.now()
  const result=await planDistrict(ctx,params)
  elapsed.push(performance.now()-start)
  assert.equal(result.ready,true,JSON.stringify(result.issues))
  assert.deepEqual(result.placed,counts)
  const shape=JSON.stringify(result.items.map(({id,...rest})=>rest))
  if(n===0){
   canonical=shape
   summary={project:project.name,objects:result.items.length,batches:result.batches.length,passed:result.access.passed,
    reads:result.evidence.length,unknownColumns:result.survey.unknown}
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
console.log(JSON.stringify({node:process.version,platform:process.platform,results},null,2))
