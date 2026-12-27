import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

// Import the actual preset manifest, with Markdown as text, entirely in memory.
const root=fileURLToPath(new URL('..',import.meta.url))
const {outputFiles}=buildSync({platform:'node',format:'esm',target:'node22',bundle:true,write:false,
 loader:{'.md':'text'},stdin:{resolveDir:root,loader:'ts',
 contents:"export * from './src/skills';export * from './src/skill-access';export * from './src/skill-presets'"}})
const {parseSkill,tagSkill,categoryLabel,modLabel,exercise,referencedSkills,skillReferences,MAX_CONTEXT,
 presets,presetNames,isPreset,sampleScene,architectureLesson,parseEnabled,labelFilter,matchesSkill,listSkills,refSize,readSkill}=
 await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))

const yu='yuushya',dd='doomsday_decoration'
const manifest={
 'facade-depth':['facade'],'china-millennium':['building'],'china-districts':['building'],
 'building-design':['building'],'facade-design':['facade'],'floor-design':['floor'],'interior-design':['interior'],
 'yuushya-facades':['facade',yu],'doomsday-interiors':['interior',dd],'corner-shop':['building'],
 'harbor-workshop':['building'],'street-layout':['road'],'yuushya-roads':['road',yu],
 'bus-stop':['street',yu,dd],'terrain-site':['terrain'],'projection-reuse':['projection']
}
const general=(body='正文',meta='')=>'---\nname: local-note\ndescription: 阅读笔记\n'+meta+'---\n'+body
const sample=JSON.stringify({anchor:'center',operations:[{type:'building.add',name:'EXERCISE_ONLY',x:3,y:0,z:-7}]})
const fence='~~~~mapstudio\n'+sample+'\n~~~~'
const byName=name=>presets.find(p=>p.name===name)

test('packaged shelf contains 16 distinct authored presets, excluding the Codex integration guide',()=>{
 assert.equal(presets.length,16)
 assert.equal(presetNames.has('map-studio'),false)
 assert.deepEqual(presetNames,new Set(Object.keys(manifest)))
 for(const doc of presets){
  const [category,...mods]=manifest[doc.name]
  assert.equal(doc.category,category,doc.name)
  assert.deepEqual(doc.mods,mods,doc.name)
  assert.equal(doc.scope,mods.length?'modded':'general')
  assert.ok(isPreset(doc))
  const practice=!['terrain-site','projection-reuse'].includes(doc.name)
  assert.equal(doc.example!==undefined,practice,doc.name)
  if(practice)assert.ok(JSON.parse(exercise(doc,{x:0,y:64,z:0})).operations.length)
  const copy=parseSkill(doc.text)
  assert.deepEqual(copy,doc)
  assert.ok(!isPreset(copy)&&!sampleScene(copy)&&!architectureLesson(copy))
 }
 assert.ok(sampleScene(byName('bus-stop'))&&architectureLesson(byName('interior-design')))
})

test('only metadata supplies tags, even with mentioned IDs, unrelated metadata or misleading names',()=>{
 const src=general('# 方块小镇\n示例 yuushya:red_bricks 和 doomsday_decoration:coffee。\n  mapstudio-mods: yuushya',
  'mapstudio-category: building\nother:\n  mapstudio-mods: yuushya\nmetadata:\n  plugin:\n    mapstudio-category: road\n')
 const unmarked=parseSkill(src)
 assert.equal(unmarked.category,'other')
 assert.equal(modLabel(unmarked),'未标注')
 assert.deepEqual(unmarked.mods,[])
 assert.equal(unmarked.scope,'unmarked')
 assert.equal(matchesSkill(unmarked,'red_bricks','','unmarked'),true)
 assert.equal(matchesSkill(unmarked,'','','modded'),false)
 assert.equal(matchesSkill(unmarked,'','','vanilla'),false)
 assert.equal(matchesSkill(unmarked,'','',yu),false)
 for(const label of ['通用','vanilla','minecraft']){
  const tagged=parseSkill(tagSkill(src,'楼层设计',label))
  assert.equal(tagged.category,'floor')
  assert.equal(tagged.scope,'general')
  assert.equal(modLabel(tagged),'通用')
  assert.ok(matchesSkill(tagged,'coffee','floor','vanilla'))
  assert.ok(!matchesSkill(tagged,'','楼层设计',dd))
 }
 const custom=parseSkill(tagSkill(general('minecraft:stone'),'文旅 · 街巷（B-2）','Station Plus，yuushya、Station Plus,北岸 & Co'))
 assert.deepEqual(custom.mods,['Station Plus',yu,'北岸 & Co'])
 assert.equal(categoryLabel(custom.category),'文旅 · 街巷（B-2）')
 assert.equal(modLabel(custom),'Station Plus + 方块小镇 + 北岸 & Co')
 assert.ok(matchesSkill(custom,'  YUUSHYA  像素小镇   文旅 ','文旅 · 街巷（B-2）','Station Plus'))
 assert.ok(!matchesSkill(custom,'文旅 西区','all','all'))
})

