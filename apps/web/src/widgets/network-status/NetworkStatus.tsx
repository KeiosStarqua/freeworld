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

const ACTION_BUTTON = 'min-h-9 rounded-chip bg-moss px-2.5 py-1.5 text-xs font-bold text-ink-soft'
const ALT_ACTION_BUTTON =
  'min-h-9 rounded-chip bg-parchment px-2.5 py-1.5 text-xs font-bold text-forest'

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
  const dotTone =
    state === 'error'
      ? 'bg-danger shadow-[0_0_0_2px_#e0613f2e]'
      : state === 'pending'
        ? 'bg-warn shadow-[0_0_0_2px_#eab9682e]'
        : 'bg-online shadow-[0_0_0_2px_#79dcb12e]'
  return (
    <details
      id="network-status"
      data-testid="network-status"
      className="pointer-events-auto absolute right-[18px] bottom-[112px] z-[12] max-w-[min(280px,calc(100vw-32px))] text-left text-xs text-ink-warm compact:right-2.5 compact:bottom-20"
    >
      <summary
        aria-label={runtime.tr('sync.title')}
        className="inline-flex min-h-9 list-none cursor-pointer items-center gap-[7px] rounded-full border border-panel-edge bg-[#132f31e6] px-3 py-1.5 shadow-glass select-none [&::-webkit-details-marker]:hidden focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
      >
        <i className={`size-2 shrink-0 rounded-full ${dotTone}`} aria-hidden="true" />
        <span>
          {failures.length
            ? runtime.tr('sync.failures')
            : sync.pending > 0
              ? runtime.tr('sync.pending', { n: sync.pending })
              : runtime.tr('sync.saved')}
        </span>
      </summary>
      <div className="mt-2 flex flex-col gap-2 rounded-control border border-panel-edge bg-[#132f31f7] px-3 py-2.5 shadow-pop">
        <small className="block text-xs leading-[1.4] text-ink-dim">
          {sync.pending > 0
            ? runtime.tr('sync.unsent', { n: sync.pending })
            : sync.shared
              ? runtime.tr('sync.synced')
              : runtime.tr('sync.none')}
        </small>
        {failures.length > 0 ? (
          <small
            className="block text-xs leading-[1.4] text-ink-dim"
            title={failures.map(failureLabel).join(' · ')}
          >
            {runtime.tr('sync.failures')}: {failures.slice(0, 3).map(failureLabel).join(' · ')}
          </small>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {presence.available ? (
            <button
              type="button"
              className={ALT_ACTION_BUTTON}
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
              className={ALT_ACTION_BUTTON}
              onClick={() => void runtime.commands.reconcile()}
            >
              {runtime.tr('sync.reconcile')}
            </button>
          ) : null}
        </div>
      </div>
    </details>
  )
}
