import { selectMe, selectStart } from '@freeworld/game-runtime'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

function LocaleSelect({ id }: { id: string }) {
  const runtime = useRuntime()
  const locale = useRuntimeStore((s) => s.locale)
  const locales = runtime.selectors.LOCALES
  return (
    <label>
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

function StartScreen() {
  const runtime = useRuntime()
  const open = useRuntimeStore((s) => s.startOpen)
  const start = useRuntimeStore(selectStart)
  const locale = useRuntimeStore((s) => s.locale)
  void locale
  if (!open) return null
  return (
    <section id="start" data-testid="start-chooser" aria-label="Choose how to play">
      <div className="start-card">
        <h1>{runtime.tr('journey.title')}</h1>
        <p>{runtime.tr('journey.subtitle')}</p>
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
        <LocaleSelect id="startLocale" />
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
      </div>
    </section>
  )
}

function WelcomeForm() {
  const runtime = useRuntime()
  const status = useRuntimeStore((s) => s.status)
  const active = useRuntimeStore((s) => s.session.active)
  const pk = useRuntimeStore((s) => s.session.pk)
  const me = useRuntimeStore(selectMe)
  const [name, setName] = useState('')
  const [dismissed, setDismissed] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const customName = Boolean(me.name && me.name !== `Scout ${pk.slice(0, 5)}`)
  const visible = status === 'ready' && active && !customName && !dismissed

  useEffect(() => {
    if (visible) inputRef.current?.focus()
  }, [visible])

  if (!visible) return null

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    try {
      await runtime.commands.setName(trimmed)
      setDismissed(true)
    } catch (error) {
      runtime.notice(runtime.errText(error))
    }
  }

  return (
    <form id="welcome" data-testid="welcome-form" autoComplete="off" onSubmit={submit}>
      <strong>Welcome, traveler</strong>
      <p>What should other travelers call you?</p>
      <input
        id="welcomeName"
        data-testid="welcome-name"
        ref={inputRef}
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={20}
        placeholder="Your name"
        aria-label="Your name"
        required
      />
      <div className="buttons">
        <button type="submit" data-testid="welcome-submit">
          Enter the world
        </button>
        <button
          id="welcomeSkip"
          data-testid="welcome-skip"
          type="button"
          className="alt"
          onClick={() => setDismissed(true)}
        >
          Skip
        </button>
      </div>
    </form>
  )
}

// Start chooser overlay plus the first-run display-name form (legacy #start / #welcome).
export function StartChooser() {
  return (
    <>
      <StartScreen />
      <WelcomeForm />
    </>
  )
}
