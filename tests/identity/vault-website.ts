// Website E2E for the Freenet identity vault: creates the vault on first visit,
// persists the traveler name across reload, and reopens the same identity from a
// bare URL (node vault-token delegate) in a new page and a fresh browser context.
// Driven by scripts/freenet/test-vault-website.sh with the published website URL.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const url = process.argv[2] || process.env.WEBSITE
if (!url) throw Error('Pass the published Freenet website URL')
const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
})

async function open(page) {
  await page.goto(url)
  const frame = page.frameLocator('#app')
  await frame
    .locator('[data-testid=hud], [data-testid=welcome-form], [data-testid=start-chooser]')
    .first()
    .waitFor({ timeout: 60000 })
  return frame
}

async function connected(frame) {
  await frame
    .locator('[data-testid=mode]')
    .filter({ hasText: 'Freenet' })
    .waitFor({ timeout: 60000 })
}

async function assertSavedIdentity(frame, page, label) {
  await connected(frame)
  await page.waitForTimeout(6000)
  const welcome = await frame
    .locator('[data-testid=welcome-form]')
    .isVisible()
    .catch(() => false)
  assert.equal(welcome, false, label + ': saved identity should not ask for a name again')
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const f = await open(page)
  const welcome = f.locator('[data-testid=welcome-form]')
  await welcome.waitFor({ timeout: 60000 })
  await connected(f)
  await f.locator('[data-testid=welcome-name]').fill('Keios')
  await f.locator('[data-testid=welcome-submit]').click()
  await welcome.waitFor({ state: 'hidden', timeout: 30000 })
  await page.waitForFunction(() => /^#vault=k\.[A-Za-z0-9_-]{43}$/.test(location.hash), null, {
    timeout: 30000,
  })
  const hash = await page.evaluate(() => location.hash)
  await f
    .locator('[data-testid=network-status]')
    .filter({ hasText: 'confirmed' })
    .waitFor({ timeout: 60000 })
  console.log('OK: first visit creates the encrypted vault and announces #vault=k.<token>')

  await page.reload()
  const f2 = await open(page)
  await f2.locator('[data-testid=hud]').waitFor({ timeout: 60000 })
  await assertSavedIdentity(f2, page, 'reload')
  assert.equal(await page.evaluate(() => location.hash), hash)
  console.log('OK: identity and traveler name survive reload')

  const page2 = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const f3 = await open(page2)
  await page2.waitForFunction(() => /^#vault=k\.[A-Za-z0-9_-]{43}$/.test(location.hash), null, {
    timeout: 30000,
  })
  await f3.locator('[data-testid=hud]').waitFor({ timeout: 60000 })
  await assertSavedIdentity(f3, page2, 'bare URL')
  assert.equal(await page2.evaluate(() => location.hash), hash)
  console.log('OK: bare URL reopens the same identity through the node vault delegate')

  const pageHash = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await pageHash.goto(url + hash)
  const fHash = pageHash.frameLocator('#app')
  await fHash.locator('[data-testid=hud]').waitFor({ timeout: 60000 })
  await assertSavedIdentity(fHash, pageHash, 'hash URL')
  console.log('OK: direct #vault URL opens the game instead of NotFound')

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page3 = await context.newPage()
  const f4 = await open(page3)
  await page3.waitForFunction(() => /^#vault=k\.[A-Za-z0-9_-]{43}$/.test(location.hash), null, {
    timeout: 30000,
  })
  await f4.locator('[data-testid=hud]').waitFor({ timeout: 60000 })
  await assertSavedIdentity(f4, page3, 'fresh context')
  console.log('OK: fresh browser context reopens the same identity on the same node')
  await context.close()
} finally {
  await browser.close()
}
