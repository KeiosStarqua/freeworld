import { PaperPlaneRight, WarningCircle, X } from '@phosphor-icons/react'
import { Tabs } from 'radix-ui'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import type { ChatMessageEntry } from '@freeworld/game-runtime'

// Mirrors packages/chat-client MAX_CHAT_CHARS; the input contract caps at 200 chars.
const MAX_CHAT_LENGTH = 200

function focusToggle(): void {
  document.querySelector<HTMLButtonElement>('[data-testid="chat-toggle"]')?.focus()
}

function ChatMessageRow({ entry }: { entry: ChatMessageEntry }) {
  const runtime = useRuntime()
  const label = useRuntimeStore((s) => runtime.selectors.selectChatLabel(s, entry))
  return (
    <li className="group mb-2 last:mb-0">
      <b className={`mr-1.5 text-[13px] ${entry.own ? 'text-mint' : 'text-gold-strong'}`}>
        {label}
      </b>
      <span>{entry.text}</span>
      {!entry.own ? (
        <>
          <button
            type="button"
            className="ml-1.5 rounded-lg px-1.5 py-px text-[11px] text-gold-pale opacity-0 shadow-[inset_0_0_0_1px_#fff2bd44] group-hover:opacity-90 group-focus-within:opacity-90 coarse:min-h-7 coarse:opacity-75"
            onClick={() => runtime.commands.reportFromChat('mute', entry.id)}
          >
            {runtime.tr('chat.mute')}
          </button>
          <button
            type="button"
            className="ml-1.5 rounded-lg px-1.5 py-px text-[11px] text-gold-pale opacity-0 shadow-[inset_0_0_0_1px_#fff2bd44] group-hover:opacity-90 group-focus-within:opacity-90 coarse:min-h-7 coarse:opacity-75"
            onClick={() => runtime.commands.reportFromChat('block', entry.id)}
          >
            {runtime.tr('chat.block')}
          </button>
          <button
            type="button"
            className="ml-1.5 rounded-lg px-1.5 py-px text-[11px] text-gold-pale opacity-0 shadow-[inset_0_0_0_1px_#fff2bd44] group-hover:opacity-90 group-focus-within:opacity-90 coarse:min-h-7 coarse:opacity-75"
            onClick={() => runtime.commands.reportFromChat('report', entry.id)}
          >
            {runtime.tr('chat.report')}
          </button>
        </>
      ) : null}
    </li>
  )
}

