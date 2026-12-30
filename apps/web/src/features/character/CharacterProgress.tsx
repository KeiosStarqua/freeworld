import { CaretRight, Check, Circle, ShieldCheck, Trophy } from '@phosphor-icons/react'
import { selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

// Skills and quests projection from the engine's additive `progress` field.
// All mutations go through runtime.commands; completion comes from confirmed view state.
export function SkillsSection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const skills = selectors.selectSkills(state)
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (!skills.present) return null
  return (
    <section aria-label={tr('survival.skills')} data-testid="skills-section">
      <h2>{tr('survival.skills')}</h2>
      {skills.skills.map((skill) => {
        const pct = Math.max(0, Math.min(100, skill.pct)).toFixed(1)
        const xpText = skill.max
          ? tr('survival.skillMax')
          : tr('survival.skillXp', {
              xp: Math.max(0, skill.xp - skill.currentThreshold),
              next: Math.max(1, (skill.nextThreshold ?? skill.xp) - skill.currentThreshold),
            })
        const label = tr('survival.skillProgress', {
          skill: skill.name,
          level: skill.level,
          xp: Math.max(0, skill.xp - skill.currentThreshold),
          next: Math.max(1, (skill.nextThreshold ?? skill.xp) - skill.currentThreshold),
        })
        return (
          <div className="fw-row" key={skill.id}>
            <div>
              <b>
                <ShieldCheck size={14} aria-hidden="true" /> {skill.name}{' '}
                <span className="fw-badge">
                  {tr('survival.skillLevel', { level: skill.level })}
                </span>
              </b>
              <small>
                {xpText}
                {!skill.max
                  ? ' · ' + tr('survival.skillToNext', { n: skill.toNext, level: skill.level + 1 })
                  : ''}
              </small>
              <div
                className="fw-bar"
                role="progressbar"
                aria-label={skill.name}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(Number(pct))}
                aria-valuetext={label}
              >
                <i style={{ width: `${pct}%` }} />
              </div>
            </div>
          </div>
        )
      })}
    </section>
  )
}

export function QuestBoard() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const quests = selectors.selectQuests(state)
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (!quests.present) return null
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  return (
    <section aria-label={tr('survival.quests')} data-testid="quest-board">
      <h2>{tr('survival.quests')}</h2>
      <h3>{tr('survival.activeQuests')}</h3>
      {quests.active.length ? (
        quests.active.map((quest) => {
          const doneCount = quest.objectives.filter((o) => o.done).length
          return (
            <div className="fw-row" key={quest.id} data-quest-id={quest.id}>
              <div>
                <b>
                  {quest.completed ? (
                    <Check size={14} weight="bold" aria-hidden="true" />
                  ) : (
                    <CaretRight size={14} weight="bold" aria-hidden="true" />
                  )}{' '}
                  {quest.title}
                </b>
                {quest.completed ? (
                  <span className="fw-badge">
                    <Trophy size={12} aria-hidden="true" /> {tr('survival.readyToClaim')}
                  </span>
                ) : (
                  <span className="fw-badge">
                    {tr('survival.questProgress', {
                      done: doneCount,
                      total: quest.objectives.length,
                    })}
                  </span>
                )}
                <ul className="m-0 mt-1 list-none p-0">
                  {quest.objectives.map((objective) => (
                    <li key={objective.id}>
                      <small>
                        {objective.done ? (
                          <Check size={12} weight="bold" aria-hidden="true" />
                        ) : (
                          <Circle size={12} aria-hidden="true" />
                        )}{' '}
                        {tr('survival.objective', {
                          label: objective.label,
                          progress: objective.progress,
                          count: objective.count,
                        })}
                      </small>
                    </li>
                  ))}
                </ul>
              </div>
              {quest.canClaim ? (
                <button
                  type="button"
                  aria-label={tr('survival.claimQuest', { quest: quest.title })}
                  onClick={() => run(() => runtime.commands.claimQuest(quest.id))}
                >
                  {tr('survival.claim')}
                </button>
              ) : null}
            </div>
          )
        })
      ) : (
        <p>
          <small>{tr('survival.noActiveQuests')}</small>
        </p>
      )}
      <h3>{tr('survival.availableQuests')}</h3>
      {quests.available.length ? (
        quests.available.map((quest) => (
          <div className="fw-row" key={quest.id} data-quest-id={quest.id}>
            <div>
              <b>{quest.title}</b>
            </div>
            <button
              type="button"
              aria-label={tr('survival.acceptQuest', { quest: quest.title })}
              onClick={() => run(() => runtime.commands.acceptQuest(quest.id))}
            >
              {tr('survival.accept')}
            </button>
          </div>
        ))
      ) : (
        <p>
          <small>{tr('survival.noAvailableQuests')}</small>
        </p>
      )}
      <h3>{tr('survival.completedQuests')}</h3>
      {quests.completed.length ? (
        quests.completed.map((quest) => (
          <div className="fw-row" key={quest.id}>
            <div>
              <b>
                <Check size={14} weight="bold" aria-hidden="true" /> {quest.title}
              </b>
            </div>
            <span className="fw-badge">{tr('survival.claimed')}</span>
          </div>
        ))
      ) : (
        <p>
          <small>{tr('survival.noCompletedQuests')}</small>
        </p>
      )}
      {quests.unlocked.length ? (
        <p>
          <small>{tr('survival.unlocked', { items: quests.unlocked.join(', ') })}</small>
        </p>
      ) : null}
    </section>
  )
}

export function CharacterProgress() {
  return (
    <>
      <SkillsSection />
      <QuestBoard />
    </>
  )
}
