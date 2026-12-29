import { expect, type Page, test } from '@playwright/test'
import { selectors, TEXT } from './selectors.ts'

// Browser e2e baseline against the legacy ES-module build in artifacts/web/. It captures the
// behaviours the React/TS rewrite must keep. Identical specs must pass on the React build.

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // The static dev server has no favicon; ignore its browser-generated 404.
    if (message.location().url.endsWith('/favicon.ico')) return
    errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  return errors
}

async function openApp(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.locator(selectors.boot)).toBeHidden({ timeout: 45_000 })
}

async function startSolo(page: Page, { skipWelcome = true } = {}): Promise<void> {
  await expect(page.locator(selectors.startChooser)).toBeVisible()
  await page.locator(selectors.startSolo).click()
  await expect(page.locator(selectors.startChooser)).toBeHidden()
  if (skipWelcome && (await page.locator(selectors.welcomeForm).isVisible())) {
    await page.locator(selectors.welcomeSkip).click()
    await expect(page.locator(selectors.welcomeForm)).toBeHidden()
  }
  await expect(page.locator(selectors.hud)).toBeVisible()
}

interface DbSnapshot {
  name: string | null
  names: string[]
  packets: number
  heads: number
  identity: string | null
}

async function readDb(page: Page): Promise<DbSnapshot> {
  return page.evaluate(async () => {
    const names = (await indexedDB.databases())
      .map((database) => database.name)
      .filter((name): name is string => typeof name === 'string')
    const name = names.find((entry) => entry.startsWith('freeworld-v2-')) ?? null
    if (!name) return { name: null, names, packets: 0, heads: 0, identity: null }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const readAll = <T>(store: string) =>
        new Promise<T[]>((resolve, reject) => {
          const request = db.transaction(store, 'readonly').objectStore(store).getAll()
          request.onsuccess = () => resolve(request.result as T[])
          request.onerror = () => reject(request.error)
        })
      const packets = await readAll<unknown>('packets')
      const heads = await readAll<unknown>('heads')
      const meta = await readAll<{ id?: string; identity?: { pk?: string } }>('meta')
      const identity = meta.find((entry) => entry.id === 'identity')?.identity?.pk ?? null
      return { name, names, packets: packets.length, heads: heads.length, identity }
    } finally {
      db.close()
    }
  })
}

test('vault capability fragment does not break app routing', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto('/#vault=k.D6FZD5WMn_Y71yRT-s82EJbJi9FAClBMDxnwJ3wSv5U')
  await expect(page.locator(selectors.startChooser)).toBeVisible({ timeout: 45_000 })
  await expect(page.getByText('Not Found')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('page loads without console errors', async ({ page }) => {
  const errors = collectErrors(page)
  await openApp(page)
  await expect(page.locator(selectors.startChooser)).toBeVisible()
  await expect(page.locator(selectors.gameCanvas)).toBeVisible()
  expect(errors).toEqual([])
})

test('solo shows the start chooser and starting solo mounts the WebGL canvas and HUD', async ({
  page,
}) => {
  const errors = collectErrors(page)
  await openApp(page)
  await expect(page.locator(selectors.startChooser)).toBeVisible()
  await expect(page.locator(selectors.startSolo)).toBeVisible()

  await startSolo(page)

  const canvas = page.locator(selectors.gameCanvas)
  await expect(canvas).toBeVisible()
  const gl = await canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement
    return Boolean(element.getContext('webgl2') || element.getContext('webgl'))
  })
  expect(gl).toBe(true)
  await expect(page.locator(selectors.hud)).toBeVisible()
  await expect(page.locator(selectors.menuBar)).toBeVisible()
  expect(errors).toEqual([])
})

test('keyboard movement keeps rendering and updates the HUD coordinates', async ({ page }) => {
  const errors = collectErrors(page)
  await openApp(page)
  await startSolo(page)
  await page.locator(selectors.gameCanvas).click({ position: { x: 24, y: 24 } })

  const before = await page.locator(selectors.coords).textContent()
  await page.keyboard.down('KeyW')
  try {
    await expect
      .poll(async () => page.locator(selectors.coords).textContent(), { timeout: 20_000 })
      .not.toBe(before)
  } finally {
    await page.keyboard.up('KeyW')
  }
  await expect(page.locator(selectors.gameCanvas)).toBeVisible()
  expect(errors).toEqual([])
})

