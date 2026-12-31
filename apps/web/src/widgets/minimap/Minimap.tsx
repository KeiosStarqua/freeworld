import { selectHud } from '@freeworld/game-runtime'
import { useEffect, useRef } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// HUD minimap button (legacy #mapButton): every runtime update redraws #mini through
// commands.drawMap; the HUD coordinate label comes from selectHud.
export function Minimap() {
  const runtime = useRuntime()
  const hud = useRuntimeStore(selectHud)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvasRef.current) runtime.commands.drawMap(canvasRef.current, false)
  })
  return (
    <button
      id="mapButton"
      type="button"
      data-tab="Map"
      data-testid="map-button"
      aria-label="Open the world map"
      onClick={() => runtime.commands.togglePanel('Map')}
      className="fw-glass pointer-events-auto absolute top-[23px] right-[26px] size-[150px] touch-manipulation rounded-full border-2 border-gold-pale p-[5px] compact:top-4 compact:right-3 compact:size-[100px] compact:p-[3px]"
    >
      <canvas
        ref={canvasRef}
        id="mini"
        width={290}
        height={290}
        aria-hidden="true"
        className="size-full rounded-full"
      />
      <b
        aria-hidden="true"
        className="absolute -top-[11px] left-1/2 w-[25px] -translate-x-1/2 rounded-full border border-[#cfb675] bg-[#142d30] text-center font-serif text-xs leading-[23px] font-bold text-[#fff1be]"
      >
        N
      </b>
      <small
        id="coords"
        data-testid="map-coords"
        className="absolute -bottom-[11px] left-1/2 -translate-x-1/2 rounded-[20px] border border-[#cfb675] bg-[#142d30] px-3 py-[3px] text-xs font-bold tracking-[1px] whitespace-nowrap text-[#fff1be]"
      >
        {hud.coords}
      </small>
    </button>
  )
}
