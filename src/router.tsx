import { createHashRouter, type RouteObject } from 'react-router-dom'
import { AppShell } from './features/shell/AppShell'
import { TodayPage } from './features/today/TodayPage'
import { ComingSoon } from './features/shell/ComingSoon'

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
        element: (
          <ComingSoon
            title="History"
            milestone="M3"
            blurb="Browse, edit and re-parse past entries."
          />
        ),
      },
      {
        path: 'insights',
        element: (
          <ComingSoon title="Insights" milestone="M3" blurb="Trends and weekly AI summaries." />
        ),
      },
      {
        path: 'chat',
        element: (
          <ComingSoon title="Chat" milestone="M4" blurb="Ask questions about your own data." />
        ),
      },
      {
        path: 'goals',
        element: <ComingSoon title="Goals" milestone="M5" blurb="Targets, progress and nudges." />,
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
