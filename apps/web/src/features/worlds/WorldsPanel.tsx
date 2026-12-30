import { useRef, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { selectors, type GameRuntime } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

function runCommand(runtime: GameRuntime, fn: () => unknown): void {
  try {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  } catch (error) {
    runtime.notice(runtime.errText(error))
  }
}

function Row({
  title,
  detail,
  action,
}: {
  title: ReactNode
  detail?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="fw-row">
      <div>
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      {action}
    </div>
  )
}

function failureText(failure: unknown): string {
  if (failure && typeof failure === 'object') {
    const record = failure as Record<string, unknown>
    return String(record.code || record.lastError || record.state || record.id)
  }
  return String(failure)
}

// Legacy Worlds panel: realm overview, map export/import preview+confirm, archive and sync.
export function WorldsPanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const fileRef = useRef<HTMLInputElement>(null)
  const [editLayer, setEditLayer] = useState('0')
  const [editValue, setEditValue] = useState('8')
  const [entityTemplate, setEntityTemplate] = useState('5')
  const [entityState, setEntityState] = useState('0')
  const [entitySlot, setEntitySlot] = useState('')
  const target = state.rendererInfo?.target

  if (!state.view) return null

  const game = state.view.game
  const realm = state.realm
  const session = state.session
  const shared = session.shared
  const summary = selectors.selectViewSummary(state)
  const pendingImport = state.adapter.pendingImport
  const preview = pendingImport?.preview
  const sync = selectors.selectSync(state)
  const worldEdit = selectors.selectWorldEdit(state)

  const onMapFile = async (event: ChangeEvent<HTMLInputElement>) => {
    try {
      const file = event.target.files?.[0]
      if (!file) return
      if (file.size > 8000000) {
        const error = Object.assign(new Error('Map too large'), { code: 'MAP_TOO_LARGE' })
        throw error
      }
      await runtime.commands.stageImport(await file.text())
    } catch (error) {
      runtime.notice(runtime.errText(error))
    }
  }

  const worldInfo = state.worldInfo
  return (
    <>
      <h2>Atlas · {session.mode}</h2>
      <small>World contract · {session.key}</small>
      {worldInfo?.kind === 'ws1' ? (
        <>
          <h2>{runtime.tr('worlds.ws1Title')}</h2>
          <p>
            <small>
              {runtime.tr('worlds.ws1Detail', {
                id: worldInfo.worldId.slice(0, 16),
                epoch: worldInfo.epoch,
              })}
            </small>
          </p>
          <p>
            <small>{runtime.tr('worlds.ws1SharedNote')}</small>
          </p>
          <small>{worldInfo.domain}</small>
          {worldInfo.terrainProfile ? (
            <p>
              <small>{worldInfo.terrainProfile}</small>
            </p>
          ) : null}
          <h2>{runtime.tr('worlds.editTitle')}</h2>
          <p>
            <small>{runtime.tr('worlds.editHint')}</small>
          </p>
          {target ? (
            <p>
              <small>
                {runtime.tr('worlds.editTarget', {
                  x: Math.round(target[0]),
                  z: Math.round(target[1]),
                })}
              </small>
            </p>
          ) : null}
          {!worldEdit.available ? (
            <p>
              <small>{runtime.tr('worlds.editUnavailable')}</small>
            </p>
          ) : !worldEdit.authorized ? (
            <p>
              <small>{runtime.tr('worlds.editReadOnly')}</small>
            </p>
          ) : (
            <>
              <p>
                <small>{runtime.tr('worlds.editAuthorized')}</small>
              </p>
              {typeof worldEdit.pendingTerrain === 'number' ||
              typeof worldEdit.pendingEntities === 'number' ? (
                <p>
                  <small>
                    {runtime.tr('worlds.editPending', {
                      terrain: worldEdit.pendingTerrain ?? 0,
                      entities: worldEdit.pendingEntities ?? 0,
                    })}
                  </small>
                </p>
              ) : null}
              {worldEdit.lastEdit ? (
                <p>
                  <small>{runtime.tr('worlds.editLast', { edit: worldEdit.lastEdit })}</small>
                </p>
              ) : null}
              <label htmlFor="world-edit-layer">{runtime.tr('worlds.terrainLayer')}</label>
              <select
                id="world-edit-layer"
                value={editLayer}
                onChange={(event) => setEditLayer(event.target.value)}
              >
                <option value="0">{runtime.tr('worlds.layerHeight')}</option>
                <option value="1">{runtime.tr('worlds.layerMaterial')}</option>
                <option value="2">{runtime.tr('worlds.layerWater')}</option>
                <option value="3">{runtime.tr('worlds.layerReset')}</option>
              </select>
              <label htmlFor="world-edit-value">{runtime.tr('worlds.terrainValue')}</label>
              <input
                id="world-edit-value"
                type="number"
                value={editValue}
                onChange={(event) => setEditValue(event.target.value)}
              />
              <div className="fw-buttons">
                <button
                  type="button"
                  onClick={() =>
                    runCommand(runtime, () =>
                      runtime.commands.editWorldTerrain({
                        layer: Number(editLayer),
                        value: Number(editValue),
                      }),
                    )
                  }
                >
                  {runtime.tr('worlds.applyTerrain')}
                </button>
              </div>
              <label htmlFor="world-edit-template">{runtime.tr('worlds.entityTemplate')}</label>
              <input
                id="world-edit-template"
                type="number"
                min={1}
                max={15}
                value={entityTemplate}
                onChange={(event) => setEntityTemplate(event.target.value)}
              />
              <label htmlFor="world-edit-state">{runtime.tr('worlds.entityState')}</label>
              <select
                id="world-edit-state"
                value={entityState}
                onChange={(event) => setEntityState(event.target.value)}
              >
                <option value="0">{runtime.tr('worlds.entityPlaced')}</option>
                <option value="1">{runtime.tr('worlds.entityRemoved')}</option>
              </select>
              <label htmlFor="world-edit-slot">{runtime.tr('worlds.entitySlot')}</label>
              <input
                id="world-edit-slot"
                type="number"
                min={0}
                max={63}
                value={entitySlot}
                onChange={(event) => setEntitySlot(event.target.value)}
              />
              <div className="fw-buttons">
                <button
                  type="button"
                  onClick={() =>
                    runCommand(runtime, () =>
                      runtime.commands.editWorldEntity({
                        template: Number(entityTemplate),
                        state: Number(entityState) === 1 ? 1 : 0,
                        ...(entitySlot.trim() === '' ? {} : { slot: Number(entitySlot) }),
                      }),
                    )
                  }
                >
                  {runtime.tr('worlds.applyEntity')}
                </button>
                <button
                  type="button"
                  className="fw-btn-alt"
                  onClick={() =>
                    runCommand(runtime, () => runtime.commands.retryWorldEdits())
                  }
                >
                  {runtime.tr('worlds.retryEdits')}
                </button>
              </div>
            </>
          )}
        </>
      ) : worldInfo ? (
        <>
          <h2>{runtime.tr('worlds.legacyTitle')}</h2>
          <p>
            <small>{runtime.tr('journey.legacyActive')}</small>
          </p>
          <div className="fw-buttons">
            <button
              type="button"
              onClick={() => runCommand(runtime, () => runtime.commands.useWorldStorage())}
            >
              {runtime.tr('journey.backToWorldStorage')}
            </button>
          </div>
        </>
      ) : null}
      <p>
        {shared
          ? 'This shared session publishes signed actions and approximate positions to your Freenet node.'
          : 'Solo save on this device. To play multiplayer, host a local node with bash scripts/freenet/play-freenet.sh, then open the URL it prints in two browser profiles.'}
      </p>
      <div className="fw-buttons">
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => runtime.commands.openPanel('Workshop')}
        >
          Create a world
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => runtime.commands.openPanel('Build')}
        >
          Build a portal
        </button>
      </div>
      {realm !== 'haven' ? (
        <div className="fw-buttons">
          <button
            type="button"
            onClick={() => runCommand(runtime, () => runtime.commands.doAction('Return'))}
          >
            Return to Haven
          </button>
        </div>
      ) : null}
      <p>
        Build a portal, then select it and press E. Each world has its own terrain, laws and market.
        Your pack travels with you.
      </p>
      <p>
        <small>
          {runtime.tr('worlds.mapPreview')}:{' '}
          {runtime.tr('worlds.worldCount', {
            realms: summary.realms.length,
            history: summary.history,
            buildings: summary.buildings,
          })}
        </small>
      </p>
      {Object.entries(game.realms).map(([id, realmRecord]) => {
        if (!realmRecord) return null
        return (
          <Row
            key={id}
            title={`${realmRecord.name}${id === realm ? ' · Here' : ''}`}
            detail={
              <>
                {`Seed ${realmRecord.seed} · Yield ×${realmRecord.yield_rate} · ${realmRecord.grow} waterings · ${
                  realmRecord.commons ? 'Common land' : 'Villages'
                }`}
                <br />
                {id.slice(0, 8)}
              </>
            }
          />
        )
      })}
      <h2>Share a map</h2>
      <p>
        Export signed history without keys or live positions. Merging keeps both histories.
        Conflicting actions can change which claims succeed.
      </p>
      <div className="fw-buttons">
        <button
          type="button"
          onClick={() => runCommand(runtime, () => runtime.commands.exportMap())}
        >
          {runtime.tr('worlds.mapExport')}
        </button>
        <button type="button" className="fw-btn-alt" onClick={() => fileRef.current?.click()}>
          {runtime.tr('worlds.mapImport')}
        </button>
      </div>
      <input
        ref={fileRef}
        id="file"
        type="file"
        accept=".json"
        hidden
        aria-label={runtime.tr('worlds.mapImport')}
        onChange={(event) => void onMapFile(event)}
      />
      {pendingImport && preview ? (
        <>
          <h2>{runtime.tr('worlds.importPreview')}</h2>
          <p>
            <small>
              {runtime.tr('worlds.importPreviewSummary', {
                events: preview.eventCount,
                durable: preview.durableCount,
                presence: preview.presenceExcluded,
                applied: preview.estimatedChanges?.appliedDelta ?? 0,
                rejected: preview.estimatedChanges?.rejectedDelta ?? 0,
              })}
            </small>
          </p>
          <div className="fw-buttons">
            <button
              type="button"
              onClick={() =>
                runCommand(runtime, async () => {
                  await runtime.commands.confirmImport()
                })
              }
            >
              {runtime.tr('worlds.confirmMerge')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => runCommand(runtime, () => runtime.commands.cancelImport())}
            >
              {runtime.tr('worlds.cancel')}
            </button>
          </div>
        </>
      ) : null}
      <h2>{runtime.tr('worlds.archiveTitle')}</h2>
      <p>
        <small>{runtime.tr('worlds.archiveNote')}</small>
      </p>
      <p>
        <small>{runtime.tr('worlds.independent')}</small>
      </p>
      <div className="fw-buttons">
        <button
          type="button"
          onClick={() => runCommand(runtime, () => runtime.commands.exportArchive())}
        >
          {runtime.tr('worlds.exportArchive')}
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => runtime.commands.openPanel('Traveler')}
        >
          {runtime.tr('worlds.restoreTraveler')}
        </button>
      </div>
      <h2>{runtime.tr('sync.title')}</h2>
      <Row
        title={runtime.tr('sync.mode')}
        detail={`${state.profileKind} · ${shared ? 'shared atlas' : 'solo'} · ${session.key.slice(0, 10)}`}
      />
      <Row
        title={runtime.tr('sync.saveState')}
        detail={session.temporary ? runtime.tr('state.temporary') : runtime.tr('state.durable')}
        action={
          session.temporary ? (
            <button type="button" onClick={() => runtime.commands.openPanel('Traveler')}>
              {runtime.tr('sync.backup')}
            </button>
          ) : undefined
        }
      />
      <Row
        title={runtime.tr('sync.outbox')}
        detail={
          sync.pending
            ? runtime.tr('state.pendingSync', { n: sync.pending })
            : runtime.tr('sync.none')
        }
        action={
          shared ? (
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => runCommand(runtime, () => runtime.commands.reconcile())}
            >
              {runtime.tr('sync.reconcile')}
            </button>
          ) : undefined
        }
      />
      {sync.failures.length ? (
        <Row
          title={runtime.tr('sync.failures')}
          detail={sync.failures.slice(0, 12).map(failureText).join(' · ')}
        />
      ) : null}
      {sync.presence.available && shared ? (
        <>
          <Row
            title={runtime.tr('sync.presence')}
            detail={
              sync.presence.enabled ? runtime.tr('sync.presenceOn') : runtime.tr('sync.presenceOff')
            }
            action={
              <button
                type="button"
                className="fw-btn-alt"
                onClick={() => runtime.commands.togglePresence()}
              >
                {sync.presence.enabled
                  ? runtime.tr('sync.presenceOptOut')
                  : runtime.tr('sync.presenceOptIn')}
              </button>
            }
          />
          <p>
            <small>{runtime.tr('sync.presenceDisclosure')}</small>
          </p>
        </>
      ) : null}
    </>
  )
}
