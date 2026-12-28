import { ChatCircleDots } from '@phosphor-icons/react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Chat dock bubble (legacy #chatToggle): opens/closes the ephemeral chat panel.
export function ChatToggle() {
  const runtime = useRuntime()
  const chat = useRuntimeStore((s) => s.chat)
  // Subscribing to locale refreshes the translated label on language switch.
  const locale = useRuntimeStore((s) => s.locale)
  void locale
  const unread = chat.open
    ? chat.unread.world + chat.unread.device - chat.unread[chat.tab]
    : chat.unread.world + chat.unread.device
  const label =
    unread === 0
      ? runtime.tr('chat.open')
      : runtime.tr('chat.open') + ' · ' + runtime.tr('chat.unread', { count: unread })
  return (
    <button
      id="chatToggle"
      data-testid="chat-toggle"
      type="button"
      aria-label={label}
      aria-expanded={chat.open}
      aria-controls="chatPanel"
      title={runtime.tr('chat.open')}
      onClick={() => runtime.commands.setChatOpen(!chat.open)}
    >
      <span id="chatIcon" aria-hidden="true">
        <ChatCircleDots size={22} />
      </span>
      <b id="chatBadge" hidden={unread === 0}>
        {unread > 99 ? '99+' : String(unread)}
      </b>
    </button>
  )
}
