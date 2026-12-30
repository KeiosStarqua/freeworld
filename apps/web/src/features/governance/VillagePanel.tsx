import { Fragment, useState } from 'react'
import type { ReactNode } from 'react'
import { selectors, type GameRuntime } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { PartySection, VillageGovernance } from './VillageSections.tsx'

function runCommand(runtime: GameRuntime, fn: () => unknown): void {
  try {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  } catch (error) {
    runtime.notice(runtime.errText(error))
  }
}

function Row({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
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

// Legacy Village panel: realm land rules, halls, nations and membership actions.
export function VillagePanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const [nation, setNation] = useState(() => {
    const snapshot = runtime.draftSnapshot()
    return 'form:nation' in snapshot ? snapshot['form:nation'] : ''
  })

  if (!state.view) return null
  const world = selectors.selectWorld(state)
  if (!world) return null

  const game = state.view.game
  const me = selectors.selectMe(state)
  const pk = state.session.pk
  const realm = state.realm
  const membership = me.memberships?.[realm]
  const halls = Object.values(world.buildings).filter((building) => building.kind === 'hall')

  const updateNation = (value: string) => {
    setNation(value)
    runtime.commands.setDraft('form:nation', value)
  }

  return (
    <>
      <h2>Land and membership</h2>
      {world.commons ? (
        <p>All land in this realm is common ground.</p>
      ) : (
        <p>
          A hall reserves a 9 × 9 area. Its founder can create a nation and open the land to
          visitors. Anyone can join one nation here.
        </p>
      )}
      <div className="fw-buttons">
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => runtime.commands.openPanel('Build')}
        >
          Build a hall
        </button>
      </div>
      {halls.map((v) => {
        const nationRecord = world.nations?.[v.by]
        const mine = v.by === pk
        const members = Object.values(game.players).filter(
          (player) => player?.memberships?.[realm] === v.by,
        ).length
        const label = v.label ?? ''
        return (
          <Fragment key={`${v.x},${v.z},${v.by}`}>
            <Row
              title={label}
              detail={`${selectors.selectWho(state, v.by)} · ${
                nationRecord ? nationRecord.name : 'Independent village'
              } · ${v.x}, ${v.z}`}
              action={
                <button
                  type="button"
                  title={`Walk to ${label}`}
                  onClick={() => runtime.commands.walkTo(v.x, v.z)}
                >
                  Walk
                </button>
              }
            />
            {nationRecord ? (
              <>
                <small>
                  {membership === v.by ? 'Your nation · ' : ''}
                  {nationRecord.closed ? 'Member land' : 'Open land'} · {members} members
                </small>
                {mine ? (
                  <div className="fw-buttons">
                    <button
                      type="button"
                      onClick={() =>
                        runCommand(runtime, () =>
                          runtime.commands.setLaw(Boolean(nationRecord.closed)),
                        )
                      }
                    >
                      {nationRecord.closed ? 'Open land' : 'Reserve for members'}
                    </button>
                  </div>
                ) : !membership ? (
                  <div className="fw-buttons">
                    <button
                      type="button"
                      onClick={() => runCommand(runtime, () => runtime.commands.joinNation(v.by))}
                    >
                      Join nation
                    </button>
                  </div>
                ) : membership === v.by ? (
                  <div className="fw-buttons">
                    <button
                      type="button"
                      onClick={() => runCommand(runtime, () => runtime.commands.leaveNation())}
                    >
                      Leave nation
                    </button>
                  </div>
                ) : null}
              </>
            ) : mine ? (
              <>
                <label htmlFor="nation">
                  Name your nation
                  <input
                    id="nation"
                    type="text"
                    value={nation}
                    placeholder="The Isles"
                    maxLength={24}
                    autoComplete="off"
                    onChange={(event) => updateNation(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    runCommand(runtime, () => runtime.commands.foundNation(nation.trim()))
                  }
                >
                  Found nation
                </button>
              </>
            ) : null}
          </Fragment>
        )
      })}
      <VillageGovernance />
      <PartySection />
    </>
  )
}
