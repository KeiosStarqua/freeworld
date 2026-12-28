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

// Compact sync status for shared sessions and pending/failed outbox rows. Solo local-node
// notice stays in the click-dismissable Toast; sync detail panels live in Profile/Worlds.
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
  return (
    <div
      id="network-status"
      data-testid="network-status"
      role="status"
      className="absolute right-4 bottom-28 z-10 flex max-w-xs flex-wrap items-center gap-2 rounded-xl border border-panel-edge bg-panel/90 px-3 py-2 text-xs text-ink shadow-lg"
    >
      {sync.pending > 0 ? (
        <span>{runtime.tr('sync.unsent', { n: sync.pending })}</span>
      ) : sync.shared ? (
        <span>{runtime.tr('sync.synced')}</span>
      ) : null}
      {failures.length > 0 ? (
        <span title={failures.map(failureLabel).join(' · ')}>
          {runtime.tr('sync.failures')}: {failures.slice(0, 3).map(failureLabel).join(' · ')}
        </span>
      ) : null}
      {presence.available ? (
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.togglePresence()}
        >
          {presence.enabled
            ? runtime.tr('sync.presenceOptOut')
            : runtime.tr('sync.presenceOptIn')}
        </button>
      ) : null}
      {sync.shared ? (
        <button
          type="button"
          className="alt"
          onClick={() => void runtime.commands.reconcile()}
        >
          {runtime.tr('sync.reconcile')}
        </button>
      ) : null}
    </div>
  )
}
