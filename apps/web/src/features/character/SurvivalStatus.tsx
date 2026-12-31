import { Bed, ForkKnife, Heart, Heartbeat, Lightning, Warning } from '@phosphor-icons/react'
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
        <p role="alert" className="fw-badge fw-badge-warn ml-0">
          <Warning size={14} weight="bold" aria-hidden="true" /> {tr('survival.downed')}
        </p>
      ) : null}
      {survival.stats.map((stat) => {
        const Icon = STAT_ICON[stat.id]
        const label = tr(stat.labelKey)
        const valueText = `${label} ${stat.value}/${stat.max}`
        return (
          <div className="fw-row" key={stat.id}>
            <div>
              <b>
                <Icon size={14} weight="bold" aria-hidden="true" /> {label} {stat.value}/{stat.max}
                {stat.low ? (
                  <span className="fw-badge fw-badge-warn"> {tr('survival.low')}</span>
                ) : null}
              </b>
              <div
                className="fw-bar"
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={stat.max}
                aria-valuenow={stat.value}
                aria-valuetext={valueText}
              >
                <i
                  className={
                    stat.low
                      ? 'bg-danger'
                      : stat.id === 'hp'
                        ? 'bg-moss'
                        : stat.id === 'stamina'
                          ? 'bg-[#3a7890]'
                          : 'bg-[#b9822c]'
                  }
                  style={{ width: `${stat.pct}%` }}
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
              <span
                className={warning.severity === 'danger' ? 'fw-badge fw-badge-warn' : 'fw-badge'}
              >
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
      <div className="fw-buttons">
        {survival.downed ? (
          <button
            type="button"
            onClick={() => run(() => runtime.commands.respawn())}
            aria-describedby="survival-respawn-hint"
          >
            <Heartbeat size={14} aria-hidden="true" /> {tr('survival.respawn')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => run(() => runtime.commands.rest())}
            aria-describedby="survival-rest-hint"
          >
            <Bed size={14} aria-hidden="true" /> {tr('survival.rest')}
          </button>
        )}
      </div>
      {survival.downed ? (
        <p id="survival-respawn-hint">
          <small>{tr('survival.respawnHint')}</small>
        </p>
      ) : (
        <p id="survival-rest-hint">
          <small>{tr('survival.restHint')}</small>
        </p>
      )}
    </section>
  )
}
