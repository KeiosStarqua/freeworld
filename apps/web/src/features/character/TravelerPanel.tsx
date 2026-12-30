import { type ChangeEvent, type ReactNode, useRef, useState } from 'react'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { SurvivalStatus } from './SurvivalStatus.tsx'

function Row({
  title,
  detail,
  children,
}: {
  title: ReactNode
  detail: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="fw-row">
      <div>
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      {children}
    </div>
  )
}

// Traveler side panel (legacy view.js case 'Traveler'): private file backup, restore,
// staged-restore confirmation and the identity consent block.
export function TravelerPanel() {
  const runtime = useRuntime()
  const tr = runtime.tr
  const locale = useRuntimeStore((s) => s.locale)
  void locale
  const pk = useRuntimeStore((s) => s.session.pk)
  const temporary = useRuntimeStore((s) => s.session.temporary)
  const staged = useRuntimeStore((s) => s.adapter.stagedRestore)
  const backupReminder = useRuntimeStore((s) => runtime.selectors.selectBackupReminder(s))
  const consentBody = useRuntimeStore((s) => runtime.selectors.selectConsent(s)?.body ?? '')
  const consentCurrent = useRuntimeStore((s) => runtime.selectors.selectConsent(s)?.current ?? '')
  const [passphrase, setPassphrase] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const save = async () => {
    try {
      const res = await runtime.commands.backupTraveler(passphrase)
      if (!res.ok) return
      setPassphrase('')
    } catch (error) {
      runtime.notice(runtime.errText(error))
    }
  }

  const restoreFromFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (!file || file.size > 4096) {
      runtime.notice(
        runtime.errText(
          Object.assign(new Error('Select a valid traveler file'), { code: 'TRAVELER_TOO_LARGE' }),
        ),
      )
      return
    }
    try {
      await runtime.commands.restoreFromFile(await file.text(), passphrase)
    } catch (error) {
      runtime.notice(runtime.errText(error))
    }
  }

  const confirmRestore = async () => {
    try {
      await runtime.commands.confirmRestore()
    } catch (error) {
      runtime.notice(runtime.errText(error))
    }
  }

  return (
    <>
      <h2>{tr('traveler.title')}</h2>
      <p>{tr('traveler.intro')}</p>
      <p>
        <small>{tr('traveler.notice')}</small>
      </p>
      <p>
        <small>{tr('traveler.active', { pk })}</small>
      </p>
      <SurvivalStatus />
      <label htmlFor="passphrase">
        {tr('traveler.passphrase')}
        <input
          id="passphrase"
          data-testid="traveler-passphrase"
          type="password"
          autoComplete="off"
          minLength={12}
          placeholder={tr('traveler.passphrasePlaceholder')}
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
        />
      </label>
      <div className="fw-buttons">
        <button type="button" data-testid="traveler-save" onClick={() => void save()}>
          {tr('traveler.save')}
        </button>
        <button type="button" className="fw-btn-alt" onClick={() => fileRef.current?.click()}>
          {tr('traveler.restore')}
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        id="restore"
        hidden
        onChange={(event) => void restoreFromFile(event)}
      />
      <p>
        <small>{tr('traveler.filePrompt')}</small>
      </p>
      <p>
        <small>{tr('traveler.independent')}</small>
      </p>
      {temporary && backupReminder ? (
        <p>
          <small>{backupReminder}</small>
        </p>
      ) : null}
      {staged ? (
        <>
          <h2>{tr('traveler.stagedTitle')}</h2>
          <Row title={tr('traveler.stagedNew')} detail={String(staged.newPk ?? '')} />
          <Row title={tr('traveler.stagedCurrent')} detail={String(staged.currentPk ?? '')} />
          <Row
            title={tr('traveler.stagedClaims')}
            detail={String(staged.outstandingClaims?.length ?? 0)}
          />
          <div className="fw-buttons">
            <button type="button" onClick={() => void confirmRestore()}>
              {tr('traveler.stagedConfirm')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => runtime.commands.cancelRestore()}
            >
              {tr('traveler.stagedCancel')}
            </button>
          </div>
        </>
      ) : null}
      {consentBody ? (
        <>
          <h2>{tr('safety.consentTitle')}</h2>
          <p>{consentBody}</p>
          <p>
            <small>{consentCurrent}</small>
          </p>
          <div className="fw-buttons">
            <button type="button" onClick={() => runtime.commands.confirmConsent()}>
              {tr('safety.consentConfirm')}
            </button>
          </div>
        </>
      ) : null}
    </>
  )
}
