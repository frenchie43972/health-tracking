import { useState } from 'react'
import { FoodLogger } from './FoodLogger'

export function LogPage() {
  const [tab, setTab] = useState<'food' | 'workout'>('food')
  return (
    <section>
      <h1>Log</h1>
      <div className="segmented" role="tablist" aria-label="Log type">
        <button
          role="tab"
          aria-selected={tab === 'food'}
          className={tab === 'food' ? 'active' : ''}
          onClick={() => setTab('food')}
        >
          Food
        </button>
        <button
          role="tab"
          aria-selected={tab === 'workout'}
          className={tab === 'workout' ? 'active' : ''}
          onClick={() => setTab('workout')}
        >
          Workout
        </button>
      </div>
      {tab === 'food' ? (
        <FoodLogger />
      ) : (
        <div className="card muted">
          <p>Workout logging is planned for M2.</p>
        </div>
      )}
    </section>
  )
}
