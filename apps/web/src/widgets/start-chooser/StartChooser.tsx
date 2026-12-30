import { X } from '@phosphor-icons/react'
import { selectStart } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

const START_BUTTON =
  'min-h-11 rounded-[11px] px-3.5 py-[9px] font-bold disabled:cursor-default disabled:opacity-55'
const ALT_BUTTON = `${START_BUTTON} bg-parchment text-forest`
const PRIMARY_BUTTON = `${START_BUTTON} bg-[#d79a4b] text-[#1b2f25]`
const START_PARAGRAPH = 'm-0 mb-3 text-[13px] text-[#f0e1bc]'

function LocaleSelect({ id }: { id: string }) {
  const runtime = useRuntime()
  const locale = useRuntimeStore((s) => s.locale)
  const locales = runtime.selectors.LOCALES
  return (
    <label className="mt-3.5 mb-0 flex items-center justify-between gap-2.5 text-[13px] font-semibold">
      {runtime.tr('locale.label')}
      <select
        id={id}
        value={locale}
        onChange={(event) => runtime.commands.setLocale(event.target.value)}
        className="m-0 min-h-11 w-auto min-w-[140px] border-[#d8c69a55] bg-panel-deep text-ink-warm"
      >
        {locales.map((loc) => (
          <option key={loc} value={loc}>
            {runtime.tr('locale.' + loc)}
          </option>
        ))}
      </select>
    </label>
  )
}

// Optional setup sheet, opened from Profile. The game auto-starts into the world;
// this dialog stays reachable for switching session, locale or loading a traveler.
export function StartChooser() {
  const runtime = useRuntime()
  const open = useRuntimeStore((s) => s.startOpen)
  const start = useRuntimeStore(selectStart)
  if (!open) return null
  return (
    <section
      id="start"
      data-testid="start-chooser"
      aria-label="Choose how to play"
      className="fixed inset-0 z-30 grid place-content-center justify-items-center gap-3 overflow-auto bg-[#0b1f1dcc] px-4 pt-[max(18px,env(safe-area-inset-top))] pb-7 backdrop-blur-[4px]"
    >
      <div className="w-[min(560px,100%)] rounded-card border border-[#d8c69a66] bg-[#173b38] p-5 text-ink-warm shadow-modal">
        <header className="flex items-start justify-between gap-3.5 bg-transparent p-0 text-inherit">
          <div>
            <h1 className="m-0 mb-1 text-[26px] leading-[1.15] tracking-[-0.5px]">
              {runtime.tr('journey.title')}
            </h1>
            <p className={START_PARAGRAPH}>{runtime.tr('journey.subtitle')}</p>
          </div>
          <button
            type="button"
            data-testid="start-close"
            aria-label={runtime.tr('journey.close')}
            onClick={() => runtime.commands.closeStart()}
            className="grid size-11 shrink-0 place-items-center rounded-full bg-[#ffffff10] p-0 text-ink-warm hover:bg-[#ffffff1f]"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </header>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            data-start="solo"
            data-testid="start-solo"
            onClick={() => void runtime.commands.chooseStart('solo')}
            className={PRIMARY_BUTTON}
          >
            {runtime.tr('journey.continueSolo')}
          </button>
          <button
            type="button"
            data-start="shared"
            data-testid="start-shared"
            onClick={() => void runtime.commands.chooseStart('shared')}
            className={start.shared ? PRIMARY_BUTTON : ALT_BUTTON}
          >
            {runtime.tr('journey.openShared')}
          </button>
          <button
            type="button"
            data-start="restore"
            data-testid="start-restore"
            onClick={() => void runtime.commands.chooseStart('restore')}
            className={ALT_BUTTON}
          >
            {runtime.tr('journey.restore')}
          </button>
        </div>
        <details className="mt-3.5 border-t border-[#ffffff1f] pt-3">
          <summary className="flex min-h-11 cursor-pointer items-center rounded-md text-[13px] font-bold text-gold-bright focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2">
            {runtime.tr('journey.more')}
          </summary>
          <div className="mt-1 mb-2.5 grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-2">
            <div className="min-w-0 rounded-[11px] border border-[#fff2bd22] bg-panel-deep px-[11px] py-[9px]">
              <b className="mb-[3px] block text-[11px] tracking-[1.1px] text-gold-bright uppercase">
                {runtime.tr('journey.profile')}
              </b>
              <span className="text-[13px] [overflow-wrap:anywhere]">{start.profileText}</span>
            </div>
            <div className="min-w-0 rounded-[11px] border border-[#fff2bd22] bg-panel-deep px-[11px] py-[9px]">
              <b className="mb-[3px] block text-[11px] tracking-[1.1px] text-gold-bright uppercase">
                {runtime.tr('journey.trust')}
              </b>
              <span className="text-[13px] [overflow-wrap:anywhere]">
                {runtime.tr('journey.trustOpen')}
              </span>
            </div>
            <div className="min-w-0 rounded-[11px] border border-[#fff2bd22] bg-panel-deep px-[11px] py-[9px]">
              <b className="mb-[3px] block text-[11px] tracking-[1.1px] text-gold-bright uppercase">
                {runtime.tr('journey.privacy')}
              </b>
              <span className="text-[13px] [overflow-wrap:anywhere]">{start.privacyText}</span>
            </div>
            <div className="min-w-0 rounded-[11px] border border-[#fff2bd22] bg-panel-deep px-[11px] py-[9px]">
              <b className="mb-[3px] block text-[11px] tracking-[1.1px] text-gold-bright uppercase">
                {runtime.tr('journey.durability')}
              </b>
              <span className="text-[13px] [overflow-wrap:anywhere]">{start.durabilityText}</span>
            </div>
            <div className="min-w-0 rounded-[11px] border border-[#fff2bd22] bg-panel-deep px-[11px] py-[9px]">
              <b className="mb-[3px] block text-[11px] tracking-[1.1px] text-gold-bright uppercase">
                {runtime.tr('journey.visibility')}
              </b>
              <span className="text-[13px] [overflow-wrap:anywhere]">{start.visibilityText}</span>
            </div>
          </div>
          <p className={START_PARAGRAPH}>
            <small>{runtime.tr('journey.trustStewardedUnsupported')}</small>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-start="reed"
              data-testid="start-reed"
              onClick={() => void runtime.commands.chooseStart('reed')}
              className={ALT_BUTTON}
            >
              {runtime.tr('journey.reed')}
            </button>
            <button
              type="button"
              data-start="legacy"
              data-testid="start-legacy"
              onClick={() => void runtime.commands.chooseStart('legacy')}
              className={ALT_BUTTON}
            >
              {runtime.tr('journey.legacyV1')}
            </button>
          </div>
          <p className={START_PARAGRAPH}>
            <small>{runtime.tr('journey.legacyV1Note')}</small>
          </p>
        </details>
        <LocaleSelect id="startLocale" />
      </div>
    </section>
  )
}
