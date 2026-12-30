import { ArrowRight, CompassRose, Diamond } from '@phosphor-icons/react'
import { selectHud } from '@freeworld/game-runtime'
import { type ReactNode, useEffect, useState } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Game HUD (legacy #hud): brand/worlds button, compass strip, goal task card, temporary
// traveler shortcut, live regions and the contextual interact prompt. MenuBar/Hotbar/
// Toast/Corrections/NetworkStatus/chat are composed as children.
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
    <main id="hud" data-testid="hud">
      <button
        id="brand"
        type="button"
        data-tab="Worlds"
        aria-label="Worlds and sharing"
        onClick={() => runtime.commands.togglePanel('Worlds')}
      >
        <CompassRose className="crest h-auto" size={46} weight="duotone" color="#f4cd79" aria-hidden="true" />
        <span>
          <strong>FreeWorld</strong>
          <small>
            <i id="dot" style={{ background: hud.isFreenet ? '#79dcb1' : '#eab968' }} />
            <span id="realm" data-testid="realm">
              {hud.realmName}
            </span>{' '}
            <span id="mode" data-testid="mode">
              {hud.modeText}
            </span>
          </small>
        </span>
      </button>

      <div id="north">
        <div id="strip">
          {hud.compass.map((mark, index) => (
            <span key={index} style={{ left: `${mark.leftPct}%` }}>
              {mark.label}
            </span>
          ))}
        </div>
        <b>
          <Diamond weight="fill" size={12} aria-hidden="true" />
        </b>
        <span id="bearing" data-testid="bearing">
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
        >
          <span className="goal-head">
            <b>{hud.task.title}</b>
            <span className="goal-count">
              {runtime.tr('goals.progress', { done: hud.task.done, total: hud.task.total })}
            </span>
          </span>
          <span className="goal-text">{hud.task.text}</span>
          <span className="goal-foot">
            <span className="goal-steps" aria-hidden="true">
              {Array.from({ length: hud.task.total }, (_, i) => (
                <i
                  key={i}
                  className={
                    i < hud.task!.done ? 'is-done' : i === hud.task!.done ? 'is-active' : undefined
                  }
                />
              ))}
            </span>
            {hud.task.panel ? (
              <span className="goal-cta">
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
      >
        Save or restore traveler
      </button>

      <div id="live" className="sr-only" role="status" aria-live="polite">
        {live && !live.alarm ? live.text : null}
      </div>
      <div id="liveAlert" className="sr-only" role="alert" aria-live="assertive">
        {live?.alarm ? live.text : null}
      </div>

      <div id="actionbox">
        <button id="act" type="button" onClick={() => void runtime.commands.interact()}>
          <kbd>{hud.promptKey}</kbd>
          {hud.promptLabel}
        </button>
        <div id="note">{hud.note}</div>
      </div>

      {children}
    </main>
  )
}
