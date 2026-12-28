// One-time startup hook, run before React renders. The game runtime (packages/game-runtime)
// is framework-agnostic and will be created here, never inside a component.
export function bootstrap(): void {
  document.documentElement.dataset.shell = 'vite'
}
