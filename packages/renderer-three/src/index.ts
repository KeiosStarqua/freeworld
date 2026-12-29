import { createScene } from './scene.ts'
import type { WorldRenderer, WorldRendererOptions } from './types.ts'
export { createScene }
export * from './types.ts'
export * from './art.ts'

/**
 * Typed factory for the imperative Three.js renderer. Wraps `createScene`
 * unchanged; `dispose()` releases its resources and removes the canvas it created.
 */
export function createWorldRenderer(options: WorldRendererOptions): WorldRenderer {
  const { container, runtime, onChange } = options
  const owned = !options.canvas
  let canvas = options.canvas
  if (!canvas) {
    if (!container) throw new TypeError('createWorldRenderer needs a canvas or a container')
    canvas = container.ownerDocument.createElement('canvas')
    container.append(canvas)
  }
  const handle = createScene(canvas, runtime.engine, onChange ?? (() => {}))
  if (!owned) return handle
  const dispose = handle.dispose
  const created = canvas
  return {
    ...handle,
    dispose() {
      dispose()
      created.remove()
    },
  }
}

export * from './streamWorld.ts'
