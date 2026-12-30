import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { Check } from '@phosphor-icons/react'
import { Switch } from 'radix-ui'
import { selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import originalPreview from '../../assets/map-style-original.jpg'
import strataPreview from '../../assets/map-style-strata.jpg'

const MAP_STYLES = [
  {
    id: 'original',
    name: 'Original',
    description: 'Classic low-poly FreeWorld terrain.',
    preview: originalPreview,
  },
  {
    id: 'strata',
    name: 'Strata Surface',
    description: 'Contour bands, layered cliffs, and foam shorelines.',
    preview: strataPreview,
  },
] as const

const LIGHTING = [
  { name: 'Day', dot: 'bg-[#f4c95d]' },
  { name: 'Dawn', dot: 'bg-[#f0a36b]' },
  { name: 'Dusk', dot: 'bg-[#d97955]' },
  { name: 'Night', dot: 'bg-[#6b7fb3]' },
] as const

const actionLabel = (action: string): string =>
  action.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())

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
    <div className="fw-row">
      <div>
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      {children}
    </div>
  )
}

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
      className={`relative inline-flex h-7 w-12 min-h-0 shrink-0 items-center rounded-full border border-sand-line p-0 ${
        checked ? 'bg-moss-light' : 'bg-sand-line'
      }`}
    >
      <Switch.Thumb
        className={`block size-5 rounded-full bg-sand-light shadow-[0_1px_3px_#092a3355] ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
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
      <div className="fw-buttons">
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
  const presenceAvailable = useRuntimeStore(
    (s) => !!s.session.presenceAvailable && s.session.shared,
  )
  const presenceEnabled = useRuntimeStore((s) => s.session.presenceEnabled)
  return (
    <>
      <h2>{tr('sync.title')}</h2>
      <Row
        title={tr('sync.mode')}
        detail={
          profileKind + ' · ' + (shared ? 'shared atlas' : 'solo') + ' · ' + sessionKey.slice(0, 10)
        }
      />
      <Row
        title={tr('sync.saveState')}
        detail={temporary ? tr('state.temporary') : tr('state.durable')}
      >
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
            className="fw-btn-alt"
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
              className="fw-btn-alt"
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
                    className="fw-btn-alt"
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
                    className="fw-btn-alt"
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
        <div className="fw-buttons">
          <button type="submit">{tr('safety.reportCreate')}</button>
          <button
            type="button"
            className="fw-btn-alt"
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

function GraphicsSection() {
  const runtime = useRuntime()
  const quality = useRuntimeStore((s) => s.quality)
  const stats = useRuntimeStore((s) => s.rendererStats)
  const worldInfo = useRuntimeStore((s) => s.worldInfo)
  const q = quality ?? { level: 0, name: 'auto', manual: false }

  if (!stats?.style) {
    return (
      <>
        <h2>Graphics</h2>
        <Row
          title="Rendering quality"
          detail={q.manual ? `Manual · ${q.name}` : `Auto · ${q.name}`}
        >
          <button
            type="button"
            className="fw-btn-alt"
            onClick={() => runtime.commands.cycleQuality()}
          >
            Change quality
          </button>
        </Row>
      </>
    )
  }

  const terrainDetail = stats.context?.active
    ? 'Graphics paused. Waiting for WebGL to recover.'
    : stats.counters?.failedChunks
      ? 'Some chunks failed to load. Retrying…'
      : stats.chunks?.pending
        ? 'Preparing nearby chunks…'
        : !stats.chunks?.chunks
          ? 'Waiting for terrain'
          : stats.chunks.provisional
            ? 'Generated locally · terrain edits unconfirmed'
            : 'Synced terrain'
  const lighting = stats.lighting ?? 'Day'

  return (
    <>
      <h2>Graphics</h2>
      <p className="mt-[-2px] mb-3 text-xs leading-[1.45] text-sage">
        Choose how the landscape is drawn on this device. Your world, position, and progress stay
        the same.
      </p>
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="m-0 mb-1.5 block p-0 text-xs font-bold text-forest-deep">
          Map style
        </legend>
        <div className="mb-3 grid grid-cols-2 gap-2.5 max-[360px]:grid-cols-1">
          {MAP_STYLES.map((item) => {
            const selected = stats.style === item.id
            return (
              <label
                key={item.id}
                className={`relative m-0 flex min-w-0 cursor-pointer flex-col gap-2 rounded-[14px] border p-1.5 shadow-[0_1px_2px_#092a330f] transition-[border-color,box-shadow,background] duration-150 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#1f5f50] ${
                  selected
                    ? 'border-moss-deep bg-[#fffdf7] shadow-[0_0_0_1px_#256250,0_4px_12px_#092a331f]'
                    : 'border-sand-line bg-sand-light hover:border-[#9e8d63] hover:bg-[#fffdf6]'
                }`}
              >
                <input
                  type="radio"
                  name="map-style"
                  value={item.id}
                  className="pointer-events-none absolute m-0 size-px min-h-0 overflow-hidden border-0 p-0 opacity-0 whitespace-nowrap [clip-path:inset(50%)] [clip:rect(0_0_0_0)]"
                  checked={selected}
                  onChange={() => runtime.commands.setGraphics(item.id)}
                />
                <span className="relative block aspect-[16/10] overflow-hidden rounded-chip bg-[#e2dbc7] shadow-[inset_0_0_0_1px_#092a331f]">
                  <img
                    src={item.preview}
                    alt=""
                    width={320}
                    height={200}
                    draggable={false}
                    className="block size-full object-cover pointer-events-none"
                  />
                  {selected ? (
                    <span
                      className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full border border-sand-light bg-moss-deep text-ink-soft shadow-[0_2px_6px_#092a3366]"
                      aria-hidden="true"
                    >
                      <Check size={14} weight="bold" />
                    </span>
                  ) : null}
                </span>
                <span className="flex flex-col gap-0.5 px-0.5 pb-0.5">
                  <span className="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.25] font-bold text-forest-deep">
                    {item.name}
                    {item.id === 'original' ? (
                      <span className="rounded-full bg-parchment px-1.5 py-px text-[10px] font-bold tracking-[0.02em] text-[#405b4c] uppercase">
                        Default
                      </span>
                    ) : null}
                  </span>
                  <span className="text-[11px] leading-[1.35] text-sage">{item.description}</span>
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>
      <div className="mt-3 mb-1 grid gap-2.5">
        <div className="m-0 block font-normal">
          <span
            id="map-light-label"
            className="m-0 mb-1.5 block p-0 text-xs font-bold text-forest-deep"
          >
            Local lighting
          </span>
          <div
            className="grid grid-cols-4 gap-1 rounded-[11px] border border-sand-line bg-sand-deep p-[3px]"
            role="radiogroup"
            aria-labelledby="map-light-label"
          >
            {LIGHTING.map((item) => {
              const selected = lighting === item.name
              return (
                <label
                  key={item.name}
                  className={`relative m-0 flex min-h-[38px] cursor-pointer items-center justify-center gap-[5px] rounded-lg px-1 py-1.5 text-xs font-bold transition-[background,color] duration-150 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#1f5f50] ${
                    selected
                      ? 'bg-moss-deep text-ink-soft shadow-[0_2px_5px_#092a3333]'
                      : 'text-[#405b4c] hover:bg-[#fffcf199] hover:text-forest-deep'
                  }`}
                >
                  <input
                    type="radio"
                    name="map-lighting"
                    value={item.name}
                    className="pointer-events-none absolute m-0 size-px min-h-0 overflow-hidden border-0 p-0 opacity-0 whitespace-nowrap [clip-path:inset(50%)] [clip:rect(0_0_0_0)]"
                    checked={selected}
                    onChange={() =>
                      runtime.commands.setGraphics(stats.style!, undefined, item.name)
                    }
                  />
                  <span
                    className={`size-[7px] shrink-0 rounded-full shadow-[0_0_0_1px_#092a3326] ${item.dot}`}
                    aria-hidden="true"
                  />
                  {item.name}
                </label>
              )
            })}
          </div>
        </div>
        <label className="m-0 block font-normal" htmlFor="map-quality">
          <span className="m-0 mb-1.5 block p-0 text-xs font-bold text-forest-deep">Detail</span>
          <select
            id="map-quality"
            value={q.manual ? q.name : 'auto'}
            onChange={(event) => runtime.commands.setGraphics(stats.style!, event.target.value)}
            className="mt-0"
          >
            <option value="auto">Automatic</option>
            <option value="high">High</option>
            <option value="shadow-512">High · softer shadows</option>
            <option value="shadow-256">High · light shadows</option>
            <option value="dpr-1.25">Medium</option>
            <option value="dpr-1.0">Medium · 1× pixels</option>
            <option value="foliage-low">Low</option>
          </select>
        </label>
      </div>
      <Row
        title={runtime.tr('terrace.title')}
        detail={
          worldInfo?.terrainProfile === 'strata-terrace-1'
            ? runtime.tr('terrace.active')
            : runtime.tr('terrace.detail')
        }
      >
        {worldInfo?.terrainProfile === 'strata-terrace-1' ? (
          <button
            type="button"
            className="fw-btn-alt"
            onClick={() => void runtime.commands.leaveTerraceTestWorld()}
          >
            {runtime.tr('terrace.leave')}
          </button>
        ) : (
          <button
            type="button"
            className="fw-btn-alt"
            onClick={() => void runtime.commands.useTerraceTestWorld()}
          >
            {runtime.tr('terrace.enter')}
          </button>
        )}
      </Row>
      <Row title="Terrain" detail={terrainDetail} />
      <div className="mt-2.5 mb-1">
        <button
          type="button"
          className="fw-btn-alt w-full"
          onClick={() => runtime.commands.setGraphics('original', 'auto', 'Day')}
        >
          Reset map graphics
        </button>
      </div>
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
        <div className="fw-buttons">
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
      <div className="fw-buttons">
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => runtime.commands.openPanel('Traveler')}
        >
          Save or restore traveler
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => runtime.commands.openPanel('Guide')}
        >
          Field guide
        </button>
      </div>

      <GraphicsSection />

      <h2>Controls</h2>
      <Row
        title="Movement"
        detail="WASD / arrow keys, Shift to run, Space to jump, remappable keys."
      />
      {Object.entries(keymap.bindings).map(([action, codes]) => (
        <Row key={action} title={actionLabel(action)} detail={(codes || []).join(' / ')}>
          <button
            type="button"
            className="fw-btn-alt"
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
      <div className="fw-buttons">
        <button type="button" className="fw-btn-alt" onClick={() => runtime.commands.resetKeymap()}>
          Reset keys
        </button>
      </div>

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
      <div className="fw-buttons">
        <button type="button" className="fw-btn-alt" onClick={() => runtime.commands.openStart()}>
          {tr('journey.title')}
        </button>
      </div>
      <SafetySection />
    </>
  )
}
