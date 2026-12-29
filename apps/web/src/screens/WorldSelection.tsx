import { Link } from '@tanstack/react-router'
import { Placeholder } from './Placeholder.tsx'

export function WorldSelection() {
  return (
    <Placeholder title="Worlds">
      <p>
        World Storage v1 is the default world: deterministic terrain generated on demand from a
        world seed, streamed in chunks.
      </p>
      <Link to="/" className="fw-link">
        Play World Storage v1
      </Link>
      <p>
        <small>
          Legacy v1 atlas is no longer maintained; it remains reachable for existing worlds.
        </small>
      </p>
      <Link to="/play/$worldId" params={{ worldId: 'atlas' }} className="fw-link">
        Open legacy v1 atlas (unmaintained)
      </Link>
    </Placeholder>
  )
}
