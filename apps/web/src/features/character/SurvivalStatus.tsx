import { Bed, ForkKnife, Heart, Lightning, Warning } from '@phosphor-icons/react'
import { selectors } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

const STAT_ICON = { hp: Heart, hunger: ForkKnife, stamina: Lightning } as const

// Survival HUD (health/hunger/stamina bars, low warnings, rest action).
// Bars carry numeric text + ARIA values so color is never the only signal.
export function SurvivalStatus() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const survival = selectors.selectSurvival(state)
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  if (!survival.present) return null
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  return (
    <section aria-label={tr('survival.title')} data-testid="survival-status">
      <h2>{tr('survival.title')}</h2>
      {survival.downed ? (
        <p role="alert" className="badge warn" style={{ marginLeft: 0 }}>
          <Warning size={14} weight="bold" aria-hidden="true" /> {tr('survival.downed')}
        </p>
      ) : null}
      {survival.stats.map((stat) => {
        const Icon = STAT_ICON[stat.id]
        const label = tr(stat.labelKey)
        const valueText = `${label} ${stat.value}/${stat.max}`
        return (
          <div className="row" key={stat.id}>
            <div>
              <b>
                <Icon size={14} weight="bold" aria-hidden="true" /> {label} {stat.value}/{stat.max}
                {stat.low ? (
                  <span className="badge warn"> {tr('survival.low')}</span>
                ) : null}
              </b>
              <div
                className="bar"
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={stat.max}
                aria-valuenow={stat.value}
                aria-valuetext={valueText}
              >
                <i
                  style={{
                    width: `${stat.pct}%`,
                    background: stat.low ? '#e0613f' : stat.id === 'hp' ? '#2f725b' : stat.id === 'stamina' ? '#3a7890' : '#b9822c',
                  }}
                />
              </div>
            </div>
          </div>
        )
      })}
      {survival.warnings.length ? (
        <div role="status" aria-live="polite">
          {survival.warnings.map((warning) => (
            <p key={warning.code}>
              <span className={warning.severity === 'danger' ? 'badge warn' : 'badge'}>
                <Warning size={12} weight="bold" aria-hidden="true" /> {tr(warning.key)}
              </span>
            </p>
          ))}
        </div>
      ) : null}
      {survival.spawnAnchor ? (
        <p>
          <small>
            {tr('survival.spawn', {
              realm: survival.spawnAnchor.realm,
              x: survival.spawnAnchor.x,
              z: survival.spawnAnchor.z,
            })}
          </small>
        </p>
      ) : null}
      <div className="buttons">
        <button
          type="button"
          onClick={() => run(() => runtime.commands.rest())}
          aria-describedby="survival-rest-hint"
        >
          <Bed size={14} aria-hidden="true" /> {tr('survival.rest')}
        </button>
      </div>
      <p id="survival-rest-hint">
        <small>{tr('survival.restHint')}</small>
      </p>
    </section>
  )
}
