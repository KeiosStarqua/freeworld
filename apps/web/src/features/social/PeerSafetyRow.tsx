import { selectPeerRows } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Nearby traveler rows with local mute/block actions (legacy Pack "Nearby travelers").
export function PeerSafetyRow() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const rows = selectPeerRows(state)
  if (!rows.length) return <p>No other travelers in sight.</p>
  return (
    <div>
      {rows.map((peer) => (
        <div className="fw-row" key={peer.pk}>
          <div>
            <b>{peer.label}</b>
            <small>{peer.pk.slice(0, 10)}</small>
          </div>
          {peer.muted ? (
            <button
              type="button"
              className="fw-btn-alt"
              data-unmute={peer.pk}
              onClick={() => runtime.commands.unmute(peer.pk)}
            >
              {runtime.tr('safety.unmute')}
            </button>
          ) : (
            <button
              type="button"
              className="fw-btn-alt"
              data-mute={peer.pk}
              onClick={() => runtime.commands.mute(peer.pk)}
            >
              {runtime.tr('safety.mute')}
            </button>
          )}
          {peer.blocked ? (
            <button
              type="button"
              className="fw-btn-alt"
              data-unblock={peer.pk}
              onClick={() => runtime.commands.unblock(peer.pk)}
            >
              {runtime.tr('safety.unblock')}
            </button>
          ) : (
            <button
              type="button"
              className="fw-btn-alt"
              data-block={peer.pk}
              onClick={() => runtime.commands.block(peer.pk)}
            >
              {runtime.tr('safety.block')}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
