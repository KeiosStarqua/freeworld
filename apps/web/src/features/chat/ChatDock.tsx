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
    <li className={entry.own ? 'own' : undefined}>
      <b>{label}</b>
      <span>{entry.text}</span>
      {!entry.own ? (
        <>
          <button
            type="button"
            className="chat-act"
            onClick={() => runtime.commands.reportFromChat('mute', entry.id)}
          >
            {runtime.tr('chat.mute')}
          </button>
          <button
            type="button"
            className="chat-act"
            onClick={() => runtime.commands.reportFromChat('block', entry.id)}
          >
            {runtime.tr('chat.block')}
          </button>
          <button
            type="button"
            className="chat-act"
            onClick={() => runtime.commands.reportFromChat('report', entry.id)}
          >
            {runtime.tr('chat.report')}
          </button>
        </>
      ) : null}
    </li>
  )
}

// Chat panel (legacy #chatPanel): World/This device tabs, message log, composer.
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
      runtime.tr(id === 'world' ? 'chat.tabWorld' : 'chat.tabDevice') +
      (count ? ` (${count})` : '')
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
    >
      {chat.open ? (
        <>
          <header>
            <strong id="chatTitle">{runtime.tr('chat.title')}</strong>
            <small id="chatStatus" data-testid="chat-status" data-tone={tone}>
              {runtime.tr(active.statusKey)}
            </small>
            <button
              id="chatClose"
              type="button"
              className="chat-x"
              aria-label={runtime.tr('chat.close')}
              title={runtime.tr('chat.close')}
              onClick={close}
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
            <Tabs.List id="chatTabs" data-testid="chat-tabs" aria-label={runtime.tr('chat.title')}>
              <Tabs.Trigger id="chatTabWorld" data-testid="chat-tab-world" value="world">
                {tabLabel('world')}
              </Tabs.Trigger>
              <Tabs.Trigger id="chatTabDevice" data-testid="chat-tab-device" value="device">
                {tabLabel('device')}
              </Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>
          {active.noticeKey ? (
            <p id="chatNotice" className="chat-notice" role="status">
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
          >
            {!chat.messages.length && active.available ? (
              <li className="chat-empty">{runtime.tr('chat.empty')}</li>
            ) : null}
            {chat.messages.map((entry) => (
              <ChatMessageRow key={entry.id} entry={entry} />
            ))}
          </ol>
          <p id="chatPrivacy" className="chat-privacy">
            {runtime.tr('chat.privacy')}
          </p>
          <form id="chatForm" autoComplete="off" onSubmit={submit}>
            {active.error ? (
              <p id="chatError" className="chat-error" role="alert">
                <WarningCircle size={16} weight="fill" aria-hidden="true" />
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
            />
            <button
              id="chatSend"
              type="submit"
              disabled={disabled || !draft.trim()}
              aria-label={runtime.tr('chat.send')}
              title={runtime.tr('chat.send')}
            >
              <PaperPlaneRight size={20} aria-hidden="true" />
            </button>
          </form>
        </>
      ) : null}
    </section>
  )
}