test('opens the pack/inventory panel', async ({ page }) => {
  await openApp(page)
  await startSolo(page)
  await page.locator(selectors.menuPack).click()
  await expect(page.locator(selectors.panel)).toBeVisible()
  await expect(page.locator(selectors.panelHeading)).toHaveText(TEXT.panelHeadings.pack)
  await expect(page.locator(selectors.panelBody)).toContainText(TEXT.inventoryHeading)
})

test('opens the Map panel', async ({ page }) => {
  await openApp(page)
  await startSolo(page)
  await page.locator(selectors.menuMap).click()
  await expect(page.locator(selectors.panel)).toBeVisible()
  await expect(page.locator(selectors.panelHeading)).toHaveText(TEXT.panelHeadings.map)
  await expect(page.locator(selectors.mapCanvas)).toBeVisible()
  await expect(page.locator(selectors.panelBody)).toContainText('Travelers here')
})

test('opens Profile and the traveler export control', async ({ page }) => {
  await openApp(page)
  await startSolo(page)
  await page.locator(selectors.profileButton).click()
  await expect(page.locator(selectors.panel)).toBeVisible()
  await expect(page.locator(selectors.panelHeading)).toHaveText(TEXT.panelHeadings.profile)
  await expect(page.locator(selectors.panelBody)).toContainText('Settings')

  await page.locator(selectors.panelBody).getByRole('button', { name: TEXT.travelerLink }).click()
  await expect(page.locator(selectors.panelHeading)).toHaveText(TEXT.panelHeadings.traveler)
  await expect(page.locator(selectors.travelerSave)).toBeVisible()
  await expect(page.locator(selectors.travelerPassphrase)).toBeVisible()
  await expect(page.locator(selectors.panelBody)).toContainText('Private traveler file')
})

test('chat shows the This device tab in solo', async ({ page }) => {
  await openApp(page)
  await startSolo(page)
  await page.locator(selectors.chatToggle).click()
  await expect(page.locator(selectors.chatPanel)).toBeVisible()
  await expect(page.locator(selectors.chatTabWorld)).toHaveText(TEXT.chatWorldTab)
  await expect(page.locator(selectors.chatTabDevice)).toHaveText(TEXT.chatDeviceTab)
  await expect(page.locator(selectors.chatStatus)).toBeVisible()
  await page.locator(selectors.chatTabDevice).click()
  await expect(page.locator(selectors.chatTabDevice)).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator(selectors.chatLog)).toBeVisible()
})

test('solo local-node notice is visible and click-dismissable', async ({ page }) => {
  await openApp(page)
  await startSolo(page)
  const toast = page.locator(selectors.toast)
  await expect(toast).toBeVisible()
  await expect(toast).toContainText(TEXT.soloNotice)
  await expect(toast).toContainText('bash scripts/freenet/play-freenet.sh')
  await toast.click()
  await expect(toast).toHaveText('')
})

test('saved state persists across reload in IndexedDB', async ({ page }) => {
  const errors = collectErrors(page)
  await openApp(page)
  await startSolo(page, { skipWelcome: false })
  await expect(page.locator(selectors.welcomeForm)).toBeVisible()
  await page.locator(selectors.welcomeName).fill('Scout Tester')
  await page.locator(selectors.welcomeSubmit).click()
  await expect(page.locator(selectors.welcomeForm)).toBeHidden()

  let before: DbSnapshot = { name: null, names: [], packets: 0, heads: 0, identity: null }
  await expect
    .poll(async () => {
      before = await readDb(page)
      return before.packets
    })
    .toBeGreaterThan(0)
  expect(before.name).toMatch(/^freeworld-v2-.+-solo$/)
  const identity = before.identity
  expect(identity).toMatch(/^[0-9a-f]+$/)
  if (!identity) throw Error('identity missing from IndexedDB')

  await page.reload()
  await expect(page.locator(selectors.boot)).toBeHidden({ timeout: 45_000 })
  await expect(page.locator(selectors.welcomeForm)).toBeHidden()
  await startSolo(page)

  await page.locator(selectors.profileButton).click()
  await expect(page.locator(selectors.panelHeading)).toHaveText(TEXT.panelHeadings.profile)
  await expect(page.locator(selectors.displayName)).toHaveValue('Scout Tester')
  await expect(page.locator(selectors.panelBody)).toContainText(identity.slice(0, 12))

  const after = await readDb(page)
  expect(after.name).toBe(before.name)
  expect(after.identity).toBe(before.identity)
  expect(after.packets).toBeGreaterThanOrEqual(before.packets)
  expect(errors).toEqual([])
})
