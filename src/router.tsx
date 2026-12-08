import { createHashRouter } from 'react-router-dom'
import { AppShell } from './features/shell/AppShell'
import { TodayPage } from './features/today/TodayPage'
import { SettingsPage } from './features/settings/SettingsPage'
import { ComingSoon } from './features/shell/ComingSoon'

// Hash routing: GitHub Pages has no SPA fallback, so /#/settings is used rather than /settings.
export const router = createHashRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <TodayPage /> },
      {
        path: 'log',
        element: (
          <ComingSoon
            title="Log"
            milestone="M1–M2"
            blurb="Describe a meal or workout in plain English."
          />
        ),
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
      { path: 'settings', element: <SettingsPage /> },
    ],
  },
])
