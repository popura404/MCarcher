'use strict'
const path=require('node:path')
const {buildSync}=require('esbuild')

// The desktop pack manager is also loaded by the headless integration tests.
buildSync({
 absWorkingDir:path.resolve(__dirname,'..'),entryPoints:['src/skills.ts'],bundle:true,
 platform:'node',format:'cjs',target:'node22',define:{MCARCHER_RENDERER:'true'},
 outfile:'dist/pack-parser.cjs',logLevel:'warning'
})
