import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AiParseError, AiTruncatedError } from './client'
import { parseWith } from './parse'

const Schema = z.object({ answer: z.number() })

function fakeClient(response: object) {
  const parse = vi.fn().mockResolvedValue(response)
  return { client: { messages: { parse } } as unknown as Anthropic, parse }
}

describe('parseWith', () => {
  it('always sends the route model and effort alongside the format', async () => {
    const { client, parse } = fakeClient({
      model: 'claude-haiku-5-5',
      stop_reason: 'end_turn',
      parsed_output: { answer: 4 },
      usage: {},
    })
    const res = await parseWith(
      { client, route: { model: 'claude-haiku-5-5', effort: 'low' } },
      { system: 's', user: 'u', schema: Schema },
    )
    expect(res.data.answer).toBe(4)
    expect(res.model).toBe('claude-haiku-5-5')
    const body = parse.mock.calls[0]![0]
    expect(body.model).toBe('claude-haiku-5-5')
    expect(body.output_config.effort).toBe('low')
    expect(body.output_config.format).toBeDefined()
    expect(body).not.toHaveProperty('thinking')
    expect(body).not.toHaveProperty('tool_choice')
  })

  it('checks stop_reason before reading output', async () => {
    const { client } = fakeClient({ stop_reason: 'max_tokens', parsed_output: { answer: 1 } })
    await expect(
      parseWith(
        { client, route: { model: 'claude-haiku-5-5', effort: 'low' } },
        { system: 's', user: 'u', schema: Schema },
      ),
    ).rejects.toThrow(AiTruncatedError)
  })

  it('throws AiParseError when there is no parsed output', async () => {
    const { client } = fakeClient({ stop_reason: 'end_turn', parsed_output: null })
    await expect(
      parseWith(
        { client, route: { model: 'claude-haiku-5-5', effort: 'low' } },
        { system: 's', user: 'u', schema: Schema },
      ),
    ).rejects.toThrow(AiParseError)
  })

  it('turns SDK output-validation errors into AiParseError but keeps API errors typed', async () => {
    const route = { model: 'claude-haiku-5-5' as const, effort: 'low' as const }
    const req = { system: 's', user: 'u', schema: Schema }
    const parse = vi.fn().mockRejectedValueOnce(new Anthropic.AnthropicError('bad JSON'))
    const client = { messages: { parse } } as unknown as Anthropic
    await expect(parseWith({ client, route }, req)).rejects.toThrow(AiParseError)

    parse.mockRejectedValueOnce(new Anthropic.APIUserAbortError())
    await expect(parseWith({ client, route }, req)).rejects.toThrow(Anthropic.APIUserAbortError)
  })
})
