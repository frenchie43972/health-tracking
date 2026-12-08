import {
  DEFAULT_ROUTING,
  MODEL_IDS,
  MODEL_LABELS,
  TASK_LABELS,
  TASK_NAMES,
  resolveRoute,
  type Effort,
  type ModelId,
  type TaskName,
} from '../../ai/models'
import { updateSettings, useSettings } from '../../settings/store'

const EFFORTS: Effort[] = ['low', 'medium', 'high']

export function ModelsSection() {
  const { modelOverrides } = useSettings()

  function set(task: TaskName, change: { model?: ModelId; effort?: Effort }) {
    const next = { ...resolveRoute(task, modelOverrides), ...change }
    const d = DEFAULT_ROUTING[task]
    const overrides = { ...modelOverrides }
    if (next.model === d.model && next.effort === d.effort) delete overrides[task]
    else overrides[task] = next
    updateSettings({ modelOverrides: overrides })
  }

  return (
    <div className="card">
      <h2>AI models</h2>
      <p className="small">
        Each task uses the smallest model that does it well. Change a task only if its results
        aren't good enough.
      </p>
      <div className="model-grid">
        {TASK_NAMES.map((task) => {
          const route = resolveRoute(task, modelOverrides)
          const custom = !!modelOverrides[task]
          return (
            <div key={task} className="model-row">
              <span>
                {TASK_LABELS[task]}
                {custom && <em className="badge">custom</em>}
              </span>
              <select
                aria-label={`${TASK_LABELS[task]} model`}
                value={route.model}
                onChange={(e) => set(task, { model: e.target.value as ModelId })}
              >
                {MODEL_IDS.map((m) => (
                  <option key={m} value={m}>
                    {MODEL_LABELS[m]}
                  </option>
                ))}
              </select>
              <select
                aria-label={`${TASK_LABELS[task]} effort`}
                value={route.effort}
                onChange={(e) => set(task, { effort: e.target.value as Effort })}
              >
                {EFFORTS.map((x) => (
                  <option key={x} value={x}>
                    {x} effort
                  </option>
                ))}
              </select>
            </div>
          )
        })}
      </div>
      {Object.keys(modelOverrides).length > 0 && (
        <button className="secondary" onClick={() => updateSettings({ modelOverrides: {} })}>
          Reset to defaults
        </button>
      )}
    </div>
  )
}