test('retagging preserves unrelated metadata, Markdown and exercise content across repeated exports',()=>{
 const header=['---','name: user-lesson','description: >-','  道路与建筑','  共同设计','license: local','metadata:',
  '  author: "A & B"','  mapstudio-category: road','  extra:','    mapstudio-mods: ignore',
  '  mapstudio-mods: vanilla','  revision: "01"','other: keep','---']
 const body=['# 本地课','## 保留 *注释* & <标签>','  mapstudio-mods: 不要改','---',fence,'尾注  ',''].join('\n')
 const src='\uFEFF'+(header.join('\n')+'\n'+body).replaceAll('\n','\r\n')
 const before=parseSkill(src)
 let text=src
 for(const [label,scope,mods] of [['yuushya，doomsday_decoration','modded',[yu,dd]],['通用','general',[]],['未标注','unmarked',[]]]){
  text=tagSkill(text,'外墙与屋顶',label)
  const d=parseSkill(text)
  assert.equal(d.category,'facade')
  assert.equal(d.scope,scope)
  assert.deepEqual(d.mods,mods)
  for(const field of ['name','description','title','body','guide','example'])assert.equal(d[field],before[field],field)
  assert.ok(d.text.endsWith('\n'+body))
  const kept=t=>t.split('\n---\n')[0].split('\n').filter(l=>!/^  mapstudio-(mods|category):/.test(l))
  assert.deepEqual(kept(d.text),kept(before.text))
  assert.equal(tagSkill(d.text,'facade',label),text)
  assert.deepEqual(parseSkill(d.text),d)
 }
 assert.throws(()=>tagSkill(general('正文','metadata: {author: x}\n'),'road',yu),/多行/)
})

test('label constraints reject malformed or ambiguous values without evaluating markup or object keys',()=>{
 const src=general()
 const many=Array.from({length:16},(_,i)=>'mod_'+i).join(',')
 assert.equal(parseSkill(tagSkill(src,'类'.repeat(32),many)).mods.length,16)
 for(const cat of ['类'.repeat(33),'路径/../../','<script>','a\nmetadata:','"a"','a\u202eb'])
  assert.throws(()=>tagSkill(src,cat,'vanilla'),/分类/)
 for(const mods of ['a'.repeat(65),many+',extra','vanilla,a','a、通用','未标注,b','<img>','abc\nxyz',',，、'])
  assert.throws(()=>tagSkill(src,'interior',mods),/模组/)
 const obj=parseSkill(tagSkill(src,'constructor','toString'))
 assert.equal(categoryLabel(obj.category),'constructor')
 assert.equal(modLabel(obj),'toString')
 assert.throws(()=>parseSkill(general('正文','metadata:\n  mapstudio-mods: "abc\\nxyz"\n')),/模组/)
})

