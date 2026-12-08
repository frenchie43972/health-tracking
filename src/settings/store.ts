import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { TaskNameSchema, TaskRouteSchema, type TaskName, type TaskRoute } from '../ai/models'

/**
 * Device-local settings, including API keys. Stored in localStorage ONLY:
 * never in IndexedDB backups, never in env vars (Vite would inline them into the
 * public bundle), never committed.
 */

const STORAGE_KEY = 'ht.settings.v1'

export type ModelOverridesMap = Partial<Record<TaskName, TaskRoute>>

/** Keep only overrides whose task and route are still valid (tasks/models get renamed over time). */
function salvageOverrides(raw: Record<string, unknown>): ModelOverridesMap {
  const out: ModelOverridesMap = {}
  for (const [k, v] of Object.entries(raw)) {
    const task = TaskNameSchema.safeParse(k)
    const route = TaskRouteSchema.safeParse(v)
    if (task.success && route.success) out[task.data] = route.data
  }
  return out
}

/**
 * Each field validates independently (.catch) so a stale model override can never cause the
 * whole object to fall back to defaults — which would silently wipe the API keys.
 */
export const SettingsSchema = z.object({
  anthropicApiKey: z.string().optional().catch(undefined),
  fdcApiKey: z.string().optional().catch(undefined),
  modelOverrides: z
    .record(z.string(), z.unknown())
    .default({})
    .transform(salvageOverrides)
    .catch({}),
})
export type Settings = z.infer<typeof SettingsSchema>

const DEFAULTS: Settings = { modelOverrides: {} }

function read(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    const parsed = SettingsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : DEFAULTS
  } catch {
    return DEFAULTS
  }
}

let current: Settings = read()
const listeners = new Set<() => void>()

export function getSettings(): Settings {
  return current
}

export function updateSettings(changes: Partial<Settings>): Settings {
  const next = SettingsSchema.parse({ ...current, ...changes })
  // Trim keys; drop empty ones so "cleared" means absent.
  next.anthropicApiKey = next.anthropicApiKey?.trim() || undefined
  next.fdcApiKey = next.fdcApiKey?.trim() || undefined
  if (!next.anthropicApiKey) delete next.anthropicApiKey
  if (!next.fdcApiKey) delete next.fdcApiKey
  current = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage unavailable (private mode / quota). Settings still apply for this session.
  }
  listeners.forEach((l) => l())
  return next
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings)
}

/** Test helper: reload from localStorage. */
export function __reloadSettings(): void {
  current = read()
}
