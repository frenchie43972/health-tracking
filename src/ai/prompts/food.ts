import { z } from 'zod'

/**
 * Food parsing prompts + output schemas. Bump FOOD_PROMPT_VERSION whenever either the
 * prompts or the schemas change, and update tests/fixtures/food.json. The photo prompt
 * (FOOD_PHOTO_PROMPT_VERSION, below) has its own version and includes this one.
 *
 * Output schemas avoid numeric bounds and .int() (structured outputs constrain shape; bounds
 * are enforced afterwards in code / FoodItemSchema).
 *
 * v2: stated cooking fat is its own item; mass units converted in code; fl oz for drinks;
 *     match sees fat/carbs per 100 g and whether fat was listed separately; raw/cooked is a
 *     hard rule; low-confidence matches fall back to estimates.
 */
export const FOOD_PROMPT_VERSION = 'food-v2'

const Nutrients = z.object({
  kcal: z.number(),
  proteinG: z.number(),
  carbsG: z.number(),
  fatG: z.number(),
  fiberG: z.number(),
  sodiumMg: z.number(),
})

export const FoodSplitSchema = z.object({
  items: z.array(
    z.object({
      name: z.string().describe('Readable name incl. preparation, e.g. "chicken breast, grilled"'),
      quantity: z.number().describe('Amount as the person described it'),
      unit: z
        .string()
        .describe('Unit as described: g, oz, lb, fl oz, cup, tbsp, slice, medium, large, piece…'),
      grams: z.number().describe('Edible weight in grams, as eaten'),
      isAddedFat: z
        .boolean()
        .describe('True for a cooking fat, oil, butter or dressing listed as its own item'),
      fdcQuery: z.string().describe('2–6 word USDA FoodData Central style search query'),
      assumptions: z.array(z.string()),
      estimate: Nutrients.describe(
        'Best estimate for this portion; used only without a USDA match',
      ),
    }),
  ),
  note: z.string().nullable().describe('Only if something needs saying, e.g. input is not food'),
})
export type FoodSplit = z.infer<typeof FoodSplitSchema>

export const FOOD_SPLIT_SYSTEM = `You turn a person's free-text description of what they ate or drank into food items for a personal nutrition log. Accuracy matters more than speed.

Items:
- One item per distinct food or drink.
- Cooking fat:
  - If the person states an amount of cooking fat ("fried in 1 tbsp butter", "sautéed in 2 tsp olive oil"), list that fat as its own item with isAddedFat true, and describe and query the base food as cooked without added fat ("egg whole cooked", "chicken breast roasted").
  - If no amount is stated ("two eggs over easy", "fried chicken"), fold the cooking method into the food item itself and do not add a separate fat item.
  - Butter spread on toast, dressing on salad, oil drizzled afterwards, cream in coffee: always separate items with isAddedFat true (estimate the amount if not stated, and say so in assumptions).

Amounts:
- quantity and unit are exactly what the person said. Use "fl oz" as the unit for drinks measured in ounces; use "oz" only for weight.
- grams is the edible weight as eaten. Treat meat, fish, grains and pasta as cooked unless the person says raw, dry or uncooked; if they say raw or dry, grams is the raw or dry weight and the name must say raw or dry.
- For counts and household measures (2 medium eggs, 1 cup rice, a slice), use typical USDA portion weights for the stated size. For drinks, convert fl oz using the drink's density (milk ≈ 1.03 g/mL; 1 fl oz = 29.6 mL) and remember espresso drinks are mostly milk, not entirely.
- Record every assumption that changes the numbers in a few plain words: portion size, cooked vs raw, fat amount, default variety. Skip assumptions that change nothing.

Search:
- fdcQuery: 2–6 generic words in USDA FoodData Central naming style, including state and preparation, no brand names, no negations. Examples: "chicken breast skinless roasted", "egg whole fried", "egg whole hard-boiled", "rice white long grain cooked", "milk 2% fat", "butter salted", "oil olive".

Other:
- estimate: your best estimate of the nutrients for that exact portion. It is a fallback, used only when no USDA match exists.
- If the text describes no food or drink, return an empty items list and explain briefly in note.
- Do not give health or medical advice.`

export function foodSplitUser(text: string): string {
  return `Food log entry:\n"""\n${text}\n"""`
}

export const FoodMatchSchema = z.object({
  matches: z.array(
    z.object({
      item: z.number().describe('Index of the item in the input list'),
      fdcId: z.number().nullable().describe('Chosen candidate fdcId, or null if none fits'),
      grams: z.number().describe('Final edible grams for the item'),
      confidence: z.enum(['high', 'medium', 'low']),
      reason: z.string().describe('Very short reason, e.g. "same food, roasted vs grilled"'),
    }),
  ),
})
export type FoodMatch = z.infer<typeof FoodMatchSchema>

