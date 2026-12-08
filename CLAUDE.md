# CLAUDE.md

Guidance for Claude Code (and other agents) working in this repo.

## What this is

A **personal, single-user AI health tracker**, published as a static site on **GitHub Pages**.
The core interaction is natural-language logging:

- Food: "6 oz skinless chicken breast with two medium eggs over easy" → itemized calories, protein, carbs, fat, fiber, sodium.
- Workouts: "Push day: bench 4x8 @ 185, OHP 3x10 @ 95, dips 3x12, ~50 min" → structured sets plus estimated calories burned.

On top of the log there are insights and trends, a "chat with my data" view, and goals with coaching nudges.
Product details: [docs/PRODUCT.md](docs/PRODUCT.md). Design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Milestones: [docs/ROADMAP.md](docs/ROADMAP.md).

## Hard constraints (read before writing code)

1. **No backend.** GitHub Pages serves static files only. Don't add servers, serverless functions, or a database service. Everything runs in the browser.
2. **Data stays in the browser.** All health data lives in IndexedDB (via Dexie). The repo is likely public, so **never commit personal health data, export files, or API keys**. Test fixtures must be made up.
3. **The user brings their own API key.** The Anthropic key is entered in the app's Settings and kept in `localStorage`. It is never read from `.env` at build time, because Vite would inline it into the public bundle. The SDK client is created with `dangerouslyAllowBrowser: true`. That is acceptable only because this is a single-user app holding the owner's own key. Keep the comment that says so next to that line.
4. **The LLM parses; code computes.** Wherever a formula exists, the model extracts structure (exercises, sets, durations, quantities) and deterministic TypeScript does the math (MET calories, totals, unit conversion, trends). The model estimates numbers directly only where no formula exists (e.g., nutrition for a described food) and must return them in a validated schema.
5. **Show the work and confirm before saving.** Every AI-parsed entry appears as an editable preview before it is written. Each stored record keeps the original text, the parsed result, the model ID, and a confidence or range, so it can be audited and re-parsed later.
6. **Not medical advice.** Coaching and insights stay general wellness. No diagnoses, medication guidance, or claims of clinical accuracy. Calorie numbers are labeled as estimates.

## Stack

- **Vite + React + TypeScript** (strict mode), deployed to GitHub Pages by a GitHub Actions workflow. Set `base` in `vite.config.ts` to the repo name.
- **Dexie** (IndexedDB) for storage, with versioned schema migrations in `src/db/`.
- **Zod** for every schema: DB records, LLM outputs, import formats. The Zod schema is the source of truth for types.
- **@anthropic-ai/sdk** for Claude. Structured outputs use `client.messages.parse()` with `output_config.format: zodOutputFormat(schema)`.
- **Recharts** for charts. **Vitest** + Testing Library for tests.
- Routing: hash router (GitHub Pages has no SPA fallback).

## Claude API conventions

