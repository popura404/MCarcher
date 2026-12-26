'use strict'
const path=require('node:path')

const reserved=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
/** @param {string} userPath */
function parts(userPath){
 const pieces=userPath.split(/[\\/]/)
 if(!userPath||userPath.length>1024||pieces.some(k=>!k||k.startsWith('.')||/[. ]$|[:*?"<>|\x00-\x1f]/.test(k)||reserved.test(k)))
  throw Error('Use a relative workspace path without dot segments, hidden names or reserved characters')
 return pieces
}

// Legacy desktop links can name a world in this workspace. Strip only
// the literal prefix, leaving all components for the normal input checks.
function workspaceLink(root,dir){
 const prefix=root+path.sep
 const local=process.platform==='win32'?dir.replaceAll('/','\\'):dir
 return local.startsWith(prefix)?local.slice(prefix.length):dir
}

// Desktop only. Match the actual folder names before walking up. Never
// search parent directories or resolve a project link from process.cwd().
function desktopLink(file,dir,projectFolder=''){
 if(path.isAbsolute(dir)&&!/^[/\\]{2}/.test(dir)&&(process.platform!=='win32'||/^[a-z]:/i.test(dir)))return path.normalize(dir)
 const moved=()=>Error('找不到原工作区，请从工程菜单重新关联存档')
 if(!file||!path.isAbsolute(file)||typeof projectFolder!=='string')throw moved()
 let base=path.dirname(file)
 if(projectFolder)for(const folder of parts(projectFolder).reverse()){
  if(path.basename(base)!==folder)throw moved()
  base=path.dirname(base)
 }
 if(base===path.parse(base).root)throw moved()
 return path.join(base,...parts(dir))
}

module.exports={parts,workspaceLink,desktopLink}
