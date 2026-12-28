import {
  ITEM_DESCRIPTIONS,
  selectInventory,
  selectPk,
  selectPlainItem,
  selectPrompt,
  selectWho,
  selectors,
} from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { PeerSafetyRow } from '../social/index.ts'
import { ConsentBlock } from './ConsentBlock.tsx'
import { SyncSection } from './SyncSection.tsx'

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
  const pk = selectPk(state)
  const promptLabel = selectPrompt(state).label
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const jump = (key: string, label = key) => (
    <button type="button" className="alt" onClick={() => runtime.commands.openPanel(key)}>
      {label}
    </button>
  )
  return (
    <>
      <div className="buttons">{jump('Traveler', 'Save or restore traveler')}</div>
      <ConsentBlock />
      <h2>{tr('economy.inventory')}</h2>
      {inv.showPredicted ? (
        <p>
          <small>{tr('economy.predictedHint')}</small>
        </p>
      ) : null}
      {inv.rows.length ? (
        inv.rows.map((entry) => {
          const desc = ITEM_DESCRIPTIONS[entry.item] || ''
          const countText = entry.differs
            ? `${tr('state.predicted')} ${entry.predicted} · ${tr('state.confirmed')} ${entry.confirmed}`
            : String(entry.predicted)
          return (
            <div className="row" key={entry.item}>
              <div>
                <b>{selectPlainItem(state, entry.item)}</b>
                <small>{desc}</small>
              </div>
              {countText}
            </div>
          )
        })
      ) : (
        <p>Your pack is empty. Select a nearby tree or rock and press E.</p>
      )}
      <p>
        <small>
          {tr('economy.tools')}: {toolLine()}
        </small>
      </p>
      <h2>{tr('economy.parked')}</h2>
      {inv.hasParked ? (
        inv.parkedRows.map((item) => (
          <div className="row" key={item.item}>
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
      <div className="buttons">
        {jump('Craft')}
        {jump('Market')}
        {jump('Workshop')}
      </div>
      <h2>{tr('economy.movement')}</h2>
      <div className="row">
        <div>
          <b>{tr('economy.movement')}</b>
          <small>{tr('economy.movementValue')}</small>
        </div>
      </div>
      <p>
        <small>{tr('economy.actionCost')}</small>
      </p>
      <div className="row">
        <div>
          <b>{tr('economy.availableActions')}</b>
          <small>{promptLabel}</small>
        </div>
      </div>
      <div className="row">
        <div>
          <b>{tr('economy.phase')}</b>
          <small>{state.session.mode}</small>
        </div>
      </div>
      <SyncSection />
      <h2>Your traveler</h2>
      <div className="row">
        <div>
          <b>{selectWho(state, pk)}</b>
          <small>Public player ID · {pk.slice(0, 10)}</small>
        </div>
      </div>
      <div className="buttons">{jump('Profile', 'Settings and profile')}</div>
      <h2>Nearby travelers</h2>
      <PeerSafetyRow />
    </>
  )
}
