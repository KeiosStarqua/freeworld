# features/chat

## Purpose

Ephemeral chat dock UI for the game screen: the chat toggle bubble and the World / This device
chat panel, ported from legacy `view.js` chat DOM (`renderChat`, `initChat`, `submitChat`).

## Ownership

- `ChatToggle.tsx` — chat launcher row: `data-testid="chat-toggle"` button with unread badge toggles
  `commands.setChatOpen`; beside it `data-testid="chat-room"` is an `<a target="_blank"
  rel="noopener noreferrer">` to the shared external Freenet community room (URL constant in the
  component), visible with the chat closed or open and labelled via `chat.room`/`chat.roomAria`.
- `ChatDock.tsx` — `data-testid="chat-panel"`: header with title/status dot (`data-tone`)/close,
  Radix `Tabs` for `chat-tabs` (`chat-tab-world`, `chat-tab-device`), static notice/tab banner,
  `role="log"` message list (`chat-log`, aria-live polite) with the empty state, per-message
  Mute/Block/Report actions, a static privacy caption, and the composer form with an inline
  `chat-error` alert (`role="alert"`, linked via `aria-describedby`; draft stays in the input).
  Composer max length is 200 (matches `MAX_CHAT_CHARS` in `packages/chat-client`); the send
  button is disabled while the trimmed draft is empty.
- `index.ts` — public surface: `ChatDock`, `ChatToggle` (both take no props).

## Local Contracts

- No props: reads runtime via `useRuntime` / `useRuntimeStore` from `src/app/runtime.tsx`;
  chat state and transport come only from runtime (`s.chat`, `setChatOpen`, `setChatTab`,
  `sendChat`, `reportFromChat`, `selectChatLabel`). Chat never touches saves, outbox or rules.
- Labels come from `runtime.tr` (`chat.*` keys): World tab text "World", device tab text
  "This device" (`tests/e2e/selectors.ts` `TEXT`). Solo defaults to the device tab.
- Send failures are reported inline in the chat dock (`ChatTabSnapshot.error`) instead of a
  detached global toast; notices (offline/unavailable) and the privacy caption live outside
  `role="log"` so screen readers only announce messages. `#chatInput` keeps light text on its
  dark field with an explicit placeholder/selection color.
- React escapes all message/name text; no `dangerouslySetInnerHTML`. Escape closes the dock
  and returns focus to the toggle; opening focuses the input when sendable. Tabs use Radix
  `Tabs` for arrow-key/roving focus.
- Composer max length is 200 (matches `MAX_CHAT_CHARS` in `packages/chat-client`); the
  feature does not import client packages directly.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/chat'` → 0 errors.
- `pnpm run check:arch` → no new errors.
- Playwright baseline "chat shows the This device tab in solo" (`tests/e2e/baseline.spec.ts`).

## Child DOX Index

None.
