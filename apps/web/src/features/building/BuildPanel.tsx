import { Fragment } from 'react'
import { ITEM_DESCRIPTIONS, RESOURCES, selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { Field, Row, SHAPE_STYLES, SelectField, runCommand, useDraftField } from './fields.tsx'

// Legacy Build panel: selected tile, building/design/gather actions and field notes.
export function BuildPanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const [town, setTown] = useDraftField('town', '')
  const [destination, setDestination] = useDraftField('destination', '')
  const game = state.view?.game
  const world = selectors.selectWorld(state)
  const book = selectors.selectBook(state)
  const pk = state.session.pk
  const realm = state.realm
  const info = state.rendererInfo
  const t: [number, number] = info?.target ?? [0, 0]
  const r = info?.resource ?? 0
  const y = info?.height ?? 0
  const note = world?.notes?.[String(t)]
  const noteText = Array.isArray(note) ? String(note[1] ?? '') : ''
  const [message, setMessage] = useDraftField('message', noteText)

  if (!state.view || !world) return null

  const plainItem = (k: string) => selectors.selectPlainItem(state, k)
  const who = (k: string) => selectors.selectWho(state, k)
  const have = (k: string) => selectors.selectHave(state, k)
  const worldName = (id: string) => selectors.selectWorldName(state, id)
  const prices = (cost: readonly (readonly [string, number])[]) =>
    cost.map(([k, n]) => `${plainItem(k)} ${have(k)}/${n}`).join(' · ')
  const missing = (cost: readonly (readonly [string, number])[]) =>
    cost.filter(([k, n]) => have(k) < n)
  const craftBook = (book?.craft || {}) as Record<string, unknown>
  const realmList = Object.entries(game?.realms ?? {})
    .filter(([id, w]) => id !== realm && Boolean(w))
    .map(([id, w]) => [id, `${w?.name ?? ''} · ${id.slice(0, 5)}`] as const)
  const destinationValue = realmList.some(([id]) => id === destination)
    ? destination
    : (realmList[0]?.[0] ?? '')
  const selectionToken = runtime.commands.selectionToken(t, 'tile')
  const prompt = selectors.selectPrompt(state)
  const b = world.buildings?.[String(t)]

  const buildAction = (kind: string) => {
    const arg = kind === 'portal' ? destinationValue : kind === 'hall' ? town.trim() : ''
    return runtime.commands.build(t, kind, arg, { selectionToken })
  }

  return (
    <>
      <h2>
        Selected tile · {t[0]}, {t[1]}
      </h2>
      <p>Tap the terrain to change your selection. Build within two tiles.</p>
      {b ? (
        <>
          <Row
            title={plainItem(b.kind)}
            detail={
              <>
                {who(b.by)}
                {b.kind === 'portal'
                  ? ` → ${worldName(String(b.label ?? ''))}`
                  : ` ${String(b.label ?? '')}`}
              </>
            }
          />
          {['grove', 'farm', 'portal'].includes(b.kind) && (b.by === pk || b.kind === 'portal') ? (
            <div className="fw-buttons">
              <button
                type="button"
                onClick={() => runCommand(runtime, () => runtime.commands.interact())}
              >
                {prompt.label}
              </button>
            </div>
          ) : null}
          {b.by === pk && b.kind !== 'hall' ? (
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() =>
                runCommand(runtime, () => runtime.commands.remove(t, { selectionToken }))
              }
            >
              Dismantle without refund
            </button>
          ) : null}
        </>
      ) : r ? (
        <div className="fw-buttons">
          <button
            type="button"
            onClick={() =>
              runCommand(runtime, () =>
                runtime.commands.gather(t, { check: true, selectionToken, timed: true }),
              )
            }
          >
            Gather {RESOURCES[r]}
          </button>
        </div>
      ) : (
        <>
          {Object.entries(book?.build ?? {}).map(([k, cost]) => {
            if (y <= 0 && k !== 'bridge') return null
            return (
              <Fragment key={k}>
                {k === 'hall' ? (
                  <>
                    <h2>Establish a village</h2>
                    <Field
                      id="town"
                      label="Village name"
                      value={town}
                      onChange={setTown}
                      placeholder="Pine Harbor"
                      maxLength={24}
                    />
                  </>
                ) : null}
                {k === 'portal' ? (
                  <>
                    <h2>Connect worlds</h2>
                    <SelectField
                      id="destination"
                      label="Destination"
                      value={destinationValue}
                      onChange={setDestination}
                      options={realmList}
                    />
                  </>
                ) : null}
                <Row
                  title={plainItem(k)}
                  detail={
                    <>
                      {prices(cost)}
                      <br />
                      {ITEM_DESCRIPTIONS[k] || ''}
                    </>
                  }
                  action={
                    missing(cost).length ? (
                      <button
                        type="button"
                        className="fw-btn-alt"
                        onClick={() =>
                          runtime.commands.openPanel(
                            missing(cost).some(([item]) => item in craftBook) ? 'Craft' : 'Guide',
                          )
                        }
                      >
                        {missing(cost).some(([item]) => item in craftBook)
                          ? runtime.tr('goals.craftFirst')
                          : runtime.tr('goals.gatherFirst')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        title={`Build ${plainItem(k)}`}
                        onClick={() => runCommand(runtime, () => buildAction(k))}
                      >
                        Build
                      </button>
                    )
                  }
                />
              </Fragment>
            )
          })}
          {Object.entries(game?.designs ?? {}).map(([k, d]) => {
            const owned = have(k)
            if (!owned) return null
            return (
              <Row
                key={k}
                title={plainItem(k)}
                detail={`${SHAPE_STYLES[d.style] ?? ''} · ${owned} owned`}
                action={
                  <button
                    type="button"
                    title={`Place ${plainItem(k)}`}
                    onClick={() =>
                      runCommand(runtime, () =>
                        runtime.commands.placeDesign(t, k, { selectionToken }),
                      )
                    }
                  >
                    Place
                  </button>
                }
              />
            )
          })}
        </>
      )}
      <h2>Leave a field note</h2>
      <Field
        id="message"
        label="Visible to visitors"
        value={message}
        onChange={setMessage}
        placeholder="Follow the river north"
        maxLength={80}
      />
      <button
        type="button"
        onClick={() =>
          runCommand(runtime, () =>
            runtime.commands.postNote(t, message.trim(), { selectionToken }),
          )
        }
      >
        Post note
      </button>
      <p>
        <small>{runtime.tr('economy.actionCost')}</small>
      </p>
    </>
  )
}
