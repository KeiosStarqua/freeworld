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

// A map canvas is usable only once it has painted more than its blank background.
async function mapPainted(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).evaluate((node) => {
    const canvas = node as HTMLCanvasElement
    const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
    if (!data) return false
    const colors = new Set<number>()
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue
      colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
      if (colors.size > 1) return true
    }
    return false
  })
}

async function startSolo(page: Page): Promise<void> {
  // The game auto-configures and enters the world directly; no blocking setup or name form.
  await expect(page.locator(selectors.hud)).toBeVisible()
  await expect(page.locator(selectors.startChooser)).toBeHidden()
}

test('vault capability fragment does not break app routing', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto('/#vault=k.D6FZD5WMn_Y71yRT-s82EJbJi9FAClBMDxnwJ3wSv5U')
  await expect(page.locator(selectors.hud)).toBeVisible({ timeout: 45_000 })
  await expect(page.getByText('Not Found')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('page loads without console errors', async ({ page }) => {
  const errors = collectErrors(page)
  await openApp(page)
  await expect(page.locator(selectors.hud)).toBeVisible()
  await expect(page.locator(selectors.gameCanvas)).toBeVisible()
  expect(errors).toEqual([])
})

test('auto-config enters the world directly with the WebGL canvas and HUD', async ({ page }) => {
  const errors = collectErrors(page)
  await openApp(page)
  await expect(page.locator(selectors.startChooser)).toBeHidden()
  await expect(page.locator(selectors.welcomeForm)).toBeHidden()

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
  await expect.poll(() => mapPainted(page, '#mini'), { timeout: 20_000 }).toBe(true)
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
  await expect.poll(() => mapPainted(page, selectors.mapCanvas), { timeout: 20_000 }).toBe(true)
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
  const room = page.locator(selectors.chatRoom)
  await expect(room).toBeVisible()
  await expect(room).toHaveAttribute(
    'href',
    'http://freenet.localhost/v1/contract/web/HY5wV8vCmrUbdsDSyyfoUA3P3eiGLi1Wwo2hVVETzQUF/#/room/FSEDETpEQw2URaJJzxdgDzDSv5CtVoTQcAixkMXW87yu',
  )
  await expect(room).toHaveAttribute('target', '_blank')
  await expect(room).toHaveAttribute('rel', /noopener/)
  await page.locator(selectors.chatToggle).click()
  await expect(page.locator(selectors.chatPanel)).toBeVisible()
  await expect(page.locator(selectors.chatTabWorld)).toHaveText(TEXT.chatWorldTab)
  await expect(page.locator(selectors.chatTabDevice)).toHaveText(TEXT.chatDeviceTab)
  await expect(page.locator(selectors.chatStatus)).toBeVisible()
  await page.locator(selectors.chatTabDevice).click()
  await expect(page.locator(selectors.chatTabDevice)).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator(selectors.chatLog)).toBeVisible()
})

test('setup sheet stays reachable from Profile and closes without leaving the game', async ({
  page,
}) => {
  await openApp(page)
  await startSolo(page)
  const toast = page.locator(selectors.toast)
  await expect(toast).not.toContainText(TEXT.soloNotice)
  await page.locator(selectors.profileButton).click()
  await page.locator(selectors.panelBody).getByRole('button', { name: 'Choose how to play' }).click()
  await expect(page.locator(selectors.startChooser)).toBeVisible()
  await expect(page.locator('[data-testid="start-close"]')).toBeVisible()
  await page.locator('[data-testid="start-close"]').click()
  await expect(page.locator(selectors.startChooser)).toBeHidden()
  await expect(page.locator(selectors.hud)).toBeVisible()
})

test('solo state stays in memory and never opens IndexedDB', async ({ page }) => {
  const errors = collectErrors(page)
  await openApp(page)
  await startSolo(page)

  const names = await page.evaluate(async () =>
    typeof indexedDB.databases === 'function'
      ? (await indexedDB.databases()).map((database) => database.name ?? '')
      : [],
  )
  expect(names.filter((name) => name.startsWith('freeworld'))).toEqual([])

  await page.locator(selectors.profileButton).click()
  await expect(page.locator(selectors.panelHeading)).toHaveText(TEXT.panelHeadings.profile)
  await page.locator(selectors.displayName).fill('Scout Tester')
  await page.locator(selectors.panelBody).getByRole('button', { name: 'Save name' }).click()
  await expect(page.locator(selectors.displayName)).toHaveValue('Scout Tester')
  expect(errors).toEqual([])
})

test('streamed graphics switch locally and reset without leaving solo', async ({ page }) => {
  const errors = collectErrors(page)
  await openApp(page)
  await startSolo(page)
  await page.locator(selectors.profileButton).click()
  const original = page.getByRole('radio', { name: /Original/ })
  const strata = page.getByRole('radio', { name: /Strata Surface/ })
  const day = page.getByRole('radio', { name: 'Day', exact: true })
  const dusk = page.getByRole('radio', { name: 'Dusk', exact: true })
  const detail = page.getByRole('combobox', { name: 'Detail' })
  await expect(original).toBeChecked()
  await page.getByText('Strata Surface', { exact: true }).click()
  await page.getByText('Dusk', { exact: true }).click()
  await detail.selectOption('foliage-low')
  await expect(strata).toBeChecked()
  await expect(dusk).toBeChecked()
  await expect(detail).toHaveValue('foliage-low')
  await page.getByRole('button', { name: 'Reset map graphics' }).click()
  await expect(original).toBeChecked()
  await expect(day).toBeChecked()
  await expect(detail).toHaveValue('auto')
  expect(errors).toEqual([])
})

test('experimental terraced test world enters solo and returns to the default world', async ({
  page,
}) => {
  const errors = collectErrors(page)
  await openApp(page)
  await startSolo(page)
  await page.locator(selectors.profileButton).click()
  await page.getByRole('button', { name: /Enter terraced test world/ }).click()
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (globalThis as { __fwRuntime?: { store?: { getState?: () => { worldInfo?: { terrainProfile?: string }; session?: { shared?: boolean } } } } }).__fwRuntime?.store?.getState?.().worldInfo?.terrainProfile,
      ),
    )
    .toBe('strata-terrace-1')
  expect(
    await page.evaluate(
      () =>
        (globalThis as { __fwRuntime?: { store?: { getState?: () => { session?: { shared?: boolean } } } } }).__fwRuntime?.store?.getState?.().session?.shared,
    ),
  ).toBe(false)
  await page.locator(selectors.profileButton).click()
  await page.getByRole('button', { name: /Leave terraced test world/ }).click()
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (globalThis as { __fwRuntime?: { store?: { getState?: () => { worldInfo?: { terrainProfile?: string } } } } }).__fwRuntime?.store?.getState?.().worldInfo?.terrainProfile,
      ),
    )
    .toBeUndefined()
  expect(errors).toEqual([])
})
