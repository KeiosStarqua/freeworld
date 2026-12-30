import type { GameRuntime } from '@freeworld/game-runtime'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useRuntime } from '../../app/runtime.tsx'

// Shape labels mirror the order of `styles` in @freeworld/renderer-three (UI labels only;
// features must not import the renderer package).
export const SHAPE_STYLES = [
  'Jade spire',
  'Sun idol',
  'Blue arch',
  'Rose tree',
  'Fire bowl',
  'Amber cairn',
] as const

// Mirror the legacy delegated-click error handler: thrown validation/reach errors become notices.
export function runCommand(runtime: GameRuntime, fn: () => unknown): void {
  try {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  } catch (error) {
    runtime.notice(runtime.errText(error))
  }
}

// Controlled field backed by the runtime's legacy `form:<id>` draft store.
export function useDraftField(id: string, fallback: string): [string, (value: string) => void] {
  const runtime = useRuntime()
  const [value, setValue] = useState(() => {
    const key = `form:${id}`
    const snapshot = runtime.draftSnapshot()
    return key in snapshot ? snapshot[key] : fallback
  })
  const update = (next: string) => {
    setValue(next)
    runtime.commands.setDraft(`form:${id}`, next)
  }
  return [value, update]
}

// Same validation as the legacy number helper (empty/out-of-range/non-integer -> NUMBER_RANGE).
export function readCount(raw: string, min: number, max: number): number {
  const text = raw.trim()
  const value = Number(text)
  if (!text || !Number.isInteger(value) || value < min || value > max) {
    throw Object.assign(new Error('Check the number range'), { code: 'NUMBER_RANGE' })
  }
  return value
}

export function Row({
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

export function Field({
  id,
  label,
  value,
  onChange,
  placeholder,
  maxLength,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  maxLength?: number
}) {
  return (
    <label htmlFor={id}>
      {label}
      <input
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

export function NumberField({
  id,
  label,
  value,
  onChange,
  min,
  max,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  min: number
  max: number
}) {
  return (
    <label htmlFor={id}>
      {label}
      <input
        id={id}
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

export function SelectField({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  options: readonly (readonly [string, string])[]
}) {
  return (
    <label htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([optionValue, text]) => (
          <option key={optionValue} value={optionValue}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}
