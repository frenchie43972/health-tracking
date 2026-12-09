import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'

const NAV = [
  { to: '/', label: 'Today', icon: '◉' },
  { to: '/log', label: 'Log food', icon: '+', primary: true },
  { to: '/history', label: 'History', icon: '▤' },
  { to: '/settings', label: 'Settings', icon: '⚙', desktopOnly: true },
]

export function AppShell() {
  const { pathname } = useLocation()
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            ●
          </span>
          Protein &amp; Calories
        </div>
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            aria-label={n.label}
            className={`nav-link${n.primary ? ' nav-primary' : ''}${n.desktopOnly ? ' desktop-only' : ''}`}
          >
            <span className="nav-icon" aria-hidden>
              {n.icon}
            </span>
            <span className="nav-label">{n.label}</span>
          </NavLink>
        ))}
      </nav>
      {/* Phones: Settings lives in the corner so + can sit in the middle of the tab bar. */}
      <Link to="/settings" className="settings-corner" aria-label="Settings">
        ⚙
      </Link>
      <main className="main">
        {/* Keyed on the route so each page fades in. */}
        <div className="page" key={pathname}>
          <Outlet />
        </div>
        <footer className="disclaimer">
          Nutrition numbers are estimates for general wellness, not medical advice.
        </footer>
      </main>
    </div>
  )
}
