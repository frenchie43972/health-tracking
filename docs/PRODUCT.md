# Product

## User

One person (the owner), on desktop and phone browsers. No accounts and no sharing.

## Goal

See how much **protein** and how many **calories** I eat each day, with as little effort as possible. Logging a meal should take seconds: type a sentence or snap a photo, check the preview, save.

(Scope note, 2026-12-09: the app used to also track workouts, insights, chat, goals and Apple Health imports. The owner asked for a food-only app, so those were removed. They stay in git history.)

## Features

### 1. Log a meal by text or photo
- Text: free text, e.g. `6 oz skinless chicken breast with two medium eggs over easy`.
- Photo: a picture of the meal, with an optional caption ("cooked in 1 tbsp olive oil", "ate half").
- Output: one row per food item with quantity, grams, calories, protein, carbs, fat, fiber, sodium, and a confidence level. Nutrition comes from USDA FoodData Central where there's a good match; otherwise it's an AI estimate, labeled as one.
- Assumptions are shown in the preview, and every number can be edited before saving.
- Meal type (breakfast, lunch, dinner, snack) is guessed from the time and can be changed.
- Saved foods ("my usual protein shake") skip the AI entirely.

### 2. Today
- Two progress rings: protein and calories against the daily targets, with "to go" or "goal hit".
- Carbs, fat and fiber as a small line; today's meals with their protein and calories.
- Protein for the last 7 days.

### 3. History
- 7- or 30-day charts of protein and calories per day against the targets, with averages and how many days hit the protein target.
- Each day's entries, with edit, re-parse (text entries) and delete.

### 4. Settings
- Daily protein and calorie targets.
- API keys (Anthropic, USDA), kept only in this browser.
- JSON backup and restore (browser storage can be cleared).

## Non-goals

- Workouts, steps, weight trends, device imports, coaching, chat.
- Multi-user, accounts, cloud sync. Native mobile app (the site works on a phone and could become an installable PWA).

## Open questions

- Branded/packaged foods (USDA Branded data is per-serving).
- Optional encrypted backup to a private GitHub Gist?
