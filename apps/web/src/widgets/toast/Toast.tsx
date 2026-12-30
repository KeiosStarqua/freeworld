import { useEffect, useState } from 'react'
import { useRuntimeStore } from '../../app/runtime.tsx'

// Toast / transient notice (legacy #toast). Hold notices stay until clicked; others
// clear after 3.4 s without touching the runtime notice record.
export function Toast() {
  const notice = useRuntimeStore((s) => s.notice)
  const [dismissedSeq, setDismissedSeq] = useState<number | null>(null)

  useEffect(() => {
    if (!notice || notice.hold) return
    const timer = setTimeout(() => setDismissedSeq(notice.seq), 3400)
    return () => clearTimeout(timer)
  }, [notice])

  const message = notice && notice.seq !== dismissedSeq ? notice.message : ''

  return (
    <div
      id="toast"
      data-testid="toast"
      role="status"
      onClick={() => {
        if (notice) setDismissedSeq(notice.seq)
      }}
      className="fw-glass pointer-events-auto absolute top-[16%] left-1/2 z-20 max-w-[56vw] -translate-x-1/2 cursor-pointer touch-manipulation rounded-control px-[18px] py-2.5 text-center text-toast [overflow-wrap:anywhere] compact:top-[6%] compact:max-w-[85vw] empty:hidden"
    >
      {message}
    </div>
  )
}