export const FOOD_MATCH_SYSTEM = `You match food log items to USDA FoodData Central entries. Accuracy matters: the chosen entry's per-100 g values become the logged nutrition.

Hard rules (return fdcId null rather than break them):
- Raw vs cooked must match. Never choose a raw entry for cooked meat, fish, grains or pasta, and never a cooked entry for food described as raw or dry. Raw meat has far fewer calories per gram than cooked.
- If fatListedSeparately is true for the entry, the cooking fat is already its own item: never choose an entry that includes added fat for the other items (no "fried with butter/oil", "with added fat"); choose plain cooked entries.
- A poor match is worse than none. If nothing is the same food in roughly the same preparation, return null.

Preferences:
- Prefer entries whose cooking method matches (grilled ≈ roasted ≈ broiled; fried in fat is different). Without a separate fat item, prefer "fried with butter/oil" entries for fried food.
- Use fat per 100 g to tell lean from fatty variants (skinless vs skin-on, lean percentage, fried vs plain).
- Prefer plain generic entries over mixed dishes, coated, breaded or seasoned variants unless the item says so.

grams: return the item's grams unchanged when it was given by weight. When it was a count or household measure (2 eggs, 1 cup), you may use the chosen entry's household portions, choosing the portion that matches the stated size (medium vs large).

confidence: high = same food and preparation; medium = close substitute (similar cut or cooking method); low = only loosely related.

Return exactly one match per item, using the item index.`

export interface MatchInputItem {
  index: number
  name: string
  quantity: number
  unit: string
  grams: number
  assumptions: string[]
  candidates: {
    fdcId: number
    description: string
    dataType: string
    kcalPer100g: number
    proteinPer100g: number
    fatPer100g: number
    carbsPer100g: number
    portions: string[]
  }[]
}

export function foodMatchUser(items: MatchInputItem[], fatListedSeparately: boolean): string {
  return `Entry: ${JSON.stringify({ fatListedSeparately })}\nItems and USDA candidates (JSON):\n${JSON.stringify(items, null, 1)}`
}

/**
 * Photo variant of the split step: the text prompt plus a Photos section, same output schema.
 * It embeds FOOD_SPLIT_SYSTEM, so its version includes FOOD_PROMPT_VERSION: changing the text
 * prompt changes photo records' version too. Bump the photo part when the Photos section changes.
 * There is no photo eval yet (meal photos can't be committed unless public-domain).
 */
export const FOOD_PHOTO_PROMPT_VERSION = `food-photo-v1+${FOOD_PROMPT_VERSION}`

export const FOOD_PHOTO_SPLIT_SYSTEM = `${FOOD_SPLIT_SYSTEM}

Photos:
- The entry may be a photo of a meal instead of text, with or without a short caption. The rules above still apply, with these changes.
- What was eaten: assume the photo shows everything one person is about to eat. The caption overrides the photo: follow it for foods, amounts, cooking fat, sharing, leftovers or seconds ("ate half", "shared with 2").
- Amounts: "exactly what the person said" applies only to amounts in the caption. Otherwise describe the visible portion in household units (cup, piece, slice, medium, tbsp), never g or oz; use g or oz only when the caption or a readable label states the weight. grams is your estimate of the edible weight; exclude visible bones, shells, peels and cores.
- Sizing: judge portions against several cues, such as utensils, hands, cans, cups and packaging, allowing for camera angle and perspective. Plates vary (side plates 7–9 in, dinner plates 9–12 in), so don't rely on the plate alone. Add an assumption naming the cue you used for each item ("about 1 cup, judged against the fork").
- Cooking fat you can't see: only list fat as its own item if the caption mentions it or it is clearly visible (a pat of butter, a pool of oil, dressing). Otherwise fold the likely preparation into the food (e.g. "roasted") and note it. If the meal looks like restaurant or takeout food, assume restaurant-typical fat in that preparation and say so.
- Hidden or ambiguous foods (sauces, what's inside a wrap or bowl): make the most likely guess and say so in assumptions.
- Drinks: estimate the volume from the glass or cup. Where the photo can't tell (diet or regular soda, milk fat level, sugar), pick the most common default and say so.
- Packaged food: if a label or package is readable, size the portion from the package or its net weight; assume the whole visible package was eaten unless the caption says otherwise, and say so.
- If the photo shows no food or drink, return an empty items list and explain briefly in note.`

export function foodPhotoUser(
  image: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string },
  caption: string,
) {
  return [
    {
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: image.mediaType, data: image.base64 },
    },
    {
      type: 'text' as const,
      text: caption.trim()
        ? `Photo of a meal. Caption from the person:
"""
${caption.trim()}
"""`
        : 'Photo of a meal. No caption.',
    },
  ]
}
