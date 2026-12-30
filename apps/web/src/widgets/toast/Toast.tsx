import { Check, Copy } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// The clipboard API can be blocked inside a sandboxed Freenet iframe, so fall
// back to a temporary textarea when writeText rejects.
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

// Toast / transient notice (legacy #toast). Hold notices stay until clicked; others
// clear after 3.4 s without touching the runtime notice record.
export function Toast() {
  const runtime = useRuntime()
  const notice = useRuntimeStore((s) => s.notice)
  const [dismissedSeq, setDismissedSeq] = useState<number | null>(null)
  const [copiedSeq, setCopiedSeq] = useState<number | null>(null)

  useEffect(() => {
    if (!notice || notice.hold) return
    const timer = setTimeout(() => setDismissedSeq(notice.seq), 3400)
    return () => clearTimeout(timer)
  }, [notice])

  const message = notice && notice.seq !== dismissedSeq ? notice.message : ''
  const copied = notice !== null && copiedSeq === notice.seq

  return (
    <div
      id="toast"
      data-testid="toast"
      role="status"
      onClick={() => {
        if (notice) setDismissedSeq(notice.seq)
      }}
      className="fw-glass pointer-events-auto absolute top-[16%] left-1/2 z-20 flex max-w-[56vw] -translate-x-1/2 cursor-pointer touch-manipulation items-center justify-center gap-2.5 rounded-control px-[18px] py-2.5 text-center text-toast [overflow-wrap:anywhere] compact:top-[6%] compact:max-w-[85vw] empty:hidden"
    >
      <span>{message}</span>
      {notice?.hold && message ? (
        <button
          type="button"
          data-testid="toast-copy"
          aria-label={runtime.tr(copied ? 'toast.copied' : 'toast.copy')}
          title={runtime.tr(copied ? 'toast.copied' : 'toast.copy')}
          onClick={(event) => {
            event.stopPropagation()
            if (!notice || !message) return
            const seq = notice.seq
            void copyText(message).then((ok) => {
              if (ok) setCopiedSeq(seq)
            })
          }}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-[#ffffff14] text-toast hover:bg-[#ffffff26]"
        >
          {copied ? (
            <Check size={15} weight="bold" aria-hidden="true" />
          ) : (
            <Copy size={15} weight="bold" aria-hidden="true" />
          )}
        </button>
      ) : null}
    </div>
  )
}
