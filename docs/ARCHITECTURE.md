# Architecture

The app is food-only: log a meal by text or photo, see protein and calories per day. (Workouts, insights, chat, goals and Apple Health import were removed on 2026-12-09 at the owner's request; they're in git history up to commit 8baf2a6.)

## Overview

```
Browser (static SPA on GitHub Pages)
├── UI (React, hash routing): Today · Log · History · Settings
├── ai/        ── HTTPS ──► Claude API (owner's key, from localStorage)
├── nutrition/ ── HTTPS ──► USDA FoodData Central (owner's key or DEMO_KEY)
├── calc/      pure math: per-100 g scaling, totals, day totals and averages
└── db/        Dexie → IndexedDB (the only copy of the data, plus JSON export)
```

There is no server.

## Logging flow

```
text or photo ─► Sonnet 5.5 (low effort): items[] {name, quantity, unit, grams, fdcQuery, estimate}
              ─► FDC /foods/search per item (Foundation, SR Legacy, Survey; per 100 g)
              ─► Sonnet picks the best candidate (or none) with a confidence
              ─► calc: nutrients = per100g × grams / 100   (code, not the model)
              ─► unmatched items: the model's estimate, flagged source "llm-estimate"
              ─► editable preview ─► user confirms ─► db
```

- Weights stated in g/oz/lb/kg are converted to grams in code; the model's grams are ignored for those.
- **Photos:** the image is downscaled in the browser (≤ 1568 px and ≤ 1.15 MP, JPEG; re-encoding drops EXIF/GPS) and sent as an image block with the caption after it. The photo prompt is the text prompt plus a Photos section (`food-photo-v1+food-v2`). Photo portions are never "high" confidence. The photo isn't stored: the record keeps the caption as `rawText` and `inputKind: "photo"`, and re-parse is hidden for it.

FDC notes: the key is sent as the `api_key` query param (USDA's documented method; the `X-Api-Key` header fails the browser CORS preflight). Without a personal key the app uses USDA's public `DEMO_KEY` (very rate-limited). Search is restricted to Foundation, SR Legacy and Survey (FNDDS), whose values are per 100 g. Results are cached in IndexedDB (`fdcCache`) for 30 days. If USDA fails, all items fall back to flagged estimates with a warning instead of failing the whole entry.

## Data model

- `foodEntries`: id, timestamp, meal, rawText, items[] (name, qty, unit, grams, kcal, protein, carbs, fat, fiber, sodium, source, fdcId, confidence, assumptions), modelId, promptVersion, inputKind.
- `savedFoods`: name and fixed items, so repeat foods skip the AI.
- `profile`: `goals.dailyProteinG` and `goals.dailyKcal` are the only fields the app uses now.
- `fdcCache`: USDA search results (30 days; not in the backup).
- `workouts`, `weighIns`, `imports`, `weeklySummaries`: no longer used by the UI, but the tables and schemas stay so existing data and older backups still load (no migration needed).

Store units in metric and convert for display.

## AI layer

- `ai/client.ts` builds an Anthropic client from the stored key (`dangerouslyAllowBrowser: true`, because this is a single-user app with the owner's key).
- `ai/parse.ts` is the one structured-output call: `messages.parse` + Zod, route model and effort always sent, `stop_reason` checked first.
- One task route, `foodParse` (Sonnet 5.5, low effort), overridable under Settings → Advanced.

## UI

- Protein is blue and calories orange everywhere (dataviz reference palette slots 1–2, validated for light and dark).
- Today: two SVG progress rings (count-up numbers, a small celebration when protein is hit), meals, and a 7-day protein chart.
- History: 7/30-day bar charts with the target as a dashed line, per-bar tooltips (hover or keyboard focus), average tiles, and the day list as the table view.
- Phones: bottom tab bar with a centered + for logging; Settings is a gear in the corner.
- All motion respects `prefers-reduced-motion`.

## Deployment

A GitHub Actions workflow builds on push to `main` and deploys `dist/` with `actions/deploy-pages`. The workflow passes `--base=/<repo-name>/` to the build. Production builds get a Content-Security-Policy meta tag (in `vite.config.ts`) that only allows network calls to Anthropic and USDA FDC.

**Origin caveat:** every project site under `https://<user>.github.io/` shares one browser origin, so any page you publish there from any repo could read this app's localStorage (API keys) and IndexedDB. Either give the app its own custom domain or subdomain (Pages settings + `public/CNAME`), or never host third-party or untrusted content on this GitHub account's Pages.

## Decisions

| # | Decision | Why |
|---|----------|-----|
| 1 | Static SPA with no backend | GitHub Pages hosting; single user |
| 2 | IndexedDB + JSON export | Data stays local; export is the backup |
| 3 | Browser-side Claude calls with the owner's key | No server to keep a secret on |
| 4 | LLM extracts, code computes | Reproducible, testable numbers |
| 5 | Confirm before save, store raw text | Catch errors and allow re-parsing when prompts improve |
| 6 | Sonnet 5.5 at low effort for food | Portions, cooking fats and USDA matching need accuracy; change only with eval evidence |
| 7 | USDA FoodData Central first, LLM estimate as fallback | Most accurate free source |
| 8 | Food only (2026-12-09) | The owner wants protein and calories, not a fitness app |
