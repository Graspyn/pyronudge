// Reads single files out of a zip without a dependency and without loading the whole archive: the central directory
// first, then only the wanted entries. Stored and deflate entries; no zip64. Works on a local file (listZip,
// extractEntry) and on a URL that answers HTTP range requests (listZipUrl, extractEntryUrl), so npm run setup takes the
// two Web export templates (about 20 MB) out of the 1.3 GB template archive without downloading all of it.

import { open } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';

const EOCD_MAX = 65557; // end of central directory record (22 bytes) + the longest comment

/** [{ name, method, compressedSize, size, offset, crc32, mode }] from the tail of a zip and a function to read more. */
async function readDirectory(size, read) {
  const tailLen = Math.min(size, EOCD_MAX);
  const tail = await read(size - tailLen, tailLen);
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('zip64 is not supported');
  const cd = await read(cdOffset, cdSize);
  const out = [];
  let p = 0;
  while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    out.push({
      name: cd.toString('utf8', p + 46, p + 46 + nameLen),
      method: cd.readUInt16LE(p + 10),
      crc32: cd.readUInt32LE(p + 16),
      compressedSize: cd.readUInt32LE(p + 20),
      size: cd.readUInt32LE(p + 24),
      offset: cd.readUInt32LE(p + 42),
      // Unix permission bits when the archive was made on Unix (made-by host 3), else 0
      mode: cd.readUInt8(p + 5) === 3 ? (cd.readUInt32LE(p + 38) >>> 16) & 0o777 : 0,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function checkEntry(entry) {
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`unsupported compression in ${entry.name}`);
}

/** Where the data of an entry starts, from its local header (30 bytes + name + extra). */
function dataStart(entry, head) {
  if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`bad entry ${entry.name}`);
  return entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
}

async function writeEntry(entry, raw, dest) {
  const steps = entry.method === 8 ? [raw, zlib.createInflateRaw(), createWriteStream(dest)] : [raw, createWriteStream(dest)];
  await pipeline(...steps);
}

// ---- local files ----------------------------------------------------------------------------------------------------

/** The entries of a local zip file. */
export async function listZip(file) {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    return await readDirectory(size, async (pos, len) => {
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, pos);
      return buf;
    });
  } finally {
    await fh.close();
  }
}

/** Writes one entry of a local zip file to `dest`. */
export async function extractEntry(file, entry, dest) {
  checkEntry(entry);
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(30);
    await fh.read(head, 0, 30, entry.offset);
    const start = dataStart(entry, head);
    if (entry.compressedSize === 0) return writeEntry(entry, Readable.from([]), dest);
    const raw = fh.createReadStream({ start, end: start + entry.compressedSize - 1, autoClose: false });
    await writeEntry(entry, raw, dest);
  } finally {
    await fh.close();
  }
}

// ---- URLs with range requests ---------------------------------------------------------------------------------------

/** GET bytes [pos, pos + len) of a URL; throws when the server does not answer with exactly that range. */
async function fetchRange(url, pos, len, fetchFn = fetch) {
  const res = await fetchFn(url, { headers: { Range: `bytes=${pos}-${pos + len - 1}` }, redirect: 'follow' });
  if (res.status !== 206) {
    await res.body?.cancel();
    throw new Error(`the server does not answer range requests (HTTP ${res.status}) for ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length !== len) throw new Error(`short read: got ${buf.length} of ${len} bytes`);
  return buf;
}

/** { size, entries } of a zip at a URL, reading only its tail and its central directory. */
export async function listZipUrl(url, fetchFn = fetch) {
  // the size from a one-byte range (some stores, the one behind GitHub releases among them, refuse suffix ranges)
  const res = await fetchFn(url, { headers: { Range: 'bytes=0-0' }, redirect: 'follow' });
  const range = /\/(\d+)\s*$/.exec(res.headers.get('content-range') ?? '');
  await res.body?.cancel();
  if (res.status !== 206 || !range) throw new Error(`the server does not answer range requests (HTTP ${res.status}) for ${url}`);
  const size = Number(range[1]);
  const entries = await readDirectory(size, (pos, len) => fetchRange(url, pos, len, fetchFn));
  return { size, entries };
}

/** Writes one entry of a zip at a URL to `dest`, downloading only that entry. */
export async function extractEntryUrl(url, entry, dest, fetchFn = fetch) {
  checkEntry(entry);
  const head = await fetchRange(url, entry.offset, 30, fetchFn);
  const start = dataStart(entry, head);
  const data = entry.compressedSize ? await fetchRange(url, start, entry.compressedSize, fetchFn) : Buffer.alloc(0);
  await writeEntry(entry, Readable.from([data]), dest);
}
