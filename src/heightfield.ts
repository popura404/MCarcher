/** Pixel row 0 faces north. Samples are unsigned 16-bit intensities, with
 * an 8-bit source expanded to the same range by multiplying each value by 257.
 * Width and depth are destination block counts. Old projects without a source
 * size keep the one-pixel-per-block mapping on the corresponding axis.
 */
export interface Heightfield {
  x:number
  z:number
  width:number
  depth:number
  min:number
  max:number
  heights:Uint16Array
  invert:boolean
  sourceWidth?:number
  sourceDepth?:number
  flipX?:boolean
  flipZ?:boolean
  sampling?:'nearest'|'linear'
}

const MAX_PIXELS=33_554_432
const MAX_AXIS=1_048_576
const FULL=65_535
const size=(n:number,limit:number)=>Number.isSafeInteger(n)&&n>0&&n<=limit

/** Validate once when loading or editing. No scan of the pixel buffer and
 * no limit on the product of the destination axes beyond the two axis limits.
 */
export function validateHeightfield(o:Heightfield):void{
  if(!o||!(o.heights instanceof Uint16Array))throw Error('高度图需要 16 位无符号灰度数据')
  if(!size(o.width,MAX_AXIS)||!size(o.depth,MAX_AXIS))
    throw Error('地形宽度和深度须为 1 至 1048576 格的整数')
  if(!Number.isSafeInteger(o.x)||!Number.isSafeInteger(o.z)||
     !Number.isSafeInteger(o.x+(o.width-1))||!Number.isSafeInteger(o.z+(o.depth-1)))
    throw Error('地形起点和终点须为有效的整数方块坐标')
  const sw=o.sourceWidth===undefined?o.width:o.sourceWidth
  const sd=o.sourceDepth===undefined?o.depth:o.sourceDepth
  if(!size(sw,MAX_PIXELS)||!size(sd,MAX_PIXELS)||sw*sd>MAX_PIXELS)
    throw Error('高度图源尺寸无效或超过 33554432 像素')
  if(sw*sd!==o.heights.length)throw Error('源图宽度和深度与灰度数据长度不符')
  if(!Number.isInteger(o.min)||!Number.isInteger(o.max)||o.min>o.max||o.min< -2048||o.max>2047)
    throw Error('高度图黑白点须为 -2048 至 2047 的整数，最低高度不能超过最高高度')
  if(typeof o.invert!=='boolean'||(o.flipX!==undefined&&typeof o.flipX!=='boolean')||
     (o.flipZ!==undefined&&typeof o.flipZ!=='boolean'))
    throw Error('高度图反相与翻转选项只能为布尔值')
  if(o.sampling!==undefined&&o.sampling!=='linear'&&o.sampling!=='nearest')
    throw Error('高度图采样方式须为 linear 或 nearest')
}

/** Sample a validated field at global block coordinates in constant space.
 * The footprint is [x, x+width) × [z, z+depth). Callers clip writes to it.
 * A fractional coordinate selects its containing block, even below zero.
 * Read-only probes outside the footprint clamp to the nearest edge block.
 *
 * Pixel and block centers lie at index + 0.5 in their respective grids.
 * Reflect the destination cell first so even exact nearest-neighbor ties
 * are mirrored consistently. Linear sampling is the default when resizing.
 */
export function sampleHeight(o:Heightfield,x:number,z:number):number{
  if(!Number.isFinite(x)||!Number.isFinite(z))throw Error('高度图采样坐标必须是有限数值')
  const w=o.width,d=o.depth,sw=o.sourceWidth??w,sd=o.sourceDepth??d
  let u=Math.max(0,Math.min(w-1,Math.floor(x)-o.x))
  let v=Math.max(0,Math.min(d-1,Math.floor(z)-o.z))
  if(o.flipX)u=w-1-u
  if(o.flipZ)v=d-1-v
  const h=o.heights,span=o.max-o.min
  let value:number
  if(sw===w&&sd===d){
    // Preserve the original 1:1 path exactly, including all low bits.
    value=h[v*sw+u]
  }else if(o.sampling==='nearest'){
    // A center falling exactly on a pixel boundary selects the higher index.
    value=h[Math.floor((v+0.5)*sd/d)*sw+Math.floor((u+0.5)*sw/w)]
  }else{
    // Keep the weights as integer numerators. For example 2 -> 5 pixels
    // involves 0.6 - 0.5, which would otherwise round some half-heights down.
    const dx=2*w,dz=2*d
    const px=Math.max(0,Math.min((sw-1)*dx,(2*u+1)*sw-w))
    const pz=Math.max(0,Math.min((sd-1)*dz,(2*v+1)*sd-d))
    const left=Math.floor(px/dx),top=Math.floor(pz/dz),right=Math.min(left+1,sw-1)
    const row=top*sw,next=Math.min(top+1,sd-1)*sw
    const fx=px-left*dx,fz=pz-top*dz
    const a=h[row+left]*(dx-fx)+h[row+right]*fx
    const b=h[next+left]*(dx-fx)+h[next+right]*fx
    const scale=FULL*dx
    const near=span*(o.invert?scale-a:a)
    if(!fz||a===b)return o.min+Math.round(near/scale)
    const far=span*(o.invert?scale-b:b)
    const numerator=near*(dz-fz)+far*fz
    const denominator=scale*dz
    const offset=numerator/denominator
    // Both row numerators are exact (< 2^49). At very large output sizes
    // their weighted sum may exceed 53 bits. Resolve only ambiguous ties
    // using exact arithmetic, not a bias applied to all height samples.
    if(numerator>Number.MAX_SAFE_INTEGER||denominator>Number.MAX_SAFE_INTEGER){
      const whole=Math.floor(offset)
      if(Math.abs(offset-whole-0.5)<2e-12){
        const total=BigInt(near)*BigInt(dz-fz)+BigInt(far)*BigInt(fz)
        const threshold=BigInt((2*whole+1)*scale)*BigInt(dz)
        return o.min+whole+(2n*total>=threshold?1:0)
      }
    }
    return o.min+Math.round(offset)
  }
  // Round only after interpolation, inversion and mapping to the Y range.
  return o.min+Math.round(span*(o.invert?FULL-value:value)/FULL)
}
