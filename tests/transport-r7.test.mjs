import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {junctionReport} from '../tools/junctions-example.mjs'

const record=JSON.parse(await readFile(new URL('../docs/verification/v0.8-junctions.json',import.meta.url),'utf8'))

test('R3、R4、R6、R7 · 复跑已发布路口和分层路线，核实原始 PNG、地层、改级、删路、真实撤销及独立世界读回',async t=>{
 const {R3,R4,R6,R7}=await junctionReport()
 assert.equal(R3.matrix.length,49)
 assert.equal(new Set(R3.matrix.map(r=>r.from+':'+r.to)).size,49)
 assert.ok(R3.matrix.every(r=>r.ordinaryVehicle===(r.rule==='junction')))
 assert.equal(R3.matrix.filter(r=>r.rule==='ramp'&&r.reverse).length,0)
 assert.deepEqual(R3.junctions.map(j=>j.reachable),[6,12,6,12,20,12])
 assert.deepEqual(R3.terminals.map(r=>[r.type,r.clear,r.restricted]),[
  ['circle',true,false],['tee',true,false],['end',true,true]
 ])
 assert.equal(R4.blocked.code,'CLEARANCE')
 assert.equal(R4.blocked.point.y,R4.crossing.y+2)
 assert.equal(R4.removed.code,'NO_CROSSING')
 assert.equal(R6.short.shortfall,1)
 assert.deepEqual(R6.off,[true,true,false,false])
 assert.deepEqual(R6.on,[true,true,true,false])
 assert.equal(R7.terrain.layers,11)
 assert.equal(R7.terrain.columns,64*48*6)
 assert.equal(R7.terrain.wetColumns,576*6)
 assert.ok(R7.network.cut>0&&R7.network.fill>0)
 assert.equal(R7.network.checkedEntrances,2)
 assert.deepEqual(R7.network.routes.map(r=>r.mode),['freight','walk'])
 assert.equal(R7.unsupported.structure.code,'ROAD_SUPPORT')
 assert.equal(R7.unsupported.route.code,'UNKNOWN_SUPPORT')
 assert.equal(R7.unsupported.route.point.y,65)
 assert.deepEqual(R7.regrade.entrances.slice().sort(),['home','warehouse'])
 assert.deepEqual(R7.removal.entrances,['home'])
 assert.equal(R7.history.unchanged,'warehouse')
 assert.equal(R7.history.graphDifferences+R7.history.projectDifferences+R7.history.routeDifferences,0)
 assert.equal(R7.world.copiesChecked,2)
 assert.equal(R7.world.cells,128*144*36)
 assert.equal(R7.world.quarts,R7.world.cells/64)
 assert.equal(R7.world.blockDifferences+R7.world.biomeDifferences,0)
 assert.deepEqual({R3,R4,R6,R7},{R3:record.R3,R4:record.R4,R6:record.R6,R7:record.R7})
 t.diagnostic(R3.matrix.length+' 种有向接入，'+R7.world.chunks+' 区块 × '+R7.world.copiesChecked+
  ' 份独立世界，每份 '+R7.world.cells+' 方块、'+R7.world.quarts+' 群系采样，零差异')
})
