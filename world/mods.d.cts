export interface ScannedBlock {
  id: string
  /** A direct language-resource label, or a search label if inferred is true. */
  name?: string
  /** Resource locale or the derivation method. Locale is not the script of the text. */
  source?: 'zh_cn' | 'en_us' | 'template' | 'template-vanilla' | 'template-test' | 'parts'
  /** A synthesized name. Missing on unmodified resource labels. */
  inferred?: boolean
  /** Extra inferred search terms, always separate from the resource label. */
  aliases?: string[]
  defaultState?: string
}
export interface ScanResult {
  blocks: ScannedBlock[]
  warnings: string[]
}
/** Static resource candidates only. No JAR execution. */
export function scanMods(pathToJarOrFolder: string): Promise<ScanResult>
