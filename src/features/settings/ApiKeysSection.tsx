import { useState } from 'react'
import { describeAiError, testConnection } from '../../ai/client'
import { updateSettings, useSettings } from '../../settings/store'

type Status =
  { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; text: string } | { kind: 'err'; text: string }

export function ApiKeysSection() {
  const settings = useSettings()
  const [anthropic, setAnthropic] = useState(settings.anthropicApiKey ?? '')
  const [fdc, setFdc] = useState(settings.fdcApiKey ?? '')
  const [show, setShow] = useState(false)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })

  const dirty =
    anthropic.trim() !== (settings.anthropicApiKey ?? '') ||
    fdc.trim() !== (settings.fdcApiKey ?? '')

  function save() {
    setAnthropic(anthropic.trim())
    setFdc(fdc.trim())
    updateSettings({ anthropicApiKey: anthropic, fdcApiKey: fdc })
    setStatus({ kind: 'ok', text: 'Saved to this browser.' })
  }

  async function test() {
    const key = anthropic.trim()
    if (!key) return setStatus({ kind: 'err', text: 'Enter a key first.' })
    setStatus({ kind: 'busy' })
    try {
      const { model } = await testConnection(key)
      setStatus({ kind: 'ok', text: `Key works (answered by ${model}).` })
    } catch (e) {
      setStatus({ kind: 'err', text: describeAiError(e) })
    }
  }

  return (
    <div className="card">
      <h2>API keys</h2>
      <p className="small">
        Keys are stored only in this browser (localStorage). They aren't included in backups or
        uploaded anywhere except to the service they belong to.
      </p>

      <div className="field">
        <label htmlFor="anthropic-key">Anthropic API key</label>
        <input
          id="anthropic-key"
          aria-describedby="anthropic-key-hint"
          type={show ? 'text' : 'password'}
          value={anthropic}
          onChange={(e) => setAnthropic(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="sk-ant-…"
        />
        <span className="hint" id="anthropic-key-hint">
          Create one at{' '}
          <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">
            platform.claude.com
          </a>
          . API usage is billed to your Claude Console account.
        </span>
      </div>

      <div className="field">
        <label htmlFor="fdc-key">USDA FoodData Central key</label>
        <input
          id="fdc-key"
          aria-describedby="fdc-key-hint"
          type={show ? 'text' : 'password'}
          value={fdc}
          onChange={(e) => setFdc(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <span className="hint" id="fdc-key-hint">
          Free; it makes nutrition numbers more accurate.{' '}
          <a href="https://fdc.nal.usda.gov/api-key-signup" target="_blank" rel="noreferrer">
            Get a key
          </a>
          .
        </span>
      </div>

      <label className="inline">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show
        keys
      </label>

      <div className="row">
        <button onClick={save} disabled={!dirty}>
          Save
        </button>
        <button className="secondary" onClick={test} disabled={status.kind === 'busy'}>
          {status.kind === 'busy' ? 'Testing…' : 'Test Anthropic key'}
        </button>
      </div>
      {status.kind === 'ok' && (
        <p className="ok" role="status">
          {status.text}
        </p>
      )}
      {status.kind === 'err' && (
        <p className="err" role="alert">
          {status.text}
        </p>
      )}
    </div>
  )
}
