import { selectCorrections } from '@freeworld/game-runtime'
import { useState } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Outcome correction banner (legacy #correction): explains a confirmed projection
// correction, links to the journal, retries the original action or dismisses locally.
export function Corrections() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const [dismissed, setDismissed] = useState<string[]>([])
  const active = selectCorrections(state).filter((c) => !dismissed.includes(c.id))
  const correction = active.length ? active[active.length - 1] : null

  if (!correction) {
    return <div id="correction" role="alert" hidden />
  }
  const changes = correction.changes || []
  return (
    <div id="correction" role="alert">
      <b>{runtime.tr('correction.title')}</b>
      <div>{correction.message || runtime.tr(correction.messageKey, correction.params || {})}</div>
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
      <div className="correction-actions">
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.openPanel('Journal')}
        >
          {runtime.tr('correction.journalLink')}
        </button>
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
          onClick={() => setDismissed((ids) => [...ids, correction.id])}
        >
          {runtime.tr('correction.dismiss')}
        </button>
      </div>
      <small>{runtime.tr('correction.draftKept')}</small>
    </div>
  )
}
