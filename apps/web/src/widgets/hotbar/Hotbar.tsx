import type { PointerEvent as ReactPointerEvent } from 'react'
import { useRef } from 'react'
import { useRuntime } from '../../app/runtime.tsx'

// Bottom control hints and the touch virtual stick (legacy #hints / #stick hooks).
export function Hotbar() {
  const runtime = useRuntime()
  const stickRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLDivElement>(null)

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const stick = stickRef.current
    if (!stick || !stick.hasPointerCapture(event.pointerId)) return
    const rect = stick.getBoundingClientRect()
    const x = event.clientX - rect.left - rect.width / 2
    const z = event.clientY - rect.top - rect.height / 2
    const r = Math.max(rect.width * 0.33, Math.hypot(x, z))
    runtime.commands.setStick(x / r, z / r)
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(${(x / r) * 24}px,${(z / r) * 24}px)`
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    move(event)
  }

  const onLostPointerCapture = () => {
    runtime.commands.stopMovement()
    if (knobRef.current) knobRef.current.style.transform = ''
  }

  return (
    <>
      <div
        id="hints"
        data-testid="hotbar"
        className="absolute bottom-2 left-1/2 -translate-x-1/2 text-center text-xs font-semibold whitespace-nowrap [text-shadow:0_1px_4px_#102726] compact:hidden coarse:hidden"
      >
        WASD &nbsp; Move <span className="mx-[7px] text-gold-strong">·</span> Drag &nbsp; Look{' '}
        <span className="mx-[7px] text-gold-strong">·</span> Click &nbsp; Select{' '}
        <span className="mx-[7px] text-gold-strong">·</span> Shift &nbsp; Run{' '}
        <span className="mx-[7px] text-gold-strong">·</span> Space &nbsp; Jump
      </div>
      <div
        id="stick"
        ref={stickRef}
        onPointerDown={onPointerDown}
        onPointerMove={move}
        onLostPointerCapture={onLostPointerCapture}
        className="pointer-events-auto hidden coarse:absolute coarse:bottom-[146px] coarse:left-5 coarse:grid coarse:size-24 coarse:touch-none coarse:place-items-center coarse:rounded-full coarse:bg-[#17373670] compact:bottom-[86px] compact:size-[78px] tiny:bottom-[112px] short:bottom-16 short:size-14"
      >
        <div
          ref={knobRef}
          className="pointer-events-none size-[42px] rounded-full bg-[#ffefc999]"
        />
      </div>
    </>
  )
}