test('preferences start empty and restore only exact, explicitly enabled preset names',()=>{
 const known=new Set(presetNames)
 for(const raw of [null,'','true','{}','"building-design"','["broken"','["map-studio","user-lesson"]',
  JSON.stringify(['building-design','x'.repeat(8192)])])assert.deepEqual(parseEnabled(raw,known),new Set())
 const raw=JSON.stringify(['corner-shop',yu,'building-design','corner-shop',' yuushya-roads','BUILDING-DESIGN',
  '__proto__',false,null,0,{},['bus-stop'],'user-lesson'])
 const active=parseEnabled(raw,known)
 assert.deepEqual(active,new Set(['corner-shop','building-design']))
 assert.deepEqual(parseEnabled(JSON.stringify([...active]),known),active)
 const originals=presets.filter(d=>isPreset(d)&&active.has(d.name))
 const local=parseSkill(originals[0].text)
 assert.ok(active.has(local.name)&&!isPreset(local))
 assert.deepEqual(listSkills([...originals,local],isPreset).skills.map(x=>x.builtIn),[true,true,false])
 active.clear()
 assert.deepEqual(known,presetNames)
})

test('list filters run before pagination, include either declared mod and expose summaries only',()=>{
 const list=a=>listSkills(presets,isPreset,a)
 assert.equal(list({mod:'vanilla'}).total,12)
 assert.equal(list({mod:'unmarked'}).total,0)
 assert.equal(list({mod:dd}).total,2)
 assert.equal(list({category:'外墙与屋顶',mod:yu}).skills[0].name,'yuushya-facades')
 assert.equal(list({category:'facade',mod:dd}).total,0)
 assert.equal(list({query:'末日装饰 方块小镇'}).skills[0].name,'bus-stop')
 for(const args of [{mod:yu},{mod:'modded'},{category:'building'}]){
  const all=list(args),rows=[]
  for(let offset=0;offset<all.total;offset+=2){
   const page=list({...args,offset,limit:2})
   assert.equal(page.total,all.total)
   assert.equal(page.hasMore,offset+2<all.total)
   rows.push(...page.skills)
  }
  assert.deepEqual(rows,all.skills)
  assert.deepEqual(list({...args,offset:all.total+20}),{skills:[],hasMore:false,total:all.total})
 }
 const one=parseSkill(general('## SECRET_GUIDE\n'+fence))
 const docs=Array.from({length:18},()=>one)
 assert.equal(listSkills(docs,isPreset).skills.length,16)
 for(const verbose of [true,false]){
  const page=listSkills([one],isPreset,{verbose})
  assert.equal(page.skills[0].exercise,true)
  assert.equal(page.skills[0].description,verbose?one.description:undefined)
  assert.doesNotMatch(JSON.stringify(page),/EXERCISE_ONLY|SECRET_GUIDE|"anchor"|mapstudio/)
 }
})

function pages(doc,options,limit=73){
 let offset=0,text=''
 for(;;){
  const page=readSkill(doc,{...options,offset,limit})
  assert.equal(page.offset,offset)
  assert.ok(page.markdown.length<=limit||limit===1&&Array.from(page.markdown).length===1)
  assert.doesNotMatch(page.markdown,/[\ud800-\udfff]/u)
  text+=page.markdown
  if(page.nextOffset===undefined)return text
  assert.ok(page.nextOffset>offset)
  assert.equal(page.nextOffset,offset+page.markdown.length)
  offset=page.nextOffset
 }
}

test('every preset can be read by section without exercise JSON; full and exercise are explicit paths',()=>{
 for(const d of presets){
  const ref=skillReferences([d])[0]
  assert.equal(ref.instructions,d.guide)
  assert.equal(refSize(d),ref.description.length+ref.instructions.length)
  assert.equal(pages(d,{}),d.guide)
  assert.equal(pages(d,{part:'full'}),d.body)
  const all=readSkill(d,{part:'outline'})
  assert.ok(all.total>=2)
  assert.equal(all.sections[0].title,d.title)
  const chapters=all.sections.map(({index})=>pages(d,{section:index}))
  assert.equal(chapters.map(s=>s.trim()).join('\n').replace(/\n+/g,'\n'),d.guide.replace(/\n+/g,'\n'))
  if(d.example!==undefined){
   assert.equal(pages(d,{part:'exercise'}),d.example)
   for(const s of [d.guide,...chapters,JSON.stringify(all)]){
    assert.ok(!s.includes(d.example),d.name)
    assert.doesNotMatch(s,/["']anchor["']\s*:\s*["']center|(?:~~~|\x60\x60\x60)mapstudio/i)
   }
  }else assert.throws(()=>readSkill(d,{part:'exercise'}),/没有可放置模板/)
  assert.throws(()=>readSkill(d,{section:all.total}),/没有该章节/)
  for(const part of ['full','exercise','outline'])assert.throws(()=>readSkill(d,{part,section:0}),/仅指南/)
 }
})

