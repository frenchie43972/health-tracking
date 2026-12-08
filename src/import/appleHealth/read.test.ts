// @vitest-environment node
import { readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { AppleHealthFileError, scanAppleHealthFile } from './read'

const XML = readFileSync('tests/fixtures/apple-health-export.xml')

/** Build a single-directory ZIP like the Health app's (one or more entries). */
function makeZip(files: { name: string; data: Uint8Array; store?: boolean }[]): Blob {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = new TextEncoder().encode(f.name)
    const body = f.store ? f.data : new Uint8Array(deflateRawSync(f.data))
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(8, f.store ? 0 : 8, true)
    local.setUint32(18, body.length, true)
    local.setUint32(22, f.data.length, true)
    local.setUint16(26, name.length, true)
    parts.push(new Uint8Array(local.buffer), name, body)
    const c = new DataView(new ArrayBuffer(46))
    c.setUint32(0, 0x02014b50, true)
    c.setUint16(10, f.store ? 0 : 8, true)
    c.setUint32(20, body.length, true)
    c.setUint32(24, f.data.length, true)
    c.setUint16(28, name.length, true)
    c.setUint32(42, offset, true)
    central.push(new Uint8Array(c.buffer), name)
    offset += 30 + name.length + body.length
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, cdSize, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[])
}

describe('scanAppleHealthFile', () => {
  it('reads export.xml directly', async () => {
    const r = await scanAppleHealthFile(new Blob([XML]))
    expect(r.weighIns).toHaveLength(3)
    expect(r.workouts).toHaveLength(4)
  })

  it('reads export.xml out of a deflated export.zip, skipping the other files', async () => {
    const zip = makeZip([
      { name: 'apple_health_export/export_cda.xml', data: new TextEncoder().encode('<x/>') },
      { name: 'apple_health_export/export.xml', data: XML },
    ])
    const progress: number[] = []
    const r = await scanAppleHealthFile(zip, (f) => progress.push(f))
    expect(r.workouts).toHaveLength(4)
    expect(progress.at(-1)).toBe(1)
  })

  it('reads a stored (uncompressed) entry', async () => {
    const r = await scanAppleHealthFile(makeZip([{ name: 'export.xml', data: XML, store: true }]))
    expect(r.weighIns).toHaveLength(3)
  })

  it('rejects files that are not Health exports', async () => {
    await expect(scanAppleHealthFile(new Blob(['{"a":1}']))).rejects.toBeInstanceOf(
      AppleHealthFileError,
    )
    const zip = makeZip([{ name: 'photos/a.txt', data: new TextEncoder().encode('hi') }])
    await expect(scanAppleHealthFile(zip)).rejects.toThrow(/No export.xml/)
    const broken = new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])])
    await expect(scanAppleHealthFile(broken)).rejects.toThrow(/Could not open the ZIP/)
  })
})
