import { selectTravelers } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Travelers visible on the map (legacy travelerHtml): label, coords, walk/block/mute actions.
export function TravelerList() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const rows = selectTravelers(state)
  if (!rows.length) return <p>{runtime.tr('map.noTravelers')}</p>
  return (
    <div>
      {rows.map((t) => (
        <div className="fw-row" key={t.pk}>
          <div>
            <b>{t.label}</b>
            <small>
              {Math.round(t.x)}, {Math.round(t.z)}
            </small>
          </div>
          <button
            type="button"
            className="fw-btn-alt"
            data-peer={t.pk}
            onClick={() => runtime.commands.walkToPeer(t.pk)}
          >
            Walk
          </button>
          {t.blocked ? (
            <button
              type="button"
              className="fw-btn-alt"
              data-unblock={t.pk}
              onClick={() => runtime.commands.unblock(t.pk)}
            >
              {runtime.tr('safety.unblock')}
            </button>
          ) : (
            <button
              type="button"
              className="fw-btn-alt"
              data-block={t.pk}
              onClick={() => runtime.commands.block(t.pk)}
            >
              {runtime.tr('safety.block')}
            </button>
          )}
          {t.muted ? (
            <button
              type="button"
              className="fw-btn-alt"
              data-unmute={t.pk}
              onClick={() => runtime.commands.unmute(t.pk)}
            >
              {runtime.tr('safety.unmute')}
            </button>
          ) : (
            <button
              type="button"
              className="fw-btn-alt"
              data-mute={t.pk}
              onClick={() => runtime.commands.mute(t.pk)}
            >
              {runtime.tr('safety.mute')}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
