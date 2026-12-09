import { useState } from 'react'
import { per100gOf, sumItems, withGrams } from '../../calc/nutrition'
import type { FoodItem } from '../../schemas/records'

const NUMERIC: { key: 'kcal' | 'proteinG' | 'carbsG' | 'fatG'; label: string }[] = [
  { key: 'kcal', label: 'kcal' },
  { key: 'proteinG', label: 'Protein g' },
  { key: 'carbsG', label: 'Carbs g' },
  { key: 'fatG', label: 'Fat g' },
]

const SOURCE_LABEL: Record<FoodItem['source'], string> = {
  usda: 'USDA',
  'llm-estimate': 'AI estimate',
  saved: 'Favorite',
  manual: 'Edited',
}

export function FoodPreview({
  initialItems,
  note,
  warning,
  onSave,
  onSaveFavorite,
  saveLabel = 'Save entry',
  onDiscard,
}: {
  initialItems: FoodItem[]
  note: string | null
  warning?: string
  onSave: (items: FoodItem[]) => void
  /** Omit to hide "Save as favorite" (e.g. when editing history). */
  onSaveFavorite?: (name: string, items: FoodItem[]) => Promise<void>
  saveLabel?: string
  onDiscard: () => void
}) {
  // Each row keeps its per-100 g density so grams edits always rescale from the original
  // food, even after the field passes through 0 or empty while typing.
  const [rows, setRows] = useState(() =>
    initialItems.map((item) => ({ item, per100: per100gOf(item) })),
  )
  const [favName, setFavName] = useState<string | null>(null)
  const [favSaved, setFavSaved] = useState(false)
  const items = rows.map((r) => r.item)
  const totals = sumItems(items)

  function setGrams(i: number, v: string) {
    const g = Number(v)
    if (!Number.isFinite(g) || g < 0) return
    setRows((rs) =>
      rs.map((r, j) => (j === i ? { ...r, item: withGrams(r.item, r.per100, g) } : r)),
    )
  }

  function setNutrient(i: number, key: (typeof NUMERIC)[number]['key'], v: string) {
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) return
    setRows((rs) =>
      rs.map((r, j) => {
        if (j !== i) return r
        const item: FoodItem = { ...r.item, [key]: n, source: 'manual' }
        // An edited value redefines the density for future grams changes.
        return { item, per100: per100gOf(item) ?? r.per100 }
      }),
    )
  }

  const removeRow = (i: number) => setRows((rs) => rs.filter((_, j) => j !== i))

  return (
    <div className="card preview" aria-label="Preview">
      <div className="preview-head">
        <h2>Check before saving</h2>
        <span className="chip-stat protein big">{totals.proteinG} g protein</span>
        <span className="chip-stat kcal big">{totals.kcal} kcal</span>
      </div>
      {note && <p className="small">{note}</p>}
      {warning && (
        <p className="warn" role="status">
          {warning}
        </p>
      )}
      {items.length === 0 ? (
        <p className="muted">No food items found.</p>
      ) : (
        <ul className="food-items">
          {items.map((it, i) => (
            <li key={i} className="food-item" style={{ animationDelay: `${i * 70}ms` }}>
              <div className="food-head">
                <strong>{it.name}</strong>
                <span className={`badge src-${it.source}`}>{SOURCE_LABEL[it.source]}</span>
                {it.source !== 'manual' && it.source !== 'saved' && (
                  <span className={`badge conf-${it.confidence}`}>{it.confidence} confidence</span>
                )}
                <button
                  className="icon-button"
                  aria-label={`Remove ${it.name}`}
                  onClick={() => removeRow(i)}
                >
                  ×
                </button>
              </div>
              <div className="food-nums">
                <label>
                  <span>Grams</span>
                  <input
                    aria-label={`${it.name} grams`}
                    type="number"
                    min={0}
                    value={it.grams === 0 ? '' : it.grams}
                    onChange={(e) => setGrams(i, e.target.value)}
                  />
                </label>
                {NUMERIC.map((n) => (
                  <label key={n.key}>
                    <span>{n.label}</span>
                    <input
                      aria-label={`${it.name} ${n.label}`}
                      type="number"
                      min={0}
                      step="any"
                      value={it[n.key]}
                      onChange={(e) => setNutrient(i, n.key, e.target.value)}
                    />
                  </label>
                ))}
              </div>
              <p className="small">
                {it.quantity} {it.unit}
                {it.fdcDescription && <> · USDA: {it.fdcDescription}</>}
                {it.assumptions.length > 0 && <> · Assumed: {it.assumptions.join('; ')}</>}
              </p>
            </li>
          ))}
        </ul>
      )}

      <p className="totals small">
        <strong>Total:</strong> {totals.kcal} kcal · {totals.proteinG} g protein · {totals.carbsG} g
        carbs · {totals.fatG} g fat · {totals.fiberG} g fiber · {totals.sodiumMg} mg sodium
      </p>

      <div className="row">
        <button onClick={() => onSave(items)} disabled={items.length === 0}>
          {saveLabel}
        </button>
        {!onSaveFavorite ? null : favName === null ? (
          <button
            className="secondary"
            disabled={items.length === 0 || favSaved}
            onClick={() => setFavName(items.map((i) => i.name.split(',')[0]).join(' + '))}
          >
            {favSaved ? 'Saved as favorite' : 'Save as favorite'}
          </button>
        ) : (
          <>
            <input
              aria-label="Favorite name"
              value={favName}
              onChange={(e) => setFavName(e.target.value)}
              style={{ maxWidth: '16rem' }}
            />
            <button
              className="secondary"
              disabled={!favName.trim()}
              onClick={async () => {
                await onSaveFavorite(favName.trim(), items)
                setFavName(null)
                setFavSaved(true)
              }}
            >
              Save favorite
            </button>
          </>
        )}
        <button className="secondary" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </div>
  )
}
