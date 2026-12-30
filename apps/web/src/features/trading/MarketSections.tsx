import { useState } from 'react'
import { selectPk, selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

function parseBundle(text: string): Record<string, number> | null {
  const out: Record<string, number> = {}
  for (const part of text.split(/[,\n]+/)) {
    const entry = part.trim()
    if (!entry) continue
    const match = /^([a-z0-9_-]+)\s*[:=]\s*(\d+)$/i.exec(entry)
    if (!match) return null
    const qty = Number(match[2])
    if (!Number.isFinite(qty) || qty < 1) return null
    out[match[1]] = qty
  }
  return Object.keys(out).length ? out : null
}

function bundleText(items: Record<string, number> | undefined): string {
  return Object.entries(items || {})
    .map(([item, qty]) => `${item}:${qty}`)
    .join(', ')
}

// Authoritative escrow market (MarketDeposit/Withdraw/Order/Fill/Cancel/Expire).
export function EscrowMarketSection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const markets = selectors.selectMarkets(state)
  const pk = selectPk(state)
  const [marketId, setMarketId] = useState('m1')
  const [itemsText, setItemsText] = useState('wood:4')
  const [orderId, setOrderId] = useState('o1')
  const [giveText, setGiveText] = useState('wood:2')
  const [wantText, setWantText] = useState('stone:3')
  const [qty, setQty] = useState('1')
  const [visibility, setVisibility] = useState('Public')
  const [expires, setExpires] = useState('')
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const market = markets.markets.find((m) => m.id === marketId) ?? markets.markets[0] ?? null
  const parsed = (text: string): Record<string, number> | null => {
    const value = parseBundle(text)
    if (!value) runtime.notice(runtime.errText({ code: 'INVALID_INPUT' }))
    return value
  }
  const orders = Object.values(market?.orders || {})
  const account = market?.accounts?.[pk] || {}
  return (
    <section aria-label={tr('market.escrow')} data-testid="escrow-market">
      <h2>{tr('market.escrow')}</h2>
      <label>
        {tr('market.id')}
        <input value={marketId} onChange={(e) => setMarketId(e.target.value)} autoComplete="off" />
      </label>
      {markets.markets.length ? (
        <div className="fw-buttons">
          {markets.markets.map((m) => (
            <button
              key={m.id}
              type="button"
              className={m.id === marketId ? undefined : 'fw-btn-alt'}
              onClick={() => setMarketId(m.id)}
            >
              {m.id}
            </button>
          ))}
        </div>
      ) : null}
      {market ? (
        <p>
          <small>
            {tr('market.account')}: {bundleText(account) || '—'}
          </small>
        </p>
      ) : null}
      <label>
        {tr('village.items')}
        <input value={itemsText} onChange={(e) => setItemsText(e.target.value)} />
      </label>
      <div className="fw-buttons">
        <button
          type="button"
          onClick={() => {
            const items = parsed(itemsText)
            if (items) run(() => runtime.commands.depositMarket(marketId.trim(), items))
          }}
        >
          {tr('market.deposit')}
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => {
            const items = parsed(itemsText)
            if (items) run(() => runtime.commands.withdrawMarket(marketId.trim(), items))
          }}
        >
          {tr('market.withdraw')}
        </button>
      </div>
      <div className="fw-pair">
        <label>
          {tr('market.orderId')}
          <input value={orderId} onChange={(e) => setOrderId(e.target.value)} autoComplete="off" />
        </label>
        <label>
          {tr('market.give')}
          <input value={giveText} onChange={(e) => setGiveText(e.target.value)} />
        </label>
        <label>
          {tr('market.want')}
          <input value={wantText} onChange={(e) => setWantText(e.target.value)} />
        </label>
        <label>
          {tr('market.qty')}
          <input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <label>
          {tr('market.visibility')}
          <select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
            {['Public', 'PartyScoped', 'VillageScoped', 'Private'].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('market.expires')}
          <input
            type="number"
            min={0}
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            const give = parsed(giveText)
            const want = parsed(wantText)
            if (!give || !want) return
            run(() =>
              runtime.commands.createMarketOrder(marketId.trim(), {
                id: orderId.trim(),
                give,
                want,
                qty: Number(qty),
                visibility,
                expires: expires.trim() ? Number(expires) : null,
              }),
            )
          }}
        >
          {tr('market.createOrder')}
        </button>
      </div>
      <h3>{tr('market.orders')}</h3>
      {market && orders.length ? (
        orders.map((order) => {
          const remaining = Math.max(1, (order.quantity || 0) - (order.filled || 0))
          const mine = order.seller_pk === pk
          return (
            <div className="fw-row" key={order.id}>
              <div>
                <b>
                  {order.id} · {order.status} · {order.visibility}
                </b>
                <small>
                  {bundleText(order.escrow_bundle)} → {bundleText(order.want_bundle)} ·{' '}
                  {order.filled || 0}/{order.quantity || 0}
                  {order.expires_at_tick != null ? ` · expires ${order.expires_at_tick}` : ''}
                </small>
                <small>{order.seller_pk ? selectors.selectWho(state, order.seller_pk) : ''}</small>
              </div>
              <div className="fw-buttons m-0">
                {!mine ? (
                  <button
                    type="button"
                    onClick={() =>
                      run(() =>
                        runtime.commands.fillMarketOrder(marketId.trim(), order.id, remaining),
                      )
                    }
                  >
                    {tr('market.fill')}
                  </button>
                ) : null}
                {mine ? (
                  <button
                    type="button"
                    className="fw-btn-alt"
                    onClick={() =>
                      run(() => runtime.commands.cancelMarketOrder(marketId.trim(), order.id))
                    }
                  >
                    {tr('market.cancel')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="fw-btn-alt"
                  onClick={() =>
                    run(() => runtime.commands.expireMarketOrder(marketId.trim(), order.id))
                  }
                >
                  {tr('market.expire')}
                </button>
              </div>
            </div>
          )
        })
      ) : (
        <p>
          <small>{tr('market.orders')}: —</small>
        </p>
      )}
    </section>
  )
}

// Signed two-party handoffs; signatures are produced in the runtime over canonical terms bytes.
export function HandoffSection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const handoffs = selectors.selectHandoffs(state)
  const [capacity, setCapacity] = useState('10')
  const [itemsText, setItemsText] = useState('wood:1')
  const [offerId, setOfferId] = useState('h1')
  const [counterparty, setCounterparty] = useState('')
  const [giveText, setGiveText] = useState('wood:1')
  const [wantText, setWantText] = useState('stone:1')
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const parsed = (text: string, allowEmpty = false): Record<string, number> | null => {
    if (!text.trim())
      return allowEmpty ? {} : (runtime.notice(runtime.errText({ code: 'INVALID_INPUT' })), null)
    const value = parseBundle(text)
    if (!value) runtime.notice(runtime.errText({ code: 'INVALID_INPUT' }))
    return value
  }
  const terms = (give: Record<string, number>, want: Record<string, number>) =>
    `${bundleText(give) || '—'} ⇄ ${bundleText(want) || '—'}`
  return (
    <section aria-label={tr('handoff.title')} data-testid="handoff-section">
      <h2>{tr('handoff.title')}</h2>
      <div className="fw-pair">
        <label>
          {tr('party.capacity')}
          <input
            type="number"
            min={1}
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={() => run(() => runtime.commands.openHandoff(Number(capacity)))}
        >
          {tr('handoff.open')}
        </button>
      </div>
      {handoffs.account ? (
        <p>
          <small>
            {tr('handoff.status')}: {bundleText(handoffs.account.items) || '—'} (
            {handoffs.account.capacity})
          </small>
        </p>
      ) : null}
      <label>
        {tr('village.items')}
        <input value={itemsText} onChange={(e) => setItemsText(e.target.value)} />
      </label>
      <div className="fw-buttons">
        <button
          type="button"
          onClick={() => {
            const items = parsed(itemsText)
            if (items) run(() => runtime.commands.depositHandoff(items))
          }}
        >
          {tr('handoff.deposit')}
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => {
            const items = parsed(itemsText)
            if (items) run(() => runtime.commands.withdrawHandoff(items))
          }}
        >
          {tr('handoff.withdraw')}
        </button>
      </div>
      <div className="fw-pair">
        <label>
          {tr('handoff.id')}
          <input value={offerId} onChange={(e) => setOfferId(e.target.value)} autoComplete="off" />
        </label>
        <label>
          {tr('handoff.counterparty')}
          <input
            value={counterparty}
            onChange={(e) => setCounterparty(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          {tr('market.give')}
          <input value={giveText} onChange={(e) => setGiveText(e.target.value)} />
        </label>
        <label>
          {tr('market.want')}
          <input value={wantText} onChange={(e) => setWantText(e.target.value)} />
        </label>
        <button
          type="button"
          onClick={() => {
            const give = parsed(giveText)
            const want = parsed(wantText, true)
            if (!give || !want) return
            run(() =>
              runtime.commands.proposeHandoff({
                id: offerId.trim(),
                counterparty: counterparty.trim(),
                give,
                want,
              }),
            )
          }}
        >
          {tr('handoff.propose')}
        </button>
      </div>
      <h3>{tr('handoff.offers')}</h3>
      {handoffs.offers.length ? (
        handoffs.offers.map((offer) => {
          const give = offer.terms?.give || {}
          const want = offer.terms?.want || {}
          return (
            <div className="fw-row" key={offer.id}>
              <div>
                <b>
                  {offer.id} · {offer.status}
                </b>
                <small>{terms(give, want)}</small>
                <small>
                  {offer.terms?.proposer ? selectors.selectWho(state, offer.terms.proposer) : ''} →{' '}
                  {offer.terms?.counterparty
                    ? selectors.selectWho(state, offer.terms.counterparty)
                    : ''}
                </small>
              </div>
              <div className="fw-buttons m-0">
                <button
                  type="button"
                  onClick={() => run(() => runtime.commands.acceptHandoff(offer.id))}
                >
                  {tr('handoff.accept')}
                </button>
                <button
                  type="button"
                  className="fw-btn-alt"
                  onClick={() => run(() => runtime.commands.cancelHandoff(offer.id))}
                >
                  {tr('handoff.cancel')}
                </button>
              </div>
            </div>
          )
        })
      ) : (
        <p>
          <small>{tr('handoff.offers')}: —</small>
        </p>
      )}
    </section>
  )
}
