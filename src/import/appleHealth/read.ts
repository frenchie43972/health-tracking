import { AppleHealthScanner, type ParsedWeighIn, type ParsedWorkout } from './scanner'
import { listZip, openZipEntry, ZipError } from './zip'

export interface ScanResult {
  weighIns: ParsedWeighIn[]
  workouts: ParsedWorkout[]
  /** Matching records that couldn't be read (unknown unit or date). */
  unreadable?: { weighIns: number; workouts: number }
}

export class AppleHealthFileError extends Error {}

/** Progress as a 0–1 fraction of input bytes read. */
export type Progress = (fraction: number) => void

/**
 * Read an Apple Health export (export.zip as shared from the Health app, or the export.xml inside
 * it) and return the weigh-ins and workouts. Streams: memory stays small whatever the file size.
 */
export async function scanAppleHealthFile(
  file: Blob & { name?: string },
  onProgress?: Progress,
): Promise<ScanResult> {
  const { stream, total } = await openExport(file)
  const unreadable = { weighIns: 0, workouts: 0 }
  const result: ScanResult = { weighIns: [], workouts: [], unreadable }
  const scanner = new AppleHealthScanner({
    weighIn: (w) => result.weighIns.push(w),
    workout: (w) => result.workouts.push(w),
    unreadable: (what) => (what === 'weighIn' ? unreadable.weighIns++ : unreadable.workouts++),
  })
  const decoder = new TextDecoder()
  const reader = stream.getReader()
  let read = 0
  let lastReport = 0
  let sawHealthData = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    read += value.byteLength
    const text = decoder.decode(value, { stream: true })
    if (!sawHealthData && text.includes('<HealthData')) sawHealthData = true
    scanner.push(text)
    if (onProgress && read - lastReport > 1 << 20) {
      lastReport = read
      onProgress(Math.min(1, read / total))
    }
  }
  scanner.push(decoder.decode())
  scanner.end()
  if (!sawHealthData)
    throw new AppleHealthFileError("This doesn't look like an Apple Health export.")
  onProgress?.(1)
  return result
}

async function openExport(file: Blob & { name?: string }) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04
  if (!isZip) return { stream: file.stream(), total: file.size || 1 }
  try {
    const entries = await listZip(file)
    // "apple_health_export/export.xml"; skip export_cda.xml and macOS "__MACOSX/._export.xml".
    const entry = entries.find(
      (e) => /(^|\/)export\.xml$/.test(e.name) && !e.name.includes('__MACOSX'),
    )
    if (!entry)
      throw new AppleHealthFileError(
        'No export.xml found in this ZIP. Is it an Apple Health export?',
      )
    return { stream: await openZipEntry(file, entry), total: entry.uncompressedSize || 1 }
  } catch (e) {
    if (e instanceof ZipError)
      throw new AppleHealthFileError(`Could not open the ZIP: ${e.message}`)
    throw e
  }
}
