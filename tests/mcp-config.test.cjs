'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path')
const {connectionSettings}=require('../mcp/config.cjs')
const profile=path.resolve("John's 工作区",'工作数据')
const script=path.resolve("John's 工作区",'mcp/editor.cjs')

test('editor setup points Node at the review bridge and quotes both local paths',()=>{
 const settings=connectionSettings(script,profile)
 const server=JSON.parse(settings.json).mcpServers['map-studio']
 assert.deepEqual(server,{command:'node',args:[script],env:{MAP_STUDIO_PROFILE:profile}})
 assert.equal(settings.command,"codex mcp add map-studio --env 'MAP_STUDIO_PROFILE="+
  profile.replaceAll("'","''")+"' -- node '"+script.replaceAll("'","''")+"'")
 assert.equal(settings.config,['[mcp_servers.map-studio]','command = "node"',
  'args = ['+JSON.stringify(script)+']','[mcp_servers.map-studio.env]',
  'MAP_STUDIO_PROFILE = '+JSON.stringify(profile)].join('\n'))
})

test('editor snippets reject non-local or multiline paths',()=>{
 for(const bad of ['x','//example/share/test',profile+'\nargs = []',profile+'\0']){
  assert.throws(()=>connectionSettings(script,bad),/本机绝对路径/)
  assert.throws(()=>connectionSettings(bad,profile),/本机绝对路径/)
 }
})
