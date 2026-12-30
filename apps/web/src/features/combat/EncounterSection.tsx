import { useState } from 'react'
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

function rewardText(
  bundle: { item: string; qty: number }[],
  label: (id: string) => string,
): string {
  return bundle.map((entry) => `${entry.qty} × ${label(entry.item)}`).join(', ')
}

// Authoritative Rust encounters plus the clearly-labelled local P10 preview.
export function EncounterSection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const encounters = selectEncounters(state)
  const npcs = selectors.selectEncountersNpcs(state)
  const target = selectors.selectTargetTile(state)
  const [template, setTemplate] = useState('')
  const [site, setSite] = useState('')
  const [generation, setGeneration] = useState('')
  const [itemRef, setItemRef] = useState('berries')
  const [supportTarget, setSupportTarget] = useState('')
  const [storyId, setStoryId] = useState('story:ruin_truce')
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (!encounters.registry) return null
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const plainItem = (id: string) => selectors.selectPlainItem(state, id)
  const worldList = encounters.world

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
      <section aria-label={tr('enc.title')} data-testid="authoritative-encounters">
        <h3>{tr('enc.title')}</h3>
        <p>
          <small>{tr('enc.startHint')}</small>
        </p>
        <div className="fw-pair">
          <label>
            {tr('enc.template')}
            <input
              type="text"
              value={template}
              placeholder="ruin_guardian"
              autoComplete="off"
              onChange={(e) => setTemplate(e.target.value)}
            />
          </label>
          <label>
            {tr('enc.site')}
            <input
              type="text"
              value={site}
              placeholder="ruins"
              autoComplete="off"
              onChange={(e) => setSite(e.target.value)}
            />
          </label>
          <label>
            {tr('enc.generation')}
            <input
              type="number"
              min={1}
              value={generation}
              onChange={(e) => setGeneration(e.target.value)}
            />
          </label>
        </div>
        <div className="fw-buttons">
          <button
            type="button"
            onClick={() =>
              run(() =>
                runtime.commands.startWorldEncounter({
                  ...(template.trim() ? { template: template.trim() } : {}),
                  ...(site.trim() ? { site: site.trim() } : {}),
                  ...(Number(generation) > 0 ? { generation: Number(generation) } : {}),
                }),
              )
            }
          >
            {tr('enc.start')}
          </button>
        </div>
        {target.tile ? (
          <p>
            <small>
              {tr('enc.site')}: {target.tile[0]}, {target.tile[1]}
            </small>
          </p>
        ) : null}
        {worldList.length ? (
          worldList.map((enc) => (
            <div key={enc.id} className="fw-row flex-col items-stretch">
              <div>
                <b>
                  {enc.templateId} · {tr('enc.phase', { phase: enc.phase })}
                </b>
                <small>
                  {tr('enc.turn', { turn: enc.turn, cap: enc.turnCap })} ·{' '}
                  {tr('enc.enemy', { hp: enc.enemy.hp, max: enc.enemy.maxHp })} · {enc.site} (
                  {enc.x}, {enc.z}) · #{enc.generation}
                </small>
                {enc.enemy.telegraph ? (
                  <small>
                    {tr('enc.telegraph', {
                      code: enc.enemy.telegraph.code,
                      damage: enc.enemy.telegraph.damage,
                    })}
                  </small>
                ) : null}
                {enc.peaceful ? (
                  <small>
                    {enc.peacefulStoryId || ''} {enc.storyGranted ? '✓' : ''}
                  </small>
                ) : null}
                {enc.closedReason ? <small>{enc.closedReason}</small> : null}
              </div>
              <div role="group" aria-label={tr('enc.participants')}>
                {enc.participants.map((p) => (
                  <div className="fw-row" key={p.pk}>
                    <div>
                      <b>
                        {p.label}
                        {p.isMe ? ' (you)' : ''}
                      </b>
                      <small>
                        {tr('map.hp', { hp: p.hp, max: p.maxHp })} · {p.status}
                        {p.missing ? ' · missing' : ''}
                        {p.choice ? ` · ${p.choice}` : ''}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
              {enc.reward ? (
                <div className="fw-row">
                  <div>
                    <b>{tr('enc.rewardStatus', { status: enc.reward.status })}</b>
                    {enc.reward.bundle.length ? (
                      <small>{rewardText(enc.reward.bundle, plainItem)}</small>
                    ) : null}
                    {enc.reward.escrow.length ? (
                      <small>
                        {tr('enc.escrow', { items: rewardText(enc.reward.escrow, plainItem) })}
                      </small>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <div className="fw-buttons">
                {enc.canJoin ? (
                  <button
                    type="button"
                    onClick={() => run(() => runtime.commands.joinEncounter(enc.id))}
                  >
                    {tr('enc.join')}
                  </button>
                ) : null}
                {enc.canBegin ? (
                  <button
                    type="button"
                    onClick={() => run(() => runtime.commands.beginEncounter(enc.id))}
                  >
                    {tr('enc.begin')}
                  </button>
                ) : null}
                {enc.canSettle ? (
                  <button
                    type="button"
                    onClick={() => run(() => runtime.commands.settleEncounter(enc.id))}
                  >
                    {tr('enc.settle')}
                  </button>
                ) : null}
                {enc.canClaim ? (
                  <button
                    type="button"
                    onClick={() => run(() => runtime.commands.claimEncounter(enc.id))}
                  >
                    {tr('enc.claim')}
                  </button>
                ) : null}
                {enc.canRetreat ? (
                  <button
                    type="button"
                    className="fw-btn-alt"
                    onClick={() => run(() => runtime.commands.retreatEncounter(enc.id))}
                  >
                    {tr('enc.retreat')}
                  </button>
                ) : null}
                {enc.canResolve ? (
                  <button
                    type="button"
                    className="fw-btn-alt"
                    onClick={() =>
                      run(() => runtime.commands.resolveEncounterAction(enc.id, enc.turn))
                    }
                  >
                    {tr('enc.resolve')}
                  </button>
                ) : null}
                {enc.canMissing ? (
                  <button
                    type="button"
                    className="fw-btn-alt"
                    onClick={() => run(() => runtime.commands.missingEncounter(enc.id))}
                  >
                    {tr('enc.missing')}
                  </button>
                ) : null}
                {enc.canRespawn ? (
                  <button
                    type="button"
                    onClick={() => run(() => runtime.commands.respawnEncounter(enc.id))}
                  >
                    {tr('enc.respawn')}
                  </button>
                ) : null}
              </div>
              {enc.canChoose ? (
                <>
                  <div className="fw-buttons">
                    <button
                      type="button"
                      onClick={() =>
                        run(() =>
                          runtime.commands.encounterChoice(enc.id, enc.turn, {
                            Attack: { target: 'enemy', style: 'light' },
                          }),
                        )
                      }
                    >
                      {tr('enc.light')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        run(() =>
                          runtime.commands.encounterChoice(enc.id, enc.turn, {
                            Attack: { target: 'enemy', style: 'heavy' },
                          }),
                        )
                      }
                    >
                      {tr('enc.heavy')}
                    </button>
                    <button
                      type="button"
                      className="fw-btn-alt"
                      onClick={() =>
                        run(() => runtime.commands.encounterChoice(enc.id, enc.turn, 'Guard'))
                      }
                    >
                      {tr('enc.guard')}
                    </button>
                    <button
                      type="button"
                      className="fw-btn-alt"
                      onClick={() =>
                        run(() => runtime.commands.encounterChoice(enc.id, enc.turn, 'Dodge'))
                      }
                    >
                      {tr('enc.dodge')}
                    </button>
                  </div>
                  <div className="fw-pair">
                    <label>
                      {tr('enc.itemRef')}
                      <input
                        type="text"
                        value={itemRef}
                        onChange={(e) => setItemRef(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className="fw-btn-alt"
                      onClick={() =>
                        run(() =>
                          runtime.commands.encounterChoice(enc.id, enc.turn, {
                            UseItem: { item_ref: itemRef.trim() },
                          }),
                        )
                      }
                    >
                      {tr('enc.useItem')}
                    </button>
                  </div>
                  <div className="fw-pair">
                    <label>
                      {tr('enc.supportTarget')}
                      <input
                        type="text"
                        value={supportTarget}
                        onChange={(e) => setSupportTarget(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className="fw-btn-alt"
                      onClick={() =>
                        run(() =>
                          runtime.commands.encounterChoice(enc.id, enc.turn, {
                            Support: { target: supportTarget.trim() },
                          }),
                        )
                      }
                    >
                      {tr('enc.support')}
                    </button>
                  </div>
                </>
              ) : null}
              {enc.canPeaceful ? (
                <div className="fw-pair">
                  <label>
                    {tr('enc.storyId')}
                    <input
                      type="text"
                      value={storyId}
                      onChange={(e) => setStoryId(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="fw-btn-alt"
                    onClick={() =>
                      run(() => runtime.commands.peacefulEncounter(enc.id, storyId.trim()))
                    }
                  >
                    {tr('enc.peaceful')}
                  </button>
                </div>
              ) : null}
            </div>
          ))
        ) : (
          <p>
            <small>{tr('enc.noActive')}</small>
          </p>
        )}
      </section>
      {npcs.map((npc) => (
        <div className="fw-row" key={npc.settlementRef}>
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
            <div className="fw-row">
              <div>
                <b>{runtime.tr('map.phase', { phase: view.phase })}</b>
                <small>
                  {runtime.tr('map.turn', { turn: view.turn, max: view.turnCap })} ·{' '}
                  {runtime.tr('map.enemyHp')} {view.enemy.hp}/{view.enemy.maxHp}
                </small>
              </div>
            </div>
            {view.telegraph && (
              <div className="fw-row">
                <div>
                  <b>{runtime.tr('map.telegraph', { code: view.telegraph.code })}</b>
                  <small>{view.telegraph.textAlternative}</small>
                </div>
              </div>
            )}
            {(view.members ?? []).map((m) => (
              <div className="fw-row" key={m.shortId}>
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
            <div className="fw-buttons">
              {(view.controls ?? []).map((ctrl) => {
                if (ctrl.action === 'retreat' && !ctrl.disabled) {
                  return (
                    <button
                      type="button"
                      className="fw-btn-alt"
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
              <div className="fw-buttons">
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
                    <div className="fw-buttons">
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
                <div className="fw-buttons">
                  <button
                    type="button"
                    className="fw-btn-alt"
                    onClick={() => runtime.commands.closeEncounter()}
                  >
                    {runtime.tr('map.finished', { phase: view.phase })}
                  </button>
                </div>
              </>
            )}
            {journal && (
              <div className="fw-row">
                <div>
                  <b>{journal.hidden ? runtime.tr('safety.placeholder') : journal.title}</b>
                  <small>{journal.hidden ? journal.settlementRef : journal.text || ''}</small>
                </div>
              </div>
            )}
          </>
        )
      ) : list.length ? (
        <>
          <h3>
            {runtime.tr('map.localPreview')} · {runtime.tr('map.previewTag')}
          </h3>
          {list.map((enc) => (
            <div className="fw-row" key={enc.id}>
              <div>
                <b>{enc.name}</b>
                <small>
                  {runtime.tr('map.previewTag')} · Difficulty {String(enc.difficulty)} ·{' '}
                  {String(enc.storyId)}
                </small>
              </div>
              <button type="button" onClick={() => runtime.commands.startEncounter(enc.id)}>
                {runtime.tr('map.start')}
              </button>
              <button
                type="button"
                className="fw-btn-alt"
                onClick={() => runtime.commands.startEncounter(enc.id, { peaceful: true })}
              >
                {runtime.tr('map.peaceful')}
              </button>
            </div>
          ))}
        </>
      ) : (
        <p>{runtime.tr('map.noEncounters')}</p>
      )}
    </>
  )
}
