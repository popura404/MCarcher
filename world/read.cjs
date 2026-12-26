'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const zlib = require('node:zlib');
const { promisify } = require('node:util');

class WorldReadError extends Error {
  constructor(code, message, cause) {
    super(message, cause ? {cause} : undefined);
    this.name = 'WorldReadError';
    this.code = code;
  }
}

function fail(code, message, cause) {
  throw new WorldReadError(code, message, cause);
}

async function openRead(file, maxSize = Number.MAX_SAFE_INTEGER) {
  // The selected save directory may itself be a shortcut resolved by the user,
  // but never follow a link from data inside that directory.
  const before = await fsp.lstat(file);
  if (!before.isFile() || before.isSymbolicLink()) fail('NOT_FILE', '文件不是普通文件，已跳过。');
  const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) {
      fail('FILE_CHANGED', '读取时文件已被替换，请重新打开存档。');
    }
    if (stat.size > maxSize) fail('FILE_LIMIT', '文件大小超出安全读取范围。');
    return {handle, stat};
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function readAt(handle, offset, size) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || size < 0 || offset < 0) {
    fail('RANGE', '读取位置或长度无效。');
  }
  const buffer = Buffer.allocUnsafe(size);
  let total = 0;
  while (total < size) {
    const {bytesRead} = await handle.read(buffer, total, size - total, offset + total);
    if (!bytesRead) fail('TRUNCATED', '文件提前结束，请核对存档副本。');
    total += bytesRead;
  }
  return buffer;
}

async function readLimited(file, maxSize) {
  const {handle, stat} = await openRead(file, maxSize);
  try {
    return await readAt(handle, 0, stat.size);
  } finally {
    await handle.close();
  }
}

const decoders = {
  1: [zlib.gunzipSync, promisify(zlib.gunzip)],
  2: [zlib.inflateSync, promisify(zlib.inflate)],
  8: [zlib.inflateRawSync, promisify(zlib.inflateRaw)]
};

async function unpack(codec, bytes, limit) {
  if (codec === 3) {
    if (bytes.length > limit) fail('OUTPUT_LIMIT', '未压缩数据超出安全范围。');
    return bytes;
  }
  const methods = decoders[codec];
  if (!methods) fail('CODEC', '暂不支持压缩格式 ' + codec + '。');
  try {
    // Small chunks incur more libuv overhead than decompression time. Large
    // stream payloads still use async zlib. Call the module in a worker.
    const options = {maxOutputLength: limit};
    return bytes.length < 16384 ? methods[0](bytes, options) : await methods[1](bytes, options);
  } catch (error) {
    fail('DECOMPRESSION', '数据解压失败，文件损坏或解压体积过大。', error);
  }
}

// Pass bigint stats so comparison retains sub-millisecond changes.
function identity(stat) {
  return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
}

module.exports = {identity, WorldReadError, fail, openRead, readAt, readLimited, unpack};
