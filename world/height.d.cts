/** Raw, uncorrected intensity scale is 0..65535 inclusive. Pixel (x,z) lives at z*width+x. */
export function readHeight(buf: Uint8Array | ArrayBuffer): {
  heights: Uint16Array
  width: number
  depth: number
}
