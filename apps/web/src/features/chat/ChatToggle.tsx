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
    <div className="pointer-events-auto flex items-center gap-2">
      <button
        id="chatToggle"
        data-testid="chat-toggle"
        type="button"
        aria-label={label}
        aria-expanded={chat.open}
        aria-controls="chatPanel"
        title={runtime.tr('chat.open')}
        onClick={() => runtime.commands.setChatOpen(!chat.open)}
        className="fw-glass relative grid size-11 touch-manipulation place-items-center rounded-full"
      >
        <span id="chatIcon" aria-hidden="true">
          <ChatCircleDots size={22} />
        </span>
        <b
          id="chatBadge"
          hidden={unread === 0}
          className="absolute -top-1 -right-1 h-5 min-w-5 rounded-[10px] bg-danger px-[5px] text-center text-xs leading-5 text-white"
        >
          {unread > 99 ? '99+' : String(unread)}
        </b>
      </button>
      <a
        id="chatRoom"
        data-testid="chat-room"
        href={COMMUNITY_ROOM_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={runtime.tr('chat.roomAria')}
        title={runtime.tr('chat.roomAria')}
        className="fw-glass pointer-events-auto inline-flex h-11 touch-manipulation items-center gap-[7px] rounded-[22px] px-[13px] text-[13px] leading-none font-semibold whitespace-nowrap text-[#ffe9b8] no-underline transition-[transform,filter] duration-150 ease-out hover:brightness-[1.13] active:translate-y-px focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 [&_svg]:shrink-0 [&_svg]:text-gold-strong [&_svg:last-child]:text-gold-pale [&_svg:last-child]:opacity-80"
      >
        <UsersThree size={18} weight="duotone" aria-hidden="true" />
        <span>{runtime.tr('chat.room')}</span>
        <ArrowSquareOut size={13} aria-hidden="true" />
      </a>
    </div>
  )
}
