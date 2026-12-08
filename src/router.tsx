import { createHashRouter, type RouteObject } from 'react-router-dom'
import { AppShell } from './features/shell/AppShell'
import { TodayPage } from './features/today/TodayPage'

// Routes that pull in the Anthropic SDK are lazy-loaded so the first paint stays small.
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <TodayPage /> },
      {
        path: 'log',
        lazy: async () => ({ Component: (await import('./features/log/LogPage')).LogPage }),
      },
      {
        path: 'history',
        lazy: async () => ({
          Component: (await import('./features/history/HistoryPage')).HistoryPage,
        }),
      },
      {
        path: 'insights',
        lazy: async () => ({
          Component: (await import('./features/insights/InsightsPage')).InsightsPage,
        }),
      },
      {
        path: 'chat',
        lazy: async () => ({
          Component: (await import('./features/chat/ChatPage')).ChatPage,
        }),
      },
      {
        path: 'goals',
        lazy: async () => ({
          Component: (await import('./features/goals/GoalsPage')).GoalsPage,
        }),
      },
      {
        path: 'settings',
        lazy: async () => ({
          Component: (await import('./features/settings/SettingsPage')).SettingsPage,
        }),
      },
    ],
  },
]

// Hash routing: GitHub Pages has no SPA fallback, so /#/settings is used rather than /settings.
export const router = createHashRouter(routes)
