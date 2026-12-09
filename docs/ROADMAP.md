# Roadmap

Each milestone should be usable on its own. Check items off as they land.

> **2026-12-09: scope cut to food only.** The owner wants protein and calories per day, not a fitness app. Workouts (M2), insights and weekly summaries (M3), chat (M4), goals and nudges (M5) and Apple Health import (M6) were removed from the app; they're kept below as history and in git up to commit 8baf2a6. The UI was redesigned around Today (progress rings), Log (text or photo) and History (charts).

## Now
- [x] Food-only app: Today rings + 7-day protein, Log by text or photo, History charts, targets in Settings
- [ ] Branded / packaged foods
- [ ] Photo eval with public-domain meal photos
- [ ] PWA install (add to home screen, works offline for viewing)

## M0: Skeleton
- [x] Vite + React + TS (strict), ESLint/Prettier, Vitest
- [x] Hash router, app shell, Settings page (API keys, per-task models, profile, weigh-ins)
- [x] Dexie schema v1 + JSON export/import (merge or replace)
- [x] Claude client factory, model routing table, key test button
- [x] GitHub Actions deploy workflow (not run until the repo is pushed and Pages is enabled)
- [x] Fill in the real commands in CLAUDE.md
- [x] Code-split the bundle: Log/Settings lazy-load the SDK (first load ~161 kB gzip, was 252)

## M1: Food logging
- [x] `parseWith` wrapper (src/ai/parse.ts): route model + effort always sent, structured output, `assertUsable`, AbortSignal; records store the response's model
- [x] USDA FoodData Central client (src/nutrition/fdc.ts) with 30-day IndexedDB cache, DEMO_KEY fallback
- [x] Food pipeline (src/nutrition/analyzeFood.ts): split → FDC search → match → code-scaled nutrients; estimates flagged when unmatched
- [x] Log screen: text → editable preview (grams rescale from density) → save
- [x] Today view: totals vs. calorie/protein targets, entries by meal, delete
- [x] Saved foods / favorites (skip the LLM)
- [x] Eval: tests/fixtures/food.json + `npm run eval` (live, costs money)
- [x] food-v2 after review: stated cooking fat as its own item, weight units converted in code, per-item USDA fallback, low-confidence matches → estimates, missing-nutrient notes, Today rolls over at midnight
- [x] Run the eval with a real key: 11/11 on Sonnet 5.5 (low), food-v2, all items USDA-matched (2026-12-08). Added retries for USDA's intermittent empty HTTP 400s
- [ ] Branded foods (FDC Branded data uses per-serving labels; needs its own handling)
- [x] Log food from a photo (`food-photo-v1`): the photo is shrunk in the browser (EXIF stripped), Claude lists the items and estimates portions, then the same USDA match path runs. Photo portions are never rated high confidence. The photo isn't stored.
- [ ] Photo eval: a few public-domain meal photos with expected items and gram ranges

## M2: Workout logging (removed 2026-12-09)
- [x] `calc/met.ts` with a cited MET table (2011 Compendium; codes checked by health-math review) + Mifflin–St Jeor BMR/TDEE (`calc/energy.ts`)
- [x] Workout parse schema + prompt + fixtures (lifting + cardio); code derives pace, laps, session splits, lifting duration
- [x] Calorie-burn range in the preview, net calories on the Today view
- [ ] Run `npm run eval:workout` with a real key and tune the prompt if anything fails
- [ ] Optional: corrected METs using the person's own BMR instead of 1 kcal/kg/h (Compendium guidance)

## M3: History and insights (insights removed 2026-12-09)
- [x] History list with edit/delete/re-parse
- [x] Trend charts (calories, protein, weight, training volume)
- [x] AI weekly summary from computed aggregates

## M4: Chat with my data (removed 2026-12-09)
- [x] Read-only Dexie query tools + tool loop
- [x] Chat UI showing tool calls and the date ranges used

## M5: Goals and coaching (removed; targets now in Settings)
- [x] Goal definitions + progress
- [x] In-app nudges

## M6: Imports (removed 2026-12-09)
- [x] Apple Health export (`export.zip` or `export.xml`), streamed in a Web Worker: weigh-ins and workouts, including what Fitbit and other apps sync into Apple Health
- [x] Dedupe + undo import
- [ ] Steps and sleep from Apple Health (needs new tables, Dexie v3)
- [ ] Garmin CSV / Google Takeout (Fitbit) if needed

## Later
- Encrypted Gist backup
