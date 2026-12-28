import { Link } from '@tanstack/react-router'
import { Placeholder } from './Placeholder.tsx'

export function WorldSelection() {
  return (
    <Placeholder title="Worlds">
      <Link to="/play/$worldId" params={{ worldId: 'atlas' }} className="fw-link">
        Enter the Archipelago
      </Link>
    </Placeholder>
  )
}
