import type { Meal } from '../../schemas/records'

export const MEAL_ICON: Record<Meal, string> = {
  breakfast: '🍳',
  lunch: '🥗',
  dinner: '🍽️',
  snack: '🍎',
}

export const mealName = (m: Meal) => m[0]!.toUpperCase() + m.slice(1)
