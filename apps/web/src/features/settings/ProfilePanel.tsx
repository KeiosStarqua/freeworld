import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { Switch } from 'radix-ui'
import { selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

const actionLabel = (action: string): string =>
  action
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())

function failureLabel(failure: unknown): string {
  if (failure && typeof failure === 'object') {
    const row = failure as Record<string, unknown>
    for (const key of ['code', 'lastError', 'state', 'id']) {
      const value = row[key]
      if (typeof value === 'string' && value) return value
    }
  }
  return String(failure)
}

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
    <div className="row">
      <div>
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      {children}
    </div>
  )
}

// Inline sizing overrides #page button rules from world.css so the switch keeps Radix styling.
function ToggleSwitch({
  id,
  label,
  checked,
  onCheckedChange,
}: {
  id: string
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <Switch.Root
      id={id}
      aria-label={label}
      checked={checked}
      onCheckedChange={onCheckedChange}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        flexShrink: 0,
        width: 48,
        height: 28,
        minHeight: 0,
        padding: 0,
        borderRadius: 9999,
        border: '1px solid #d8c69a',
        background: checked ? '#2f6f60' : '#d8c69a',
      }}
    >
      <Switch.Thumb
        style={{
          display: 'block',
          width: 20,
          height: 20,
          borderRadius: 9999,
          background: '#fffcf1',
          boxShadow: '0 1px 3px #092a3355',
          transform: `translateX(${checked ? 24 : 4}px)`,
        }}
      />
    </Switch.Root>
  )
}

function ConsentBlock() {
  const runtime = useRuntime()
  const body = useRuntimeStore((s) => selectors.selectConsent(s)?.body ?? '')
  const current = useRuntimeStore((s) => selectors.selectConsent(s)?.current ?? '')
  if (!body) return null
  return (
    <>
      <h2>{runtime.tr('safety.consentTitle')}</h2>
      <p>{body}</p>
      <p>
        <small>{current}</small>
      </p>
      <div className="buttons">
        <button type="button" onClick={() => runtime.commands.confirmConsent()}>
          {runtime.tr('safety.consentConfirm')}
        </button>
      </div>
    </>
  )
}

function SyncSection() {
  const runtime = useRuntime()
  const tr = runtime.tr
  const profileKind = useRuntimeStore((s) => s.profileKind)
  const shared = useRuntimeStore((s) => s.session.shared)
  const temporary = useRuntimeStore((s) => s.session.temporary)
  const sessionKey = useRuntimeStore((s) => s.session.key)
  const pending = useRuntimeStore((s) => s.pendingCount)
  const failures = useRuntimeStore((s) => s.failures)
  const presenceAvailable = useRuntimeStore((s) => !!s.session.presenceAvailable && s.session.shared)
  const presenceEnabled = useRuntimeStore((s) => s.session.presenceEnabled)
  return (
    <>
      <h2>{tr('sync.title')}</h2>
      <Row
        title={tr('sync.mode')}
        detail={
          profileKind +
          ' · ' +
          (shared ? 'shared atlas' : 'solo') +
          ' · ' +
          sessionKey.slice(0, 10)
        }
      />
      <Row title={tr('sync.saveState')} detail={temporary ? tr('state.temporary') : tr('state.durable')}>
        {temporary ? (
          <button type="button" onClick={() => runtime.commands.openPanel('Traveler')}>
            {tr('sync.backup')}
          </button>
        ) : null}
      </Row>
      <Row
        title={tr('sync.outbox')}
        detail={pending ? tr('state.pendingSync', { n: pending }) : tr('sync.none')}
      >
        {shared ? (
          <button
            type="button"
            className="alt"
            onClick={() => {
              void runtime.commands.reconcile()
            }}
          >
            {tr('sync.reconcile')}
          </button>
        ) : null}
      </Row>
      {failures.length ? (
        <Row
          title={tr('sync.failures')}
          detail={failures.slice(0, 12).map(failureLabel).join(' · ')}
        />
      ) : null}
      {presenceAvailable ? (
        <>
          <Row
            title={tr('sync.presence')}
            detail={presenceEnabled ? tr('sync.presenceOn') : tr('sync.presenceOff')}
          >
            <button
              type="button"
              className="alt"
              onClick={() => runtime.commands.togglePresence()}
            >
              {presenceEnabled ? tr('sync.presenceOptOut') : tr('sync.presenceOptIn')}
            </button>
          </Row>
          <p>
            <small>{tr('sync.presenceDisclosure')}</small>
          </p>
        </>
      ) : null}
    </>
  )
}

