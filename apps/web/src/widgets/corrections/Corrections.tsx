import { WarningCircle } from '@phosphor-icons/react'
import { selectCorrections } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Outcome correction banner (legacy #correction): explains a confirmed projection
// correction, links to the journal, retries the original action or dismisses locally.
export function Corrections() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const active = selectCorrections(state)
  const correction = active.length ? active[active.length - 1] : null

  if (!correction) {
    return <div id="correction" role="alert" hidden />
  }
  const changes = correction.changes || []
  return (
    <div
      id="correction"
      role="alert"
      className="pointer-events-auto absolute bottom-[196px] left-1/2 z-[21] flex w-[min(460px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-2.5 rounded-[14px] border border-[#c9773f] bg-[#fff8e9f7] px-[14px] py-3 text-left text-[#1d3a34] shadow-card [overflow-wrap:anywhere] compact:bottom-[140px]"
    >
      <div className="flex items-start gap-2.5">
        <WarningCircle
          className="mt-px shrink-0 text-[#a85624]"
          size={20}
          weight="fill"
          aria-hidden="true"
        />
        <div>
          <b className="mb-0.5 block text-sm">{runtime.tr('correction.title')}</b>
          <p className="m-0 text-[13px] leading-[1.4]">
            {correction.message || runtime.tr(correction.messageKey, correction.params || {})}
          </p>
          {changes.length ? (
            <small>
              {runtime.tr('correction.changes')}:{' '}
              {changes
                .map((change) =>
                  runtime.tr('correction.bagDelta', {
                    item: change.item,
                    before: change.before,
                    after: change.after,
                  }),
                )
                .join(' · ')}
            </small>
          ) : null}
        </div>
      </div>
      <div className="mt-0 flex flex-wrap items-center gap-1.5">
        {correction.retry?.action ? (
          <button
            type="button"
            className="min-h-11 rounded-chip bg-moss-deep px-3 py-1.5 font-bold text-ink-soft"
            onClick={() => {
              Promise.resolve(runtime.commands.act(correction.retry?.action)).catch((error) =>
                runtime.notice(runtime.errText(error)),
              )
            }}
          >
            {runtime.tr('correction.retry')}
          </button>
        ) : null}
        <button
          type="button"
          className="min-h-11 rounded-chip bg-parchment px-3 py-1.5 font-bold text-forest"
          onClick={() => runtime.commands.openPanel('Journal')}
        >
          {runtime.tr('correction.journalLink')}
        </button>
        <button
          type="button"
          className="min-h-11 rounded-chip bg-parchment px-3 py-1.5 font-bold text-forest"
          onClick={() => runtime.commands.dismissCorrection()}
        >
          {runtime.tr('correction.dismiss')}
        </button>
        <small className="ml-auto text-xs text-sage">{runtime.tr('correction.draftKept')}</small>
      </div>
    </div>
  )
}
