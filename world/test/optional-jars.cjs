'use strict'
const path=require('node:path')
// Read-only model and localisation inputs. Releases never include these JARs.
module.exports=function optionalJar(file){
 const key=file.startsWith('yuushya-')?'MCARCHER_YUUSHYA_JAR':'MCARCHER_DOOMSDAY_JAR'
 if(process.env[key])return path.resolve(process.env[key])
 return path.resolve(__dirname,'../../.qa/fixtures/models/mods',file)
}
