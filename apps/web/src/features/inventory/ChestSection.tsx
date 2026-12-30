import { useState } from 'react'
import { selectInventory, selectPlainItem, selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Selected-tile chest contents plus drops; store/take/pickup are reach-checked runtime commands.
export function ChestSection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const target = selectors.selectTargetTile(state)
  const inv = selectInventory(state)
  const [item, setItem] = useState('')
  const [qty, setQty] = useState('1')
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (!target.tile) return null
  const [x, z] = target.tile
  const isChest = target.building?.kind === 'chest'
  if (!isChest && target.drops.length === 0) return null
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const plainItem = (id: string) => selectPlainItem(state, id)
  const chestItems = target.chest?.slots.map((s) => s.item) ?? []
  const bagItems = inv.rows.map((r) => r.item)
  const options = [...new Set([...bagItems, ...chestItems])]
  const selectedItem = item || options[0] || ''
  return (
    <section aria-label={isChest ? tr('inv.chest', { x, z }) : tr('inv.drops')} data-testid="chest-section">
      {isChest ? (
        <>
          <h2>{tr('inv.chest', { x, z })}</h2>
          {target.chest && target.chest.slots.length ? (
            target.chest.slots.map((slot) => (
              <div className="row" key={slot.slotId}>
                <div>
                  <b>
                    {plainItem(slot.item)} × {slot.qty}
                  </b>
                  <small>
                    {slot.slotId} · {slot.qty}
                  </small>
                </div>
                <button
                  type="button"
                  aria-label={`${tr('inv.chestTake')} ${plainItem(slot.item)}`}
                  onClick={() => run(() => runtime.commands.chestTake(x, z, slot.item, slot.qty))}
                >
                  {tr('inv.chestTake')}
                </button>
              </div>
            ))
          ) : (
            <p>
              <small>{tr('inv.chestEmpty')}</small>
            </p>
          )}
          <div className="pair">
            <label>
              {tr('inv.chestItem')}
              <select value={selectedItem} onChange={(e) => setItem(e.target.value)}>
                {options.map((id) => (
                  <option key={id} value={id}>
                    {plainItem(id)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr('inv.chestQty')}
              <input
                type="number"
                min={1}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
          </div>
          <div className="buttons">
            <button
              type="button"
              disabled={!selectedItem}
              onClick={() =>
                run(() => runtime.commands.chestStore(x, z, selectedItem, Number(qty)))
              }
            >
              {tr('inv.chestStore')}
            </button>
            <button
              type="button"
              className="alt"
              disabled={!selectedItem}
              onClick={() =>
                run(() => runtime.commands.chestTake(x, z, selectedItem, Number(qty)))
              }
            >
              {tr('inv.chestTake')}
            </button>
          </div>
        </>
      ) : null}
      {target.drops.length ? (
        <>
          <h2>{tr('inv.drops')}</h2>
          {target.drops.map((drop, index) => {
            const dropItem = typeof drop.item_id === 'string' ? drop.item_id : ''
            const dropQty = Math.max(1, Math.floor(Number(drop.qty) || 1))
            if (!dropItem) return null
            return (
              <div className="row" key={`${drop.drop_id || index}`}>
                <div>
                  <b>
                    {plainItem(dropItem)} × {dropQty}
                  </b>
                  <small>{drop.drop_id || ''}</small>
                </div>
                <button
                  type="button"
                  aria-label={`${tr('inv.pickup')} ${plainItem(dropItem)}`}
                  onClick={() => run(() => runtime.commands.pickupItem(dropItem, dropQty))}
                >
                  {tr('inv.pickup')}
                </button>
              </div>
            )
          })}
        </>
      ) : null}
    </section>
  )
}
