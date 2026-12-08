# Architecture

## Overview

```
Browser (static SPA on GitHub Pages)
├── UI (React, hash routing)
├── ai/  ── HTTPS ──► Claude API (user's own key, from localStorage)
├── calc/  pure math: MET kcal, totals, BMR/TDEE, rolling averages
├── import/ Apple Health XML / CSV parsers (streaming, in a Web Worker)
└── db/   Dexie → IndexedDB   (the only copy of the data, plus JSON export)
```

There is no server. The only network traffic is to the Claude API, and later perhaps to USDA FoodData Central.

## Logging flow

```
text ──► ai/parseFood | ai/parseWorkout     (messages.parse + Zod schema, effort: low)
     ──► calc/* fills in derived numbers    (MET kcal, totals)
     ──► editable preview                   (assumptions + confidence shown)
     ──► user confirms ──► db (stores raw text, parsed JSON, model id, prompt version)
```

## Data model (first draft)

- `profile`: weight history, height, birth year, sex, activity level, goals.
- `foodEntries`: id, timestamp, meal, rawText, items[] (name, qty, unit, grams, kcal, protein, carbs, fat, fiber, sodium, confidence, assumptions), modelId, promptVersion.
- `workouts`: id, timestamp, rawText, type, durationMin, exercises[] (name, muscleGroups, sets[] of reps and load), intensity, met, kcalLow, kcalHigh, modelId, promptVersion.
- `weighIns`: timestamp, kg, source (manual or import).
- `imports`: file name, type, date, record counts, and (M6) the `ids` of the records added, so an import can be undone. Older records without `ids` can't be undone.
- `savedFoods`: name and fixed nutrition, so repeat foods skip the LLM.
- `weeklySummaries` (schema v2): weekStart, headline, wins, watchouts, suggestions, the exact aggregate `input` sent to the model, modelId, promptVersion. Included in the JSON backup; older backups without it still import.

Store all units in metric and convert for display.

## AI layer

