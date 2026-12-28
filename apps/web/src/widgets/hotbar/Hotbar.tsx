import type { PointerEvent as ReactPointerEvent } from 'react'
import { useRef } from 'react'
import { useRuntime } from '../../app/runtime.tsx'

// Bottom control hints and the touch virtual stick (legacy #hints / #stick).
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
      <div id="hints" data-testid="hotbar">
        WASD &nbsp; Move <span>·</span> Drag &nbsp; Look <span>·</span> Click &nbsp; Select{' '}
        <span>·</span> Shift &nbsp; Run <span>·</span> Space &nbsp; Jump
      </div>
      <div
        id="stick"
        ref={stickRef}
        onPointerDown={onPointerDown}
        onPointerMove={move}
        onLostPointerCapture={onLostPointerCapture}
      >
        <div ref={knobRef} />
      </div>
    </>
  )
}
