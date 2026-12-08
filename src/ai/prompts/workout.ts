import { z } from 'zod'
import { ACTIVITIES } from '../../calc/met'

/**
 * Workout parsing prompt + output schema. Bump WORKOUT_PROMPT_VERSION whenever either changes,
 * and update tests/fixtures/workout.json.
 *
 * The model only extracts what was written and classifies intensity. Code picks the MET value,
 * converts units, derives duration/distance from pace or laps, splits a session total across
 * activities, estimates missing lifting duration from sets, and computes calories.
 */
export const WORKOUT_PROMPT_VERSION = 'workout-v1'

export const MUSCLE_GROUPS = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'core',
  'glutes',
  'quads',
  'hamstrings',
  'calves',
  'full body',
] as const

export const WorkoutParseSchema = z.object({
  sessionDurationMin: z
    .number()
    .nullable()
    .describe('A stated total for the whole session when it covers several activities, else null'),
  segments: z.array(
    z.object({
      activity: z.enum(ACTIVITIES),
      label: z.string().describe('Short title, e.g. "Push day", "5k run", "Zone 2 bike"'),
      intensity: z.enum(['light', 'moderate', 'vigorous']),
      durationMin: z
        .number()
        .nullable()
        .describe('Duration stated for this activity alone, else null'),
      estimatedDurationMin: z
        .number()
        .nullable()
        .describe('Your estimate when no duration, pace or session total covers it; else null'),
      distance: z.number().nullable(),
      distanceUnit: z.enum(['km', 'mi', 'm', 'yd']).nullable(),
      paceSec: z
        .number()
        .nullable()
        .describe('Stated pace in seconds per paceUnit, e.g. 8:30 = 510'),
      paceUnit: z.enum(['km', 'mi']).nullable(),
      laps: z.number().nullable().describe('Number of pool lengths or track laps, if stated'),
      lapLength: z.number().nullable(),
      lapUnit: z.enum(['m', 'yd']).nullable(),
      exercises: z.array(
        z.object({
          name: z.string().describe('Standard exercise name, e.g. "Bench press"'),
          muscleGroups: z.array(z.enum(MUSCLE_GROUPS)),
          setGroups: z.array(
            z.object({
              sets: z.number(),
              reps: z.number().nullable(),
              load: z.number().nullable(),
              loadUnit: z.enum(['lb', 'kg']).nullable(),
              bodyweight: z.boolean(),
              durationSec: z.number().nullable(),
            }),
          ),
        }),
      ),
      assumptions: z.array(z.string()),
    }),
  ),
  note: z
    .string()
    .nullable()
    .describe('Only if something needs saying, e.g. input is not exercise'),
})
export type WorkoutParse = z.infer<typeof WorkoutParseSchema>

export const WORKOUT_SYSTEM = `You turn a person's free-text description of a workout into structured data for a personal training log. Extract what they wrote; do not invent exercises, sets or numbers, and do not do arithmetic beyond converting hours to minutes. Code does the math.

Segments:
- One segment per distinct activity. A lifting session with a cardio finisher is two segments ("resistance" + e.g. "rowing"). Several lifts in one session are one "resistance" segment with several exercises.
- activity must be one of: ${ACTIVITIES.join(', ')}.
  - resistance: weights, machines, barbell/dumbbell/kettlebell strength work with rests between sets.
  - calisthenics: bodyweight strength work (push-ups, pull-ups, dips, planks) when that is the whole session.
  - circuit: HIIT, CrossFit-style conditioning, circuits with little rest.
  - cycling = outdoors (ride, route, trail, road, a place). cycling_stationary = indoor, spin, Peloton, trainer, or "bike" with no outdoor cue (record that assumption).
  - Treadmill walking or running is walking or running. rowing = rowing machine or boat.
  - other: sports and anything not listed (say what it was in label).

Intensity (light / moderate / vigorous):
- resistance: light = machines or light weights, long rests, easy session; moderate = typical gym session; vigorous = heavy compound lifts near limit, supersets or short rests, powerlifting or bodybuilding-style hard training.
- calisthenics: light = easy or mobility work; moderate = normal sets with rest (the usual case); vigorous = only continuous, little-rest work like burpees or jumping-jack circuits.
- cardio: easy = light; zone 2, steady, conversational = moderate; tempo, hard, intervals, race = vigorous.

Duration:
- durationMin: only a duration the person stated for that activity ("~50 min" counts; "1h15" = 75). Otherwise null.
- sessionDurationMin: a stated total for a session with several activities ("60 min including 10 on the treadmill" → sessionDurationMin 60, treadmill durationMin 10, lifting durationMin null). Never copy a session total into a segment.
- estimatedDurationMin: only when nothing above covers the segment. Leave it null for resistance or calisthenics with listed sets (code estimates from the set count) and when a pace and distance are given.

Distance and pace:
- distance and distanceUnit exactly as written ("5k" = 5 km, "3 miles" = 3 mi), else null.
- paceSec and paceUnit when a pace is written ("8:30 pace" = 510 per mi unless km is written), else null.
- laps, lapLength, lapUnit for pool lengths or track laps ("40 lengths of a 25 m pool" = 40, 25, m), else null.

Sets (resistance and calisthenics):
- One setGroup per distinct prescription. Examples:
  - "bench 4x8 @ 185" → sets 4, reps 8, load 185
  - "185x5x3" → load 185, reps 5, sets 3
  - "3 sets of 10 at 135" → sets 3, reps 10, load 135
  - "135x10, 155x8, 175x6" → three setGroups of 1 set each
  - "3x8-10" → sets 3, reps 8, and the range in assumptions
  - "plank 3x60s" → sets 3, reps null, durationSec 60
- loadUnit: "lb" or "kg" only when written for that load or elsewhere in the text; otherwise null (code applies the person's unit setting).
- Bodyweight moves set bodyweight true and load null, unless extra weight is stated ("dips 3x10 +45" → load 45).
- muscleGroups: 1–3 primary groups.

Other:
- Record assumptions that affect the numbers (intensity reasoning, activity choice, rep ranges) in a few plain words.
- If the text describes no exercise, return no segments and explain briefly in note.
- Do not give health or medical advice.`

export function workoutUser(text: string): string {
  return `Workout log entry:\n"""\n${text}\n"""`
}
