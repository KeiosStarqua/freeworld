// Two-browser shared-world E2E on an isolated local Freenet node.
// Driven by scripts/freenet/test-gameplay-browser.sh (FW_URL_A/FW_URL_B/FW_PORT).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from '@playwright/test'
import {
  PRESENCE_PARAMS_MAGIC,
  WorldStorageNode,
  defaultWorld,
  encodePresenceParams,
  toHex,
} from '../../packages/world-storage/src/index.ts'

const urlA = process.env.FW_URL_A || process.argv[2]
const urlB = process.env.FW_URL_B || process.argv[3]
const port = process.env.FW_PORT
assert.ok(urlA && urlB && port, 'FW_URL_A, FW_URL_B and FW_PORT are required')

const presenceWasm = new Uint8Array(fs.readFileSync('artifacts/wasm/world-presence.wasm'))
const decoder = new TextDecoder()
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function until<T>(fn: () => Promise<T | null | undefined | false>, label: string, timeoutMs = 60000) {
  const started = Date.now()
  let lastError: unknown = null
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await fn()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await sleep(500)
  }
  throw Error('timed out: ' + label + (lastError ? ': ' + String(lastError) : ''))
}

const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
})

async function openPlayer(url: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await page.goto(url)
  const frame = page.frameLocator('#app')
  await frame.locator('[data-testid=hud]').waitFor({ timeout: 90000 })
  await frame
    .locator('[data-testid=mode]')
    .filter({ hasText: 'Freenet' })
    .waitFor({ timeout: 90000 })
  return { context, page, frame }
}

function timeout(ms: number): Promise<never> {
  return new Promise((_, reject) => setTimeout(() => reject(Error('timed out after ' + ms + 'ms')), ms))
}

try {
  const a = await openPlayer(urlA!)
  const b = await openPlayer(urlB!)
  await sleep(9000)

  // Both browsers publish a real per-region presence contract sample under the
  // shared epoch-3 world (region 0,0 / realm haven around the spawn tile).
  const world = defaultWorld()
  const worldPrefix = toHex(world.worldId).slice(0, 16)
  const params = encodePresenceParams({
    worldIdPrefix16: worldPrefix,
    epoch: world.epoch,
    realm: 'haven',
    rx: 0,
    rz: 0,
  })
  assert.deepEqual(Array.from(params.slice(0, 5)), Array.from(PRESENCE_PARAMS_MAGIC))
  const node = new WorldStorageNode({
    url: `ws://127.0.0.1:${port}/v1/contract/command`,
    timeoutMs: 15000,
    persistent: true,
  })
  try {
    const state = await until(async () => {
      const bytes = await node.get(presenceWasm, params)
      if (!bytes || !bytes.length) return null
      const parsed = JSON.parse(decoder.decode(bytes)) as {
        events?: Array<{ m: string; s: string }>
      }
      const events = Array.isArray(parsed.events) ? parsed.events : []
      const authors = new Set(
        events
          .map((event) => {
            try {
              return JSON.parse(event.m)[1] as string
            } catch {
              return ''
            }
          })
          .filter(Boolean),
      )
      return authors.size >= 2 ? { bytes, authors, events } : null
    }, 'presence contract has both authors', 60000)
    console.log(`OK: presence contract holds ${state.authors.size} authors (${state.events.length} events)`)
  } finally {
    await node.close?.()
  }

  // Each browser sees the other traveler via presence.
  await a.frame.locator('[data-testid=menu-map]').click()
  await b.frame.locator('[data-testid=menu-map]').click()
  let presenceVerified = false
  await until(async () => {
    const textA = await a.frame.locator('[data-testid=side-panel-body]').innerText()
    if (!/Travelers here/i.test(textA) || !/Walk/.test(textA)) return null
    if (!presenceVerified) {
      for (const frame of a.page.frames()) {
        const info = await frame
          .evaluate(() => {
            const rt = (globalThis as any).__fwRuntime
            if (!rt) return null
            const s = rt.session
            const st = rt.store?.getState?.()
            const visitors = st?.view?.visitors || {}
            const others = Object.keys(visitors).filter((pk) => pk !== s?.pk)
            return {
              others,
              regional: s?.regionalPresence
                ? {
                    published: s.regionalPresence.stats?.published ?? 0,
                    accepted: s.regionalPresence.stats?.accepted ?? 0,
                    active: [...(s.regionalPresence.activeSubs?.keys?.() || [])],
                    transportStats: s.regionalPresence.transport?.stats ?? null,
                  }
                : null,
            }
          })
          .catch(() => null)
        if (info) {
          assert.ok(info.others.length >= 1, 'presence book has the other traveler')
          assert.ok(info.regional, 'regional presence manager active')
          assert.ok((info.regional?.published ?? 0) > 0, 'presence published through region contract')
          assert.ok((info.regional?.transportStats?.published ?? 0) > 0, 'real presence contract transport used')
          assert.ok((info.regional?.active?.length ?? 0) >= 1, 'region subscription active')
          presenceVerified = true
          break
        }
      }
    }
    return presenceVerified ? true : null
  }, 'player A map traveler row', 30000)
  await until(async () => {
    const rows = await b.frame.locator('[data-testid=side-panel-body] [data-peer]').count()
    return rows >= 1 ? true : null
  }, 'player B sees another traveler', 60000)
  console.log('OK: both browsers see the other traveler in the Map panel')

  // Shared game action converges: A renames, B sees the name on the other traveler row.
  await a.frame.locator('[data-testid=side-panel-close]').click()
  await a.frame.locator('[data-testid=profile-button]').click()
  await a.frame.locator('[data-testid=display-name]').fill('Alice')
  await a.frame.locator('[data-testid=side-panel-body]').getByRole('button', { name: 'Save name' }).click()
  await until(async () => {
    const text = await b.frame.locator('[data-testid=side-panel-body]').innerText()
    return /Alice/.test(text) ? true : null
  }, 'player B sees Alice name from shared game log', 60000)
  console.log('OK: shared game action (Name) converges across browsers')

  await a.context.close()
  await b.context.close()
} finally {
  await browser.close()
}
void timeout
