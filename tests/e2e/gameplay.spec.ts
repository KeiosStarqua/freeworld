import { expect, type Page, test } from '@playwright/test'
import { selectors } from './selectors.ts'

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (message.location().url.endsWith('/favicon.ico')) return
    errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  return errors
}

async function startSolo(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.locator(selectors.boot)).toBeHidden({ timeout: 45_000 })
  await expect(page.locator(selectors.hud)).toBeVisible()
  await expect(page.locator(selectors.startChooser)).toBeHidden()
}

async function openTab(page: Page, tab: string): Promise<void> {
  await page.getByTestId('game-menu-bar').locator(`[data-tab="${tab}"]`).click()
  await expect(page.locator(selectors.panel)).toBeVisible()
}

test('authoritative gameplay panels render without errors', async ({ page }) => {
  const errors = collectErrors(page)
  await startSolo(page)

  await openTab(page, 'Pack')
  await expect(page.locator(selectors.panelBody)).toContainText('Your inventory')

  await openTab(page, 'Map')
  await expect(page.locator(selectors.mapCanvas)).toBeVisible()
  await expect(page.locator(selectors.panelBody)).toContainText('People and encounters here')

  await openTab(page, 'Village')
  await expect(page.locator('[data-testid="village-governance"]')).toBeVisible()
  await expect(page.locator('[data-testid="party-section"], [data-testid="village-governance"]').first()).toBeVisible()

  await openTab(page, 'Market')
  await expect(page.locator('[data-testid="escrow-market"]')).toBeVisible()
  await expect(page.locator('[data-testid="handoff-section"]')).toBeVisible()

  await openTab(page, 'Worlds')
  await expect(page.locator(selectors.panelBody)).toContainText('World editor')
  await expect(page.locator(selectors.panelBody)).toContainText(
    'World editing requires verified shared world storage.',
  )
  expect(errors).toEqual([])
})
