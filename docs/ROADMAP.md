# Roadmap

Each milestone should be usable on its own. Check items off as they land.

## M0: Skeleton
- [x] Vite + React + TS (strict), ESLint/Prettier, Vitest
- [x] Hash router, app shell, Settings page (API keys, per-task models, profile, weigh-ins)
- [x] Dexie schema v1 + JSON export/import (merge or replace)
- [x] Claude client factory, model routing table, key test button
- [x] GitHub Actions deploy workflow (not run until the repo is pushed and Pages is enabled)
- [x] Fill in the real commands in CLAUDE.md
- [ ] Code-split the bundle (currently ~940 kB / 250 kB gzip, mostly the SDK + Zod) — do with M1 when the Log page lands

## M1: Food logging
- [ ] `parseWith(task, …)` wrapper in src/ai: always sends `output_config.effort` from the route, calls `messages.parse`, runs `assertUsable`, accepts an `AbortSignal`; parsers store the response's `msg.model`, not the route's
- [ ] USDA FoodData Central client (search + nutrient extraction) with cache in Dexie
- [ ] Food parse schema + prompt + fixtures (items → FDC match → code-scaled nutrients)
- [ ] Log screen: text box → preview with editable items → save
- [ ] Today view: totals vs. targets
- [ ] Saved foods (repeat items skip the LLM)

## M2: Workout logging
- [ ] `calc/met.ts` with a cited MET table + BMR/TDEE
- [ ] Workout parse schema + prompt + fixtures (lifting + cardio)
- [ ] Calorie-burn range in the preview, net calories on the Today view

## M3: History and insights
- [ ] History list with edit/delete/re-parse
- [ ] Trend charts (calories, protein, weight, training volume)
- [ ] AI weekly summary from computed aggregates

## M4: Chat with my data
- [ ] Read-only Dexie query tools + tool loop
- [ ] Chat UI showing tool calls and the date ranges used

## M5: Goals and coaching
- [ ] Goal definitions + progress
- [ ] In-app nudges

## M6: Imports
- [ ] Apple Health XML (streaming parse in a Web Worker)
- [ ] Garmin / Fitbit CSV
- [ ] Dedupe + undo import

## Later
- PWA / offline install, photo food logging, USDA grounding, encrypted Gist backup
