import { describe, expect, it } from 'vitest'
import fixture from '../../../tests/fixtures/chat.json'
import { CHAT_PROMPT_VERSION, CHAT_SYSTEM } from '../prompts/chat'
import { API_TOOLS } from './tools'

/** FNV-1a: a stable fingerprint of what the model sees (prompt + tool definitions). */
function fingerprint(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(16).padStart(8, '0')
}

describe('chat prompt version', () => {
  it('changes whenever the prompt or a tool definition changes', () => {
    // If this fails: bump CHAT_PROMPT_VERSION, then update tests/fixtures/chat.json.
    expect({
      promptVersion: CHAT_PROMPT_VERSION,
      fingerprint: fingerprint(JSON.stringify({ CHAT_SYSTEM, API_TOOLS })),
    }).toEqual({ promptVersion: fixture.promptVersion, fingerprint: fixture.fingerprint })
  })
})
