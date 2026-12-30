import {
  Backpack,
  BookOpen,
  Globe,
  Hammer,
  House,
  MapTrifold,
  Question,
  SpeakerHigh,
  SpeakerSlash,
  Storefront,
  User,
  Wrench,
} from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { Minimap } from '../minimap/Minimap.tsx'

const TABS = ['Pack', 'Craft', 'Build', 'Village', 'Market', 'Map', 'Worlds', 'Journal'] as const

const ICON_CLASS = 'size-[29px] drop-shadow-[0_2px_1px_#0005] compact:size-6'

function tabIcon(tab: (typeof TABS)[number]): ReactNode {
  switch (tab) {
    case 'Pack':
      return <Backpack weight="duotone" aria-hidden="true" className={ICON_CLASS} />
    case 'Craft':
      return <Wrench weight="duotone" aria-hidden="true" className={ICON_CLASS} />
    case 'Build':
      return <Hammer weight="duotone" aria-hidden="true" className={ICON_CLASS} />
    case 'Village':
      return <House weight="duotone" aria-hidden="true" className={ICON_CLASS} />
    case 'Market':
      return <Storefront weight="duotone" aria-hidden="true" className={ICON_CLASS} />
    case 'Map':
      return <MapTrifold weight="duotone" aria-hidden="true" className={ICON_CLASS} />
    case 'Worlds':
      return <Globe weight="duotone" aria-hidden="true" className={ICON_CLASS} />
    case 'Journal':
      return <BookOpen weight="duotone" aria-hidden="true" className={ICON_CLASS} />
  }
}

function activeTabTestId(tab: (typeof TABS)[number]): string | undefined {
  if (tab === 'Pack') return 'menu-pack'
  if (tab === 'Map') return 'menu-map'
  return undefined
}

// Bottom game menu bar, map/minimap quick button and utility buttons (legacy #bar,
// #mapButton and #utilities hooks kept for the e2e contract).
export function MenuBar() {
  const runtime = useRuntime()
  const activePanel = useRuntimeStore((s) => s.activePanel)
  const sound = useRuntimeStore((s) => s.sound)

  return (
    <>
      <Minimap />
      <div
        id="utilities"
        className="absolute top-[202px] right-[25px] flex gap-[7px] compact:top-[140px] compact:right-3 short:top-[132px] tiny:top-[132px]"
      >
        <button
          id="profile"
          type="button"
          data-tab="Profile"
          data-testid="profile-button"
          title="Settings and profile (P)"
          aria-label="Settings and profile"
          onClick={() => runtime.commands.togglePanel('Profile')}
          className="fw-glass pointer-events-auto grid size-11 touch-manipulation place-items-center rounded-full font-serif text-[21px] font-bold"
        >
          <User weight="duotone" size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          data-tab="Guide"
          title="Field guide (?)"
          aria-label="Field guide"
          onClick={() => runtime.commands.togglePanel('Guide')}
          className="fw-glass pointer-events-auto grid size-11 touch-manipulation place-items-center rounded-full font-serif text-[21px] font-bold"
        >
          <Question weight="bold" size={20} aria-hidden="true" />
        </button>
        <button
          id="sound"
          type="button"
          title="Sound"
          aria-label="Toggle sound"
          onClick={() => runtime.commands.toggleSound()}
          className="fw-glass pointer-events-auto grid size-11 touch-manipulation place-items-center rounded-full font-serif text-[21px] font-bold"
        >
          {sound ? (
            <SpeakerHigh weight="duotone" size={20} aria-hidden="true" />
          ) : (
            <SpeakerSlash weight="duotone" size={20} aria-hidden="true" />
          )}
        </button>
      </div>
      <nav
        id="bar"
        data-testid="game-menu-bar"
        aria-label="Game menus"
        className="fw-glass pointer-events-auto absolute bottom-[35px] left-1/2 flex -translate-x-1/2 touch-manipulation items-stretch gap-1 rounded-card bg-[#112f30ed] p-1.5 text-center compact:bottom-[9px] compact:w-max compact:max-w-[99vw] compact:gap-px compact:rounded-xl compact:p-1 tiny:right-2 tiny:left-2 tiny:bottom-2 tiny:grid tiny:w-auto tiny:max-w-none tiny:translate-x-0 tiny:grid-cols-4 tiny:gap-0.5 tiny:p-1"
      >
        {TABS.map((tab, index) => (
          <button
            key={tab}
            type="button"
            data-tab={tab}
            data-testid={activeTabTestId(tab)}
            aria-pressed={activePanel === tab}
            onClick={() => runtime.commands.togglePanel(tab)}
            className="relative flex min-h-11 w-[75px] min-w-11 flex-col items-center gap-1 rounded-control bg-[#ffffff0b] px-1 pt-[7px] pb-1.5 text-xs font-semibold hover:bg-panel-hover hover:shadow-[inset_0_0_0_1px_#f2d58d] aria-pressed:bg-panel-hover aria-pressed:shadow-[inset_0_0_0_1px_#f2d58d] compact:w-[min(11.95vw,65px)] compact:gap-px compact:px-0 compact:py-1.5 compact:text-[10px] narrow:text-[9px] tiny:w-full tiny:min-w-0 tiny:px-0 tiny:py-1 short:py-1"
          >
            <kbd className="absolute top-[7px] left-[7px] text-[10px] text-ink-faint compact:hidden">
              {index + 1}
            </kbd>
            {tabIcon(tab)}
            {tab}
          </button>
        ))}
      </nav>
    </>
  )
}
