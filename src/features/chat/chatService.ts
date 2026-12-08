import type Anthropic from '@anthropic-ai/sdk'
import { runChatTurn } from '../../ai/chat/loop'
import type { ToolOutcome } from '../../ai/chat/tools'
import { depsForTask } from '../../ai/parse'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'

/** One question through the chat route (Sonnet 5.5, medium effort) with the read-only tools. */
export async function askChat(
  history: Anthropic.MessageParam[],
  question: string,
  onToolCall: (call: ToolOutcome) => void,
  signal?: AbortSignal,
) {
  const profile = await getProfile()
  return runChatTurn(history, question, {
    ai: depsForTask('chat'),
    ctx: { db, units: profile.unitSystem, now: Date.now() },
    signal,
    onToolCall,
  })
}
