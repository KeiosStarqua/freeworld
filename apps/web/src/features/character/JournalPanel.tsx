import type { ReactNode } from 'react'
import { selectProgression } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { CharacterProgress } from './CharacterProgress.tsx'

interface EncounterJournal {
  hidden?: boolean
  title?: string
  settlementRef?: string
  text?: string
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

// Journal side panel (legacy view.js case 'Journal'): chronicle rows, rejected actions,
// encounter preview journal and P11 progression preview.
export function JournalPanel() {
  const runtime = useRuntime()
  const tr = runtime.tr
  const state = useRuntimeStore((s) => s)
  const view = state.view
  const historyCount = view?.game.history.length ?? 0
  const rows = runtime.selectors.selectJournalRows(state)
  const rejected = Object.entries(view?.rejected ?? {})
  const journal = state.encounter.journal as unknown as EncounterJournal | null
  const prog = selectProgression(state)
  const firstSteps = runtime.selectors.firstSessionSteps(
    prog as unknown as Parameters<typeof runtime.selectors.firstSessionSteps>[0],
  )
  const barPct = Math.max(
    0,
    Math.min(
      100,
      prog.level.max
        ? 100
        : ((prog.level.xp - prog.level.currentThreshold) /
            Math.max(1, prog.level.nextThreshold - prog.level.currentThreshold)) *
            100,
    ),
  ).toFixed(1)

  return (
    <>
      <h2>{'Chronicle · ' + historyCount + ' actions'}</h2>
      <div className="buttons">
        <button type="button" className="alt" onClick={() => runtime.commands.openPanel('Guide')}>
          Guide
        </button>
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.openPanel('Workshop')}
        >
          Workshop
        </button>
      </div>
      {journal ? (
        <>
          <h2>{tr('map.localPreview')}</h2>
          <Row
            title={
              journal.hidden ? tr('safety.placeholder') : String(journal.title ?? '')
            }
            detail={
              journal.hidden
                ? String(journal.settlementRef ?? '')
                : String(journal.text ?? '')
            }
          />
        </>
      ) : null}
      {rows.length
        ? rows.map((jr) => (
            <div className="row" key={jr.id} data-journal-id={jr.id}>
              <div>
                <b>
                  {jr.hidden
                    ? tr('safety.placeholder')
                    : runtime.selectors.selectWho(state, jr.by) + ' ' + jr.label}
                </b>
                <small>
                  {runtime.selectors.selectWorldName(state, jr.world)} · {jr.id.slice(0, 6)}
                </small>
              </div>
            </div>
          ))
        : <p>Your first move will start the chronicle.</p>}
      {rejected.length ? (
        <>
          <h2>Conflicts and invalid actions</h2>
          {rejected.map(([id, why]) => (
            <Row key={id} title={String(why)} detail={id.slice(0, 12)} />
          ))}
        </>
      ) : null}
      <CharacterProgress />
      <h2>{tr('progression.title')}</h2>
      <p>
        <small>{tr('progression.previewNote')}</small>
      </p>
      <Row
        title={tr('progression.level', { level: prog.level.level })}
        detail={
          prog.level.max
            ? tr('progression.maxLevel', { level: prog.level.level })
            : tr('progression.xp', { xp: prog.level.xp, next: prog.level.nextThreshold }) +
              ' · ' +
              tr('progression.nextLevel', {
                n: prog.level.toNext,
                level: prog.level.level + 1,
              })
        }
      />
      <div className="bar">
        <i style={{ width: barPct + '%' }} />
      </div>
      <p>
        <small>
          {tr('progression.events', {
            gather: prog.breakdown.gather ?? 0,
            craft: prog.breakdown.craft ?? 0,
            build: prog.breakdown.buildingTypes ?? 0,
            crop: prog.breakdown.crops ?? 0,
          })}
        </small>
      </p>
      <h2>{tr('progression.paths')}</h2>
      {prog.paths.map((path) => (
        <Row key={path.titleKey} title={tr(path.titleKey)} detail="" />
      ))}
      <h2>{tr('progression.firstSteps')}</h2>
      {firstSteps.map((step) => (
        <Row
          key={step.id}
          title={step.target.ref ?? ''}
          detail={step.progress + '/' + step.count}
        >
          {step.done ? <span className="badge">✓</span> : null}
        </Row>
      ))}
      <h2>{tr('progression.quests')}</h2>
      {prog.quests.map((quest) => {
        const stateLabel = tr(
          quest.status === 'complete'
            ? 'progression.questComplete'
            : quest.status === 'active'
              ? 'progression.questActive'
              : 'progression.questAvailable',
        )
        return (
          <Row
            key={quest.id}
            title={tr('progression.quest.' + quest.id + '.title')}
            detail={
              tr('progression.quest.' + quest.id + '.summary') +
              (quest.recovery
                ? ' · ' + tr('progression.recovery', { mode: quest.recovery })
                : '')
            }
          >
            <span className={quest.complete ? 'badge' : 'badge warn'}>{stateLabel}</span>
          </Row>
        )
      })}
      <h2>{tr('progression.season', { id: prog.seasonId })}</h2>
      <Row
        title={tr('progression.objectives', {
          done: prog.objectivesDone,
          required: prog.objectivesRequired,
        })}
        detail={prog.objectives
          .map((objective) => (objective.done ? '✓ ' : '○ ') + tr('progression.objective.' + objective.id))
          .join(' · ')}
      />
      <h2>{tr('progression.community')}</h2>
      {prog.projects.map((project) => (
        <div key={project.title}>
          <Row
            title={project.title}
            detail={
              project.summary +
              ' · ' +
              tr('progression.memorial', { count: project.memorialCount })
            }
          />
          {project.stages.map((stage) => (
            <Row
              key={stage.id}
              title={tr('progression.stage', { id: stage.id })}
              detail={stage.targets
                .map(
                  (target) =>
                    tr('progression.required', {
                      amount: target.amount,
                      asset: target.asset,
                    }) +
                    ' · ' +
                    tr('progression.remaining', {
                      amount: target.remaining,
                      asset: target.asset,
                    }),
                )
                .join(' · ')}
            >
              <button type="button" disabled>
                {tr('progression.contributeDisabled')}
              </button>
            </Row>
          ))}
        </div>
      ))}
      <h2>{tr('progression.unlocks')}</h2>
      {prog.unlocks.map((unlock) => (
        <Row
          key={unlock.kind + '-' + unlock.id + '-' + unlock.level}
          title={
            (unlock.unlocked ? '✓ ' : '○ ') +
            tr('progression.unlockLocked', {
              level: unlock.level,
              kind: unlock.kind,
              id: unlock.id,
            })
          }
          detail={unlock.unlocked ? tr('progression.unlockOpen', { level: unlock.level }) : ''}
        />
      ))}
    </>
  )
}
