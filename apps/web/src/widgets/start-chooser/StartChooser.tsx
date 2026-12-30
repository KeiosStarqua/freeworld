import { X } from '@phosphor-icons/react'
import { selectStart } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

function LocaleSelect({ id }: { id: string }) {
  const runtime = useRuntime()
  const locale = useRuntimeStore((s) => s.locale)
  const locales = runtime.selectors.LOCALES
  return (
    <label className="start-locale">
      {runtime.tr('locale.label')}
      <select
        id={id}
        value={locale}
        onChange={(event) => runtime.commands.setLocale(event.target.value)}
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
    <section id="start" data-testid="start-chooser" aria-label="Choose how to play">
      <div className="start-card">
        <header className="start-head">
          <div>
            <h1>{runtime.tr('journey.title')}</h1>
            <p>{runtime.tr('journey.subtitle')}</p>
          </div>
          <button
            type="button"
            className="start-close"
            data-testid="start-close"
            aria-label={runtime.tr('journey.close')}
            onClick={() => runtime.commands.closeStart()}
          >
            <X size={22} aria-hidden="true" />
          </button>
        </header>
        <div className="start-actions">
          <button
            type="button"
            className="primary"
            data-start="solo"
            data-testid="start-solo"
            onClick={() => void runtime.commands.chooseStart('solo')}
          >
            {runtime.tr('journey.continueSolo')}
          </button>
          <button
            type="button"
            className={start.shared ? 'primary' : 'alt'}
            data-start="shared"
            data-testid="start-shared"
            onClick={() => void runtime.commands.chooseStart('shared')}
          >
            {runtime.tr('journey.openShared')}
          </button>
          <button
            type="button"
            className="alt"
            data-start="restore"
            data-testid="start-restore"
            onClick={() => void runtime.commands.chooseStart('restore')}
          >
            {runtime.tr('journey.restore')}
          </button>
        </div>
        <details className="start-more">
          <summary>{runtime.tr('journey.more')}</summary>
          <div className="start-grid">
            <div className="start-row">
              <b>{runtime.tr('journey.profile')}</b>
              <span>{start.profileText}</span>
            </div>
            <div className="start-row">
              <b>{runtime.tr('journey.trust')}</b>
              <span>{runtime.tr('journey.trustOpen')}</span>
            </div>
            <div className="start-row">
              <b>{runtime.tr('journey.privacy')}</b>
              <span>{start.privacyText}</span>
            </div>
            <div className="start-row">
              <b>{runtime.tr('journey.durability')}</b>
              <span>{start.durabilityText}</span>
            </div>
            <div className="start-row">
              <b>{runtime.tr('journey.visibility')}</b>
              <span>{start.visibilityText}</span>
            </div>
          </div>
          <p>
            <small>{runtime.tr('journey.trustStewardedUnsupported')}</small>
          </p>
          <div className="start-actions">
            <button
              type="button"
              className="alt"
              data-start="reed"
              data-testid="start-reed"
              onClick={() => void runtime.commands.chooseStart('reed')}
            >
              {runtime.tr('journey.reed')}
            </button>
            <button
              type="button"
              className="alt"
              data-start="legacy"
              data-testid="start-legacy"
              onClick={() => void runtime.commands.chooseStart('legacy')}
            >
              {runtime.tr('journey.legacyV1')}
            </button>
          </div>
          <p>
            <small>{runtime.tr('journey.legacyV1Note')}</small>
          </p>
        </details>
        <LocaleSelect id="startLocale" />
      </div>
    </section>
  )
}
