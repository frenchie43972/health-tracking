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
- `imports`: file name, type, date, record counts (for dedupe and undo).
- `savedFoods`: name and fixed nutrition, so repeat foods skip the LLM.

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
