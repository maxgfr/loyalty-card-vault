/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from '@playwright/test'

// Reset database helper
async function resetDatabase(page: any) {
  await page.evaluate(() => {
    const dbs = indexedDB.databases ? indexedDB.databases() : Promise.resolve([])
    return dbs.then((databases: any) => {
      databases.forEach((db: any) => indexedDB.deleteDatabase(db.name))
    })
  })
}

// In-app navigation: a full page load locks the vault (the key lives in memory only)
// Helper to setup app with clean database and a new vault
async function setupApp(page: any) {
  await page.goto('/')
  await resetDatabase(page)
  await page.reload()
  await page.waitForSelector('[data-testid="setup-form"]', { timeout: 10000 })
  await page.locator('input[type="password"]').nth(0).fill('Secret123')
  await page.locator('input[type="password"]').nth(1).fill('Secret123')
  await page.click('button:has-text("Get Started")')
  await page.waitForSelector('.app-layout', { timeout: 10000 })
}

// Helper to add a test card
async function addCard(page: any, name: string, barcodeData: string) {
  await page.evaluate(() => { location.hash = '/add' })
  await page.waitForLoadState('domcontentloaded')
  await page.fill('input[placeholder*="Starbucks"]', name)
  await page.locator('.input-label:has-text("Barcode Data") + input').fill(barcodeData)
  await page.click('.color-preset')
  await page.click('button[type="submit"]')
  await page.waitForURL(/\/#\/$/, { timeout: 10000 })
  await page.waitForSelector('.card-item-wrapper', { timeout: 5000 })
}

test.describe('Loyalty Card Vault E2E Tests', () => {
  test.beforeEach(async ({ page }) => {
    await setupApp(page)
  })

  test('1. App opens on home once the vault is set up', async ({ page }) => {
    // App should be on home page (already navigated in setupApp)
    await expect(page.locator('.app-layout')).toBeVisible()
    await expect(page.getByText('No cards yet')).toBeVisible()
  })

  test('2. Add a new card', async ({ page }) => {
    await addCard(page, 'Starbucks', '123456789012')
    await expect(page.getByText('Starbucks')).toBeVisible()
  })

  test('3. View card details', async ({ page }) => {
    await addCard(page, 'Target', '987654321098')
    await page.click('.card-item-wrapper')
    // The name is both the page title and the card's own heading: name the card's.
    await expect(page.getByRole('heading', { level: 2, name: 'Target' })).toBeVisible()
    await expect(page.getByText('987654321098')).toBeVisible()
  })

  test('4. Edit a card', async ({ page }) => {
    await addCard(page, 'Old Name', '111111111111')
    await page.click('.card-item-wrapper')
    await page.click('button:has-text("Edit")')

    await page.fill('input[value="Old Name"]', 'New Name')
    await page.click('button[type="submit"]')

    await page.waitForTimeout(1000)
    await page.evaluate(() => { location.hash = '/' })
    await page.waitForSelector('.card-item-wrapper', { timeout: 5000 })
    await expect(page.getByText('New Name')).toBeVisible()
  })

  test('5. Delete a card', async ({ page }) => {
    await addCard(page, 'To Delete', '222222222222')
    await page.click('.card-item-wrapper')
    await page.click('button:has-text("Edit"):first-child >> .. >> button:has-text("Delete")')
    await page.waitForSelector('.modal')
    await page.click('.modal .btn--danger:has-text("Delete")')

    await page.waitForURL(/\/#\/$/, { timeout: 5000 })
    await expect(page.getByText('To Delete')).not.toBeVisible()
  })

  test('6. Navigate between pages', async ({ page }) => {
    await page.click('.nav-item:has-text("Settings")')
    await expect(page).toHaveURL(/\/#\/settings/)

    await page.click('.nav-item:has-text("Add")')
    await expect(page).toHaveURL(/\/#\/add/)

    await page.click('.nav-item:has-text("Cards")')
    await expect(page).toHaveURL(/\/#\/$/)
  })

  test('7. Change theme', async ({ page }) => {
    await page.evaluate(() => { location.hash = '/settings' })

    await page.click('button:has-text("Dark")')
    await expect(page.locator('.settings-theme-option:has-text("Dark")')).toHaveClass(/settings-theme-option--active/)

    await page.click('button:has-text("Light")')
    await expect(page.locator('.settings-theme-option:has-text("Light")')).toHaveClass(/settings-theme-option--active/)
  })

  test('8. Export backup', async ({ page }) => {
    await addCard(page, 'Backup Test', '333333333333')

    await page.evaluate(() => { location.hash = '/settings' })
    const downloadPromise = page.waitForEvent('download')
    await page.click('button:has-text("Export Backup")')

    const download = await downloadPromise
    await expect(download.suggestedFilename()).toContain('loyalty-cards-backup')
    // Encrypted with the master password: no card in clear in the file
    const { readFileSync } = await import('node:fs')
    const backup = JSON.parse(readFileSync((await download.path())!, 'utf8'))
    expect(backup.encrypted).toBe(true)
    expect(JSON.stringify(backup)).not.toContain('333333333333')
  })

  test('9. Share a single card', async ({ page }) => {
    await addCard(page, 'Share Test', '444444444444')
    await page.click('.card-item-wrapper')

    await page.click('button:has-text("Share Card")')
    await expect(page.getByText('Share Cards')).toBeVisible()
    await expect(page.locator('.share-url-modal-label:has-text("Password")')).toBeVisible()
    await expect(page.locator('.share-url-modal-qr-canvas')).toBeVisible()
  })

  test('9b. Open a share link with its password typed with or without hyphens', async ({ page }) => {
    await addCard(page, 'Shared Link Test', '555555555555')
    await page.click('.card-item-wrapper')
    await page.click('button:has-text("Share Card")')

    // 16 characters of the unambiguous alphabet, shown in groups of 4 (80 bits)
    const password = (await page.locator('.share-url-modal-password-text').textContent())!.trim()
    expect(password).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/)
    const url = await page.locator('.share-url-modal-url-input').inputValue()
    const fragment = url.split('#')[1]
    expect(fragment).toMatch(/^share\//)
    await page.click('button:has-text("Done")')

    const openLink = async (typed: string) => {
      // In-app navigation: the vault stays unlocked
      await page.evaluate(() => { location.hash = '/' })
      await page.evaluate((f) => { location.hash = f }, fragment)
      const input = page.locator('.share-page-decrypt input')
      await input.fill(typed)
      await page.click('button:has-text("Decrypt Cards")')
    }

    await openLink('ABCD-EFGH-JKMN-PQRS')
    await expect(page.getByText('Invalid password or corrupted data')).toBeVisible({ timeout: 15000 })

    for (const typed of [password, password.replace(/-/g, '').toLowerCase(), password.replace(/-/g, ' ')]) {
      await openLink(typed)
      await expect(page.getByText('1 Card Shared')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.share-page-card-name')).toHaveText('Shared Link Test')
    }
  })

  test('10. Share all cards from settings', async ({ page }) => {
    await addCard(page, 'Card 1', '111111111111')
    await addCard(page, 'Card 2', '222222222222')

    await page.evaluate(() => { location.hash = '/settings' })
    await page.click('button:has-text("Share All Cards")')

    await expect(page.getByText('Share Cards')).toBeVisible()
    await expect(page.locator('.share-url-modal-qr-canvas')).toBeVisible()
  })
})
