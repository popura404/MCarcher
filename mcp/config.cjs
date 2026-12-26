'use strict'
const path=require('node:path')

// Use the exact userData directory of the editor that generated the snippets.
function connectionSettings(program,profile){
 for(const p of [program,profile]){
  if(typeof p!=='string'||!path.isAbsolute(p)||/^[\\/]{2}|[\u0000-\u001f]/.test(p)||
     process.platform==='win32'&&(!/^[a-z]:[\\/]/i.test(p)||p.slice(2).includes(':')))throw Error('MCP 需要本机绝对路径')
 }
 const env={MAP_STUDIO_PROFILE:profile}
 const q=s=>"'"+s.replaceAll("'","''")+"'"
 const command='codex mcp add map-studio --env '+q('MAP_STUDIO_PROFILE='+profile)+' -- node '+q(program)
 const config=['[mcp_servers.map-studio]','command = "node"','args = ['+JSON.stringify(program)+']',
  '[mcp_servers.map-studio.env]','MAP_STUDIO_PROFILE = '+JSON.stringify(profile)].join('\n')
 const json=JSON.stringify({mcpServers:{'map-studio':{command:'node',args:[program],env}}},null,2)
 return {command,config,json}
}
module.exports={connectionSettings}
