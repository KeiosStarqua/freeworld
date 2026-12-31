import { ArrowRight, CompassRose, Diamond } from '@phosphor-icons/react'
import { selectHud } from '@freeworld/game-runtime'
import { type ReactNode, useEffect, useState } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Game HUD (legacy #hud hooks kept for the e2e selector contract): brand/worlds button,
// compass strip, goal task card, temporary traveler shortcut, live regions and prompt.
// MenuBar/Hotbar/Toast/Corrections/NetworkStatus/chat are composed as children.
export function Hud({ children }: { children?: ReactNode }) {
  const runtime = useRuntime()
  const hud = useRuntimeStore(selectHud)
  const temporary = useRuntimeStore((s) => s.session.temporary)
  const announcement = useRuntimeStore((s) => s.announcement)
  const [live, setLive] = useState<{ text: string; alarm: boolean } | null>(null)

  useEffect(() => {
    if (!announcement) return
    setLive({ text: '', alarm: announcement.alarm })
    const timer = setTimeout(() => {
      setLive({ text: announcement.message, alarm: announcement.alarm })
    }, 20)
    return () => clearTimeout(timer)
  }, [announcement])

  return (
    <main
      id="hud"
      data-testid="hud"
      className="pointer-events-none absolute inset-0 size-full touch-none bg-[linear-gradient(#192e371c,transparent_15%,transparent_77%,#132e3159)]"
    >
      <button
        id="brand"
        type="button"
        data-tab="Worlds"
        aria-label="Worlds and sharing"
        onClick={() => runtime.commands.togglePanel('Worlds')}
        className="fw-glass pointer-events-auto absolute top-[21px] left-[23px] flex touch-manipulation items-center gap-[11px] rounded-[17px] pt-2.5 pr-[21px] pb-2.5 pl-3 text-left compact:top-[13px] compact:left-3 compact:gap-1.5 compact:rounded-xl compact:pt-[7px] compact:pr-[11px] compact:pb-[7px] compact:pl-2"
      >
        <CompassRose
          className="h-auto w-[46px] compact:w-8"
          size={46}
          weight="duotone"
          color="#f4cd79"
          aria-hidden="true"
        />
        <span>
          <strong className="block font-serif text-[27px] font-bold tracking-[-1px] compact:text-xl">
            FreeWorld
          </strong>
          <small className="flex items-center gap-1.5 text-xs text-gold-muted compact:text-[10px]">
            <i
              id="dot"
              className={`inline-block size-[7px] rounded-full ${hud.isFreenet ? 'bg-online' : 'bg-warn'}`}
            />
            <span
              id="realm"
              data-testid="realm"
              className="max-w-[125px] truncate narrow:max-w-[74px]"
            >
              {hud.realmName}
            </span>{' '}
            <span id="mode" data-testid="mode" className="text-ink-dim">
              {hud.modeText}
            </span>
          </small>
        </span>
      </button>

      <div
        id="north"
        className="absolute top-[25px] left-1/2 w-[310px] -translate-x-1/2 text-center font-bold [text-shadow:0_1px_3px_#162f35] compact:top-3.5 compact:w-[150px] narrow:hidden"
      >
        <div
          id="strip"
          className="relative flex h-[34px] items-center justify-evenly overflow-hidden bg-[linear-gradient(90deg,transparent,#102f37a6_27%,#102f37a6_73%,transparent)] [mask-image:linear-gradient(90deg,transparent,black_15%,black_85%,transparent)]"
        >
          {hud.compass.map((mark, index) => (
            <span
              key={index}
              className="absolute -translate-x-1/2 text-[14px] text-[#fffbdb]"
              style={{ left: `${mark.leftPct}%` }}
            >
              {mark.label}
            </span>
          ))}
        </div>
        <b className="relative mx-auto -mt-[7px] block text-xs text-gold">
          <Diamond weight="fill" size={12} aria-hidden="true" />
        </b>
        <span id="bearing" data-testid="bearing" className="text-xs">
          {hud.bearing}
        </span>
      </div>

      {hud.task ? (
        <button
          id="task"
          type="button"
          data-testid="goal-card"
          aria-label={`${hud.task.title}: ${hud.task.text}. ${hud.task.cta}`}
          onClick={() => runtime.commands.openPanel(hud.task?.panel || 'Guide')}
          className="fw-glass pointer-events-auto absolute top-[107px] left-6 flex w-[268px] max-w-[calc(100vw-48px)] touch-manipulation flex-col gap-1.5 rounded-[14px] border border-panel-edge bg-[#132f31f2] px-[14px] pt-[12px] pb-[11px] text-left text-[13px] text-ink shadow-task transition-[background,box-shadow] duration-150 hover:bg-panel-soft hover:shadow-[0_8px_24px_#08222559,inset_0_0_0_1px_#f2d58d80] compact:top-[79px] compact:left-3 compact:w-[min(210px,54vw)] compact:px-[11px] compact:py-[9px] compact:text-xs narrow:max-w-[56vw] short:hidden"
        >
          <span className="flex items-baseline justify-between gap-2">
            <b className="text-[14px] font-bold tracking-normal text-gold-bright normal-case">
              {hud.task.title}
            </b>
            <span className="text-[11px] whitespace-nowrap text-ink-dim">
              {runtime.tr('goals.progress', { done: hud.task.done, total: hud.task.total })}
            </span>
          </span>
          <span className="leading-[1.35] text-ink-warm">{hud.task.text}</span>
          <span className="mt-0.5 flex items-center justify-between gap-2.5">
            <span className="flex flex-1 gap-1" aria-hidden="true">
              {Array.from({ length: hud.task.total }, (_, i) => (
                <i
                  key={i}
                  className={`h-1 flex-1 rounded-full ${
                    i < hud.task!.done
                      ? 'bg-gold'
                      : i === hud.task!.done
                        ? 'bg-parchment'
                        : 'bg-[#fff2bd24]'
                  }`}
                />
              ))}
            </span>
            {hud.task.panel ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold whitespace-nowrap text-gold-bright">
                {hud.task.cta} <ArrowRight size={13} weight="bold" aria-hidden="true" />
              </span>
            ) : null}
          </span>
        </button>
      ) : null}

      <button
        id="passport"
        type="button"
        data-tab="Traveler"
        hidden={!temporary}
        onClick={() => runtime.commands.openPanel('Traveler')}
        className="pointer-events-auto absolute top-[204px] left-6 min-h-11 max-w-[min(270px,82vw)] touch-manipulation rounded-chip bg-ink-warm px-[13px] py-2 text-center text-[13px] font-bold text-forest-deep shadow-[0_2px_8px_#122f3180] [overflow-wrap:anywhere] compact:top-[180px] compact:left-3 compact:text-[11px] short:top-20"
      >
        Save or restore traveler
      </button>

      <div id="live" className="sr-only" role="status" aria-live="polite">
        {live && !live.alarm ? live.text : null}
      </div>
      <div id="liveAlert" className="sr-only" role="alert" aria-live="assertive">
        {live?.alarm ? live.text : null}
      </div>

      <div
        id="actionbox"
        className="absolute bottom-[133px] left-1/2 w-max max-w-[90vw] -translate-x-1/2 text-center compact:bottom-[82px] narrow:left-[56%] short:bottom-[73px]"
      >
        <button
          id="act"
          type="button"
          onClick={() => void runtime.commands.interact()}
          className="fw-glass pointer-events-auto mx-auto flex min-h-11 touch-manipulation items-center gap-2.5 rounded-control border-[#ffd789ab] pt-[9px] pr-[18px] pb-[9px] pl-2.5 font-bold"
        >
          <kbd className="rounded-md bg-[#ffe29a] px-2 py-1.5 text-[#263829] shadow-[0_2px_#af7942]">
            {hud.promptKey}
          </kbd>
          {hud.promptLabel}
        </button>
        {hud.harvest ? (
          <div
            role="progressbar"
            aria-label={hud.harvest.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hud.harvest.progress * 100)}
            className="mx-auto mt-1.5 h-1.5 w-40 max-w-[60vw] overflow-hidden rounded-full bg-[#0d2425a6]"
          >
            <i
              className="block h-full rounded-full bg-gold transition-[width] duration-75"
              style={{ width: `${Math.round(hud.harvest.progress * 100)}%` }}
            />
          </div>
        ) : null}
        <div
          id="note"
          className="fw-glass mt-1.5 max-w-[320px] rounded-lg px-2.5 py-[5px] font-serif text-[15px] italic [overflow-wrap:anywhere] empty:hidden"
        >
          {hud.note}
        </div>
      </div>

      {children}
    </main>
  )
}
