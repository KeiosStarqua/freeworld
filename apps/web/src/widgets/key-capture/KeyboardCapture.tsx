import { useEffect } from 'react'
import { useRuntime } from '../../app/runtime.tsx'

// Global keyboard wiring (legacy window keydown listener): forwards to runtime.commands
// .handleKeyDown for chat shortcuts, key rebinding, menus, interact and renderer movement.
export function KeyboardCapture() {
  const runtime = useRuntime()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const editable = Boolean(
        target && typeof target.matches === 'function' && target.matches('input,select,textarea'),
      )
      const onCanvas = target === document.body || target?.id === 'game'
      const result = runtime.commands.handleKeyDown({
        key: event.key,
        code: event.code,
        repeat: event.repeat,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        defaultPrevented: event.defaultPrevented,
        editable,
        onCanvas,
      })
      if (result.preventDefault) event.preventDefault()
      if (result.focusChat) {
        const input = document.querySelector<HTMLInputElement>('#chatInput')
        if (input && !input.disabled) input.focus()
        else document.querySelector<HTMLButtonElement>('#chatToggle')?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [runtime])

  return null
}
