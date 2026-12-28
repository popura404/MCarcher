// Independent expectations for GameTest. A compact run list gives the
// exact first mismatch. File hashes alone cannot locate a changed block.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import storage from '../../world/index.cjs'
import jar from '../../world/jar.cjs'

// Use the same archive for the pre/post hashes and the GameTest input.
// Only the two original sampling worlds have no editable counterpart.
export async function prepareExampleArchive(name,temp){
  assert.match(name,/^[A-Za-z0-9._-]+\.zip$/)
  if(name==='v0.7-source.zip'||name==='v0.9-strata-source.zip')
    return fileURLToPath(new URL('../../docs/examples/'+name,import.meta.url))
  const {exportExampleWorld}=await import('../../tools/example-world.mjs')
  const file=path.resolve(temp,name)
  await exportExampleWorld(name.slice(0,-4),file)
  return file
}

export async function extractExample(file,dir){
  const src=await fs.open(file,'r')
  try{
    const {selected,at}=await jar.centralDir(src,(await src.stat()).size,s=>
      /^(?:[A-Za-z0-9_.-]+\/)?(?:level\.dat|region\/r\.-?\d+\.-?\d+\.mca)$/.test(s))
    const levels=selected.filter(e=>e.name.endsWith('level.dat'))
    assert.equal(levels.length,1,'expected a single exported world')
    const prefix=levels[0].name.slice(0,-'level.dat'.length)
    assert(selected.length>1&&selected.length<=8193)
    assert(selected.reduce((n,e)=>n+e.len,0)<=256*1024*1024)
    await fs.mkdir(path.join(dir,'region'),{recursive:true})
    for(const entry of selected){
      assert(entry.name.startsWith(prefix))
      const rel=entry.name.slice(prefix.length)
      assert.match(rel,/^(?:level\.dat|region\/r\.-?\d+\.-?\d+\.mca)$/)
      await fs.writeFile(path.join(dir,rel),await jar.readRaw(src,entry,at),{flag:'wx'})
    }
  }finally{await src.close()}
}

export async function coordinates(world){
  const coords=[]
  for(const [rx,rz] of world.regions()){
    const mask=await world.regionMask(rx,rz)
    for(const [i,flag] of mask.entries()){
      assert(flag===0||flag===1,'invalid region entry')
      if(flag)coords.push([rx*32+(i&31),rz*32+(i>>5)])
    }
  }
  assert(coords.length>0&&coords.length<=8192)
  return coords.sort(([x,z],[u,v])=>x-u||z-v)
}
const air=new Uint16Array(4096)
function encode(c){
  assert(c&&!c.partial&&c.biomes.length===24,'need all 24 biome sections')
  const size=4+c.palette.reduce((n,s)=>n+2+s.length,0)+8+
    c.biomes.reduce((n,s)=>n+4096*4+1+64+s.palette.reduce((m,id)=>m+2+id.length,0),0)
  const data=Buffer.allocUnsafe(size)
  let at=0
  const int=v=>{at=data.writeInt32BE(v,at)}
  const short=v=>{at=data.writeUInt16BE(v,at)}
  const string=s=>{
    assert.match(s,/^[\x21-\x7e]+$/)
    short(s.length)
    at+=data.write(s,at,'ascii')
  }
  int(c.cx);int(c.cz);int(c.palette.length)
  c.palette.forEach(string)
  for(let y=-4;y<20;y++){
    const blocks=c.sections.find(s=>s.y===y)?.blocks??air
    for(let i=0,j;i<4096;i=j){
      j=i+1
      while(j<4096&&blocks[j]===blocks[i])j++
      short(j-i);short(blocks[i])
    }
    const bio=c.biomes.find(s=>s.y===y)
    data[at++]=bio.palette.length
    bio.palette.forEach(string)
    data.set(bio.cells,at)
    at+=64
  }
  return data.subarray(0,at)
}
export async function writeExpectations(original,file){
  const world=await storage.openWorld(original)
  const output=await fs.open(file,'wx')
  try{
    const coords=await coordinates(world)
    const header=Buffer.alloc(8)
    header.writeInt32BE(0x4d435432)
    header.writeInt32BE(coords.length,4)
    await output.writeFile(header)
    for(let i=0;i<coords.length;i+=16){
      const chunks=await world.getChunks(coords.slice(i,i+16),true)
      await output.writeFile(Buffer.concat(chunks.map(encode)))
    }
    return {spawn:world.info.spawn,chunks:coords.length,blocks:coords.length*98304,
      biomeCells:coords.length*1536}
  }finally{await output.close();await world.close()}
}

function edits(packets){
  const chunks=new Map()
  for(const p of packets){
    for(const bio of [false,true]){
      const palette=bio?p.biomePalette:p.palette
      for(const [x,y,z,next] of (bio?p.biomeChanges:p.changes)??[]){
        const shift=bio?2:4, mask=(1<<shift)-1
        const key=[x>>shift,z>>shift].join(',')
        if(!chunks.has(key))chunks.set(key,[new Map(),new Map()])
        const changes=chunks.get(key)[Number(bio)]
        const index=(((y<<shift)+(z&mask))<<shift)+(x&mask)
        assert(!changes.has(index),'overlapping direct change')
        changes.set(index,palette[next])
      }
    }
  }
  return chunks
}

export async function compareWorld(original,target,packets){
  const before=await storage.openWorld(original),after=await storage.openWorld(target)
  const expected=edits(packets)
  let blocks=0,biomeCells=0,changedBlocks=0,changedBiomes=0
  try{
    assert.equal(after.info.name,before.info.name,'saved world name changed')
    assert.deepEqual(after.info.spawn,before.info.spawn,'saved world spawn moved')
    const coords=await coordinates(before)
    for(const [cx,cz] of coords){
      const [a,b]=await Promise.all([before.getChunk(cx,cz,true),after.getChunk(cx,cz,true)])
      assert(b&&!b.partial,'missing post-save chunk '+[cx,cz])
      const [terrain,quarts]=expected.get([cx,cz].join(','))??[]
      for(let y=-4;y<20;y++){
        const old=a.sections.find(s=>s.y===y)?.blocks??air
        const cells=b.sections.find(s=>s.y===y)?.blocks??air
        const bioA=a.biomes.find(s=>s.y===y), bioB=b.biomes.find(s=>s.y===y)
        assert(bioB,'missing post-save biome section '+[cx,y,cz])
        for(let i=0;i<4096;i++){
          const prior=a.palette[old[i]],actual=b.palette[cells[i]]
          const value=terrain?.get(y*4096+i)??prior
          if(actual!==value)assert.fail('block '+[cx*16+(i&15),y*16+(i>>8),cz*16+((i>>4)&15)]+': '+actual+' != '+value)
          if(prior!==actual)changedBlocks++
          blocks++
        }
        for(let i=0;i<64;i++){
          const prior=bioA.palette[bioA.cells[i]], actual=bioB.palette[bioB.cells[i]]
          const value=quarts?.get(y*64+i)??prior
          if(actual!==value)assert.fail('biome quart '+[cx*4+(i&3),y*4+(i>>4),cz*4+((i>>2)&3)]+': '+actual+' != '+value)
          if(prior!==actual)changedBiomes++
          biomeCells++
        }
      }
    }
    assert.equal(changedBlocks,packets.reduce((n,p)=>n+p.changes.length,0))
    assert.equal(changedBiomes,packets.reduce((n,p)=>n+(p.biomeChanges?.length??0),0))
    return {blocks,biomeCells,changedBlocks,changedBiomes,unexpected:0}
  }finally{await before.close();await after.close()}
}
