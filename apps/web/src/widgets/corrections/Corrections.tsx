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
    <div id="correction" role="alert">
      <div className="correction-head">
        <WarningCircle className="correction-icon" size={20} weight="fill" aria-hidden="true" />
        <div>
          <b>{runtime.tr('correction.title')}</b>
          <p>{correction.message || runtime.tr(correction.messageKey, correction.params || {})}</p>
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
      <div className="correction-actions">
        {correction.retry?.action ? (
          <button
            type="button"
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
          className="alt"
          onClick={() => runtime.commands.openPanel('Journal')}
        >
          {runtime.tr('correction.journalLink')}
        </button>
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.dismissCorrection()}
        >
          {runtime.tr('correction.dismiss')}
        </button>
        <small className="correction-keep">{runtime.tr('correction.draftKept')}</small>
      </div>
    </div>
  )
}
