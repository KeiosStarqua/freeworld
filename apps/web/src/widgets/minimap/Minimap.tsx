import { selectHud } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// HUD minimap button (legacy #mapButton): renderer draws into #mini on each change;
// the HUD coordinate label comes from selectHud.
export function Minimap() {
  const runtime = useRuntime()
  const hud = useRuntimeStore(selectHud)
  return (
    <button
      id="mapButton"
      type="button"
      data-tab="Map"
      data-testid="map-button"
      aria-label="Open the world map"
      onClick={() => runtime.commands.togglePanel('Map')}
    >
      <canvas id="mini" width={290} height={290} aria-hidden="true" />
      <b aria-hidden="true">N</b>
      <small id="coords" data-testid="map-coords">
        {hud.coords}
      </small>
    </button>
  )
}
