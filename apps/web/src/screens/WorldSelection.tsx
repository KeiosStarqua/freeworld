import { Link } from '@tanstack/react-router'
import { Placeholder } from './Placeholder.tsx'

export function WorldSelection() {
  return (
    <Placeholder title="Worlds">
      <p>
        World Storage v1 is the default: one shared open world that every traveler joins.
        Deterministic terrain is generated from a fixed world seed and streamed in chunks.
        Anyone can play and publish signed actions; there is no steward or ordering operator.
      </p>
      <p>
        Other worlds are realms reached through portals and Workshop. No private per-user world
        creation is enabled by default.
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
