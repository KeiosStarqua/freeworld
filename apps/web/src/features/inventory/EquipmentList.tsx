import { ShieldCheck } from '@phosphor-icons/react'
import { ITEM_DESCRIPTIONS } from '@freeworld/game-runtime'
import type { DurabilityView } from '@freeworld/game-runtime'
import { selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

export function DurabilityBar({
  item,
  label,
  durability,
}: {
  item: string
  label: string
  durability: DurabilityView | null
}) {
  const runtime = useRuntime()
  if (!durability) return null
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (durability.max == null) {
    return (
      <small data-durability-item={item}>
        {tr('survival.durabilityOnly', { value: durability.value })}
      </small>
    )
  }
  const text = tr('survival.durability', { value: durability.value, max: durability.max })
  return (
    <div>
      <small data-durability-item={item}>{text}</small>
      <div
        className="fw-bar"
        role="progressbar"
        aria-label={`${label} ${text}`}
        aria-valuemin={0}
        aria-valuemax={durability.max}
        aria-valuenow={durability.value}
        aria-valuetext={text}
      >
        <i style={{ width: `${Math.max(0, Math.min(100, durability.pct ?? 0))}%` }} />
      </div>
    </div>
  )
}

// Equipped and carried unique items with durability when the projection exposes them.
export function EquipmentList() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const equipment = selectors.selectEquipment(state)
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (!equipment.present) return null
  return (
    <section aria-label={tr('survival.equipment')} data-testid="equipment-list">
      <h2>{tr('survival.equipment')}</h2>
      {equipment.equipped.length ? (
        <>
          <h3>{tr('survival.equipped')}</h3>
          {equipment.equipped.map((row, index) => (
            <div className="fw-row" key={`${row.slot}-${row.item}-${index}`}>
              <div>
                <b>
                  <ShieldCheck size={14} aria-hidden="true" /> {row.label}
                </b>
                <small>{row.slot}</small>
                {ITEM_DESCRIPTIONS[row.item] ? <small>{ITEM_DESCRIPTIONS[row.item]}</small> : null}
                <DurabilityBar item={row.item} label={row.label} durability={row.durability} />
              </div>
            </div>
          ))}
        </>
      ) : null}
      {equipment.carried.length ? (
        <>
          <h3>{tr('survival.carried')}</h3>
          {equipment.carried.map((row, index) => (
            <div className="fw-row" key={`${row.item}-${row.slot}-${index}`}>
              <div>
                <b>{row.label}</b>
                {ITEM_DESCRIPTIONS[row.item] ? <small>{ITEM_DESCRIPTIONS[row.item]}</small> : null}
                <DurabilityBar item={row.item} label={row.label} durability={row.durability} />
              </div>
            </div>
          ))}
        </>
      ) : null}
    </section>
  )
}
