---
description: Pick up the next unchecked item(s) from docs/ROADMAP.md, plan, implement with tests, review, and check them off.
argument-hint: "[optional: specific roadmap item]"
---

1. Read CLAUDE.md, docs/ROADMAP.md, and the relevant parts of docs/ARCHITECTURE.md and docs/PRODUCT.md.
2. Choose the target: $ARGUMENTS if given, otherwise the first unchecked item in the earliest unfinished milestone. Say which item you picked and summarize your plan in a few lines before writing code.
3. Implement it, with tests written alongside. Keep `src/calc/` pure, and route all LLM output through Zod schemas.
4. Run `npm run build` and `npm test`, and fix failures.
5. Run the matching reviewers from `.claude/agents/` on the change: `llm-integration-reviewer` for src/ai, `health-math-reviewer` for src/calc or nutrition fixtures, and always `privacy-reviewer`. Fix any real findings.
6. Check the item off in docs/ROADMAP.md and update docs if the design changed. Don't commit unless asked.
