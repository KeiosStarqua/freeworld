import { ForkKnife } from '@phosphor-icons/react'
import {
  ITEM_DESCRIPTIONS,
  selectInventory,
  selectPk,
  selectPlainItem,
  selectPrompt,
  selectors,
} from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { SurvivalStatus } from '../character/index.ts'
import { PeerSafetyRow } from '../social/index.ts'
import { ChestSection } from './ChestSection.tsx'
import { ConsentBlock } from './ConsentBlock.tsx'
import { DurabilityBar, EquipmentList } from './EquipmentList.tsx'
import { InventoryGrid } from './InventoryGrid.tsx'
import { SyncSection } from './SyncSection.tsx'

const FOOD_ITEMS = new Set(['berries', 'bread', 'stew'])

function toolLine(): string {
  return selectors
    .toolSummaries()
    .map((tool) => {
      const bonus = (tool.bonus as { bonus?: number } | null)?.bonus ?? 0
      return `${tool.item} +${bonus}`
    })
    .join(' · ')
}

// Pack panel (legacy "Pack" tab): inventory, parked items, economy notes, sync, traveler and nearby rows.
export function PackPanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const inv = selectInventory(state)
  const equipment = selectors.selectEquipment(state)
  const pk = selectPk(state)
  const promptLabel = selectPrompt(state).label
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const jump = (key: string, label = key) => (
    <button type="button" className="fw-btn-alt" onClick={() => runtime.commands.openPanel(key)}>
      {label}
    </button>
  )
  return (
    <>
      <div className="fw-buttons">{jump('Traveler', 'Save or restore traveler')}</div>
      <ConsentBlock />
      <SurvivalStatus />
      <h2>{tr('economy.inventory')}</h2>
      <InventoryGrid />
      <ChestSection />
      {inv.showPredicted ? (
        <p>
          <small>{tr('economy.predictedHint')}</small>
        </p>
      ) : null}
      {inv.rows.length ? (
        inv.rows.map((entry) => {
          const desc = ITEM_DESCRIPTIONS[entry.item] || ''
          const label = selectPlainItem(state, entry.item)
          const countText = entry.differs
            ? `${tr('state.predicted')} ${entry.predicted} · ${tr('state.confirmed')} ${entry.confirmed}`
            : String(entry.predicted)
          return (
            <div className="fw-row" key={entry.item}>
              <div>
                <b>{label}</b>
                {desc ? <small>{desc}</small> : null}
                <DurabilityBar
                  item={entry.item}
                  label={label}
                  durability={equipment.durabilityByItem[entry.item] ?? null}
                />
              </div>
              <div className="fw-buttons m-0 items-center">
                <span>{countText}</span>
                {FOOD_ITEMS.has(entry.item) ? (
                  <button
                    type="button"
                    aria-label={tr('survival.eat', { item: label })}
                    onClick={() => run(() => runtime.commands.eat(entry.item))}
                  >
                    <ForkKnife size={14} aria-hidden="true" /> {tr('survival.eat', { item: label })}
                  </button>
                ) : null}
              </div>
            </div>
          )
        })
      ) : (
        <p>Your pack is empty. Select a nearby tree or rock and press E.</p>
      )}
      <EquipmentList />
      <p>
        <small>
          {tr('economy.tools')}: {toolLine()}
        </small>
      </p>
      <h2>{tr('economy.parked')}</h2>
      {inv.hasParked ? (
        inv.parkedRows.map((item) => (
          <div className="fw-row" key={item.item}>
            <div>
              <b>{selectPlainItem(state, item.item)}</b>
              <small>{tr('economy.parkedNotice')}</small>
            </div>
            {String(item.count)}
          </div>
        ))
      ) : (
        <p>
          <small>{tr('economy.parkedNone')}</small>
        </p>
      )}
      <div className="fw-buttons">
        {jump('Craft')}
        {jump('Market')}
        {jump('Workshop')}
      </div>
      <h2>{tr('economy.movement')}</h2>
      <div className="fw-row">
        <div>
          <b>{tr('economy.movement')}</b>
          <small>{tr('economy.movementValue')}</small>
        </div>
      </div>
      <p>
        <small>{tr('economy.actionCost')}</small>
      </p>
      <div className="fw-row">
        <div>
          <b>{tr('economy.availableActions')}</b>
          <small>{promptLabel}</small>
        </div>
      </div>
      <div className="fw-row">
        <div>
          <b>{tr('economy.phase')}</b>
          <small>{state.session.mode}</small>
        </div>
      </div>
      <SyncSection />
      <h2>Your traveler</h2>
      <div className="fw-row">
        <div>
          <b>{selectors.selectWho(state, pk)}</b>
          <small>Public player ID · {pk.slice(0, 10)}</small>
        </div>
      </div>
      <div className="fw-buttons">{jump('Profile', 'Settings and profile')}</div>
      <h2>Nearby travelers</h2>
      <PeerSafetyRow />
    </>
  )
}