test('outline ignores fenced headings and preserves duplicate chapter names and literal Markdown',()=>{
 const literal=['## 第一节 & <b>','- **资料** [文本](https://example.invalid/)','~~~markdown',
  '## 代码里的标题','\x60\x60\x60','~~~','\x60\x60\x60\x60txt','## 仍然是代码','\x60\x60\x60',
  '## 短围栏未结束','\x60\x60\x60\x60'].join('\n')
 const d=parseSkill(general(['# 模板 🏘️',literal,'## 第二节','### 子节',fence,'## 第二节','余下文字'].join('\n')))
 const out=readSkill(d,{part:'outline'})
 assert.deepEqual(out.sections.map(r=>r.title),['模板 🏘️','第一节 & <b>','第二节','第二节'])
 assert.equal(readSkill(d,{section:1}).markdown,literal)
 assert.equal(readSkill(d,{section:2}).markdown,'## 第二节\n### 子节')
 assert.equal(readSkill(d,{section:3}).markdown,'## 第二节\n余下文字')
 assert.doesNotMatch(JSON.stringify(out),/EXERCISE_ONLY|子节|余下文字/)
 assert.equal(pages(d,{part:'full'},5),d.body)
})

test('long outlines and Markdown pages have exact offsets, caps and end markers',()=>{
 const d=parseSkill(general('开头\n'+Array.from({length:117},(_,i)=>'## 第 '+i+' 节\n'+'内'.repeat(110)).join('\n')))
 const outline=a=>readSkill(d,{part:'outline',...a})
 assert.equal(outline({}).sections.length,40)
 const first=outline({limit:200})
 assert.equal(first.sections.length,100)
 assert.equal(first.total,118)
 assert.ok(first.hasMore)
 const last=outline({offset:100,limit:18})
 assert.equal(last.hasMore,false)
 assert.equal(last.sections.length,18)
 assert.deepEqual(last.sections[0],{index:100,title:'第 99 节'})
 assert.deepEqual(outline({offset:119}).sections,[])
 assert.equal(readSkill(d).nextOffset,4096)
 assert.equal(readSkill(d,{limit:12345}).nextOffset,12000)
 assert.equal(pages(d,{},12000),d.guide)
 const eof=readSkill(d,{offset:d.guide.length})
 assert.equal(eof.markdown,'')
 assert.ok(!Object.hasOwn(eof,'nextOffset'))
})

test('context counts descriptions and guides exactly once, excluding metadata and large exercise blocks',()=>{
 const a=byName('yuushya-roads'),remaining=MAX_CONTEXT-refSize(a)-'阅读笔记'.length
 const make=n=>parseSkill(general('字'.repeat(n)+'\n'+fence))
 const b=make(remaining),docs=[a,b]
 assert.equal(refSize(a)+refSize(b),MAX_CONTEXT)
 assert.ok(a.text.length+b.text.length>MAX_CONTEXT)
 const ids=new Set([a.name,b.name])
 assert.deepEqual(referencedSkills(docs,ids,'$local-note $yuushya-roads'),docs)
 const refs=skillReferences(docs)
 assert.doesNotMatch(JSON.stringify(refs),/EXERCISE_ONLY|mapstudio-category/)
 assert.equal(refs.reduce((n,r)=>n+r.instructions.length+r.description.length,0),MAX_CONTEXT)
 assert.throws(()=>referencedSkills([a,make(remaining+1)],ids,''),/32,768/)
})

