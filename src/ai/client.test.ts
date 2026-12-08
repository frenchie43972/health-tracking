import Anthropic from '@anthropic-ai/sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AiRefusalError,
  AiTruncatedError,
  MissingApiKeyError,
  assertUsable,
  clientForTask,
  describeAiError,
  testConnection,
} from './client'
import { updateSettings } from '../settings/store'

beforeEach(() => {
  localStorage.clear()
  updateSettings({ anthropicApiKey: undefined, modelOverrides: {} })
})

describe('clientForTask', () => {
  it('throws a friendly error without a key', () => {
    expect(() => clientForTask('foodParse')).toThrow(MissingApiKeyError)
  })

  it('returns the routed model when a key is set', () => {
    updateSettings({ anthropicApiKey: 'test-key-not-real' })
    expect(clientForTask('foodParse').route.model).toBe('claude-sonnet-5-5')
  })
})

describe('testConnection', () => {
  it('uses Haiku at low effort and makes no real network call', async () => {
    const create = vi.fn().mockResolvedValue({ model: 'claude-haiku-5-5', stop_reason: 'end_turn' })
    const fake = { messages: { create } } as unknown as Anthropic
    await expect(testConnection('k', fake)).resolves.toEqual({ model: 'claude-haiku-5-5' })
    expect(create.mock.calls[0]![0]).toMatchObject({
      model: 'claude-haiku-5-5',
      output_config: { effort: 'low' },
    })
  })
})

describe('assertUsable', () => {
  it('raises typed errors for refusal and truncation, passes end_turn', () => {
    expect(() => assertUsable({ stop_reason: 'refusal' })).toThrow(AiRefusalError)
    expect(() => assertUsable({ stop_reason: 'max_tokens' })).toThrow(AiTruncatedError)
    expect(() => assertUsable({ stop_reason: 'model_context_window_exceeded' })).toThrow(
      AiTruncatedError,
    )
    expect(() => assertUsable({ stop_reason: 'end_turn' })).not.toThrow()
  })

  it('testConnection surfaces a refusal', async () => {
    const create = vi.fn().mockResolvedValue({ model: 'claude-haiku-5-5', stop_reason: 'refusal' })
    await expect(
      testConnection('k', { messages: { create } } as unknown as Anthropic),
    ).rejects.toThrow(AiRefusalError)
  })
})

describe('describeAiError', () => {
  it('distinguishes timeouts and overload from connectivity', () => {
    expect(describeAiError(new Anthropic.APIConnectionTimeoutError())).toMatch(/too long/)
    expect(
      describeAiError(
        new Anthropic.APIError(
          529,
          { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
          undefined,
          new Headers(),
        ),
      ),
    ).toMatch(/busy/)
  })

  const headers = new Headers()
  it('maps typed SDK errors', () => {
    expect(describeAiError(new Anthropic.AuthenticationError(401, {}, 'bad', headers))).toMatch(
      /rejected the API key/,
    )
    expect(describeAiError(new Anthropic.RateLimitError(429, {}, 'slow', headers))).toMatch(
      /Rate limited/,
    )
    expect(
      describeAiError(
        new Anthropic.BadRequestError(
          400,
          {
            type: 'error',
            error: { type: 'invalid_request_error', message: 'Your credit balance is too low' },
          },
          undefined,
          headers,
        ),
      ),
    ).toMatch(/credit balance/)
    expect(describeAiError(new Anthropic.APIConnectionError({ message: 'x' }))).toMatch(
      /internet connection/,
    )
    expect(describeAiError(new MissingApiKeyError())).toMatch(/Settings/)
  })
})
