import Anthropic from '@anthropic-ai/sdk'
import { getSettings } from '../settings/store'
import { resolveRoute, type ModelId, type TaskName, type TaskRoute } from './models'

export class MissingApiKeyError extends Error {
  constructor() {
    super('Add your Anthropic API key in Settings to use AI features.')
  }
}
/** The model declined (stop_reason "refusal"). Don't retry automatically. */
export class AiRefusalError extends Error {}
/** Output was cut off (max_tokens / context window). Retry with more room or shorter input. */
export class AiTruncatedError extends Error {}
/** The response didn't contain the expected structured output. */
export class AiParseError extends Error {}

/** Interactive previews shouldn't hang for the SDK's 10-minute default. */
const REQUEST_TIMEOUT_MS = 60_000

export function createClaudeClient(apiKey: string): Anthropic {
  return new Anthropic({
    apiKey,
    timeout: REQUEST_TIMEOUT_MS,
    // Safe ONLY because this is a single-user app: the key is the owner's own, typed into
    // Settings and kept in this browser's localStorage. It is never bundled or committed.
    // Do not reuse this pattern for a multi-user deployment.
    dangerouslyAllowBrowser: true,
  })
}

/** Client + model route for a task, using the stored key and any per-task overrides. */
export function clientForTask(task: TaskName): { client: Anthropic; route: TaskRoute } {
  const { anthropicApiKey, modelOverrides } = getSettings()
  if (!anthropicApiKey) throw new MissingApiKeyError()
  return { client: createClaudeClient(anthropicApiKey), route: resolveRoute(task, modelOverrides) }
}

/** Run before reading any content from a response. */
export function assertUsable(msg: Pick<Anthropic.Message, 'stop_reason'>): void {
  switch (msg.stop_reason) {
    case 'refusal':
      throw new AiRefusalError('The model declined this request.')
    case 'max_tokens':
    case 'model_context_window_exceeded':
      throw new AiTruncatedError('The response was cut off before it finished.')
  }
}

const TEST_MODEL = 'claude-haiku-5-5' satisfies ModelId

/** Cheapest possible round-trip to confirm a key works (Haiku, low effort). */
export async function testConnection(apiKey: string, client = createClaudeClient(apiKey)) {
  const msg = await client.messages.create({
    model: TEST_MODEL,
    max_tokens: 256,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
  })
  assertUsable(msg)
  return { model: msg.model }
}

/** The human-readable message from an API error body, without status prefix / JSON noise. */
function apiMessage(err: InstanceType<typeof Anthropic.APIError>): string {
  const body = err.error as { error?: { message?: unknown } } | undefined
  const m = body?.error?.message
  return typeof m === 'string' ? m : err.message
}

/** Map errors to messages a person can act on. Most specific classes first. */
export function describeAiError(err: unknown): string {
  if (err instanceof MissingApiKeyError) return err.message
  if (err instanceof AiRefusalError)
    return 'The model declined this request. Try rewording it, or for a photo, try another photo or describe the meal in text.'
  if (err instanceof AiTruncatedError)
    return 'The response was cut off. Try a shorter description, or split it into parts.'
  if (err instanceof AiParseError) return "Couldn't understand the model's response. Try again."
  if (err instanceof Anthropic.AuthenticationError)
    return 'Anthropic rejected the API key. Check it in Settings.'
  if (err instanceof Anthropic.PermissionDeniedError)
    return "This API key doesn't have access to that model."
  if (err instanceof Anthropic.RateLimitError)
    return 'Rate limited by Anthropic. Wait a moment and try again.'
  if (err instanceof Anthropic.NotFoundError) return 'Model not found. Check the model in Settings.'
  if (err instanceof Anthropic.BadRequestError) {
    const m = apiMessage(err)
    if (/credit balance/i.test(m))
      return 'Your Anthropic API credit balance is too low (Console → Billing).'
    return `Request rejected: ${m}`
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError)
    return 'Anthropic took too long to respond. Try again.'
  if (err instanceof Anthropic.APIConnectionError)
    return "Couldn't reach Anthropic. Check your internet connection."
  if (err instanceof Anthropic.APIError) {
    if (err.status === 529 || err instanceof Anthropic.InternalServerError)
      return 'Anthropic is busy right now. Try again shortly.'
    return `Anthropic API error (${err.status}): ${apiMessage(err)}`
  }
  if (err instanceof Error) return err.message
  return 'Unknown error.'
}