test('literal labels that coincide with scope selectors stay distinct in the UI and MCP',()=>{
 const named=(id,category,mod)=>parseSkill(tagSkill(general().replace('local-note',id),category,mod))
 const docs=[named('any','all','all'),named('a','road','unmarked'),named('b','modded','modded'),
  named('plain','road','vanilla'),parseSkill(general('yuushya:red_bricks'))]
 const ids=args=>listSkills(docs,isPreset,args).skills.map(s=>s.name)
 assert.deepEqual(ids({category:'all',mod:'all'}),['any','a','b','plain','local-note'])
 assert.deepEqual(ids({mod:'unmarked'}),['local-note'])
 assert.deepEqual(ids({mod:'modded'}),['any','a','b'])
 assert.deepEqual(ids({mod:'vanilla'}),['plain'])
 assert.deepEqual(ids({category:'=all'}),['any'])
 assert.deepEqual(ids({mod:'=modded'}),['b'])
 assert.deepEqual(ids({mod:'=unmarked'}),['a'])
 assert.deepEqual(ids({category:'=整栋建筑'}),[])
 for(const d of docs.slice(0,3)){
  const mod=labelFilter(d.mods[0])
  assert.equal(mod,'='+d.mods[0])
  assert.deepEqual(ids({category:labelFilter(d.category),mod}),[d.name])
 }
 assert.equal(labelFilter('yuushya'),'yuushya')
 assert.deepEqual(ids({category:'=道路规划',mod:'=unmarked'}),['a'])
 assert.deepEqual(ids({mod:yu}),[])
})

test('frontmatter comments neither terminate metadata nor produce duplicate labels after editing',()=>{
 const src=['---','name: "my-note" # identifier',"description: '使用 A # B 和 it''s' # comment",
  'metadata: # published labels','  author: "a # b"','# before category',"  mapstudio-category: 'road'  # cat note",
  '# before mods','  mapstudio-mods: "yuushya,doomsday_decoration" # mods note','  nested:',
  '    mapstudio-category: custom','---','# A # B','正文',fence].join('\n')
 const initial=parseSkill(src)
 assert.equal(initial.name,'my-note')
 assert.equal(initial.description,"使用 A # B 和 it's")
 assert.equal(initial.category,'road')
 assert.deepEqual(initial.mods,[yu,dd])
 const saved=tagSkill(src,'室内陈设',dd)
 const d=parseSkill(saved)
 assert.equal(d.category,'interior')
 assert.deepEqual(d.mods,[dd])
 assert.equal(d.body,initial.body)
 assert.equal(d.example,sample)
 assert.equal(saved.match(/^  mapstudio-category:/gm).length,1)
 assert.equal(saved.match(/^  mapstudio-mods:/gm).length,1)
 assert.equal(tagSkill(saved,'interior',dd),saved)
 for(const note of ['# published labels','# before category','# cat note','# before mods','# mods note',
  '  author: "a # b"','    mapstudio-category: custom'])assert.ok(saved.includes(note),note)
 const del=tagSkill(src,'road','未标注')
 assert.equal(parseSkill(del).scope,'unmarked')
 assert.doesNotMatch(del,/^  mapstudio-mods:/m)
 const quoted=src.replace(/^description:.*$/m,'description: "a \\" # in quotes" # outside')
 assert.equal(parseSkill(quoted).description,'a " # in quotes')
 assert.equal(parseSkill(src.replace(/^description:.*$/m,'description: >- # note\n  a # literal\n  b')).description,'a # literal b')
 assert.throws(()=>tagSkill(general('X','metadata:\nmetadata:\n'),'road',yu),/重复/)
})

