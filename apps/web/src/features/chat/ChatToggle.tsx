import { ArrowSquareOut, ChatCircleDots, UsersThree } from '@phosphor-icons/react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

const COMMUNITY_ROOM_URL =
  'http://freenet.localhost/v1/contract/web/HY5wV8vCmrUbdsDSyyfoUA3P3eiGLi1Wwo2hVVETzQUF/#/room/FSEDETpEQw2URaJJzxdgDzDSv5CtVoTQcAixkMXW87yu'

// Chat launcher row: opens the ephemeral chat dock and links out to the community room.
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
    <div className="chat-launchers">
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
      <a
        id="chatRoom"
        data-testid="chat-room"
        className="chat-room-link"
        href={COMMUNITY_ROOM_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={runtime.tr('chat.roomAria')}
        title={runtime.tr('chat.roomAria')}
      >
        <UsersThree size={18} weight="duotone" aria-hidden="true" />
        <span>{runtime.tr('chat.room')}</span>
        <ArrowSquareOut size={13} aria-hidden="true" />
      </a>
    </div>
  )
}
