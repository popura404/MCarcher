'use strict'
const {buildSync}=require('esbuild')
const path=require('node:path')
const root=path.resolve(__dirname,'..')
// Build once on install. Never emit build progress on the stdio transport.
buildSync({
 absWorkingDir:root,entryPoints:['mcp/session.ts'],bundle:true,
 outfile:'dist/session.cjs',platform:'node',format:'cjs',target:'node22',
 define:{MCARCHER_SERVER:'true'},loader:{'.md':'text'},logLevel:'warning'
})
