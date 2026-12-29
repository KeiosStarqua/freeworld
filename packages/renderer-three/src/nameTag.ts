// Camera-facing player nameplate above a traveler's head.
import * as T from 'three'

const FONT = '600 32px system-ui, sans-serif'
const HEIGHT = 64
const PAD = 10
const WORLD_HEIGHT = 0.24
export const NAMEPLATE_Y = 1.22

export interface NameTag extends T.Sprite {
  userData: {
    label: string
    setLabel: (label: string) => void
    [key: string]: unknown
  }
}

/** Bounded label shared by the world map and overhead nameplates. */
export function playerLabel(key: string, name?: string): string {
  return (name || `Scout ${key.slice(0, 5)}`).slice(0, 18)
}

function paint(canvas: HTMLCanvasElement, text: string): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.font = FONT
  const width = Math.max(1, Math.ceil(ctx.measureText(text).width)) + PAD * 2
  if (canvas.width !== width || canvas.height !== HEIGHT) {
    canvas.width = width
    canvas.height = HEIGHT
  }
  ctx.clearRect(0, 0, width, HEIGHT)
  ctx.font = FONT
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 7
  ctx.strokeStyle = 'rgba(23,55,60,.92)'
  ctx.strokeText(text, width / 2, HEIGHT / 2)
  ctx.fillStyle = '#eaffff'
  ctx.fillText(text, width / 2, HEIGHT / 2)
}

export function nameTag(label = ''): NameTag {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = HEIGHT
  const texture = new T.CanvasTexture(canvas)
  texture.minFilter = T.LinearFilter
  texture.magFilter = T.LinearFilter
  texture.generateMipmaps = false
  const material = new T.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  })
  const sprite = new T.Sprite(material) as NameTag
  sprite.renderOrder = 20
  sprite.position.y = NAMEPLATE_Y
  let current: string | null = null
  sprite.userData.label = ''
  sprite.userData.setLabel = (next: string) => {
    if (next === current) return
    current = next
    sprite.userData.label = next
    paint(canvas, next)
    texture.needsUpdate = true
    sprite.scale.set((canvas.width / HEIGHT) * WORLD_HEIGHT, WORLD_HEIGHT, 1)
  }
  sprite.userData.setLabel(label)
  return sprite
}
