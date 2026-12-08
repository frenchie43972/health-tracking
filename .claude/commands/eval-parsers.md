---
description: Run the food/workout parser fixtures against the live Claude API and report accuracy drift. Costs money.
argument-hint: "[food|workout|all]"
---

1. Confirm with the user before running. This calls the live API, which is billed. Say roughly how many fixtures will run, and which model.
2. Run `npm run eval -- $ARGUMENTS` (the default is all). The API key comes from the local `ANTHROPIC_API_KEY` environment variable; never write it to a file.
3. Report per fixture: pass/fail against the tolerance bands (e.g., kcal ±15%, protein ±15%, correct item count, correct exercise names and set counts), plus the overall pass rate compared with the last recorded run in `tests/fixtures/eval-history.json`.
4. For failures, show the input, the expected output, the actual output, and a likely cause in the prompt or schema. Suggest changes, but don't edit the prompts unless the user asks.
