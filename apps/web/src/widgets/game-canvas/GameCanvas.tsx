import { useEffect, useRef } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Mounts the imperative Three.js renderer on a plain canvas. React only owns the element
// lifetime; the renderer itself is created and disposed by the runtime's renderer port.
export function GameCanvas() {
  const runtime = useRuntime()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const status = useRuntimeStore((s) => s.status)
  const activePanel = useRuntimeStore((s) => s.activePanel)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    runtime.attachRenderer(canvas)
  }, [runtime])

  useEffect(() => {
    // If the runtime became ready before the canvas effect ran (or attached afterwards),
    // kick the render loop once so the scene draws.
    if (status !== 'ready') return
    runtime.getRenderer()?.start()
  }, [runtime, status])

  return (
    <canvas
      ref={canvasRef}
      id="game"
      data-testid="game-canvas"
      tabIndex={0}
      aria-label="FreeWorld island. Walk with WASD or arrow keys or tap a tile. Drag to orbit. Menus have keyboard shortcuts 1 to 8."
      className="absolute inset-0 size-full touch-none"
      onPointerDown={() => {
        if (activePanel) runtime.commands.closePanel()
      }}
    />
  )
}
