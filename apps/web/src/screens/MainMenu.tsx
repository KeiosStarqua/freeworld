import { Link } from '@tanstack/react-router'

export function MainMenu() {
  return (
    <main className="fw-screen">
      <h1 className="fw-title">FreeWorld</h1>
      <nav aria-label="Main menu" className="flex flex-col gap-3">
        <Link to="/" className="fw-link">
          Play
        </Link>
        <Link to="/worlds" className="fw-link">
          Worlds
        </Link>
        <Link to="/character" className="fw-link">
          Character
        </Link>
        <Link to="/settings" className="fw-link">
          Settings
        </Link>
        <Link to="/play/$worldId" params={{ worldId: 'atlas' }} className="fw-link">
          Legacy v1 atlas (unmaintained)
        </Link>
      </nav>
    </main>
  )
}
