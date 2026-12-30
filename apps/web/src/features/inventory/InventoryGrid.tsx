import { useState } from 'react'
import { ITEM_DESCRIPTIONS, selectInventory, selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { DurabilityBar } from './EquipmentList.tsx'

const EQUIP_SLOTS = ['MainHand', 'OffHand', 'Head', 'Body', 'Legs', 'Feet', 'Accessory']

// 24-slot authoritative inventory grid, weight and slot actions (use/equip/repair/salvage/move/split/merge/drop).
export function InventoryGrid() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const inv = selectInventory(state).inventory
  const [selected, setSelected] = useState<number | null>(null)
  const [moveFrom, setMoveFrom] = useState('0')
  const [moveTo, setMoveTo] = useState('1')
  const [moveCount, setMoveCount] = useState('1')
  const [equipTarget, setEquipTarget] = useState('MainHand')
  const [repairUnits, setRepairUnits] = useState('1')
  const [dropQty, setDropQty] = useState('1')
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (!inv.present) return null
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const plainItem = (item: string) => selectors.selectPlainItem(state, item)
  const slot = selected === null ? null : (inv.cells[selected] ?? null)
  const firstFree = inv.cells.findIndex((cell) => cell === null)
  const selectSlot = (id: number) => {
    setSelected(id)
    setMoveFrom(String(id))
    if (firstFree >= 0 || inv.cells.length) {
      const target = firstFree >= 0 ? firstFree : (id + 1) % inv.capacitySlots
      setMoveTo(String(target))
    }
    const cell = inv.cells[id]
    if (cell) {
      setMoveCount(String(cell.qty))
      setDropQty(String(cell.qty))
    }
  }
  return (
    <section aria-label={tr('survival.equipment')} data-testid="inventory-slots">
      <h2>{tr('survival.equipment')}</h2>
      <div className="fw-row">
        <div>
          <b>
            {tr('inv.weight', {
              weight: inv.weight.toFixed(2),
              limit: inv.weightLimit.toFixed(2),
              pct: Math.round(inv.weightPct),
            })}
          </b>
          <small>{tr('inv.slots', { used: inv.usedSlots, capacity: inv.capacitySlots })}</small>
          <div
            className="fw-bar"
            role="progressbar"
            aria-label={tr('inv.weight', {
              weight: inv.weight.toFixed(2),
              limit: inv.weightLimit.toFixed(2),
              pct: Math.round(inv.weightPct),
            })}
            aria-valuemin={0}
            aria-valuemax={inv.weightLimit100}
            aria-valuenow={inv.weight100}
          >
            <i style={{ width: `${Math.max(0, Math.min(100, inv.weightPct))}%` }} />
          </div>
        </div>
      </div>
      <div role="grid" aria-label={tr('economy.inventory')} className="grid grid-cols-6 gap-1">
        {inv.cells.map((cell, index) => {
          const label = cell
            ? tr('inv.slot', { slot: index }) + ': ' + plainItem(cell.item) + ' × ' + cell.qty
            : tr('inv.slot', { slot: index }) + ': ' + tr('inv.empty')
          return (
            <button
              type="button"
              key={index}
              aria-label={label}
              aria-pressed={selected === index}
              className={`min-h-11 p-1 text-xs ${selected === index ? '' : 'fw-btn-alt'}`}
              onClick={() => selectSlot(index)}
            >
              {index}
              {cell ? ` · ${plainItem(cell.item)} ×${cell.qty}` : ''}
            </button>
          )
        })}
      </div>
      {inv.equippedSlots.length ? (
        <div>
          {inv.equippedSlots.map((row) => (
            <div className="fw-row" key={row.slot}>
              <div>
                <b>
                  {row.slot} · {plainItem(row.item)} · {tr('survival.equipped')}
                </b>
                <DurabilityBar
                  item={row.item}
                  label={plainItem(row.item)}
                  durability={row.durability}
                />
              </div>
              <button
                type="button"
                className="fw-btn-alt"
                aria-label={`${tr('inv.unequip')} ${plainItem(row.item)}`}
                onClick={() =>
                  run(() => runtime.commands.unequip(row.slot, firstFree >= 0 ? firstFree : 0))
                }
              >
                {tr('inv.unequip')}
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {slot ? (
        <div className="fw-row">
          <div>
            <b>
              {tr('inv.slot', { slot: slot.slotId })} · {plainItem(slot.item)} × {slot.qty}
              {slot.equippedSlot ? ` · ${slot.equippedSlot}` : ''}
            </b>
            {ITEM_DESCRIPTIONS[slot.item] ? <small>{ITEM_DESCRIPTIONS[slot.item]}</small> : null}
            <DurabilityBar
              item={slot.item}
              label={plainItem(slot.item)}
              durability={slot.durability}
            />
          </div>
          <div className="fw-buttons m-0">
            <button
              type="button"
              aria-label={tr('inv.use') + ' ' + plainItem(slot.item)}
              onClick={() => run(() => runtime.commands.useItem(slot.slotId))}
            >
              {tr('inv.use')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.salvage(slot.slotId))}
            >
              {tr('inv.salvage')}
            </button>
          </div>
        </div>
      ) : (
        <p>
          <small>{slot === null && selected !== null ? tr('inv.empty') : ''}</small>
        </p>
      )}
      {slot ? (
        <>
          <div className="fw-pair">
            <label>
              {tr('inv.equipSlot')}
              <select value={equipTarget} onChange={(e) => setEquipTarget(e.target.value)}>
                {EQUIP_SLOTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => run(() => runtime.commands.equip(slot.slotId, equipTarget))}
            >
              {tr('inv.equip')}
            </button>
          </div>
          <div className="fw-pair">
            <label>
              {tr('inv.repairUnits')}
              <input
                type="number"
                min={1}
                value={repairUnits}
                onChange={(e) => setRepairUnits(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.repair(slot.slotId, Number(repairUnits)))}
            >
              {tr('inv.repair')}
            </button>
          </div>
          <div className="fw-pair">
            <label>
              {tr('inv.dropQty')}
              <input
                type="number"
                min={1}
                value={dropQty}
                onChange={(e) => setDropQty(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.dropItem(slot.item, Number(dropQty)))}
            >
              {tr('inv.drop')}
            </button>
          </div>
        </>
      ) : null}
      <div className="fw-pair">
        <label>
          {tr('inv.fromSlot')}
          <input
            type="number"
            min={0}
            max={inv.capacitySlots - 1}
            value={moveFrom}
            onChange={(e) => setMoveFrom(e.target.value)}
          />
        </label>
        <label>
          {tr('inv.toSlot')}
          <input
            type="number"
            min={0}
            max={inv.capacitySlots - 1}
            value={moveTo}
            onChange={(e) => setMoveTo(e.target.value)}
          />
        </label>
        <label>
          {tr('inv.count')}
          <input
            type="number"
            min={1}
            value={moveCount}
            onChange={(e) => setMoveCount(e.target.value)}
          />
        </label>
      </div>
      <div className="fw-buttons">
        <button
          type="button"
          onClick={() =>
            run(() =>
              runtime.commands.moveStack(Number(moveFrom), Number(moveTo), Number(moveCount)),
            )
          }
        >
          {tr('inv.move')}
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() =>
            run(() =>
              runtime.commands.splitStack(Number(moveFrom), Number(moveTo), Number(moveCount)),
            )
          }
        >
          {tr('inv.split')}
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => run(() => runtime.commands.mergeStack(Number(moveFrom), Number(moveTo)))}
        >
          {tr('inv.merge')}
        </button>
      </div>
    </section>
  )
}
