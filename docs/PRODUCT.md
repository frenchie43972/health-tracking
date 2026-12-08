# Product

## User

One person (the owner), on desktop and phone browsers. No accounts and no sharing.

## Goals

1. Logging food or a workout should take seconds: type a sentence, check the preview, save.
2. Get honest estimates: calories in, calories out, and protein, each with clear uncertainty.
3. Turn the log into useful feedback: trends, weekly summaries, answers to questions, and progress toward goals.

## Core features

### 1. Natural-language food logging
- Input: free text, e.g. `6 oz skinless chicken breast with two medium eggs over easy`.
- Output: one row per food item with quantity and unit (normalized to grams where possible), calories, protein, carbs, fat, fiber, sodium, and a confidence level.
- Cooking method counts: "over easy" implies added fat, and "fried" differs from "grilled".
- Assumptions are shown in the preview (e.g. "assumed 1 tsp butter for over-easy eggs"), and every number can be edited.
- Meal type (breakfast, lunch, dinner, snack) is inferred from the time and can be overridden.
- Later: saved foods and recipes ("my usual protein shake") skip the LLM entirely.

### 2. Natural-language workout logging
- Lifting: `bench 4x8 @ 185, OHP 3x10 @ 95, dips 3x12, ~50 min` → exercises, sets, reps, load, plus estimated duration and intensity.
- Cardio: `ran 5k in 27 min`, `45 min zone 2 bike`.
- **Calories burned** = MET × body weight (kg) × hours, where:
  - the LLM classifies intensity (light / moderate / vigorous resistance training, or a cardio type and pace) and estimates active duration if it wasn't given;
  - code looks up the MET value (Compendium of Physical Activities) and does the math;
  - the result is shown as a range, because lifting estimates are rough.
- Requires a profile: body weight (kept current as you log weigh-ins), height, age, sex. These feed MET and BMR/TDEE.

### 3. Insights and trends
- Dashboard: daily calories in vs. estimated out, protein vs. target, rolling 7-day averages, workout volume per muscle group.
- Weekly summary: AI-written from aggregates the code has already computed (the model doesn't do the arithmetic).

### 4. Chat with my data
- Questions like "How much protein did I average on lifting days in November?"
- The model answers through tools that query local data; answers cite the date ranges they used.

### 5. Goals and coaching
- Goals: daily protein, a calorie target or deficit, workouts per week, a weight trend.
- Nudges appear in the app, e.g. "You're 40 g short on protein today." General wellness only, never medical advice.

### 6. Import and backup
- Import: Apple Health export (XML), Garmin/Fitbit CSV, for weight, workouts and steps.
- Full JSON export/import as a backup (browser storage can be cleared).

## Non-goals (for now)

- Multi-user, accounts, cloud sync, live device API sync.
- Native mobile app (the site should still work well on a phone and be installable as a PWA later).
- Sleep, vitals, mood and medication tracking (could come later).
- Barcode scanning and photo-based food logging (photos are a possible later feature, since Claude accepts images).

## Open questions

- ~~USDA grounding?~~ **Decided:** yes. FoodData Central is the main source for nutrition numbers; LLM estimates are the flagged fallback.
- ~~Model cost?~~ **Decided:** each task gets a right-sized model (see CLAUDE.md), and the owner's $100/month of credits covers it.
- Should optional encrypted backup go to a private GitHub Gist?
