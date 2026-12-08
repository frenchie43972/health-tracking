import { scanAppleHealthFile, type Progress, type ScanResult } from './read'
import type { WorkerMessage } from './worker'

export { AppleHealthFileError } from './read'
export type { ScanResult } from './read'

/**
 * Scan an export off the main thread (a big export.xml takes a while to read). Falls back to
 * the main thread where workers are unavailable (tests). Nothing leaves the browser.
 */
export function readAppleHealthExport(file: File, onProgress?: Progress): Promise<ScanResult> {
  if (typeof Worker === 'undefined') return scanAppleHealthFile(file, onProgress)
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const m = e.data
      if (m.type === 'progress') return onProgress?.(m.fraction)
      worker.terminate()
      if (m.type === 'done') resolve(m.result)
      else reject(new Error(m.message))
    }
    worker.onerror = (e) => {
      worker.terminate()
      reject(new Error(e.message || 'Could not read the file.'))
    }
    worker.postMessage({ file })
  })
}