- `ai/client.ts` builds an Anthropic client from the stored key (`dangerouslyAllowBrowser: true`, because this is a single-user app with the owner's key). If no key is set, the UI prompts for one.
- Parsers: one module per domain, each with a Zod output schema, a versioned system prompt, and a fixtures file.
- Insights: code computes the aggregates, and the model writes the narrative from them.
- Chat: a client-side tool loop. Tools are read-only queries over Dexie that return compact JSON. Cap the number of iterations and show tool calls in the UI.
- Errors: typed SDK errors are mapped to friendly messages (bad key, rate limit, offline). Check `stop_reason` before reading results.

## Deployment

A GitHub Actions workflow builds on push to `main` and deploys `dist/` with `actions/deploy-pages`. The workflow passes `--base=/<repo-name>/` to the build. Production builds get a Content-Security-Policy meta tag (in `vite.config.ts`) that only allows network calls to Anthropic and USDA FDC.

**Origin caveat:** every project site under `https://<user>.github.io/` shares one browser origin, so any page you publish there from any repo could read this app's localStorage (API keys) and IndexedDB. Either give the app its own custom domain or subdomain (Pages settings + `public/CNAME`), or never host third-party or untrusted content on this GitHub account's Pages.

## Decisions

| # | Decision | Why |
|---|----------|-----|
| 1 | Static SPA with no backend | GitHub Pages hosting; single user |
| 2 | IndexedDB + JSON export | Data stays local; export is the backup |
| 3 | Browser-side Claude calls with the user's own key | No server to keep a secret on; the owner is the only user |
| 4 | LLM extracts, code computes | Reproducible, testable numbers; fewer arithmetic errors from the model |
| 5 | Confirm before save, store raw text | Catch errors and allow re-parsing when prompts improve |
| 6 | Right-sized model per task (`src/ai/models.ts`) | Sonnet for food/insights/chat, Haiku for workouts and nudges; change only with eval evidence |
| 7 | USDA FoodData Central first, LLM estimate as fallback | Most accurate free source; the LLM handles splitting text into items, portions and matching |

## Food parsing with USDA grounding (M1)

```
text ─► Sonnet: items[] {name, grams, cookingMethod, addedFats[], fdcSearchQuery}
     ─► FDC /foods/search per item (Foundation + SR Legacy data first)
     ─► Sonnet picks the best candidate (or "none") with a short reason
     ─► calc: nutrients = per100g × grams/100   (code, not the model)
     ─► unmatched items: LLM estimate, flagged source:"llm-estimate"
```

FDC notes: the key is sent as the `api_key` query param (USDA's documented method; the `X-Api-Key` header fails the browser CORS preflight). Without a personal key the app uses USDA's public `DEMO_KEY` (very rate-limited). Search is restricted to Foundation, SR Legacy and Survey (FNDDS), whose values are per 100 g. Results are cached in IndexedDB (`fdcCache`) for 30 days. If USDA fails, all items fall back to flagged estimates with a warning instead of failing the whole entry.

## Energy math (M2)

- Workout burns are **active calories**: (MET − 1) × kg × h, using 2011 Compendium MET values. Subtracting the resting 1 MET avoids double-counting energy already in BMR, and matches what trackers call "active energy". Shown as a range: ±25% for lifting, ±15% for paced running/walking, ±20% otherwise, wider when the duration was estimated.
- Pace beats the intensity label for running, walking and outdoor cycling when distance and a stated duration are both known. Implausible speeds (likely typos) fall back to intensity with a note.
- BMR is Mifflin–St Jeor; maintenance (TDEE) uses the conventional 1.2–1.9 activity factors, which already include habitual exercise. The Today view's net calories subtract logged workouts from food eaten, so it pairs with a sedentary baseline (BMR × 1.2), not the activity-adjusted TDEE.
- The body weight used is the weigh-in nearest the workout's time (latest at or before it).

## History and insights (M3)

- History groups entries by local day, 30 days at a time. Edit opens the same preview used for logging; re-parse sends the stored raw text through the current prompt and model, then shows the result as a preview before anything is overwritten. Re-parsing a workout keeps the original id, timestamp and the body weight its burn was computed with.
- `calc/trends.ts` is pure: calendar-day series (a day with no food entries is *not logged*, not zero, so averages use logged days only), trailing 7-day means, last-weigh-in-per-day weight with a 7-day average, volume load (Σ reps × kg) and weekly working sets per muscle group.
- Charts (Recharts, lazy-loaded with the Insights route): one axis per chart, a legend for 2+ series, a calorie or protein target as a reference line, and a "Show as table" view on every chart.
- Weekly summary: `periodStats` computes this week's and last week's numbers in code, converted to the person's units, including the derived fields the model would otherwise have to calculate: week-over-week weight change (this week's average weigh-in vs the 7 days before; non-overlapping windows), whether that change is within 0.5 kg of normal fluctuation, and whether fewer than 4 days were logged. For a week still in progress, both weeks cover the same first N days. Only those aggregates (no raw text, no individual entries) go to Sonnet 5.5 at medium effort, which writes a headline plus at most three wins, watch-outs and suggestions. The prompt forbids arithmetic, medical advice and over-reading weight noise. Each stored summary keeps the exact input it was written from. A unit test checks that every field the prompt names exists in that input; synthetic cases live in `tests/fixtures/insights.json`.

## Chat with my data (M4)

- A manual tool loop (`src/ai/chat/loop.ts`) on `messages.create`, rather than the SDK's beta tool runner, so the app owns the step cap, cancellation, and showing each lookup as it happens. Sonnet 5.5 at medium effort, `strict` tools, `tool_choice` auto.
- Up to 6 model calls may use tools per question; the last two carry an "answer now" note. If the model still asks for tools, those aren't run: their calls are closed and one final call with `tool_choice: none` answers from what was gathered. An empty reply is never stored (it would break the next request).
- Tools (`src/ai/chat/tools.ts`) are read-only Dexie queries returning compact JSON, with every average, total, count, difference and change computed in code: `get_overview` (date span per data type), `get_nutrition_summary` (averages, totals, highest/lowest day, target days; lifting/cardio/workout/rest-day filters; optional comparison range with differences), `get_daily_totals` (≤ 93 days), `get_food_entries` (search, totals over all matches, ≤ 50 listed), `get_workouts` (summary plus ≤ 50), `get_weight` (7-day-average change and first-to-last change). Inputs are validated with Zod; bad dates, oversized ranges and storage errors come back as `is_error` results.
- Caching: tools and the system prompt are byte-identical on every call and end at a cache breakpoint; today's date and units follow in a second system block. A second, rolling breakpoint sits on the newest message so earlier steps are read from cache.
- History lives only in memory. The last few exchanges are re-sent for follow-ups, with their old lookup results replaced by a placeholder (the model looks again when needed).
- `tests/fixtures/chat.json` fingerprints the prompt and tool definitions; a test fails if they change without a `CHAT_PROMPT_VERSION` bump.

## Goals and nudges (M5)

- Goals live in `profile.goals` (no schema migration: new optional field `weeklyChangeKg`): daily calories and protein, workouts per week, target weight, weekly pace. Edited on the Goals page; Settings no longer holds targets.
- `calc/goals.ts` is pure: progress for today and the week so far, workouts in the last 4 weeks, 7-day average weight (last weigh-in per day), and a weight trend (least-squares slope over 28 days; needs 4+ weigh-in days over 14+ calendar days).
- Suggested calorie target = maintenance (Mifflin–St Jeor × activity factor) + pace × 7700 kcal/kg ÷ 7, never below resting energy or 1,200/1,500 kcal (women/men; NHLBI 1998, AHA/ACC/TOS 2013). Paces over ~1% of body weight a week are marked and disabled; targets below BMI 18.5 get a note. Protein guidance is 1.4–2.0 g/kg (ISSN 2017), using the weight at BMI 25 above BMI 30.
- Nudges (`coaching/nudges.ts`) are deterministic templates over that progress, not LLM output: the numbers come from code and the wording is fixed, so they're instant, free and predictable. Time-aware (no protein shortfall before 2 pm, light-day check only in the evening), silent when nothing is logged, dismissible until the next day (dismissals in localStorage). The `nudge` model route stays unused for now.

## Apple Health import (M6)

- **Input:** the `export.zip` the iPhone Health app produces (or the `export.xml` inside it). Exports can run to several GB, so nothing loads the whole file. `src/import/appleHealth/zip.ts` reads the ZIP's central directory with `Blob.slice` (ZIP64 included) and streams the entry through the browser's `DecompressionStream`, so no ZIP library is needed. `scanner.ts` is a chunk-fed tag scanner that parses only body-mass `<Record>`s and `<Workout>`s (old attribute totals and the newer `<WorkoutStatistics>`; statistics nested in `<WorkoutActivity>` are skipped so they don't double-count) and skips the rest with a prefix check. All of this runs in a Web Worker (`worker.ts`).
- **Plan, then confirm:** `plan.ts` is pure. It maps HealthKit activity types to app activities (unknown → `other`, indoor cycling → stationary) and computes burn with `estimateBurn` (intensity assumed moderate; pace from the recorded distance). The device's own active-energy figure goes into `assumptions` and is not used, so imported and logged workouts are estimated the same way. Dedupe: a weigh-in within 60 min of one already kept counts as the same weigh-in; a workout of the same kind (resistance/cardio/other) starting within 10 min, or overlapping at least half of the shorter one, counts as the same workout. Ids are deterministic (`ah-weight-<ts>`, `ah-workout-<ts>-<type>`), so importing the same file again adds nothing. Workouts before the first known weight are skipped and reported.
- **Write and undo:** `apply.ts` writes in one transaction and records the ids. Undo deletes exactly those ids, including any later edits to them. Imported workouts have no free text, so History hides Re-parse for them. `rawText` leaves out the device name (often "<first name>'s iPhone").