test('fenced headings are inert and one to three spaces of indentation are allowed',()=>{
 const code=['~~~~md','  # fenced','## ghost','~~~','# still fenced','~~~~',
  '\x60\x60\x60js','# also fenced','  ## more code','\x60\x60\x60'].join('\n')
 assert.equal(parseSkill(general(code)).title,'local-note')
 const startsWithCode=parseSkill(general('\n    ## code\n   ## heading'))
 assert.equal(readSkill(startsWithCode,{section:0}).markdown,'    ## code')
 assert.equal(readSkill(startsWithCode,{part:'outline'}).total,2)
 assert.equal(readSkill(startsWithCode,{section:1}).markdown,'   ## heading')
 const doc=parseSkill(general([code,'    # indented code','   # 真标题',' ## 甲','  ## 乙',
  '    ## still indented code','   ## 丙','### lower level',fence].join('\n')))
 assert.equal(doc.title,'真标题')
 assert.deepEqual(readSkill(doc,{part:'outline'}).sections.map(s=>s.title),['真标题','甲','乙','丙'])
 assert.match(readSkill(doc,{section:2}).markdown,/still indented code/)
 assert.doesNotMatch(readSkill(doc,{section:3}).markdown,/EXERCISE_ONLY/)
})

test('paging respects complete UTF-16 characters in every text part, even with a one-unit request',()=>{
 const d=parseSkill(general('A🏘Z\n## 𠮷街 🚏\n𠮷🏘'+ '\n'+fence.replace('EXERCISE_ONLY','店🏘')))
 const first=readSkill(d,{limit:2})
 assert.equal(first.markdown,'A')
 assert.equal(first.nextOffset,1)
 for(const offset of [1,2]){
  const page=readSkill(d,{offset,limit:1})
  assert.equal(page.markdown,'🏘')
  assert.equal(page.offset,1)
  assert.equal(page.nextOffset,3)
 }
 for(const n of [1,2,3,5,9]){
  assert.equal(pages(d,{},n),d.guide)
  assert.equal(pages(d,{part:'full'},n),d.body)
  assert.equal(pages(d,{section:1},n),'## 𠮷街 🚏\n𠮷🏘')
  assert.equal(pages(d,{part:'exercise'},n),d.example)
 }
 for(const bad of [{limit:0},{limit:1.5},{offset:-1},{offset:Infinity}])assert.throws(()=>readSkill(d,bad))
 for(const width of [4096,12000]){
  const long=parseSkill(general('x'.repeat(width-1)+'𠮷后续'))
  assert.equal(readSkill(long,{limit:width}).nextOffset,width-1)
  assert.equal(pages(long,{},width),long.guide)
 }
 const h1='a'.repeat(95),h2='b'.repeat(99)
 const long=parseSkill(general('# '+h1+'🏘\n## '+h2+'𠮷'))
 assert.equal(long.title,h1)
 assert.equal(readSkill(long,{part:'outline'}).sections[1].title,h2)
})

test('input and retagged exports share size and Unicode safety limits',()=>{
 const exact=general()+'x'.repeat(131072-Buffer.byteLength(general()))
 assert.equal(parseSkill(exact).text,exact)
 assert.throws(()=>tagSkill(exact,'road','vanilla'),/128 KiB/)
 for(const src of [exact+'路',general('a'.repeat(500000)),general('路'.repeat(45000))]){
  assert.throws(()=>parseSkill(src),/128 KiB/)
  assert.throws(()=>tagSkill(src,'road','vanilla'),/128 KiB/)
 }
 const bad=general('X\udc00')
 assert.throws(()=>tagSkill(bad,'road','vanilla'),/UTF-16/)
 assert.throws(()=>parseSkill(bad),/UTF-16/)
 assert.throws(()=>parseSkill(general().replace('阅读笔记','"\\ud800"')),/UTF-16/)
 assert.throws(()=>tagSkill(general('X','# note\n'.repeat(1001)),'road',yu),/元数据过长/)
 assert.throws(()=>parseSkill(general('正文','metadata:\n  mapstudio-mods: '+('a'.repeat(20000))+'\n')),/模组/)
 assert.throws(()=>tagSkill(general(),'road','a,'.repeat(80000)),/模组/)
 const space=parseSkill(general('## '+' '.repeat(65000)+'\u2028 章节'))
 assert.equal(readSkill(space,{part:'outline'}).sections[1].title,'章节')
})
