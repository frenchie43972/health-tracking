import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { kgToLb, round } from '../../calc/units'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'
import { applyImport, loadExisting, undoImport } from '../../import/appleHealth/apply'
import { readAppleHealthExport } from '../../import/appleHealth'
import { planAppleHealthImport, type ImportPlan } from '../../import/appleHealth/plan'

const day = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

export function ImportSection() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [pending, setPending] = useState<{ name: string; plan: ImportPlan } | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const profile = useLiveQuery(() => getProfile())
  const imports = useLiveQuery(() =>
    db.imports
      .orderBy('importedAt')
      .reverse()
      .filter((r) => r.kind === 'apple-health')
      .toArray(),
  )
  const imperial = profile?.unitSystem === 'imperial'

  async function onFile(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = ''
    if (!file) return
    setMsg(null)
    setPending(null)
    setProgress(0)
    try {
      const scan = await readAppleHealthExport(file, setProgress)
      const plan = planAppleHealthImport(scan, await loadExisting(db))
      setPending({ name: file.name, plan })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not read the file.' })
    } finally {
      setProgress(null)
    }
  }

  async function confirm() {
    if (!pending) return
    const { plan, name } = pending
    await applyImport(db, plan, name)
    setPending(null)
    setMsg({
      ok: true,
      text: `Imported ${plan.weighIns.length} weigh-ins and ${plan.workouts.length} workouts.`,
    })
  }

  async function undo(id: string) {
    await undoImport(db, id)
    setMsg({ ok: true, text: 'Import undone.' })
  }

  const s = pending?.plan.stats
  const nothingNew = pending && pending.plan.weighIns.length + pending.plan.workouts.length === 0
  const latest = pending?.plan.weighIns.at(-1)
  return (
    <div className="card">
      <h2>Import from Apple Health</h2>
      <p className="small">
        Brings in weigh-ins and workouts, including what Fitbit and other apps sync into Apple
        Health. On your iPhone: Health app → your picture → <em>Export All Health Data</em>, then
        get the <code>export.zip</code> onto this device and choose it here. The file is read in
        this browser and never uploaded.
      </p>
      <div className="row">
        <button onClick={() => fileRef.current?.click()} disabled={progress !== null}>
          Choose export.zip…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,.xml,application/zip,text/xml"
          hidden
          data-testid="apple-health-file"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </div>
      {progress !== null && (
        <p className="small" role="status">
          Reading… {Math.round(progress * 100)}%{' '}
          <progress value={progress} max={1} aria-label="Reading export" />
        </p>
      )}

      {pending && s && (
        <div className="confirm" role="dialog" aria-label="Confirm Apple Health import">
          <p>
            <strong>{pending.name}</strong>
            {s.range && (
              <>
                {' '}
                ({day(s.range.from)} – {day(s.range.to)})
              </>
            )}
          </p>
          <ul className="small">
            <li>
              <strong>{pending.plan.weighIns.length}</strong> new weigh-ins
              {latest && (
                <>
                  {' '}
                  (latest {imperial
                    ? `${round(kgToLb(latest.kg))} lb`
                    : `${round(latest.kg)} kg`}{' '}
                  on {day(latest.timestamp)})
                </>
              )}
              {skipped(s.weighIns.duplicate, s.weighIns.invalid, 0)}
            </li>
            <li>
              <strong>{pending.plan.workouts.length}</strong> new workouts
              {Object.keys(s.byActivity).length > 0 && (
                <>
                  :{' '}
                  {Object.entries(s.byActivity)
                    .sort((a, b) => b[1] - a[1])
                    .map(([label, n]) => `${label} ${n}`)
                    .join(', ')}
                </>
              )}
              {skipped(s.workouts.duplicate, s.workouts.invalid, s.workouts.noWeight)}
            </li>
          </ul>
          {s.workouts.noWeight > 0 && (
            <p className="small">
              Workouts before your first weigh-in were skipped because calories burned need a body
              weight. Log a weight in Today, then import again.
            </p>
          )}
          <p className="small">
            Calories burned are estimated by this app from activity, time and your weight (the same
            way as logged workouts), with intensity assumed moderate (HIIT as vigorous). Edit any
            workout to change it. The device&apos;s own number is kept in each workout&apos;s notes.
          </p>
          <div className="row">
            <button onClick={confirm} disabled={!!nothingNew}>
              {nothingNew ? 'Nothing new to import' : 'Import'}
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
      {imports && imports.length > 0 && (
        <>
          <h3>Past imports</h3>
          <ul className="small">
            {imports.map((r) => (
              <li key={r.id}>
                {day(r.importedAt)}: {r.fileName}, {r.counts.weighIns ?? 0} weigh-ins,{' '}
                {r.counts.workouts ?? 0} workouts{' '}
                {r.ids && (
                  <button className="link" onClick={() => undo(r.id)}>
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function skipped(duplicate: number, invalid: number, noWeight: number) {
  const parts = [
    duplicate && `${duplicate} duplicate${duplicate === 1 ? '' : 's'}`,
    noWeight && `${noWeight} before your first weigh-in`,
    invalid && `${invalid} unreadable`,
  ].filter(Boolean)
  return parts.length ? ` (skipped: ${parts.join(', ')})` : null
}
