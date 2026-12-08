import type Anthropic from '@anthropic-ai/sdk'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ToolOutcome, ToolRange } from '../../ai/chat/tools'
import { AiTruncatedError, describeAiError } from '../../ai/client'
import { parseDay } from '../../ai/chat/tools'
import { useSettings } from '../../settings/store'
import { askChat } from './chatService'

interface Exchange {
  question: string
  toolCalls: ToolOutcome[]
  answer?: string
  error?: string
  model?: string
}

const EXAMPLES = [
  'How much protein did I average on lifting days last month?',
  'How many workouts did I do in the last 4 weeks?',
  'What was my highest-calorie day this month?',
  'How has my weight changed over the last 8 weeks?',
]

export function ChatPage() {
  const settings = useSettings()
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [history, setHistory] = useState<Anthropic.MessageParam[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const end = useRef<HTMLDivElement>(null)

  // Block body: newer Chromium returns a Promise from scrollIntoView, which must not be
  // returned to React as a cleanup function.
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [exchanges])
  useEffect(() => () => abort.current?.abort(), [])

  const update = (fn: (x: Exchange) => Exchange) =>
    setExchanges((xs) => [...xs.slice(0, -1), fn(xs[xs.length - 1]!)])

  async function ask(question: string) {
    const q = question.trim()
    if (!q || busy) return
    setText('')
    setBusy(true)
    setExchanges((xs) => [...xs, { question: q, toolCalls: [] }])
    const ctrl = new AbortController()
    abort.current = ctrl
    try {
      const r = await askChat(
        history,
        q,
        (call) => update((x) => ({ ...x, toolCalls: [...x.toolCalls, call] })),
        ctrl.signal,
      )
      setHistory(r.messages)
      update((x) => ({ ...x, answer: r.answer, model: r.model }))
    } catch (e) {
      // History is left as it was, so a cancelled or failed question isn't part of the context.
      const error = ctrl.signal.aborted
        ? 'Stopped.'
        : e instanceof AiTruncatedError
          ? 'The answer was cut off. Try asking about less at once.'
          : describeAiError(e)
      update((x) => ({ ...x, error }))
    } finally {
      setBusy(false)
      abort.current = null
    }
  }

  function reset() {
    abort.current?.abort()
    setExchanges([])
    setHistory([])
  }

  return (
    <section className="chat">
      <h1>Chat</h1>
      <p className="small">
        Ask about your own log. Answers come from read-only lookups of the data in this browser.
        Your question and what the lookups return (totals, and the text of matching food entries)
        are sent to Anthropic; earlier questions in this chat are re-sent for follow-ups, so use New
        chat to start fresh. Estimates for general wellness, not medical advice.
      </p>

      {!settings.anthropicApiKey && (
        <p className="small">
          Add your Anthropic API key in <Link to="/settings">Settings</Link> to use chat.
        </p>
      )}

      {exchanges.length === 0 && (
        <div className="chat-examples" aria-label="Example questions">
          {EXAMPLES.map((q) => (
            <button
              key={q}
              className="secondary"
              disabled={!settings.anthropicApiKey}
              onClick={() => ask(q)}
            >
              {q}
            </button>
          ))}
        </div>
      )}

      <div className="chat-log" aria-live="polite">
        {exchanges.map((x, i) => (
          <div key={i} className="chat-exchange">
            <p className="chat-q">{x.question}</p>
            <div className="card chat-a">
              {x.toolCalls.length > 0 && (
                <ul className="tool-calls" aria-label="Lookups">
                  {x.toolCalls.map((c, j) => (
                    <li key={j} className={c.isError ? 'tool-error' : undefined}>
                      <span className="badge">{c.label}</span> {describeCall(c)}
                    </li>
                  ))}
                </ul>
              )}
              {x.answer && <p className="chat-answer">{x.answer}</p>}
              {x.error && (
                <p className="err" role="alert">
                  {x.error}
                </p>
              )}
              {!x.answer && !x.error && <p className="small">Looking that up…</p>}
              {x.model && <p className="small">{x.model}</p>}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault()
          ask(text)
        }}
      >
        <textarea
          aria-label="Your question"
          rows={2}
          value={text}
          placeholder="e.g. How much protein did I average on lifting days in November?"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              ask(text)
            }
          }}
        />
        <div className="row">
          {busy ? (
            <button type="button" className="secondary" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          ) : (
            <button type="submit" disabled={!text.trim() || !settings.anthropicApiKey}>
              Ask
            </button>
          )}
          {exchanges.length > 0 && !busy && (
            <button type="button" className="secondary" onClick={reset}>
              New chat
            </button>
          )}
        </div>
      </form>
    </section>
  )
}

function formatRange(r: ToolRange): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }
  const a = new Date(parseDay(r.start)).toLocaleDateString(undefined, opts)
  if (r.start === r.end) return a
  return `${a} – ${new Date(parseDay(r.end)).toLocaleDateString(undefined, opts)}`
}

const FILTER_LABELS: Record<string, string> = {
  workout_days: 'workout days',
  rest_days: 'rest days',
  resistance_days: 'lifting days',
  cardio_days: 'cardio days',
}

function describeCall(c: ToolOutcome): string {
  if (c.isError) return `failed: ${c.content}`
  const input = (c.input ?? {}) as Record<string, unknown>
  const parts = [c.range ? formatRange(c.range) : 'whole log']
  if (typeof input.days_filter === 'string' && FILTER_LABELS[input.days_filter])
    parts.push(FILTER_LABELS[input.days_filter]!)
  if (typeof input.activity === 'string') parts.push(input.activity.replace(/_/g, ' '))
  if (typeof input.search === 'string' && input.search) parts.push(`matching "${input.search}"`)
  return parts.join(' · ')
}
