'use strict'
const path=require('node:path')
const {buildSync}=require('esbuild')

// The desktop pack manager is also loaded by the headless integration tests.
buildSync({
 absWorkingDir:path.resolve(__dirname,'..'),bundle:true,
 stdin:{contents:"export {parseSkill} from './src/skills';export {validateRiverSegment} from './src/terrain/tool-schema'",
  resolveDir:path.resolve(__dirname,'..')},
 platform:'node',format:'cjs',target:'node22',define:{MCARCHER_RENDERER:'true'},
 outfile:'dist/pack-parser.cjs',logLevel:'warning'
})
