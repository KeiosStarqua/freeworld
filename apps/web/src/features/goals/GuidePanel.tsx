import { CaretRight, Check, Circle } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { selectMe, selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import { QuestBoard } from '../character/index.ts'

interface GoalStep {
  code: string
  done: boolean
  active: boolean
}

interface GoalView {
  step: string
  steps?: GoalStep[]
  alternative?: {
    kind?: string
    resource?: string
    tile?: { x: number; z: number }
    distance?: number
  }
}

function StepIcon({ done, active }: { done: boolean; active: boolean }) {
  if (done) return <Check size={14} weight="bold" aria-hidden="true" />
  if (active) return <CaretRight size={14} weight="bold" aria-hidden="true" />
  return <Circle size={14} weight="bold" aria-hidden="true" />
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

// Guide panel (legacy "Guide" tab): starter goal card, next goals, travel and saves help.
export function GuidePanel() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const me = selectMe(state)
  const goal = state.goal as GoalView | null
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const doneCount = goal?.steps?.filter((step) => step.done).length ?? 0
  const totalCount = goal?.steps?.length ?? 3
  const woodTried =
    Number((goal as (GoalView & { stats?: { woodGathered?: number } }) | null)?.stats?.woodGathered ?? 0) >
      0 || (me.bag?.wood ?? 0) > 0
  const jump = (key: string) => (
    <button type="button" className="alt" onClick={() => runtime.commands.openPanel(key)}>
      {key}
    </button>
  )
  return (
    <>
      <h2>{tr('goals.title')}</h2>
      {goal ? (
        <>
          <p className="goal-progress">{tr('goals.progress', { done: doneCount, total: totalCount })}</p>
          <div className="goal-step-list">
            {goal.steps?.map((step) => {
              const label =
                step.code === 'gather_wood'
                  ? tr('goals.stepGatherWood')
                  : step.code === 'craft_planks'
                    ? tr('goals.stepCraftPlanks')
                    : tr('goals.stepBuildHut')
              const detail =
                step.code === 'gather_wood'
                  ? tr('goals.stepNeedsWood', { have: me.bag?.wood || 0, need: 2 })
                  : step.code === 'craft_planks'
                    ? tr('goals.stepNeedsPlanks', { have: me.bag?.plank || 0, need: 2 })
                    : tr('goals.stepNeedsStone', { have: me.bag?.stone || 0, need: 2 })
              const panel = step.code === 'craft_planks' ? 'Craft' : step.code === 'build_hut' ? 'Build' : null
              const cta =
                panel === 'Craft'
                  ? tr('goals.openCraft')
                  : panel === 'Build'
                    ? tr('goals.openBuild')
                    : ''
              return (
                <div
                  key={step.code}
                  className={`goal-step${step.done ? ' is-done' : ''}${step.active ? ' is-active' : ''}`}
                >
                  <span className="goal-step-icon" aria-hidden="true">
                    <StepIcon done={step.done} active={step.active} />
                  </span>
                  <div className="goal-step-copy">
                    <b>{label}</b>
                    <small>{detail}</small>
                  </div>
                  {step.active && panel ? (
                    <button
                      type="button"
                      className="goal-step-cta"
                      onClick={() => runtime.commands.openPanel(panel)}
                    >
                      {cta}
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>
          {woodTried && goal.alternative?.kind === 'renewable_starter' ? (
            <p>
              <small>
                {tr('goals.alternativeRenewable')} ({tr('goals.renewableShort')})
              </small>
            </p>
          ) : woodTried && goal.alternative?.kind === 'nearest_resource' ? (
            <p>
              <small>
                {tr('goals.alternativeNearest', {
                  resource: goal.alternative.resource,
                  x: goal.alternative.tile?.x ?? 0,
                  z: goal.alternative.tile?.z ?? 0,
                  distance: goal.alternative.distance,
                })}
              </small>
            </p>
          ) : null}
          {goal.step === 'complete' ? (
            <>
              <h2>{tr('goals.nextTitle')}</h2>
              {selectors.NEXT_GOALS.map((next) => {
                const active = state.goalState.nextGoal === next.code
                return (
                  <Row
                    key={next.code}
                    title={
                      <>
                        {active ? <Check size={14} weight="bold" aria-hidden="true" /> : null}{' '}
                        {tr(next.titleKey)}
                      </>
                    }
                    detail={tr(next.hintKey)}
                  >
                    <button
                      type="button"
                      className={active ? 'alt' : undefined}
                      onClick={() => runtime.commands.chooseGoal(next.code)}
                    >
                      {active ? tr('goals.active') : tr('goals.choose')}
                    </button>
                  </Row>
                )
              })}
            </>
          ) : null}
          <div className="buttons">
            <button
              type="button"
              className="alt"
              onClick={() => runtime.commands.toggleTaskDismissed()}
            >
              {state.taskDismissed ? tr('goals.show') : tr('goals.dismiss')}
            </button>
          </div>
        </>
      ) : null}
      <QuestBoard />
      <h2>Travel</h2>
      <p>
        WASD to walk, Shift to run, Space to jump. Tap a tile to select it or walk closer. Drag to
        orbit, scroll to zoom. Press E to interact. Use 1–8 for menus and Esc to close.
      </p>
      <div className="buttons">
        <button type="button" onClick={() => runtime.commands.zoom(-1)}>
          Zoom in
        </button>
        <button type="button" onClick={() => runtime.commands.zoom(1)}>
          Zoom out
        </button>
        <button type="button" onClick={() => runtime.commands.hideTip()}>
          Hide tip
        </button>
      </div>
      <h2>Start a community</h2>
      <p>
        Find wild flax for cloth and seeds. Plant a farm, or build a hall and name a nation. Harvest
        violet crystals for portals. Leave notes on tiles for future travelers.
      </p>
      <h2>Movement and action cost</h2>
      <p>
        <small>
          {tr('economy.movementValue')} · {tr('economy.actionCost')}
        </small>
      </p>
      <div className="buttons">
        {jump('Village')}
        {jump('Workshop')}
        {jump('Worlds')}
      </div>
      <h2>Saves</h2>
      <p>
        Save a private traveler file from Traveler before leaving. When storage is available, the
        browser remembers your identity. Public map exports exclude private keys.
      </p>
      <p>
        <small>{tr('traveler.notice')}</small>
      </p>
    </>
  )
}
