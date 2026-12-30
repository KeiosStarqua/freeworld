import { selectSync } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

function failureLabel(failure: unknown): string {
  if (failure && typeof failure === 'object') {
    const row = failure as Record<string, unknown>
    for (const key of ['code', 'lastError', 'state', 'id']) {
      const value = row[key]
      if (typeof value === 'string' && value) return value
    }
  }
  return String(failure)
}

// Legacy syncSection used by Pack: session/save state, outbox, failures and presence.
export function SyncSection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const sync = selectSync(state)
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  return (
    <>
      <h2>{tr('sync.title')}</h2>
      <div className="fw-row">
        <div>
          <b>{tr('sync.mode')}</b>
          <small>
            {state.profileKind} · {state.session.shared ? 'shared atlas' : 'solo'} ·{' '}
            {state.session.key.slice(0, 10)}
          </small>
        </div>
      </div>
      <div className="fw-row">
        <div>
          <b>{tr('sync.saveState')}</b>
          <small>{state.session.temporary ? tr('state.temporary') : tr('state.durable')}</small>
        </div>
        {state.session.temporary ? (
          <button type="button" onClick={() => runtime.commands.openPanel('Traveler')}>
            {tr('sync.backup')}
          </button>
        ) : null}
      </div>
      <div className="fw-row">
        <div>
          <b>{tr('sync.outbox')}</b>
          <small>
            {sync.pending ? tr('state.pendingSync', { n: sync.pending }) : tr('sync.none')}
          </small>
        </div>
        {state.session.shared ? (
          <button
            type="button"
            className="fw-btn-alt"
            onClick={() => {
              void runtime.commands.reconcile()
            }}
          >
            {tr('sync.reconcile')}
          </button>
        ) : null}
      </div>
      {sync.failures.length ? (
        <div className="fw-row">
          <div>
            <b>{tr('sync.failures')}</b>
            <small>{sync.failures.slice(0, 12).map(failureLabel).join(' · ')}</small>
          </div>
        </div>
      ) : null}
      {sync.presence.available && state.session.shared ? (
        <>
          <div className="fw-row">
            <div>
              <b>{tr('sync.presence')}</b>
              <small>
                {sync.presence.enabled ? tr('sync.presenceOn') : tr('sync.presenceOff')}
              </small>
            </div>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => runtime.commands.togglePresence()}
            >
              {sync.presence.enabled ? tr('sync.presenceOptOut') : tr('sync.presenceOptIn')}
            </button>
          </div>
          <p>
            <small>{tr('sync.presenceDisclosure')}</small>
          </p>
        </>
      ) : null}
    </>
  )
}
