/// <reference lib="webworker" />
import { AppleHealthFileError, scanAppleHealthFile } from './read'

export type WorkerRequest = { file: File }
export type WorkerMessage =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; result: Awaited<ReturnType<typeof scanAppleHealthFile>> }
  | { type: 'error'; message: string }

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const post = (m: WorkerMessage) => self.postMessage(m)
  try {
    const result = await scanAppleHealthFile(e.data.file, (fraction) =>
      post({ type: 'progress', fraction }),
    )
    post({ type: 'done', result })
  } catch (err) {
    post({
      type: 'error',
      message:
        err instanceof AppleHealthFileError
          ? err.message
          : 'Could not read the file. Is it an Apple Health export?',
    })
  }
}
