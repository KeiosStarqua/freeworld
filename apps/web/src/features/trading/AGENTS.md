# apps/web/src/features/trading/

## Purpose

Market side-panel feature ported from the legacy `view.js` `Market` case: barter/delivery-quest offer form and open listing rows.

## Ownership

- `index.ts` — public surface: `MarketPanel` (takes no props).
- `MarketPanel.tsx` — offer form (you offer/want item selects, quantities, optional quest title), post listing, open listings with cancel/accept actions, selected/selected-gone notices; renders `EscrowMarketSection` and `HandoffSection`.
- `MarketSections.tsx` — authoritative escrow market deposit/withdraw/order/fill/cancel/expire (`selectMarkets`) and signed handoff open/deposit/withdraw/propose/accept/cancel (`selectHandoffs`); runtime signs canonical handoff terms with the session identity.

## Local Contracts

- Reads `useRuntimeStore((s) => s)` from `app/runtime.tsx` and `selectMarket` / `selectGame` / `selectPk` / `selectPlainItem` plus `selectors.selectWho` from `@freeworld/game-runtime`; commands only (`postListing`, `buyListing`, `cancelListing`, `setDraft`, `openPanel`) — no purchase/material rules in React.
- Quantity inputs keep `type="number"` with `min=1 max=999`; invalid or empty values call `runtime.notice(runtime.errText({ code: 'NUMBER_RANGE' }))` like legacy `count()`.
- Form drafts persist through `runtime.commands.setDraft('form:give'|'form:n'|'form:want'|'form:count'|'form:quest', value)` and restore via `runtime.getDraft(...)` so switching panels preserves the offer, matching legacy form drafts.
- Listing visibility/state comes from `selectMarket(state)` (`hidden`, `selected`, `selectedGone`, `postings[id].buy.enabled`); never compute buyer/seller eligibility in React.
- Copy stays legacy-verbatim; markup uses the shell Tailwind component classes (`fw-row`, `fw-buttons`, `fw-pair`, `fw-btn-alt`); labels use `runtime.tr(...)` where keys exist.
- `<form noValidate>` keeps our `NUMBER_RANGE` notice instead of native browser validation bubbles.

## Work Guidance

- Errors from commands are routed through `runtime.notice(runtime.errText(err))`.
- Keep listing titles/notes rendered as React text (escaped); no `dangerouslySetInnerHTML`.
- Mobile/keyboard: inputs have associated labels and `aria-label` on the two Quantity fields.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/trading'` → 0 errors.
- `pnpm run check:arch` — no new errors from this folder.
- `pnpm run build:vite` succeeds.

## Child DOX Index

No child documents.
