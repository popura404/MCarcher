import {build} from 'esbuild'
import {compileFunction} from 'node:vm'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createProtocol} from '../../mcp/protocol.cjs'
import {planningContext} from './planning.mjs'
import {bundle} from '../bundle.mjs'

const root=fileURLToPath(new URL('../..',import.meta.url))
const require=createRequire(import.meta.url)
let design

/** Use the same JSON-RPC validation and text/structured results as both
 * transports. Keep the process boundary out so no installed build is needed. */
export const wire=value=>JSON.parse(JSON.stringify(value))
export async function districtClient(tools,dispatch){
 const protocol=createProtocol({tools,call:dispatch})
 let id=0
 async function rpc(method,params={}){
  const message=wire({jsonrpc:'2.0',id:++id,method,params})
  const answer=await protocol.handle(message)
  if(answer.error)throw Error(answer.error.message)
  if(answer.id!==message.id)throw Error('Wrong response id')
  return wire(answer.result)
 }
 await rpc('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'MCarcher acceptance',version:'1'}})
 protocol.handle({jsonrpc:'2.0',method:'notifications/initialized'})
 return {
  async call(name,args={}){
   const result=await rpc('tools/call',{name,arguments:args})
   const text=result.content[0].text
   if(result.isError)throw Error(text)
   if(text!==JSON.stringify(result.structuredContent))throw Error('MCP text and structured responses differ')
   return result.structuredContent
  },
  close:()=>protocol.close()
 }
}

/** Bundle the production desktop agent, including the real ticket queue,
 * revision checks, local resolver and approval callback. Replace just the
 * renderer imports, with no global window, browser or test-only IPC paths. */
async function desktopSource(){
 const panels=new Set(['./api','./ui','./skill-ui','./proposal-ui','./terrain-ui/panel',
  './transport-ui/panel','./planning/client','./planning/panel','./proposal-preview','./agent-check'])
 const {outputFiles}=await build({
  entryPoints:[join(root,'src','agent.ts')],platform:'node',target:'node22',bundle:true,
  format:'cjs',write:false,loader:{'.md':'text'},
  plugins:[{name:'test-renderer',setup(builder){
   builder.onResolve({filter:/^\.\//},args=>{
    if(args.importer===join(root,'src','agent.ts')&&panels.has(args.path))
     return {path:'render',namespace:'test-renderer'}
   })
   builder.onLoad({filter:/.*/,namespace:'test-renderer'},()=>({contents:'module.exports = __testRenderer'}))
  }}]
 })
 return compileFunction(outputFiles[0].text,['exports','module','require','window','__testRenderer'])
}

export async function districtEditor(site,view){
 const state={p:structuredClone(site.project),selected:'',version:1,area:{...site.area},busy:false}
 const vp={...planningContext(site,state.p),view,original:false,at:()=>state.p.ground}
 const session='city-acceptance-local',elements=new Map(),submitted=[]
 let receive,cancel,panel,seq=0
 const window={studio:{listenAgent(handler,abort){receive=handler;cancel=abort}}}
 const modal={open:false}
 function element(id){
  if(!elements.has(id))elements.set(id,{
   isConnected:true,value:'command',checked:false,classList:{toggle(){}},
   querySelector:key=>element(id+' '+key)
  })
  return elements.get(id)
 }
 const ui={
  $:element,get:element,modal,escapeHtml:String,fail(e){throw e},
  async checkDesign(...args){
   design??=bundle("export {trial} from './src/agent-plan'")
   return design.trial(...args)
  },
  check:()=>'',btn:()=>'',icon:()=>'',select:()=>'<select ></select>',toast(){},
  dialog(){modal.open=true},sharingCounts:()=>({presets:0,personal:0}),
  resetSharedSkills(){},resetDesignCheck(){},isPreviewing:()=>false,
  async invoke(name){
   if(name==='agentInfo')return {command:'',config:'',json:''}
   if(name==='agentStart')return {session,images:false}
   throw Error('Unexpected renderer call '+name)
  },
  showPlanning(view,area,center,live,confirm,ticket){
   if(view!==vp||area!==state.area||ticket.type!=='district')throw Error('Unexpected review target')
   panel={live,confirm,spec:structuredClone(ticket.spec),center}
  }
 }
 const module={exports:{}}
 const load=await desktopSource()
 load(module.exports,module,require,window,ui)
 const agent=module.exports.mapAgent(vp,()=>state,(next,focus,label)=>{
  submitted.push({focus,label})
  state.version++
  state.p=next
  Object.assign(vp,planningContext(site,state.p))
 })
 const click=key=>element('agentPanel').onclick({target:{closest:()=>({dataset:{bridge:key}})}})
 await agent.open()
 await click('start')
 return {
  submitted,state,vp,
  async dispatch(name,args,signal){
   const id=++seq
   const abort=()=>cancel(id)
   signal.addEventListener('abort',abort,{once:true})
   try{return await receive({id,session,name,args})}
   finally{signal.removeEventListener('abort',abort)}
  },
  decline:proposalId=>click('decline-'+proposalId),
  async review(proposalId){
   panel=undefined
   await click('review-'+proposalId)
   if(!panel)throw Error('No planning review opened')
   return panel
  },
  close:()=>agent.reset()
 }
}
