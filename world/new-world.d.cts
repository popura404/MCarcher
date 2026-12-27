type Spawn={x:number,y:number,z:number}
type Patch={format:string,dimension:string,dataVersion:number,palette:string[],changes:number[][]}
type Block={id:string,defaultState:string,blockEntity:boolean,properties:Record<string,string[]>}
type Destination={dryRun:true,parent?:string,folder?:never}|{dryRun?:false,parent:string,folder?:string}
export function createFlatWorld(options:Destination & {
  name:string,ground:number,patch:string|Patch|readonly (string|Uint8Array)[],modBlocks?:Block[],
  spawn?:Pick<Spawn,'x'|'z'>&{y?:number},spawnRadius?:number,signal?:AbortSignal
}):Promise<{
  /** Empty when dryRun is true. */
  path:string,name:string,ground:number,spawn:Spawn,changes:number,chunks:number,regions:number,bytes:number
}>
