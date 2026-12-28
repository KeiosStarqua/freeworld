import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

// Shared frame for screens that are not built yet (real screens land in the next wave).
export function Placeholder({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="fw-screen">
      <h1 className="fw-title">{title}</h1>
      {children}
      <Link to="/" className="fw-link">
        Back to menu
      </Link>
    </main>
  )
}
