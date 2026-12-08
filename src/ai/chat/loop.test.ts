import type Anthropic from '@anthropic-ai/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthDB } from '../../db/db'
import { CHAT_SYSTEM } from '../prompts/chat'
import { omitOldResults, runChatTurn, trimHistory } from './loop'
import type { ToolContext } from './tools'

const msg = (content: Anthropic.ContentBlock[], stop: Anthropic.Message['stop_reason']) =>
  ({
    id: 'm',
    model: 'claude-sonnet-5-5',
    role: 'assistant',
    content,
    stop_reason: stop,
    usage: {},
  }) as unknown as Anthropic.Message
const text = (t: string) => ({ type: 'text', text: t, citations: null }) as Anthropic.TextBlock
const toolUse = (id: string, name: string, input: unknown) =>
  ({ type: 'tool_use', id, name, input }) as Anthropic.ToolUseBlock

let db: HealthDB
let ctx: ToolContext
beforeEach(async () => {
  db = new HealthDB('test-chat-loop')
  await db.open()
  ctx = { db, units: 'metric', now: new Date(2026, 11, 8, 9).getTime() }
})
afterEach(async () => {
  await db.delete()
})

function deps(...responses: Anthropic.Message[]) {
  // Snapshot each request body: the loop keeps appending to the same messages array, and the
  // real SDK serializes the body at call time.
  const bodies: Record<string, any>[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
  const create = vi.fn(async (body: object) => {
    bodies.push(structuredClone(body))
    return responses.shift()
  })
  return {
    create,
    bodies,
    ai: {
      client: { messages: { create } } as unknown as Anthropic,
      route: { model: 'claude-sonnet-5-5' as const, effort: 'medium' as const },
    },
  }
}

describe('runChatTurn', () => {
  it('runs tools, feeds results back, and returns the answer with the calls made', async () => {
    const { bodies, ai } = deps(
      msg(
        [
          toolUse('t1', 'get_overview', {}),
          toolUse('t2', 'get_daily_totals', { start: 'x', end: 'y' }),
        ],
        'tool_use',
      ),
      msg([text('Nothing logged yet.')], 'end_turn'),
    )
    const seen: string[] = []
    const r = await runChatTurn([], 'How am I doing?', {
      ai,
      ctx,
      onToolCall: (c) => seen.push(c.name),
    })
    expect(r.answer).toBe('Nothing logged yet.')
    expect(seen).toEqual(['get_overview', 'get_daily_totals'])
    expect(r.toolCalls[1]!.isError).toBe(true)

    const first = bodies[0]!
    expect(first.system[0]).toEqual({
      type: 'text',
      text: CHAT_SYSTEM,
      cache_control: { type: 'ephemeral' },
    })
    expect(first.system[1].text).toMatch(/Today is Tuesday, 2026-12-08/)
    expect(first.output_config).toEqual({ effort: 'medium' })
    expect(first).not.toHaveProperty('tool_choice')
    expect(first).not.toHaveProperty('thinking')
    expect(first.tools.every((t: Anthropic.Tool) => t.strict)).toBe(true)

    const second = bodies[1]!
    const results = second.messages[2].content as Anthropic.ToolResultBlockParam[]
    expect(results.map((b) => b.tool_use_id)).toEqual(['t1', 't2'])
    expect(results[1]!.is_error).toBe(true)
    expect(r.messages).toHaveLength(4)
  })

  it('at the step limit, runs no more tools and asks once more without tools', async () => {
    const again = (id: string) => msg([toolUse(id, 'get_overview', {})], 'tool_use')
    const { create, bodies, ai } = deps(
      again('a'),
      again('b'),
      again('c'),
      msg([text('From what I found: nothing logged.')], 'end_turn'),
    )
    const seen: string[] = []
    const r = await runChatTurn([], 'loop forever', {
      ai,
      ctx,
      maxSteps: 3,
      onToolCall: (c) => seen.push(c.name),
    })
    expect(create).toHaveBeenCalledTimes(4)
    expect(seen).toHaveLength(2) // the third request's tools never ran
    expect(r).toMatchObject({ hitStepLimit: true, answer: 'From what I found: nothing logged.' })
    expect(JSON.stringify(bodies[2]!.messages.at(-1))).toMatch(/Lookup limit reached/)
    expect(bodies[3]!.tool_choice).toEqual({ type: 'none' })
    expect(bodies[3]!.tools).toEqual(bodies[0]!.tools) // same cached prefix
    // Every tool_use answered; no "answer now" note left in saved history.
    const blocks = r.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    expect(blocks.filter((b) => b.type === 'tool_result')).toHaveLength(
      blocks.filter((b) => b.type === 'tool_use').length,
    )
    expect(JSON.stringify(r.messages)).not.toMatch(/Answer now/)
    expect(r.messages.at(-1)!.role).toBe('assistant')
  })

  it('warns on the only step when maxSteps is 1', async () => {
    const { bodies, ai } = deps(
      msg([toolUse('a', 'get_overview', {})], 'tool_use'),
      msg([text('ok')], 'end_turn'),
    )
    await runChatTurn([], 'q', { ai, ctx, maxSteps: 1 })
    expect(JSON.stringify(bodies[1]!.messages.at(-1))).toMatch(/Answer now/)
  })

  it('never stores an empty assistant reply', async () => {
    const { ai } = deps(msg([], 'end_turn'))
    const r = await runChatTurn([], 'q', { ai, ctx })
    expect(r.answer).toMatch(/couldn't finish/)
    const last = r.messages.at(-1)!
    expect(Array.isArray(last.content) && last.content.length).toBeGreaterThan(0)
  })

  it('moves a cache breakpoint onto the newest message without marking saved history', async () => {
    const { bodies, ai } = deps(
      msg([toolUse('a', 'get_overview', {})], 'tool_use'),
      msg([text('done')], 'end_turn'),
    )
    const r = await runChatTurn([], 'q', { ai, ctx })
    expect(bodies[0]!.messages.at(-1).content).toEqual([
      { type: 'text', text: 'q', cache_control: { type: 'ephemeral' } },
    ])
    expect(bodies[1]!.messages.at(-1).content.at(-1).cache_control).toEqual({ type: 'ephemeral' })
    expect(bodies[1]!.messages[0].content).toBe('q') // earlier messages unmarked
    expect(JSON.stringify(r.messages)).not.toContain('cache_control')
  })

  it('surfaces refusals instead of reading content', async () => {
    const { ai } = deps(msg([text('partial')], 'refusal'))
    await expect(runChatTurn([], 'q', { ai, ctx })).rejects.toThrow(/declined/)
  })

  it('keeps follow-up context but trims old exchanges at question boundaries', () => {
    const h: Anthropic.MessageParam[] = []
    for (let i = 0; i < 8; i++)
      h.push(
        { role: 'user', content: `q${i}` },
        { role: 'assistant', content: [toolUse(`u${i}`, 'get_overview', {})] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: `u${i}`, content: '{}' }] },
        { role: 'assistant', content: `a${i}` },
      )
    const t = trimHistory(h, 3)
    expect(t[0]).toEqual({ role: 'user', content: 'q5' })
    expect(t).toHaveLength(12)
    // Old lookup results aren't re-sent; the pairing stays intact.
    const o = omitOldResults(t)
    expect(JSON.stringify(o)).not.toContain('"content":"{}"')
    expect(o[2]!.content).toEqual([
      expect.objectContaining({
        type: 'tool_result',
        tool_use_id: 'u5',
        content: expect.stringMatching(/omitted/),
      }),
    ])
  })
})
