'use strict'
// Summarise only a complete verification in a dedicated run directory.
// Nothing from the unfiltered logs (world paths, chat text, etc.) is copied.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..')
const version=require('../package.json').version
const dir=path.resolve(process.argv[2])
assert.equal(path.dirname(dir),path.join(root,'.qa'))
assert(path.basename(dir).startsWith('v'+version+'-')&&path.basename(dir).endsWith('-all'))
const read=name=>fs.readFileSync(path.join(dir,name),'utf8').replace(/^\uFEFF/,'')
const commands=JSON.parse(read('results.json'))
const mandatory=['check','build','test','smoke','desktop-check','desktop-build','desktop-test','forge-build',
 'forge-town','forge-terrain','forge-linked-bundle','forge-mcp','qa-quick-start','qa-flat','qa-selection',
 'qa-districts','qa-city-world','qa-mcp','qa-patch-review','qa-planning','qa-styles','qa-ai-planning','qa-terrain','qa-biomes','qa-bundle','qa-road-network']
const report={version,core:[],desktop:[],scenes:[],forge:[],tests:{},environment:{node:process.version,platform:process.platform,arch:process.arch}}
for(const name of mandatory)assert(commands.some(c=>c.name===name),'Missing '+name)
for(const c of commands){
 assert.equal(c.exit,0,c.name)
 assert(c.milliseconds>0)
 const key=c.name.startsWith('qa-')?'scenes':c.name.startsWith('desktop-')?'desktop':c.name.startsWith('forge-')?'forge':'core'
 report[key].push(c)
 const log=read(c.name+'.log')
 if(['test','smoke','desktop-test'].includes(c.name)){
  const counts={}
  for(const category of ['tests','pass','fail','cancelled','skipped','todo']){
   const line=log.match(new RegExp('(?:ℹ|#) '+category+' (\\d+)'))
   assert(line,'Missing '+category+' in '+c.name)
   counts[category]=Number(line[1])
  }
  for(const n of ['fail','cancelled','todo'])assert.equal(counts[n],0)
  assert(counts.pass>0&&counts.pass+counts.skipped===counts.tests)
  report.tests[c.name]=counts
 }
 if(key==='forge')assert(log.includes('BUILD SUCCESSFUL'),c.name)
}
report.distinctPassed=report.tests.test.pass+report.tests['desktop-test'].pass
report.smokeIncludedInMain=true
const target=path.join(root,'docs','verification','v'+version+'.json')
fs.writeFileSync(target,JSON.stringify(report,null,2)+'\n')
console.log(version,commands.length,'commands;',report.distinctPassed,'tests plus desktop scenarios and Forge')

// Archive only checked fields from the current game fixtures. A portable
// installation path, player profile or source-world path never belongs here.
function phases(name,expected){
 const line=read(name+'.log').split(/\r?\n/).find(l=>l.startsWith('Forge export report '))
 assert(line,'Missing fixture proof for '+name)
 const file=path.resolve(line.slice('Forge export report '.length).trim())
 const inside=path.relative(path.join(root,'forge','build','verification'),file)
 assert(/^terrain-[A-Za-z0-9_-]+[\\/]verified\.json$/.test(inside),inside)
 const proof=JSON.parse(fs.readFileSync(file,'utf8'))
 assert.equal(proof.sourceUnchanged,true)
 assert.deepEqual(proof.phases.map(r=>r.game.phase),expected)
 for(const {game,postSave} of proof.phases){
  assert.equal(game.mismatches,0)
  assert.equal(postSave.unexpected,0)
 }
 return proof
}
const town=read('forge-town.log').split(/\r?\n/).map(l=>l.match(/All \d+ required tests passed :\)|^Verified .+/)?.[0]).filter(Boolean)
assert(town.some(s=>s.includes('required tests passed')))
const mcp=JSON.parse(fs.readFileSync(path.join(root,'forge/build/verification/mcp/report.json'),'utf8'))
assert(mcp.checked>0&&mcp.rollbackRows===mcp.checked&&read('forge-mcp.log').includes(mcp.sha256))
const game={minecraft:'1.20.1',forge:'47.4.0',mod:'0.2.0',town,mcp,
 terrain:phases('forge-terrain',['interrupt','apply','undo']),
 linkedBundle:phases('forge-linked-bundle',['bundleApply','bundleUndo'])}
fs.writeFileSync(path.join(root,'docs/verification/v'+version.split('.').slice(0,2).join('.')+'-forge.json'),JSON.stringify(game,null,2)+'\n')
