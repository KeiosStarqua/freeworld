import { selectConsent } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Legacy consentBlock: shown when spending needs the restored identity confirmed.
export function ConsentBlock() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const consent = selectConsent(state)
  if (!consent) return null
  return (
    <>
      <h2>{runtime.tr('safety.consentTitle')}</h2>
      <p>{consent.body}</p>
      <p>
        <small>{consent.current}</small>
      </p>
      <div className="fw-buttons">
        <button type="button" onClick={() => runtime.commands.confirmConsent()}>
          {runtime.tr('safety.consentConfirm')}
        </button>
      </div>
    </>
  )
}
