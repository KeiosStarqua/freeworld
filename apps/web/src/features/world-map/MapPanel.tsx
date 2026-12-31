import {
  selectMe,
  selectPlainItem,
  selectors,
  selectWorld,
  selectWorldName,
} from '@freeworld/game-runtime'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useEffect, useRef } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { EncounterSection } from '../combat/index.ts'
import { TravelerList } from '../social/index.ts'

const LANDMARK_KINDS = ['hall', 'portal', 'hut', 'beacon']

// World map panel (legacy "Map" tab): big canvas, travelers, home, landmarks, encounters.
export function MapPanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const me = selectMe(state)
  const world = selectWorld(state)
  const realm = selectors.selectRealm(state)
  const home = me.homes?.[realm]

  // biome-ignore lint/correctness/useExhaustiveDependencies: redraw the canvas on every runtime update (render epoch, realm, or renderer position/chunks).
  useEffect(() => {
    if (canvasRef.current) runtime.commands.drawMap(canvasRef.current, true)
  }, [runtime, state.renderEpoch, state.rendererInfo, realm])

  const onCanvasClick = (e: MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    runtime.commands.walkTo(
      ((e.clientX - rect.left) / rect.width) * 145 - 72.5,
      ((e.clientY - rect.top) / rect.height) * 145 - 72.5,
    )
  }
  const onCanvasKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    const latest = runtime.getRenderer()?.info() || state.rendererInfo
    if (latest) runtime.commands.walkTo(latest.target[0], latest.target[1])
  }

  const landmarks = Object.entries(world?.buildings ?? {}).filter(([, building]) =>
    LANDMARK_KINDS.includes(building.kind),
  )

  return (
    <>
      <canvas
        ref={canvasRef}
        id="big"
        data-testid="map-canvas"
        width={580}
        height={580}
        tabIndex={0}
        aria-label="World map. Click or press Enter near a tile to walk."
        onClick={onCanvasClick}
        onKeyDown={onCanvasKeyDown}
      />
      <small>
        Tap to walk. Orange marks your home, purple marks portals and cyan marks other travelers.
        Gold outlines show village land.
      </small>
      <h2>{runtime.tr('map.travelers')}</h2>
      <div id="travelers">
        <TravelerList />
      </div>
      <h2>Home · {home ? home.join(', ') : 'Unmarked'}</h2>
      <div className="fw-buttons">
        <button type="button" onClick={() => void runtime.commands.markHome()}>
          Mark current spot
        </button>
        {home ? (
          <button
            type="button"
            className="fw-btn-alt"
            onClick={() => runtime.commands.recallHome()}
          >
            Recall home
          </button>
        ) : null}
      </div>
      <h2>Landmarks</h2>
      {landmarks.map(([id, building]) => (
        <div className="fw-row" key={id}>
          <div>
            <b>
              {selectPlainItem(state, building.kind)} ·{' '}
              {building.kind === 'portal'
                ? selectWorldName(state, String(building.label))
                : (building.label ?? '')}
            </b>
            <small>
              {selectors.selectWho(state, building.by)} at {building.x}, {building.z}
            </small>
          </div>
          <button type="button" onClick={() => runtime.commands.walkTo(building.x, building.z)}>
            Walk
          </button>
        </div>
      ))}
      <EncounterSection />
    </>
  )
}