// Chat panel (legacy #chatPanel hooks): World/This device tabs, message log, composer.
// All state and transport live in @freeworld/game-runtime; this only renders and forwards.
export function ChatDock() {
  const runtime = useRuntime()
  const chat = useRuntimeStore((s) => s.chat)
  // Subscribing to locale refreshes translated copy on language switch.
  const locale = useRuntimeStore((s) => s.locale)
  void locale
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const logRef = useRef<HTMLOListElement>(null)
  const wasOpen = useRef(false)

  useEffect(() => {
    if (chat.open && !wasOpen.current) {
      const input = inputRef.current
      if (input && !input.disabled) input.focus()
      else focusToggle()
    }
    wasOpen.current = chat.open
  }, [chat.open])

  // Keep the log scrolled to the newest message when near the bottom.
  useEffect(() => {
    const log = logRef.current
    if (!log || !chat.open || !chat.messages.length) return
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
    if (atBottom || !log.dataset.seen) log.scrollTop = log.scrollHeight
    log.dataset.seen = '1'
  }, [chat.open, chat.messages])

  const active = chat.active
  const disabled = !active.canSend
  const tone =
    active.statusKey === 'chat.liveStatus' || active.statusKey === 'chat.tabsStatus'
      ? 'on'
      : active.statusKey === 'chat.worldConnecting'
        ? 'pending'
        : 'off'
  const tabLabel = (id: 'world' | 'device') => {
    const count = chat.tab === id ? 0 : chat.unread[id]
    return (
      runtime.tr(id === 'world' ? 'chat.tabWorld' : 'chat.tabDevice') + (count ? ` (${count})` : '')
    )
  }

  const send = async () => {
    const res = await runtime.commands.sendChat(draft)
    if (res.clearInput) setDraft('')
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void send()
  }

  const close = () => {
    runtime.commands.setChatOpen(false)
    focusToggle()
  }

  return (
    <section
      id="chatPanel"
      data-testid="chat-panel"
      aria-label={runtime.tr('chat.title')}
      hidden={!chat.open}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
      className="fw-glass pointer-events-auto flex w-[min(320px,calc(100vw-46px))] flex-col overflow-hidden rounded-[17px] select-text"
    >
      {chat.open ? (
        <>
          <header className="flex items-center gap-2 border-b border-[#fff2bd22] bg-forest-dark pt-2.5 pr-2.5 pb-2.5 pl-3.5 text-ink-warm">
            <strong id="chatTitle" className="text-[15px] font-bold">
              {runtime.tr('chat.title')}
            </strong>
            <small
              id="chatStatus"
              data-testid="chat-status"
              data-tone={tone}
              className="inline-flex flex-1 items-center gap-1.5 text-xs text-gold-strong"
            >
              <i
                aria-hidden="true"
                className={`size-[7px] rounded-full ${
                  tone === 'on'
                    ? 'bg-online shadow-[0_0_0_2px_#79dcb12e]'
                    : tone === 'off'
                      ? 'bg-offline shadow-[0_0_0_2px_#e08a6b2e]'
                      : 'bg-warn shadow-[0_0_0_2px_#eab9682e]'
                }`}
              />
              {runtime.tr(active.statusKey)}
            </small>
            <button
              id="chatClose"
              type="button"
              aria-label={runtime.tr('chat.close')}
              title={runtime.tr('chat.close')}
              onClick={close}
              className="grid size-8 place-items-center rounded-full text-gold-pale"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <Tabs.Root
            value={chat.tab}
            onValueChange={(value) => {
              if (value === 'world' || value === 'device') runtime.commands.setChatTab(value)
            }}
          >
            <Tabs.List
              id="chatTabs"
              data-testid="chat-tabs"
              aria-label={runtime.tr('chat.title')}
              className="flex gap-1 px-2.5 pt-1.5"
            >
              <Tabs.Trigger
                id="chatTabWorld"
                data-testid="chat-tab-world"
                value="world"
                className="h-8 flex-1 rounded-[10px] text-[13px] text-gold-pale aria-selected:bg-moss-light aria-selected:text-white"
              >
                {tabLabel('world')}
              </Tabs.Trigger>
              <Tabs.Trigger
                id="chatTabDevice"
                data-testid="chat-tab-device"
                value="device"
                className="h-8 flex-1 rounded-[10px] text-[13px] text-gold-pale aria-selected:bg-moss-light aria-selected:text-white"
              >
                {tabLabel('device')}
              </Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>
          {active.noticeKey ? (
            <p
              id="chatNotice"
              role="status"
              className="m-0 bg-[#8a5a2d33] px-3 py-2 text-xs leading-[1.4] text-[#ffe3b8]"
            >
              {runtime.tr(active.noticeKey)}
            </p>
          ) : null}
          <ol
            id="chatLog"
            ref={logRef}
            data-testid="chat-log"
            role="log"
            aria-live="polite"
            aria-relevant="additions text"
            aria-label={runtime.tr('chat.title')}
            className="m-0 h-[180px] list-none overflow-y-auto px-3 py-2.5 text-sm leading-[1.4] [overflow-wrap:anywhere] [scrollbar-color:#fff2bd44_transparent] [scrollbar-width:thin]"
          >
            {!chat.messages.length && active.available ? (
              <li className="text-[#ffe0a1c4] italic">{runtime.tr('chat.empty')}</li>
            ) : null}
            {chat.messages.map((entry) => (
              <ChatMessageRow key={entry.id} entry={entry} />
            ))}
          </ol>
          <p className="m-0 border-t border-[#fff2bd1f] px-3 pt-[7px] pb-2 text-[11.5px] leading-[1.4] text-[#ffe0a1b0]">
            {runtime.tr('chat.privacy')}
          </p>
          <form
            id="chatForm"
            autoComplete="off"
            onSubmit={submit}
            className="flex flex-wrap gap-1.5 p-2"
          >
            {active.error ? (
              <p
                id="chatError"
                role="alert"
                className="flex basis-full items-start gap-1.5 rounded-[10px] bg-[#7c2f2559] px-2.5 py-2 text-[12.5px] leading-[1.35] text-[#ffd9c9]"
              >
                <WarningCircle
                  className="mt-0.5 shrink-0 text-[#ff9f7d]"
                  size={16}
                  weight="fill"
                  aria-hidden="true"
                />
                <span>{active.error}</span>
              </p>
            ) : null}
            <input
              id="chatInput"
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={disabled}
              maxLength={MAX_CHAT_LENGTH}
              enterKeyHint="send"
              autoComplete="off"
              placeholder={runtime.tr('chat.placeholder')}
              aria-label={runtime.tr('chat.inputLabel')}
              aria-invalid={active.error ? true : undefined}
              aria-describedby={active.error ? 'chatError' : undefined}
              onFocus={() => runtime.commands.stopMovement()}
              className="mt-0 h-11 min-w-0 flex-1 rounded-control px-3 py-0 border border-[#fff2bd44] bg-panel-deep text-ink caret-gold-strong select-text placeholder:text-[#b9c9bf] focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-focus focus-visible:outline-offset-0 selection:bg-gold-strong selection:text-[#17352f] disabled:opacity-50"
            />
            <button
              id="chatSend"
              type="submit"
              disabled={disabled || !draft.trim()}
              aria-label={runtime.tr('chat.send')}
              title={runtime.tr('chat.send')}
              className="grid size-11 shrink-0 place-items-center rounded-control bg-moss-light text-ink disabled:opacity-50"
            >
              <PaperPlaneRight size={20} aria-hidden="true" />
            </button>
          </form>
        </>
      ) : null}
    </section>
  )
}
