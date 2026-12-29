import { selectEncounters, selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

interface EncounterControl {
  action: string
  keyHint: string
  disabled: boolean
  disabledReason?: string | null
}
interface EncounterMember {
  shortId: string
  hp: number
  maxHp: number
  status: string
  chosen?: string | null
}
interface EncounterView {
  encounterName: string
  phase: string
  turn: number
  turnCap: number
  enemy: { hp: number; maxHp: number }
  telegraph?: { code: string; textAlternative: string } | null
  members?: EncounterMember[]
  controls?: EncounterControl[]
  storyId?: string | null
  failRetry?: { canRetry?: boolean; hint?: string | null } | null
  claimable?: unknown[]
  journal?: { peaceful?: boolean; won?: boolean } | null
}
interface EncounterJournal {
  hidden?: boolean
  settlementRef?: string
  title?: string
  text?: string
}

// Local P10 encounter preview from the map panel (legacy "People and encounters here").
export function EncounterSection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const encounters = selectEncounters(state)
  const npcs = selectors.selectEncountersNpcs(state)
  if (!encounters.registry) return null

  // Runtime exposes the P10 view as a loose record; fields below mirror createEncounterView.
  const view = encounters.view as unknown as EncounterView | null
  const journal = encounters.journal as unknown as EncounterJournal | null
  const list = encounters.list as {
    id: string
    name: string
    difficulty: unknown
    storyId: unknown
  }[]

  return (
    <>
      <h2>{runtime.tr('map.encounters')}</h2>
      <p>
        <small>{runtime.tr('map.previewNote')}</small>
      </p>
      {npcs.map((npc) => (
        <div className="row" key={npc.settlementRef}>
          <div>
            <b>{npc.hidden ? runtime.tr('safety.placeholder') : npc.name}</b>
            <small>
              {npc.hidden ? npc.settlementRef : runtime.tr('map.npcRole', { role: npc.role })}
            </small>
          </div>
        </div>
      ))}
      {encounters.activeId ? (
        view && (
          <>
            <h2>
              {runtime.tr('map.localPreview')} · {view.encounterName}
            </h2>
            <div className="row">
              <div>
                <b>{runtime.tr('map.phase', { phase: view.phase })}</b>
                <small>
                  {runtime.tr('map.turn', { turn: view.turn, max: view.turnCap })} ·{' '}
                  {runtime.tr('map.enemyHp')} {view.enemy.hp}/{view.enemy.maxHp}
                </small>
              </div>
            </div>
            {view.telegraph && (
              <div className="row">
                <div>
                  <b>{runtime.tr('map.telegraph', { code: view.telegraph.code })}</b>
                  <small>{view.telegraph.textAlternative}</small>
                </div>
              </div>
            )}
            {(view.members ?? []).map((m) => (
              <div className="row" key={m.shortId}>
                <div>
                  <b>{m.shortId}</b>
                  <small>
                    {runtime.tr('map.hp', { hp: m.hp, max: m.maxHp })} · {m.status}
                    {m.chosen ? ` · ${m.chosen}` : ''}
                  </small>
                </div>
              </div>
            ))}
            <p>
              <small>{runtime.tr('map.keyboardHint')}</small>
            </p>
            <div className="buttons">
              {(view.controls ?? []).map((ctrl) => {
                if (ctrl.action === 'retreat' && !ctrl.disabled) {
                  return (
                    <button
                      type="button"
                      className="alt"
                      key={ctrl.action}
                      onClick={() => runtime.commands.chooseEncounter('retreat')}
                    >
                      {runtime.tr('map.action.retreat')}
                    </button>
                  )
                }
                if (ctrl.disabled) {
                  return (
                    <button type="button" disabled key={ctrl.action}>
                      {runtime.tr(`map.action.${ctrl.action}`)} ({ctrl.disabledReason || ''})
                    </button>
                  )
                }
                return (
                  <button
                    type="button"
                    key={ctrl.action}
                    onClick={() => runtime.commands.chooseEncounter(ctrl.action)}
                  >
                    <kbd>{ctrl.keyHint}</kbd> {runtime.tr(`map.action.${ctrl.action}`)}
                  </button>
                )
              })}
            </div>
            {view.phase === 'collect' && (
              <div className="buttons">
                <button type="button" onClick={() => runtime.commands.resolveEncounter()}>
                  {runtime.tr('map.resolve')}
                </button>
              </div>
            )}
            {(view.phase === 'reward' || view.phase === 'retreat') && (
              <>
                {view.storyId && (
                  <p>
                    <small>
                      {view.phase === 'reward'
                        ? view.journal?.peaceful
                          ? runtime.tr('map.peacefulDone', { story: view.storyId })
                          : runtime.tr('map.storyGranted', { story: view.storyId })
                        : runtime.tr('map.finished', { phase: view.phase })}
                    </small>
                  </p>
                )}
                {!view.journal?.won && view.failRetry?.canRetry && (
                  <>
                    <p>
                      <small>{view.failRetry.hint || runtime.tr('map.retryHint')}</small>
                    </p>
                    <div className="buttons">
                      <button type="button" onClick={() => runtime.commands.retryEncounter()}>
                        {runtime.tr('map.retry')}
                      </button>
                    </div>
                  </>
                )}
                {view.claimable?.length ? (
                  <p>
                    <small>{runtime.tr('map.rewardNote')}</small>
                  </p>
                ) : null}
                <div className="buttons">
                  <button
                    type="button"
                    className="alt"
                    onClick={() => runtime.commands.closeEncounter()}
                  >
                    {runtime.tr('map.finished', { phase: view.phase })}
                  </button>
                </div>
              </>
            )}
            {journal && (
              <div className="row">
                <div>
                  <b>{journal.hidden ? runtime.tr('safety.placeholder') : journal.title}</b>
                  <small>{journal.hidden ? journal.settlementRef : journal.text || ''}</small>
                </div>
              </div>
            )}
          </>
        )
      ) : list.length ? (
        list.map((enc) => (
          <div className="row" key={enc.id}>
            <div>
              <b>{enc.name}</b>
              <small>
                Difficulty {String(enc.difficulty)} · {String(enc.storyId)}
              </small>
            </div>
            <button type="button" onClick={() => runtime.commands.startEncounter(enc.id)}>
              {runtime.tr('map.start')}
            </button>
            <button
              type="button"
              className="alt"
              onClick={() => runtime.commands.startEncounter(enc.id, { peaceful: true })}
            >
              {runtime.tr('map.peaceful')}
            </button>
          </div>
        ))
      ) : (
        <p>{runtime.tr('map.noEncounters')}</p>
      )}
    </>
  )
}
