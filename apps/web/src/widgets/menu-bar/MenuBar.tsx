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

function tabIcon(tab: (typeof TABS)[number]): ReactNode {
  switch (tab) {
    case 'Pack':
      return <Backpack weight="duotone" aria-hidden="true" />
    case 'Craft':
      return <Wrench weight="duotone" aria-hidden="true" />
    case 'Build':
      return <Hammer weight="duotone" aria-hidden="true" />
    case 'Village':
      return <House weight="duotone" aria-hidden="true" />
    case 'Market':
      return <Storefront weight="duotone" aria-hidden="true" />
    case 'Map':
      return <MapTrifold weight="duotone" aria-hidden="true" />
    case 'Worlds':
      return <Globe weight="duotone" aria-hidden="true" />
    case 'Journal':
      return <BookOpen weight="duotone" aria-hidden="true" />
  }
}

function activeTabTestId(tab: (typeof TABS)[number]): string | undefined {
  if (tab === 'Pack') return 'menu-pack'
  if (tab === 'Map') return 'menu-map'
  return undefined
}

// Bottom game menu bar, map/minimap quick button and utility buttons (legacy #bar,
// #mapButton and #utilities).
export function MenuBar() {
  const runtime = useRuntime()
  const activePanel = useRuntimeStore((s) => s.activePanel)
  const sound = useRuntimeStore((s) => s.sound)

  return (
    <>
      <Minimap />
      <div id="utilities">
        <button
          id="profile"
          type="button"
          data-tab="Profile"
          data-testid="profile-button"
          title="Settings and profile (P)"
          aria-label="Settings and profile"
          onClick={() => runtime.commands.togglePanel('Profile')}
        >
          <User weight="duotone" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-tab="Guide"
          title="Field guide (?)"
          aria-label="Field guide"
          onClick={() => runtime.commands.togglePanel('Guide')}
        >
          <Question weight="bold" aria-hidden="true" />
        </button>
        <button
          id="sound"
          type="button"
          title="Sound"
          aria-label="Toggle sound"
          onClick={() => runtime.commands.toggleSound()}
        >
          {sound ? (
            <SpeakerHigh weight="duotone" aria-hidden="true" />
          ) : (
            <SpeakerSlash weight="duotone" aria-hidden="true" />
          )}
        </button>
      </div>
      <nav id="bar" data-testid="game-menu-bar" aria-label="Game menus">
        {TABS.map((tab, index) => (
          <button
            key={tab}
            type="button"
            data-tab={tab}
            data-testid={activeTabTestId(tab)}
            className={activePanel === tab ? 'active' : undefined}
            aria-pressed={activePanel === tab}
            onClick={() => runtime.commands.togglePanel(tab)}
          >
            <kbd>{index + 1}</kbd>
            {tabIcon(tab)}
            {tab}
          </button>
        ))}
      </nav>
    </>
  )
}
