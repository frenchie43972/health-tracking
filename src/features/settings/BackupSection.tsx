import { useRef, useState } from 'react'
import {
  BackupFormatError,
  backupFileName,
  exportBackup,
  importBackup,
  parseBackup,
  type Backup,
  type ImportMode,
} from '../../db/backup'
import { db } from '../../db/db'

export function BackupSection() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ name: string; backup: Backup } | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function doExport() {
    const backup = await exportBackup(db)
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = backupFileName()
    a.click()
    URL.revokeObjectURL(url)
    setMsg({ ok: true, text: 'Backup downloaded. Keep it somewhere safe and private.' })
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    try {
      setPending({ name: file.name, backup: parseBackup(await file.text()) })
      setMsg(null)
    } catch (e) {
      setMsg({
        ok: false,
        text: e instanceof BackupFormatError ? e.message : 'Could not read file.',
      })
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function doImport(mode: ImportMode) {
    if (!pending) return
    const counts = await importBackup(db, pending.backup, mode)
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    setPending(null)
    setMsg({ ok: true, text: `Imported ${total} records (${mode}).` })
  }

  const t = pending?.backup.tables
  return (
    <div className="card">
      <h2>Backup</h2>
      <p className="small">
        Your data lives only in this browser and can be lost if site data is cleared. Export
        regularly. API keys are not included.
      </p>
      <div className="row">
        <button onClick={doExport}>Export backup</button>
        <button className="secondary" onClick={() => fileRef.current?.click()}>
          Import backup…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </div>

      {pending && t && (
        <div className="confirm" role="dialog" aria-label="Confirm import">
          <p>
            <strong>{pending.name}</strong> (exported {pending.backup.exportedAt.slice(0, 10)}):{' '}
            {t.foodEntries.length} food entries, {t.workouts.length} workouts, {t.weighIns.length}{' '}
            weigh-ins, {t.weeklySummaries.length} weekly summaries.
          </p>
          <div className="row">
            <button onClick={() => doImport('merge')}>Merge with current data</button>
            <button className="danger" onClick={() => doImport('replace')}>
              Replace all current data
            </button>
            <button className="secondary" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && (
        <p className={msg.ok ? 'ok' : 'err'} role="status">
          {msg.text}
        </p>
      )}
    </div>
  )
}
