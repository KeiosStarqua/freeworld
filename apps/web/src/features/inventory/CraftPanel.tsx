import { ITEM_DESCRIPTIONS, selectGame, selectPlainItem, selectors } from '@freeworld/game-runtime'
import type { ReactNode } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Mirrors packages/renderer-three/src/art.ts `styles`; features cannot import renderer-three.
// shortcut: local display labels, move to runtime.labels() if design styles change.
const DESIGN_STYLES = [
  'Jade spire',
  'Sun idol',
  'Blue arch',
  'Rose tree',
  'Fire bowl',
  'Amber cairn',
]

function Row({
  title,
  detail,
  children,
}: {
  title: ReactNode
  detail: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="fw-row">
      <div>
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      {children}
    </div>
  )
}

// Craft panel (legacy "Craft" tab): field recipes and community designs.
export function CraftPanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const book = state.book
  const game = selectGame(state)
  const craft = (book?.craft || {}) as Record<string, readonly (readonly [string, number])[]>
  const designs = Object.entries(game?.designs || {})
  const run = (fn: () => unknown) => {
    try {
      Promise.resolve(fn()).catch((err: unknown) => runtime.notice(runtime.errText(err)))
    } catch (err) {
      runtime.notice(runtime.errText(err))
    }
  }
  const prices = (cost: readonly (readonly [string, number])[]) =>
    cost
      .map(
        ([item, need]) =>
          `${selectPlainItem(state, item)} ${selectors.selectHave(state, item)}/${need}`,
      )
      .join(' · ')
  const canCraft = (cost: readonly (readonly [string, number])[]) =>
    cost.every(([item, need]) => selectors.selectHave(state, item) >= need)
  return (
    <>
      <h2>Field recipes</h2>
      <p>Each ingredient shows what you have and what you need. Tools work automatically.</p>
      {Object.entries(craft).map(([recipe, cost]) => (
        <Row
          key={recipe}
          title={
            <>
              {selectPlainItem(state, recipe)}
              {recipe === 'plank' ? ' × 2' : ''}
            </>
          }
          detail={
            <>
              {prices(cost)}
              <br />
              {ITEM_DESCRIPTIONS[recipe] || ''}
            </>
          }
        >
          <button
            type="button"
            disabled={!canCraft(cost)}
            onClick={() => run(() => runtime.commands.craft(recipe))}
          >
            Craft
          </button>
        </Row>
      ))}
      <h2>Community designs</h2>
      <div className="fw-buttons">
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => runtime.commands.openPanel('Workshop')}
        >
          Create a recipe
        </button>
      </div>
      {designs.map(([design, data]) => (
        <Row
          key={design}
          title={selectPlainItem(state, design)}
          detail={
            <>
              {prices([[data.material, data.amount]])} ·{' '}
              {DESIGN_STYLES[data.style] ?? String(data.style)} by{' '}
              {selectors.selectWho(state, data.by)}
            </>
          }
        >
          <button
            type="button"
            disabled={!canCraft([[data.material, data.amount]])}
            onClick={() => run(() => runtime.commands.craft(design))}
          >
            Craft
          </button>
        </Row>
      ))}
    </>
  )
}
