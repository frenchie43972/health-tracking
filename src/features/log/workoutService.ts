import { depsForTask } from '../../ai/parse'
import type { UnitSystem } from '../../schemas/records'
import { analyzeWorkout, type AnalyzeWorkoutResult } from '../../workouts/analyzeWorkout'

/** App wiring for workout parsing (mocked in UI tests). */
export function runAnalyzeWorkout(
  text: string,
  unitSystem: UnitSystem,
  signal?: AbortSignal,
): Promise<AnalyzeWorkoutResult> {
  return analyzeWorkout(text, { ai: depsForTask('workoutParse'), signal, unitSystem })
}
