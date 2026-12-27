export interface WorldInfo {
  name: string
  dimension: string
  dimensions: string[]
  spawn: {x: number; y: number; z: number}
  /** Inclusive. */
  minY: number
  /** Inclusive. */
  maxY: number
  assumedHeight: boolean
  regionCount: number
  dataVersion: number
  version: string
  /** Bounding rectangle of region files, in chunk coordinates (inclusive). */
  bounds: {minCx: number; maxCx: number; minCz: number; maxCz: number} | null
}

export interface ChunkSection {
  /** Absolute section coordinate, i.e. floor(worldY / 16). */
  y: number
  /** Index into the chunk-wide state palette. Order = localY * 256 + localZ * 16 + localX. */
  blocks: Uint16Array
}

export interface BiomeSection {
  /** Absolute section coordinate, i.e. floor(worldY / 16). */
  y: number
  palette: string[]
  /** One 4x4x4 cell. Index = localQuartY * 16 + localQuartZ * 4 + localQuartX. */
  cells: Uint8Array
}

export interface Chunk {
  cx: number
  cz: number
  /** Fully generated chunks use minecraft:full. */
  status: string
  /** A generation-in-progress chunk must not be treated as empty building space. */
  partial: boolean
  dataVersion: number
  timestamp: number
  /** Palette 0 is always minecraft:air. Properties are sorted by key.
   *  An overview may omit states buried below the visible surface. */
  palette: string[]
  /** Highest non-air block per z*16+x, minY-1 for an empty column. */
  heights: Int16Array
  /** 0xRRGGBB color approximation, 0 for air. */
  colors: Uint32Array
  top: Uint16Array
  /** Positions only, no inventories or private NBT. */
  blockEntities: {x: number; y: number; z: number; id: string}[]
  /** Populated on detail requests. Absent sections represent air, not missing chunks. */
  sections?: ChunkSection[]
  /** Included with detail, even for air sections. A missing biome section is unknown. */
  biomes?: BiomeSection[]
}

export type Coord = readonly [number, number]
export interface ChunkOperation {
  includeGrid?:boolean
  onProgress?:(done:number,total:number)=>void
  action: 'inspect' | 'preview' | 'delete'
  mode?: 'copy' | 'in_place'
  rect?: {minCx:number, maxCx:number, minCz:number, maxCz:number}
  chunks?: readonly Coord[]
  zones?: readonly {minX:number, maxX:number, minZ:number, maxZ:number}[]
  parent?: string
  confirm?: string
  signal?: AbortSignal
}
export interface ChunkReport {
  /** Optional rectangular Z-major mask. Bits 0..5 are terrain, entities, POI, protection, damage and spawn. */
  grid?:Uint8Array
  dimension:string
  mode:'copy'|'in_place'
  selected:number
  protected:number
  present:number
  affected:number
  entities:number
  poi:number
  invalid:number
  spawn:boolean
  blocked?:string
  requiredBytes?:number
  backupBytes?:number
  temporaryBytes?:number
  reclaimedBytes?:number
  confirm?:string
  output?:string
  backup?:string
  deleted?:number
  sample:{cx:number,cz:number,terrain:boolean,entities:boolean,poi:boolean,protected:boolean,invalid:boolean}[]
}
export interface WorldOptions {
  /** Concurrent IO bound for this instance. */
  concurrency?: number
  /** Cache budget for decoded chunks, in MiB. */
  cacheMiB?: number
  /** Number of region headers and file descriptors retained (bounded). */
  regionLimit?: number
}

export interface World {
  readonly info: WorldInfo
  manageChunks(operation:ChunkOperation):Promise<ChunkReport>
  regions(): [number, number][]
  /** 0 = absent, 1 = present in index, 2 = malformed index. */
  regionMask(rx: number, rz: number): Promise<Uint8Array>
  getChunk(cx: number, cz: number, detail?: boolean): Promise<Chunk | null>
  getChunks(coords: readonly Coord[], detail?: boolean): Promise<(Chunk | null)[]>
  /** Reload region headers and directory, evict stale cached chunks. */
  invalidate(touched?: readonly Coord[]): Promise<void>
  stats(): {hits: number; misses: number; decoded: number; regionReads: number; bytes: number; cached: number; regions: number}
  close(): Promise<void>
}

export function openWorld(absPath: string, dimension?: string, options?: WorldOptions): Promise<World>
export function colorForBlock(state: string): number
export function blockAt(chunk: Chunk, x: number, y: number, z: number): string
/** Uses block coordinates. Reads the stored quart cell, without the client's biome blending. */
export function biomeAt(chunk: Chunk, x: number, y: number, z: number): string | undefined
export class WorldReadError extends Error { code: string }