function SafetySection() {
  const runtime = useRuntime()
  const tr = runtime.tr
  const muted = useRuntimeStore((s) => s.prefs.muted)
  const blocked = useRuntimeStore((s) => s.prefs.blocked)
  const reportDraft = useRuntimeStore((s) => s.reportDraft)
  const categories = selectors.CATEGORIES
  const [category, setCategory] = useState<string>(categories[0] ?? '')
  const [reason, setReason] = useState<string>(
    () => selectors.reasonCodesFor(categories[0] ?? '')[0] ?? '',
  )
  const [subject, setSubject] = useState('')
  const [details, setDetails] = useState('')
  const reasons = selectors.reasonCodesFor(category)

  function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      runtime.commands.createReport({
        category,
        reasonCode: reason,
        subjectId: subject.trim(),
        details: details.trim(),
      })
    } catch (error) {
      runtime.notice(runtime.errText(error))
    }
  }

  return (
    <>
      <h2>{tr('safety.title')}</h2>
      <p>
        <small>{tr('safety.localOnly')}</small>
      </p>
      <Row
        title={tr('safety.mutedList')}
        detail={
          muted.length ? (
            <span>
              {muted.map((pk, index) => (
                <span key={pk}>
                  {index > 0 ? ' · ' : ''}
                  {pk.slice(0, 10)}{' '}
                  <button
                    type="button"
                    className="alt"
                    aria-label={`${tr('safety.unmute')} ${pk.slice(0, 10)}`}
                    onClick={() => runtime.commands.unmute(pk)}
                  >
                    {tr('safety.unmute')}
                  </button>
                </span>
              ))}
            </span>
          ) : (
            tr('sync.none')
          )
        }
      />
      <Row
        title={tr('safety.blockedList')}
        detail={
          blocked.length ? (
            <span>
              {blocked.map((pk, index) => (
                <span key={pk}>
                  {index > 0 ? ' · ' : ''}
                  {pk.slice(0, 10)}{' '}
                  <button
                    type="button"
                    className="alt"
                    aria-label={`${tr('safety.unblock')} ${pk.slice(0, 10)}`}
                    onClick={() => runtime.commands.unblock(pk)}
                  >
                    {tr('safety.unblock')}
                  </button>
                </span>
              ))}
            </span>
          ) : (
            tr('sync.none')
          )
        }
      />
      <h2>{tr('safety.reportTitle')}</h2>
      <form onSubmit={submitReport}>
        <label htmlFor="reportSubject">
          {tr('safety.reportSubject')}
          <input
            id="reportSubject"
            maxLength={128}
            placeholder={tr('safety.reportSubjectPlaceholder')}
            autoComplete="off"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </label>
        <label htmlFor="reportCategory">
          {tr('safety.reportCategory')}
          <select
            id="reportCategory"
            value={category}
            onChange={(event) => {
              const next = event.target.value
              setCategory(next)
              setReason(selectors.reasonCodesFor(next)[0] ?? '')
            }}
          >
            {categories.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="reportReason">
          {tr('safety.reportReason')}
          <select
            id="reportReason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            {reasons.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="reportDetails">
          {tr('safety.reportDetails')}
          <input
            id="reportDetails"
            maxLength={280}
            autoComplete="off"
            value={details}
            onChange={(event) => setDetails(event.target.value)}
          />
        </label>
        <div className="buttons">
          <button type="submit">{tr('safety.reportCreate')}</button>
          <button
            type="button"
            className="alt"
            disabled={!reportDraft}
            onClick={() => runtime.commands.exportReport()}
          >
            {tr('safety.reportExport')}
          </button>
        </div>
      </form>
      <p>
        <small>{reportDraft ? JSON.stringify(reportDraft) : tr('safety.reportNone')}</small>
      </p>
    </>
  )
}

