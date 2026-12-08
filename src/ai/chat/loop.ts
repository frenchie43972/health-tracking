import Anthropic from '@anthropic-ai/sdk'
import { assertUsable } from '../client'
import type { AiDeps } from '../parse'
import { CHAT_SYSTEM, chatContext } from '../prompts/chat'
import { API_TOOLS, runTool, type ToolContext, type ToolOutcome } from './tools'

/**
 * Manual tool loop for "chat with my data" (not the SDK's beta tool runner), so the app controls
 * the iteration cap, cancellation, and showing each tool call as it happens.
 *
 * Caching: tools + CHAT_SYSTEM are byte-identical on every call and end at a cache breakpoint;
 * today's date and units follow in a second system block.
 */

/** Model calls that may use tools per question (plus one closing call if they run out). */
export const MAX_STEPS = 6
/** Earlier exchanges kept as context for follow-up questions. */
export const MAX_TURNS_KEPT = 6

export interface ChatTurnResult {
  /** Full history including this turn (pass it back in for the next question). */
  messages: Anthropic.MessageParam[]
  answer: string
  toolCalls: ToolOutcome[]
  model: string
  hitStepLimit: boolean
}

const LIMIT_NOTE =
  'Lookup limit reached. Answer now from the data you already have, and say what you could not check.'
const GAVE_UP =
  "I couldn't finish looking that up. Try a narrower question, such as one month or one measure."

/** A question turn starts at a user message whose content is plain text (not tool results). */
const isQuestion = (m: Anthropic.MessageParam) => m.role === 'user' && typeof m.content === 'string'

const OMITTED = '(Earlier lookup omitted; look it up again if needed.)'

/**
 * Earlier exchanges keep their questions, answers and tool calls, but not the lookup results:
 * re-sending old data with every follow-up isn't needed (the model can look again) and costs
 * tokens. tool_use/tool_result pairs stay intact; only the result content is replaced.
 */
export function omitOldResults(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  return messages.map((m) =>
    m.role === 'user' && Array.isArray(m.content)
      ? {
          ...m,
          content: m.content.map((b) =>
            b.type === 'tool_result' ? { ...b, content: OMITTED, is_error: undefined } : b,
          ),
        }
      : m,
  )
}

/** Keep the last `maxTurns` question→answer exchanges, cutting only at question boundaries. */
export function trimHistory(messages: Anthropic.MessageParam[], maxTurns = MAX_TURNS_KEPT) {
  const starts = messages.flatMap((m, i) => (isQuestion(m) ? [i] : []))
  return starts.length <= maxTurns ? messages : messages.slice(starts[starts.length - maxTurns])
}

const textOf = (msg: Anthropic.Message) =>
  msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()

/**
 * The request's copy of the messages with a cache breakpoint on the newest block, so earlier
 * steps and turns are read from cache on the next call. History itself is left unmarked.
 */
export function withRollingCache(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  const last = messages[messages.length - 1]
  if (!last || last.role !== 'user') return messages
  const blocks: Anthropic.ContentBlockParam[] =
    typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...last.content]
  const tail = blocks[blocks.length - 1]!
  blocks[blocks.length - 1] = {
    ...tail,
    cache_control: { type: 'ephemeral' },
  } as Anthropic.ContentBlockParam
  return [...messages.slice(0, -1), { ...last, content: blocks }]
}

/** Remove the one-off "answer now" note so it isn't re-sent with later questions. */
const stripLimitNote = (messages: Anthropic.MessageParam[]) =>
  messages.map((m) =>
    m.role === 'user' && Array.isArray(m.content)
      ? { ...m, content: m.content.filter((b) => !(b.type === 'text' && b.text === LIMIT_NOTE)) }
      : m,
  )

export async function runChatTurn(
  history: Anthropic.MessageParam[],
  question: string,
  opts: {
    ai: AiDeps
    ctx: ToolContext
    signal?: AbortSignal
    onToolCall?: (call: ToolOutcome) => void
    maxSteps?: number
  },
): Promise<ChatTurnResult> {
  const maxSteps = Math.max(1, opts.maxSteps ?? MAX_STEPS)
  const messages: Anthropic.MessageParam[] = [
    ...omitOldResults(trimHistory(history, MAX_TURNS_KEPT - 1)),
    { role: 'user', content: question },
  ]
  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: CHAT_SYSTEM, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: chatContext(new Date(opts.ctx.now), opts.ctx.units) },
  ]
  const toolCalls: ToolOutcome[] = []
  let model: string = opts.ai.route.model

  const call = async (extra: Partial<Anthropic.MessageCreateParamsNonStreaming> = {}) => {
    const msg = await opts.ai.client.messages.create(
      {
        model: opts.ai.route.model,
        max_tokens: 6000,
        system,
        tools: API_TOOLS,
        messages: withRollingCache(messages),
        output_config: { effort: opts.ai.route.effort },
        ...extra,
      },
      { signal: opts.signal },
    )
    assertUsable(msg)
    model = msg.model
    return msg
  }
  /** Record an assistant reply; never store empty content (the API rejects it on the next turn). */
  const finish = (msg: Anthropic.Message, hitStepLimit: boolean): ChatTurnResult => {
    const answer = textOf(msg)
    messages.push({
      role: 'assistant',
      content: answer
        ? msg.content
        : [
            ...msg.content.filter((b) => b.type === 'thinking' || b.type === 'redacted_thinking'),
            { type: 'text', text: GAVE_UP },
          ],
    })
    return {
      messages: stripLimitNote(messages),
      answer: answer || GAVE_UP,
      toolCalls,
      model,
      hitStepLimit,
    }
  }

  for (let step = 0; step < maxSteps; step++) {
    const msg = await call()
    const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    if (msg.stop_reason !== 'tool_use' || uses.length === 0) return finish(msg, false)
    messages.push({ role: 'assistant', content: msg.content })

    const finalStep = step === maxSteps - 1
    const results: Anthropic.ToolResultBlockParam[] = []
    for (const u of uses) {
      if (finalStep) {
        // Out of lookups: don't run (or show) tools whose results the model would never use.
        results.push({
          type: 'tool_result',
          tool_use_id: u.id,
          content: 'Lookup limit reached.',
          is_error: true,
        })
        continue
      }
      opts.signal?.throwIfAborted()
      const out = await runTool(u.name, u.input, opts.ctx)
      toolCalls.push(out)
      opts.onToolCall?.(out)
      results.push({
        type: 'tool_result',
        tool_use_id: u.id,
        content: out.content,
        ...(out.isError ? { is_error: true } : {}),
      })
    }
    const warn = finalStep || step === maxSteps - 2
    messages.push({
      role: 'user',
      content: warn ? [...results, { type: 'text', text: LIMIT_NOTE }] : results,
    })
  }

  // Lookups exhausted: one last call that can't use tools, answering from what was gathered.
  // (tool_choice "none" isn't a forced call; tools stay listed so the cached prefix still matches.)
  try {
    return finish(await call({ tool_choice: { type: 'none' } }), true)
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError)) throw e
    messages.push({ role: 'assistant', content: GAVE_UP })
    return {
      messages: stripLimitNote(messages),
      answer: GAVE_UP,
      toolCalls,
      model,
      hitStepLimit: true,
    }
  }
}
