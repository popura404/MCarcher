'use strict';

// Decode uncorrected intensity samples directly. Routing a 16-bit heightmap
// through an 8-bit canvas loses the low byte and can apply color transforms.
const zlib = require('node:zlib');
const {crc32} = require('./crc.cjs');
const {fail} = require('./read.cjs');

const SIGNATURE = Buffer.from([137,80,78,71,13,10,26,10]);
const PASSES = [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
const MAX_PIXELS = 32 * 1024 * 1024;
const MAX_BYTES = 128 * 1024 * 1024;

function check(ok, text = 'PNG 数据损坏或不是标准高度图。') {
  if (!ok) fail('PNG', text);
}
function paeth(a, b, c) {
  const p = a + b - c;
  const dx = Math.abs(p - a), dy = Math.abs(p - b), dz = Math.abs(p - c);
  return dx <= dy && dx <= dz ? a : dy <= dz ? b : c;
}
function decodeRow(row, prev, step, filter) {
  check(filter <= 4, 'PNG 扫描线滤镜无效。');
  if (filter === 0) return;
  for (let p = 0; p < row.length; ++p) {
    const x = p < step ? 0 : row[p - step];
    const y = prev ? prev[p] : 0;
    const z = prev && p >= step ? prev[p - step] : 0;
    if (filter === 1) row[p] += x;
    else if (filter === 2) row[p] += y;
    else if (filter === 3) row[p] += (x + y) >> 1;
    else row[p] += paeth(x, y, z);
  }
}

function readHeight(buf) {
  const data = Buffer.isBuffer(buf) ? buf : buf instanceof Uint8Array ?
    Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength) : Buffer.from(buf);
  check(data.length >= 45 && data.subarray(0, 8).equals(SIGNATURE), '请选择 PNG 高度图。');
  check(data.length <= MAX_BYTES, 'PNG 文件过大，请分块导入。');
  let width, depth, bits, type, interlace, palette, trns;
  let p = 8, ended = false, count = 0;
  const idat = [];
  while (p + 12 <= data.length) {
    check(++count <= 65536, 'PNG 分块数量过多。');
    const len = data.readUInt32BE(p);
    const end = p + len + 8;
    check(end + 4 <= data.length);
    check(crc32(data.subarray(p + 4, end)) === data.readUInt32BE(end), 'PNG 数据校验失败。');
    const chunk = data.toString('latin1', p + 4, p + 8);
    const bytes = data.subarray(p + 8, end);
    check(p !== 8 || chunk === 'IHDR');
    if (chunk === 'IHDR') {
      check(p === 8 && len === 13 && bytes[10] === 0 && bytes[11] === 0 && bytes[12] <= 1);
      width = bytes.readUInt32BE(0);
      depth = bytes.readUInt32BE(4);
      bits = bytes[8];
      type = bytes[9];
      interlace = bytes[12];
      check(width && depth && width * depth <= MAX_PIXELS, '高度图尺寸无效或超过 33554432 像素，请分块导入。');
      const valid = {0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      check(valid[type]?.includes(bits), '高度图位深或颜色类型不受支持。');
    } else if (chunk === 'IDAT') {
      idat.push(bytes);
    } else if (chunk === 'PLTE') {
      check(!palette && len >= 3 && len <= 768 && len % 3 === 0 && !idat.length);
      palette = bytes;
    } else if (chunk === 'tRNS') {
      check(!trns && !idat.length && ((type === 0 && len === 2) ||
        (type === 2 && len === 6) || (type === 3 && palette && len <= palette.length / 3)));
      trns = bytes;
    } else if (chunk === 'IEND') {
      check(len === 0);
      ended = true;
      break;
    } else if (chunk === 'acTL' || !(data[p + 4] & 32)) {
      fail('PNG', '请选择静态灰度 PNG。');
    }
    p = end + 4;
  }
  check(ended && idat.length && (type !== 3 || palette));
  const channels = [1,0,3,1,2,0,4][type];
  const stride = Math.ceil(channels * bits / 8);
  const passes = [];
  let total = 0;
  for (const [startX, startY, dx, dy] of interlace ? PASSES : [[0,0,1,1]]) {
    const cols = Math.ceil((width - startX) / dx), rows = Math.ceil((depth - startY) / dy);
    if (cols <= 0 || rows <= 0) continue;
    const bytes = Math.ceil(cols * bits * channels / 8);
    total += (bytes + 1) * rows;
    passes.push({startX, startY, dx, dy, bytes});
  }
  check(total > 0 && total <= MAX_BYTES, '原始像素数据过大，请分块导入灰度 PNG。');
  let decoded;
  try {
    decoded = zlib.inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat), {maxOutputLength:total});
  } catch (error) {
    fail('PNG', '无法解压 PNG 像素数据。', error);
  }
  check(decoded.length === total);
  const heights = new Uint16Array(width * depth);
  const max = (1 << bits) - 1;
  const scale = 65535 / max;
  const colorError = '包含彩色像素，请选择灰度高度图。';
  const alphaError = '包含透明像素，请先指定对应高度或移除透明区域。';
  let clear = -1;
  if (trns && type === 0) clear = trns.readUInt16BE(0);
  if (trns && type === 2 && trns.readUInt16BE(0) === trns.readUInt16BE(2) && trns.readUInt16BE(0) === trns.readUInt16BE(4)) {
    clear = trns.readUInt16BE(0);
  }
  p = 0;
  for (const {startX, startY, dx, dy, bytes} of passes) {
    let prev = null;
    for (let z = startY; z < depth; z += dy) {
      const filter = decoded[p++];
      const row = decoded.subarray(p, p + bytes);
      p += bytes;
      decodeRow(row, prev, stride, filter);
      prev = row;
      for (let x = startX, j = 0; x < width; x += dx, j++) {
        const off = j * stride;
        let value = bits === 16 ? row.readUInt16BE(off) :
          bits === 8 ? row[off] : (row[(j * bits) >> 3] >> (8 - bits - ((j * bits) & 7))) & max;
        if (type === 3) {
          const lookup = value * 3;
          check(lookup + 2 < palette.length);
          if (palette[lookup] !== palette[lookup + 1] || palette[lookup] !== palette[lookup + 2]) fail('PNG_COLOR', colorError);
          if (trns && value < trns.length && trns[value] !== 255) fail('PNG_ALPHA', alphaError);
          value = palette[lookup] * 257;
        } else {
          if (type === 2 || type === 6) {
            const g = bits === 16 ? row.readUInt16BE(off + 2) : row[off + 1];
            const b = bits === 16 ? row.readUInt16BE(off + 4) : row[off + 2];
            if (value !== g || value !== b) fail('PNG_COLOR', colorError);
          }
          if (type === 4 || type === 6) {
            const alpha = bits === 16 ? row.readUInt16BE(off + stride - 2) : row[off + stride - 1];
            if (alpha !== max) fail('PNG_ALPHA', alphaError);
          }
          if (value === clear) fail('PNG_ALPHA', alphaError);
          value *= scale;
        }
        heights[z * width + x] = value;
      }
    }
  }
  return {width, depth, heights};
}
module.exports = {readHeight};
