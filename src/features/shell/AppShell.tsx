import { NavLink, Outlet } from 'react-router-dom'

const NAV = [
  { to: '/', label: 'Today', icon: '◉' },
  { to: '/log', label: 'Log', icon: '+' },
  { to: '/history', label: 'History', icon: '☰' },
  { to: '/insights', label: 'Insights', icon: '↗' },
  { to: '/chat', label: 'Chat', icon: '✦' },
  { to: '/goals', label: 'Goals', icon: '◎' },
  { to: '/settings', label: 'Settings', icon: '⚙' },
]

export function AppShell() {
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <div className="brand">Health Tracker</div>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className="nav-link">
            <span className="nav-icon" aria-hidden>
              {n.icon}
            </span>
            <span className="nav-label">{n.label}</span>
          </NavLink>
        ))}
      </nav>
      <main className="main">
        <Outlet />
        <footer className="disclaimer">
          Estimates for general wellness only, not medical advice.
        </footer>
      </main>
    </div>
  )
}
