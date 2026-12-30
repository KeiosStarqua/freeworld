import { X } from '@phosphor-icons/react'
import type { ComponentType } from 'react'
import { useEffect, useRef } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { BuildPanel, WorkshopPanel } from '../../features/building/index.ts'
import { JournalPanel, TravelerPanel } from '../../features/character/index.ts'
import { GuidePanel } from '../../features/goals/index.ts'
import { VillagePanel } from '../../features/governance/index.ts'
import { CraftPanel, PackPanel } from '../../features/inventory/index.ts'
import { ProfilePanel } from '../../features/settings/index.ts'
import { MarketPanel } from '../../features/trading/index.ts'
import { MapPanel } from '../../features/world-map/index.ts'
import { WorldsPanel } from '../../features/worlds/index.ts'

const PANELS: Record<string, ComponentType> = {
  Traveler: TravelerPanel,
  Profile: ProfilePanel,
  Pack: PackPanel,
  Craft: CraftPanel,
  Build: BuildPanel,
  Village: VillagePanel,
  Market: MarketPanel,
  Map: MapPanel,
  Worlds: WorldsPanel,
  Workshop: WorkshopPanel,
  Journal: JournalPanel,
  Guide: GuidePanel,
}

// Right-hand side panel (legacy #panel hooks): heading is the active tab name and the
// body renders the matching feature panel component. Closing goes through runtime commands.
export function SidePanel() {
  const runtime = useRuntime()
  const activePanel = useRuntimeStore((s) => s.activePanel)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [activePanel])

  if (!activePanel) return null
  const Panel = PANELS[activePanel]
  return (
    <aside
      id="panel"
      data-testid="side-panel"
      aria-label={activePanel}
      className="absolute top-[18px] right-[18px] flex max-h-[calc(100%-155px)] w-[min(401px,calc(100vw-36px))] flex-col overflow-hidden rounded-[21px] border border-sand-line bg-sand text-forest-deep shadow-panel compact:top-2 compact:right-2 compact:max-h-[calc(100%-84px)] compact:w-[min(390px,calc(100%-16px))] tiny:max-h-[calc(100%-122px)] short:max-h-[calc(100%-84px)]"
    >
      <header className="flex items-center justify-between bg-forest-dark px-[18px] py-[14px] text-ink-warm">
        <h1 id="heading" data-testid="side-panel-heading">
          {activePanel}
        </h1>
        <button
          id="close"
          type="button"
          data-testid="side-panel-close"
          aria-label="Close"
          onClick={() => runtime.commands.closePanel()}
          className="min-h-11 min-w-11 px-1.5 py-0 text-[26px] leading-[1.2]"
        >
          <X size={22} aria-hidden="true" />
        </button>
      </header>
      <div
        id="page"
        data-testid="side-panel-body"
        ref={bodyRef}
        className="fw-panel min-h-0 flex-1"
      >
        {Panel ? <Panel /> : null}
      </div>
    </aside>
  )
}
