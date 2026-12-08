/**
 * Minimal ZIP reader for Apple Health's export.zip: finds one entry through the central directory
 * (random access via Blob.slice, so a multi-GB file is never loaded) and streams it through the
 * browser's built-in DecompressionStream. Handles stored and deflated entries and ZIP64 sizes,
 * which large exports need. Encryption and multi-disk archives are not supported (iOS uses neither).
 */

export class ZipError extends Error {}

export interface ZipEntry {
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

const EOCD = 0x06054b50
const EOCD64_LOCATOR = 0x07064b50
const EOCD64 = 0x06064b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

async function bytes(blob: Blob, start: number, end: number): Promise<DataView> {
  const buf = await blob.slice(start, end).arrayBuffer()
  return new DataView(buf)
}

const u64 = (v: DataView, at: number) => {
  const n = Number(v.getBigUint64(at, true))
  if (!Number.isSafeInteger(n)) throw new ZipError('ZIP entry is too large')
  return n
}

export async function listZip(file: Blob): Promise<ZipEntry[]> {
  // End of central directory: 22 bytes + up to 64 KiB comment.
  const tailStart = Math.max(0, file.size - 22 - 0xffff)
  const tail = await bytes(file, tailStart, file.size)
  let eocd = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ZipError('Not a ZIP file')
  let count = tail.getUint16(eocd + 10, true)
  let cdSize = tail.getUint32(eocd + 12, true)
  let cdOffset = tail.getUint32(eocd + 16, true)
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20
    if (loc < 0 || tail.getUint32(loc, true) !== EOCD64_LOCATOR)
      throw new ZipError('Damaged ZIP64 archive')
    const at = u64(tail, loc + 8)
    const z = await bytes(file, at, at + 56)
    if (z.getUint32(0, true) !== EOCD64) throw new ZipError('Damaged ZIP64 archive')
    count = u64(z, 32)
    cdSize = u64(z, 40)
    cdOffset = u64(z, 48)
  }
  const cd = await bytes(file, cdOffset, cdOffset + cdSize)
  const entries: ZipEntry[] = []
  const utf8 = new TextDecoder()
  let p = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CENTRAL)
      throw new ZipError('Damaged ZIP directory')
    const method = cd.getUint16(p + 10, true)
    let compressedSize = cd.getUint32(p + 20, true)
    let uncompressedSize = cd.getUint32(p + 24, true)
    const nameLen = cd.getUint16(p + 28, true)
    const extraLen = cd.getUint16(p + 30, true)
    const commentLen = cd.getUint16(p + 32, true)
    let localHeaderOffset = cd.getUint32(p + 42, true)
    const name = utf8.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen))
    // ZIP64 extra field (id 1) holds, in order, only the values that overflowed.
    let e = p + 46 + nameLen
    const extraEnd = e + extraLen
    while (e + 4 <= extraEnd) {
      const id = cd.getUint16(e, true)
      const size = cd.getUint16(e + 2, true)
      if (id === 1) {
        let q = e + 4
        if (uncompressedSize === 0xffffffff) {
          uncompressedSize = u64(cd, q)
          q += 8
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cd, q)
          q += 8
        }
        if (localHeaderOffset === 0xffffffff) localHeaderOffset = u64(cd, q)
      }
      e += 4 + size
    }
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset })
    p = extraEnd + commentLen
  }
  return entries
}

/** Stream an entry's uncompressed bytes. */
export async function openZipEntry(
  file: Blob,
  entry: ZipEntry,
): Promise<ReadableStream<Uint8Array>> {
  const h = await bytes(file, entry.localHeaderOffset, entry.localHeaderOffset + 30)
  if (h.getUint32(0, true) !== LOCAL) throw new ZipError('Damaged ZIP entry')
  const start = entry.localHeaderOffset + 30 + h.getUint16(26, true) + h.getUint16(28, true)
  const raw = file.slice(start, start + entry.compressedSize).stream()
  if (entry.method === 0) return raw
  if (entry.method === 8)
    return raw.pipeThrough(new DecompressionStream('deflate-raw')) as ReadableStream<Uint8Array>
  throw new ZipError(`Unsupported ZIP compression (method ${entry.method})`)
}
