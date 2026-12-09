import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'
import { AiParseError, assertUsable, clientForTask } from './client'
import type { TaskName, TaskRoute } from './models'

export interface ParseRequest<S extends z.ZodType> {
  system: string
  /** Volatile content (user text, a photo, today's date) goes here, after the stable system prompt. */
  user: string | Anthropic.ContentBlockParam[]
  schema: S
  maxTokens?: number
  signal?: AbortSignal
}

export interface ParseResult<T> {
  data: T
  /** The model that actually answered (from the response, not the route). Store this. */
  model: string
  usage: Anthropic.Usage
}

/** Injectable for tests and the eval script. */
export interface AiDeps {
  client: Anthropic
  route: TaskRoute
}

export function depsForTask(task: TaskName): AiDeps {
  return clientForTask(task)
}

/**
 * The one way to get structured output from Claude in this app:
 * - always sends the route's model and effort (effort is the only depth control on 5.5 models)
 * - validates against the Zod schema via structured outputs
 * - checks stop_reason before reading anything
 */
export async function parseWith<S extends z.ZodType>(
  deps: AiDeps,
  req: ParseRequest<S>,
): Promise<ParseResult<z.infer<S>>> {
  let msg
  try {
    msg = await deps.client.messages.parse(
      {
        model: deps.route.model,
        max_tokens: req.maxTokens ?? 8000,
        system: req.system,
        messages: [{ role: 'user', content: req.user }],
        output_config: { effort: deps.route.effort, format: zodOutputFormat(req.schema) },
      },
      { signal: req.signal },
    )
  } catch (e) {
    // API/network errors (incl. user abort) keep their typed classes. Any other SDK error here
    // comes from parsing/validating the structured output.
    if (e instanceof Anthropic.AnthropicError && !(e instanceof Anthropic.APIError))
      throw new AiParseError(`Structured output did not validate: ${e.message}`)
    throw e
  }
  assertUsable(msg)
  if (msg.parsed_output == null) throw new AiParseError('No structured output in response.')
  return { data: msg.parsed_output as z.infer<S>, model: msg.model, usage: msg.usage }
}
