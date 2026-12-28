import { Link } from '@tanstack/react-router'

export function MainMenu() {
  return (
    <main className="fw-screen">
      <h1 className="fw-title">FreeWorld</h1>
      <nav aria-label="Main menu" className="flex flex-col gap-3">
        <Link to="/worlds" className="fw-link">
          Play
        </Link>
        <Link to="/character" className="fw-link">
          Character
        </Link>
        <Link to="/settings" className="fw-link">
          Settings
        </Link>
      </nav>
    </main>
  )
}
