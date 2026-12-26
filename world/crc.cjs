'use strict';
const zlib = require('node:zlib');

// Node 22+ ships a native CRC-32. Keep the pure-JS equivalent for older
// standalone tools running the reader outside Electron.
let table;
function crc32(data) {
  if (zlib.crc32) return zlib.crc32(data) >>> 0;
  if (!table) {
    table = new Uint32Array(256);
    for (let k = 0; k < table.length; ++k) {
      let x = k;
      for (let b = 0; b < 8; ++b) x = (x >>> 1) ^ ((x & 1) ? 0xedb88320 : 0);
      table[k] = x;
    }
  }
  let crc = 0xffffffff;
  for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
module.exports = {crc32};
