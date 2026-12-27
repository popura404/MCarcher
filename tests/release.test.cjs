'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')

test('desktop, server and both npm lockfiles publish one release version',()=>{
 const version=require('../package.json').version
 assert.match(version,/^\d+\.\d+\.\d+$/)
 for(const folder of ['..','../desktop']){
  const info=require(folder+'/package.json'),lock=require(folder+'/package-lock.json')
  assert.equal(info.version,version)
  assert.equal(lock.version,version)
  assert.equal(lock.packages[''].version,version)
  assert.equal(lock.packages[''].name,info.name)
 }
})
