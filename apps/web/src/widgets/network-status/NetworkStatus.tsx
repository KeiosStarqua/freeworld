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

// Compact save-state pill for shared sessions. Click expands presence/reconcile controls.
export function NetworkStatus() {
  const runtime = useRuntime()
  const sync = useRuntimeStore(selectSync)
  const failures = sync.failures as unknown[]
  if (!sync.shared && !sync.pending && !failures.length) return null
  const presence = sync.presence as {
    available: boolean
    enabled: boolean
    disclosure: string
  }
  const state = failures.length ? 'error' : sync.pending > 0 ? 'pending' : 'saved'
  return (
    <details id="network-status" data-testid="network-status" className="network-pill">
      <summary aria-label={runtime.tr('sync.title')}>
        <i className={`network-dot is-${state}`} aria-hidden="true" />
        <span>
          {failures.length
            ? runtime.tr('sync.failures')
            : sync.pending > 0
              ? runtime.tr('sync.pending', { n: sync.pending })
              : runtime.tr('sync.saved')}
        </span>
      </summary>
      <div className="network-pop">
        <small>
          {sync.pending > 0
            ? runtime.tr('sync.unsent', { n: sync.pending })
            : sync.shared
              ? runtime.tr('sync.synced')
              : runtime.tr('sync.none')}
        </small>
        {failures.length > 0 ? (
          <small title={failures.map(failureLabel).join(' · ')}>
            {runtime.tr('sync.failures')}: {failures.slice(0, 3).map(failureLabel).join(' · ')}
          </small>
        ) : null}
        <div className="network-actions">
          {presence.available ? (
            <button type="button" className="alt" onClick={() => runtime.commands.togglePresence()}>
              {presence.enabled
                ? runtime.tr('sync.presenceOptOut')
                : runtime.tr('sync.presenceOptIn')}
            </button>
          ) : null}
          {sync.shared ? (
            <button type="button" className="alt" onClick={() => void runtime.commands.reconcile()}>
              {runtime.tr('sync.reconcile')}
            </button>
          ) : null}
        </div>
      </div>
    </details>
  )
}