- **Use the right-sized model for each task** (owner's rule: "no flamethrower to light a candle"). The routing table lives in `src/ai/models.ts` and can be overridden per task in Settings. Defaults:

  | Task | Model | Effort | Why |
  |------|-------|--------|-----|
  | Food parsing + matching to USDA foods | `claude-sonnet-5-5` | low | Accuracy matters: portion sizes, cooking fats, choosing the right USDA match |
  | Workout parsing (exercises, sets, intensity) | `claude-haiku-5-5` | low | Structured extraction; code does the calorie math |
  | Nudges, short labels | `claude-haiku-5-5` | low | Trivial text |
  | Weekly insights, chat with my data | `claude-sonnet-5-5` | medium | Reasoning over aggregates, tool use |
  | Anything else | Opus 5.5 is available only as a manual override | | Upgrade a task only when evals show Sonnet falling short |

  Change a default only with evidence from `npm run eval`. Use exact model IDs and never add date suffixes.
- Control depth with `output_config.effort`, not thinking settings. Don't send `thinking: {type: "disabled"}` (it returns 400 on Sonnet 5.5 and Opus 5.5).
- **Nutrition accuracy:** a USDA FoodData Central lookup comes first. The LLM splits the text into items with gram weights and picks the best FDC match; code scales the USDA per-100 g values. The LLM's own estimate is used only when no good match exists, and is flagged `source: "llm-estimate"`. The FDC key (free from api.data.gov) is stored in Settings, like the Anthropic key.
- Never use assistant prefill or forced `tool_choice` (`any`/`tool`); both return 400 on current models. Use structured outputs, or `tool_choice: auto` with `strict: true` tools.
- Always check `stop_reason` (`refusal`, `max_tokens`) before reading content. Handle SDK errors with typed classes (`Anthropic.RateLimitError`, `Anthropic.AuthenticationError`, …), not string matching.
- Prompts live in `src/ai/prompts/` as versioned constants. Keep the system prompt stable and byte-identical across calls so prompt caching works; put volatile data (today's date, the user's profile) after the cached prefix.
- "Chat with my data" uses **client-side tools** that query IndexedDB (e.g. `get_daily_totals`, `get_workouts`). Send the model aggregates through tools; never dump the whole database into the prompt.

## Project layout (target)

```
src/
  ai/          # Claude client factory, prompts/, parsers (food, workout), chat tools
  calc/        # pure functions: MET calories, macro totals, unit conversion, trends
  db/          # Dexie schema, migrations, repositories
  import/      # file importers (Apple Health XML, Garmin/Fitbit CSV), streaming parsers
  features/    # UI by feature: log/, history/, insights/, chat/, goals/, settings/
  schemas/     # Zod schemas shared across layers
tests/fixtures/  # synthetic inputs + expected parses (no real personal data)
docs/
```

## Commands

```
npm install
npm run dev        # local dev server at http://localhost:5173 (also .claude/launch.json "dev")
npm run build      # tsc -b + vite build
npm test           # vitest run (jsdom + fake-indexeddb; no network, AI calls are mocked)
npm run lint       # eslint
npm run format     # prettier
npm run eval       # LIVE food-pipeline accuracy check vs tests/fixtures/food.json. Costs money; ask first.
                   # Needs ANTHROPIC_API_KEY (env) and optionally FDC_API_KEY; `npm run eval -- rice banana` for a subset,
                   # `-- --model claude-haiku-5-5 --effort medium` to compare routes.
npm run eval:workout  # LIVE workout-parse check vs tests/fixtures/workout.json (Haiku). Costs money; ask first.
```

Deploy: pushing to `main` runs `.github/workflows/deploy.yml` (lint, test, build with `--base=/<repo>/`, deploy to Pages). One-time setup: repo Settings → Pages → Source: **GitHub Actions**.

Testing notes: lazy routes (Log, Settings) compile on first use in Vitest, so the first `findBy…` on them needs `{ timeout: 5000 }`. Give each Dexie test its own DB name (`new HealthDB('test-x')`) and delete it afterwards. Forms keyed on `profile.updatedAt` remount after a save, so assert on their messages inside `waitFor`, not with `findBy…` + a separate expect.

## Working rules for agents

- Run `npm run build` and `npm test` before calling work done. Unit tests never hit the network; mock the Claude client.
- `src/calc/` is pure and fully unit-tested. If you change a formula, cite the source (e.g., the Compendium of Physical Activities MET value) in a comment.
- A change to an LLM schema or prompt bumps its version constant and updates the fixtures in `tests/fixtures/`.
- Changing the Dexie schema means adding a migration. Never edit a released version in place.
- Keep the data export/import (JSON backup) working. It is the only backup, since browser storage can be wiped.
- Don't add dependencies casually. Explain why in the PR or commit message.
- Specialized reviewers in `.claude/agents/`: `llm-integration-reviewer`, `privacy-reviewer`, `health-math-reviewer`. Use them on changes in their areas.
