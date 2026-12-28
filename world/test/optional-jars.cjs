'use strict'
const path=require('node:path')
// Read-only model and localisation inputs. Releases never include these JARs.
module.exports=[
 {key:'MCARCHER_YUUSHYA_JAR',file:'yuushya-1.20.1-forge-2.3.0.jar',total:5773,original:1331,source:'zh_cn'},
 {key:'MCARCHER_DOOMSDAY_JAR',file:'doomsday_decoration-1.1.3-forge-1.20.1.jar',total:1143,original:1143,source:'en_us'}
].map(item=>({...item,jar:process.env[item.key]?path.resolve(process.env[item.key]):undefined}))