export function ProfilePanel() {
  const runtime = useRuntime()
  const tr = runtime.tr
  const meName = useRuntimeStore((s) => selectors.selectMe(s).name ?? '')
  const pk = useRuntimeStore((s) => s.session.pk)
  const sound = useRuntimeStore((s) => s.sound)
  const reducedMotion = useRuntimeStore((s) => s.reducedMotion)
  const keymap = useRuntimeStore((s) => s.keymap)
  const rebinding = useRuntimeStore((s) => s.rebinding)
  const quality = useRuntimeStore((s) => s.quality)
  const rendererStats = useRuntimeStore((s) => s.rendererStats)
  const locale = useRuntimeStore((s) => s.locale)
  const [name, setName] = useState(meName)
  const [savingName, setSavingName] = useState(false)

  useEffect(() => {
    setName(meName)
  }, [meName])

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingName) return
    setSavingName(true)
    try {
      await runtime.commands.setName(name)
    } catch (error) {
      runtime.notice(runtime.errText(error))
    } finally {
      setSavingName(false)
    }
  }

  const q = quality ?? { level: 0, name: 'auto', manual: false }
  const stats = rendererStats
  const statsText =
    'Chunks ' +
    (stats?.chunks?.chunks ?? 0) +
    ' · meshes ' +
    (stats?.chunks?.meshCount ?? 0) +
    ' · quality ' +
    (stats?.quality?.name || 'auto') +
    (stats?.frame?.p95 != null ? ` · p95 ${Number(stats.frame.p95).toFixed(1)} ms` : '') +
    ' · reduced motion ' +
    (stats?.reducedMotion ? 'on' : 'off')

  return (
    <>
      <h2>Your traveler</h2>
      <form onSubmit={(event) => void saveName(event)}>
        <label htmlFor="nick">
          Display name
          <input
            id="nick"
            data-testid="display-name"
            maxLength={20}
            placeholder="Scout"
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="buttons">
          <button type="submit" disabled={savingName}>
            Save name
          </button>
        </div>
      </form>
      <p>
        <small>Other travelers see this name on the map. Public player ID · {pk}</small>
      </p>

      <h2>Settings</h2>
      <Row title="Sound" detail="Chimes when actions succeed.">
        <ToggleSwitch
          id="profile-sound"
          label="Sound"
          checked={sound}
          onCheckedChange={() => runtime.commands.toggleSound()}
        />
      </Row>
      <div className="buttons">
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.openPanel('Traveler')}
        >
          Save or restore traveler
        </button>
        <button type="button" className="alt" onClick={() => runtime.commands.openPanel('Guide')}>
          Field guide
        </button>
      </div>

      <h2>Controls</h2>
      <Row
        title="Movement"
        detail="WASD / arrow keys, Shift to run, Space to jump, remappable keys."
      />
      {Object.entries(keymap.bindings).map(([action, codes]) => (
        <Row key={action} title={actionLabel(action)} detail={(codes || []).join(' / ')}>
          <button
            type="button"
            className="alt"
            aria-label={`Rebind ${actionLabel(action)}`}
            onClick={() => runtime.commands.beginRebind(action)}
          >
            Rebind
          </button>
        </Row>
      ))}
      {rebinding ? (
        <p role="status">Press a key for {actionLabel(rebinding)} (Esc cancels)</p>
      ) : null}
      <div className="buttons">
        <button type="button" className="alt" onClick={() => runtime.commands.resetKeymap()}>
          Reset keys
        </button>
      </div>

      <h2>Graphics</h2>
      {stats?.style && <>
        <label htmlFor="terrain-style">Map style
          <select id="terrain-style" value={stats.style}
            onChange={e=>runtime.commands.setGraphics(e.target.value==='strata'?'strata':'original')}>
            <option value="original">Original</option>
            <option value="strata">Strata Surface</option>
          </select>
        </label>
        <small>Changes the landscape on this device. Your world and progress stay the same.</small>
        <Row title="Terrain" detail={stats.context?.active?'Graphics paused. Waiting for WebGL to recover.':
          stats.counters?.failedChunks?'Some chunks failed to load. Retrying…':
          stats.chunks?.pending?'Preparing nearby chunks…':!stats.chunks?.chunks?'Waiting for terrain':stats.chunks.provisional?'Generated locally · terrain edits unconfirmed':'Synced terrain'}/>
        <label htmlFor="map-light">Local lighting
          <select id="map-light" value={stats.lighting} onChange={e=>runtime.commands.setGraphics(stats.style!,undefined,e.target.value as typeof stats.lighting)}>
            {['Day','Dawn','Dusk','Night'].map(name=><option key={name}>{name}</option>)}
          </select>
        </label>
        <label htmlFor="map-quality">Detail
          <select id="map-quality" value={q.manual?q.name:'auto'} onChange={e=>runtime.commands.setGraphics(stats.style!,e.target.value)}>
            <option value="auto">Automatic</option>
            <option value="high">High</option>
            <option value="shadow-512">High · softer shadows</option>
            <option value="shadow-256">High · light shadows</option>
            <option value="dpr-1.25">Medium</option>
            <option value="dpr-1.0">Medium · 1× pixels</option>
            <option value="foliage-low">Low</option>
          </select>
        </label>
        <div className="buttons"><button type="button" className="alt" onClick={()=>runtime.commands.setGraphics('original','auto','Day')}>Reset map graphics</button></div>
      </>}
      {!stats?.style && <>
      <Row
        title="Rendering quality"
        detail={q.manual ? `Manual · ${q.name}` : `Auto · ${q.name}`}
      >
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.cycleQuality()}
        >
          Change quality
        </button>
      </Row>
      </>}
      <Row title="Reduced motion" detail={reducedMotion ? 'On' : 'Off'}>
        <ToggleSwitch
          id="profile-reduced-motion"
          label="Reduced motion"
          checked={reducedMotion}
          onCheckedChange={(checked) => runtime.commands.setReducedMotion(checked)}
        />
      </Row>
      <ConsentBlock />
      <Row title="Rendering stats" detail={statsText} />
      <label htmlFor="locale">
        {tr('locale.label')}
        <select
          id="locale"
          value={locale}
          onChange={(event) => runtime.commands.setLocale(event.target.value)}
        >
          {selectors.LOCALES.map((entry) => (
            <option key={entry} value={entry}>
              {tr(`locale.${entry}`)}
            </option>
          ))}
        </select>
      </label>
      <SyncSection />

      <h2>Play from the beginning</h2>
      <div className="buttons">
        <button type="button" className="alt" onClick={() => runtime.commands.openStart()}>
          {tr('journey.title')}
        </button>
      </div>
      <SafetySection />
    </>
  )
}
