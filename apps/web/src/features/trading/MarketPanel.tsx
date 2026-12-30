import type { FormEvent } from 'react'
import {
  selectGame,
  selectMarket,
  selectPk,
  selectPlainItem,
  selectors,
} from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { EscrowMarketSection, HandoffSection } from './MarketSections.tsx'

// Market panel (legacy "Market" tab): barter/quest form and open listings.
export function MarketPanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const market = selectMarket(state)
  const pk = selectPk(state)
  const game = selectGame(state)
  const book = state.book
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const draft = (key: string, fallback: string) => {
    const full = `form:${key}`
    const snapshot = runtime.draftSnapshot()
    return Object.hasOwn(snapshot, full) ? snapshot[full] : fallback
  }
  const setDraft = (key: string, value: string) => runtime.commands.setDraft(`form:${key}`, value)
  const run = (fn: () => unknown) => {
    try {
      Promise.resolve(fn()).catch((err: unknown) => runtime.notice(runtime.errText(err)))
    } catch (err) {
      runtime.notice(runtime.errText(err))
    }
  }
  const invItems = [
    ...new Set([
      'wood',
      'stone',
      'fiber',
      'grain',
      'seed',
      'crystal',
      ...Object.keys(book?.craft || {}),
      ...Object.keys(game?.designs || {}),
    ]),
  ]
  const items = invItems.map((key) => [key, selectPlainItem(state, key)] as const)
  const wantItems = items.slice(1).concat(items.slice(0, 1))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const field = (name: string): HTMLInputElement | HTMLSelectElement | null => {
      const el = form.elements.namedItem(name)
      return el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el : null
    }
    const val = (name: string) => (field(name)?.value || '').trim()
    const countField = (name: string): number | null => {
      const input = field(name)
      if (!(input instanceof HTMLInputElement) || !input.checkValidity() || !val(name)) {
        runtime.notice(runtime.errText({ code: 'NUMBER_RANGE' }))
        return null
      }
      return Number(val(name))
    }
    const n = countField('n')
    if (n === null) return
    const count = countField('count')
    if (count === null) return
    run(() =>
      runtime.commands.postListing({
        give: val('give'),
        n,
        want: val('want'),
        count,
        title: val('quest'),
      }),
    )
  }

  return (
    <>
      <h2>Barter and quests</h2>
      <p>
        Offered items are reserved until someone accepts or you cancel. Add a title to post a
        delivery quest.
      </p>
      <form onSubmit={submit} noValidate>
        <div className="fw-pair">
          <label>
            You offer
            <select
              name="give"
              defaultValue={draft('give', items[0]?.[0] || '')}
              onChange={(e) => setDraft('give', e.target.value)}
            >
              {items.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Quantity
            <input
              type="number"
              name="n"
              min={1}
              max={999}
              aria-label="Quantity to offer"
              defaultValue={draft('n', '1')}
              onChange={(e) => setDraft('n', e.target.value)}
            />
          </label>
        </div>
        <div className="fw-pair">
          <label>
            You want
            <select
              name="want"
              defaultValue={draft('want', wantItems[0]?.[0] || '')}
              onChange={(e) => setDraft('want', e.target.value)}
            >
              {wantItems.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Quantity
            <input
              type="number"
              name="count"
              min={1}
              max={999}
              aria-label="Quantity wanted"
              defaultValue={draft('count', '1')}
              onChange={(e) => setDraft('count', e.target.value)}
            />
          </label>
        </div>
        <label>
          Optional quest title
          <input
            type="text"
            name="quest"
            maxLength={48}
            autoComplete="off"
            placeholder="Stone for the harbor"
            defaultValue={draft('quest', '')}
            onChange={(e) => setDraft('quest', e.target.value)}
          />
        </label>
        <button type="submit">Post listing</button>
      </form>
      <p>
        <small>{tr('economy.v2Note')}</small>
      </p>
      <h2>Open listings</h2>
      {market.listings.length ? (
        market.listings.map((listing) => {
          const trade = market.trades[listing.id]
          if (!trade) return null
          const selected = market.selected === listing.id ? ' · selected' : ''
          if (listing.hidden) {
            return (
              <div className="fw-row" key={listing.id}>
                <div>
                  <b>
                    {tr('economy.hiddenListing', {
                      ref: listing.settlementRef.slice(0, 8),
                    })}
                  </b>
                  <small>{tr('economy.orderHidden') + selected}</small>
                </div>
                {trade.by === pk ? (
                  <button
                    type="button"
                    className="fw-btn-alt"
                    onClick={() => run(() => runtime.commands.cancelListing(listing.id))}
                  >
                    Cancel
                  </button>
                ) : null}
              </div>
            )
          }
          const stateBuy = market.postings[listing.id]
          const titleText = trade.title || `Trade by ${selectors.selectWho(state, trade.by)}`
          return (
            <div className="fw-row" key={listing.id}>
              <div>
                <b>{titleText + selected}</b>
                <small>
                  {`Deliver ${trade.count} × ${selectPlainItem(state, trade.want)} · Get ${trade.n} × ${selectPlainItem(state, trade.give)} · ${listing.id.slice(0, 8)} · ${tr('economy.orderOpen')}`}
                </small>
              </div>
              {trade.by === pk ? (
                <button
                  type="button"
                  className="fw-btn-alt"
                  onClick={() => run(() => runtime.commands.cancelListing(listing.id))}
                >
                  Cancel
                </button>
              ) : stateBuy?.buy.enabled ? (
                <button
                  type="button"
                  onClick={() => run(() => runtime.commands.buyListing(listing.id))}
                >
                  Accept
                </button>
              ) : (
                <button type="button" disabled>
                  Accept
                </button>
              )}
            </div>
          )
        })
      ) : (
        <p>No open requests yet.</p>
      )}
      {market.selectedGone ? (
        <p>
          <small>{tr('economy.listingGone')}</small>
        </p>
      ) : null}
      <EscrowMarketSection />
      <HandoffSection />
    </>
  )
}
