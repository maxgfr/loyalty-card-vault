/**
 * What a person could lose, or could not do: cards edited in two tabs, a full storage, a link
 * opened twice, a barcode that cannot be drawn, a camera that stays on.
 */
import { readFileSync } from 'node:fs'
import { test, expect, type Page } from './fixtures'

const goTo = (page: Page, hash: string) => page.evaluate(h => { location.hash = h }, hash)

/** A vault without a lock: it opens by itself in another tab and after a reload. */
async function setUp(page: Page) {
  await page.goto('/')
  await page.evaluate(async () => {
    const dbs = indexedDB.databases ? await indexedDB.databases() : []
    await Promise.all(dbs.map(db => new Promise(resolve => {
      const req = indexedDB.deleteDatabase(db.name!)
      req.onsuccess = req.onerror = req.onblocked = resolve
    })))
  })
  await page.reload()
  await page.getByTestId('setup-without-lock').click()
  await page.getByRole('button', { name: 'No Lock' }).click()
  await expect(page.locator('.app-layout')).toBeVisible()
}

async function addCard(page: Page, name: string, barcode: string, format?: string) {
  await goTo(page, '/add')
  await page.fill('input[placeholder*="Starbucks"]', name)
  await page.locator('.input-label:has-text("Barcode Data") + input').fill(barcode)
  if (format) await page.locator('select.form-select').selectOption(format)
  await page.click('button[type="submit"]')
  await expect(page.locator('.card-item-wrapper', { hasText: name })).toBeVisible()
}

/** From now on, a card cannot be written: the storage is full. */
const fillStorage = (page: Page) =>
  page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'cards') throw new DOMException('Full', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })

test.beforeEach(async ({ page }) => setUp(page))

test('a card edited in one tab stays edited when it is opened in another', async ({ page, context }) => {
  await addCard(page, 'Bakery', '42')
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.locator('.card-item-wrapper')).toHaveText('Bakery')

  await page.click('.card-item-wrapper')
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('textarea').fill('PIN 1234')
  await page.click('button[type="submit"]')
  await expect(page.locator('.card-detail-notes-text')).toHaveText('PIN 1234')

  await other.click('.card-item-wrapper')
  await other.waitForTimeout(500)
  await page.reload()
  await goTo(page, '/')
  await page.click('.card-item-wrapper')
  await expect(page.locator('.card-detail-notes-text')).toHaveText('PIN 1234')
})

test('a card added or deleted in one tab shows so in the other', async ({ page, context }) => {
  await addCard(page, 'Bakery', '42')
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.locator('.card-item-wrapper')).toHaveCount(1)
  await addCard(page, 'Florist', '43')
  await expect(other.locator('.card-item-wrapper')).toHaveCount(2)

  await page.click('.card-item-wrapper:has-text("Florist")')
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.click('.modal .btn--danger')
  await expect(page.locator('.card-item-wrapper')).toHaveCount(1)
  await expect(other.locator('.card-item-wrapper')).toHaveText('Bakery')
})

test('two tabs editing the same card keep what each one changed', async ({ page, context }) => {
  await addCard(page, 'Bakery', '42')
  const other = await context.newPage()
  await other.goto('/')
  await other.click('.card-item-wrapper')
  await other.getByRole('button', { name: 'Edit' }).click()

  await page.click('.card-item-wrapper')
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('textarea').fill('PIN 1234')
  await page.click('button[type="submit"]')
  await expect(page.locator('.card-detail-notes-text')).toHaveText('PIN 1234')

  await other.fill('input[placeholder*="Starbucks"]', 'My bakery')
  await other.click('button[type="submit"]')
  await expect(other.getByRole('heading', { level: 2, name: 'My bakery' })).toBeVisible()
  await expect(other.locator('.card-detail-notes-text')).toHaveText('PIN 1234')
})

test('an edit the full storage refuses keeps what was typed', async ({ page }) => {
  await addCard(page, 'Bakery', '42')
  await page.click('.card-item-wrapper')
  await page.getByRole('button', { name: 'Edit' }).click()
  await fillStorage(page)
  await page.locator('textarea').fill('PIN 1234')
  await page.click('button[type="submit"]')
  await expect(page.getByText(/could not be saved on this device/)).toBeInViewport()
  await expect(page.locator('textarea')).toHaveValue('PIN 1234')
})

test('a failed backup is said inside the reset dialog, before anything is erased', async ({ page }) => {
  await addCard(page, 'Bakery', '42')
  await goTo(page, '/settings')
  await page.getByRole('button', { name: 'Reset All Data' }).click()
  await page.evaluate(() => {
    URL.createObjectURL = () => { throw new Error('refused') }
  })
  await page.getByTestId('reset-backup').click()
  await page.locator('#export-password-form input').nth(0).fill('Backup123')
  await page.locator('#export-password-form input').nth(1).fill('Backup123')
  await page.click('.modal button:has-text("Export"):not([data-testid])')
  await expect(page.locator('.modal').getByText('Failed to export backup')).toBeVisible()
  await expect(page.getByTestId('last-backup')).toContainText('No backup from this device yet')
})

test('Settings says when the last backup was made, and its messages are in sight', async ({ page }) => {
  await addCard(page, 'Bakery', '42')
  await goTo(page, '/settings')
  await page.click('button:has-text("Export Backup")')
  await page.locator('#export-password-form input').nth(0).fill('Backup123')
  await page.locator('#export-password-form input').nth(1).fill('Backup123')
  const download = page.waitForEvent('download')
  await page.click('.modal button:has-text("Export")')
  await download
  await expect(page.getByText(/^Backup download started\. .*check that you have it/)).toBeInViewport()
  await expect(page.getByTestId('last-backup')).toContainText(/Last backup download started on this device: .*\d{4}/)
  await page.reload()
  await expect(page.getByTestId('last-backup')).toContainText('Last backup download started on this device')
})

test('a link opened twice adds its cards once, and its boxes can be ticked', async ({ page }) => {
  await addCard(page, 'Bakery', '42')
  await addCard(page, 'Florist', '43')
  await goTo(page, '/settings')
  await page.click('button:has-text("Share All Cards")')
  const password = (await page.locator('.share-url-modal-password-text').textContent())!.trim()
  const hash = (await page.locator('.share-url-modal-url-input').inputValue()).split('#')[1]
  await page.click('button:has-text("Done")')
  await goTo(page, '/')
  await page.click('.card-item-wrapper:has-text("Florist")')
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.click('.modal .btn--danger')
  await expect(page.locator('.card-item-wrapper')).toHaveCount(1)

  // As a messaging app may write it
  await goTo(page, hash.replaceAll('=', '%3D'))
  await page.locator('.share-page-decrypt input').fill(password)
  await page.click('button:has-text("Decrypt Cards")')
  const box = page.locator('.share-page-card input').first()
  await expect(box).toBeChecked()
  await box.click()
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(box).toBeChecked()
  await page.click('.share-page-actions button')
  await expect(page.getByText('Imported 1 card (1 already in your vault)')).toBeVisible()
  await expect(page.locator('.card-item-wrapper')).toHaveCount(2)
})

test('Back on a share link opened from outside goes to the cards', async ({ page }) => {
  await page.goto('about:blank')
  await page.goto('/#share/abc')
  await page.reload()
  await page.getByRole('button', { name: 'Go back' }).click()
  await expect(page.getByText('No cards yet')).toBeVisible()
})

test('a number that is no EAN is drawn, and one that cannot be drawn says so', async ({ page }) => {
  await goTo(page, '/add')
  await page.fill('input[placeholder*="Starbucks"]', 'Pharmacy')
  // As printed on the card, in groups, with a last digit that is no EAN check digit
  await page.locator('.input-label:has-text("Barcode Data") + input').fill('4006 3813 3393 2')
  await expect(page.locator('.input-label:has-text("Barcode Data") + input')).toHaveValue('4006381333932')
  await expect(page.locator('select.form-select')).toHaveValue('CODE_128')
  await expect(page.locator('.barcode-canvas')).toBeVisible()
  await page.locator('select.form-select').selectOption('EAN_13')
  await expect(page.getByText(/cannot be drawn as EAN 13/)).toBeVisible()
  await expect(page.locator('.barcode-canvas')).toBeHidden()
})

test('the format chosen by hand is kept while the number is completed', async ({ page }) => {
  await goTo(page, '/add')
  const number = page.locator('.input-label:has-text("Barcode Data") + input')
  await number.fill('ABC')
  await page.locator('select.form-select').selectOption('PDF_417')
  await number.fill('ABC-1')
  await expect(page.locator('select.form-select')).toHaveValue('PDF_417')
})

test('a long barcode is whole in the exported image, which can be scanned back from a photo', async ({ page }) => {
  const number = 'MEMBER-0123456789-ABCDEFGHIJ-0123456789-KLMNOPQRST-0123456789'
  await addCard(page, 'Museum', number, 'CODE_128')
  await page.click('.card-item-wrapper')
  const download = page.waitForEvent('download')
  await page.click('button:has-text("Export as Image")')
  const path = (await (await download).path())!
  // The width in the PNG's header: this barcode is wider than the 800 pixels every card had
  expect(readFileSync(path).readUInt32BE(16)).toBeGreaterThan(800)

  await goTo(page, '/scan')
  await page.locator('.scanner input[type="file"]').setInputFiles(path)
  await expect(page.locator('.input-label:has-text("Barcode Data") + input')).toHaveValue(number, { timeout: 15000 })
  await expect(page.locator('select.form-select')).toHaveValue('CODE_128')
  await expect(page.getByRole('button', { name: 'Add Card' })).toBeVisible()
  // The address stays in the browser's history, which nothing encrypts
  await expect(page).toHaveURL(/#\/add$/)
})

test('Stop turns the camera off, and leaving the page does too', async ({ page, context }) => {
  await context.grantPermissions(['camera'])
  await page.evaluate(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const tracks: MediaStreamTrack[] = []
    Object.assign(window, { cameraTracks: tracks })
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await real(constraints)
      tracks.push(...stream.getTracks())
      return stream
    }
  })
  const live = () =>
    page.evaluate(
      () => (window as unknown as { cameraTracks: MediaStreamTrack[] }).cameraTracks.filter(t => t.readyState === 'live').length
    )
  await goTo(page, '/scan')
  await page.getByRole('button', { name: 'Grant Permission' }).click()
  await expect.poll(live).toBe(1)
  await page.getByRole('button', { name: /Stop/ }).click()
  await page.waitForTimeout(1500)
  expect(await live()).toBe(0)

  await page.getByRole('button', { name: 'Start the Camera' }).click()
  await expect.poll(live).toBe(1)
  await goTo(page, '/')
  await expect.poll(live).toBe(0)
})

test('sharing more cards than a QR code holds says so, the link still works', async ({ page }) => {
  for (let i = 0; i < 9; i++) await addCard(page, `Shop number ${i}`, `MEMBER-${i}-0123456789`)
  await goTo(page, '/settings')
  await page.click('button:has-text("Share All Cards")')
  await expect(page.getByTestId('no-qr')).toContainText('too many cards')
  await expect(page.locator('.share-url-modal-qr-canvas')).toBeHidden()
  await expect(page.locator('.share-url-modal-url-input')).toHaveValue(/#share\//)
})

test('on a phone, the Copy buttons are whole inside the share dialog', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await addCard(page, 'Bakery', '42')
  await goTo(page, '/settings')
  await page.click('button:has-text("Share All Cards")')
  const dialog = page.getByRole('dialog', { name: 'Share Cards' })
  const copies = dialog.getByRole('button', { name: /^(✓ Copied|Copy)$/ })
  const inside = async () => {
    const box = await dialog.boundingBox()
    const buttons = await Promise.all((await copies.all()).map(b => b.boundingBox()))
    return buttons.map(b => !!b && !!box && b.x >= box.x && b.x + b.width <= box.x + box.width)
  }
  await expect.poll(inside).toEqual([true, true])
  await expect(page.locator('.share-url-modal-url-input')).toBeVisible()
  // Its longer text once tapped fits too
  await copies.nth(1).click()
  await expect(copies.nth(1)).toHaveText('✓ Copied')
  expect(await inside()).toEqual([true, true])
})

for (const width of [390, 360, 320]) {
  test(`on a phone ${width} px wide, nothing covers the texts on the front of a card`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 })
    await addCard(page, 'Bakery', '42')
    await page.click('.card-item-wrapper')
    await page.locator('.card-detail-card-back').getByRole('button', { name: 'Tap to flip' }).press('Enter')
    const front = page.locator('.card-detail-card-front')
    const hint = front.getByRole('button', { name: 'Tap to flip' })
    // Once the card has finished turning
    await expect(hint).toBeInViewport({ ratio: 1 })
    const covered = async () => {
      const a = await hint.boundingBox()
      const others = await front.locator('.card-detail-type, .card-detail-logo, .card-detail-card-name, .card-detail-meta-item').all()
      const boxes = await Promise.all(others.map(o => o.boundingBox()))
      return boxes.filter(b => !a || !b || (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)).length
    }
    await expect.poll(covered).toBe(0)
  })
}

test('fields have names, a dialog holds the keyboard, a card flips with it', async ({ page }) => {
  await addCard(page, 'Bakery', '42')
  await goTo(page, '/add')
  for (const label of ['Card Name', 'Barcode Data', 'Barcode Format', 'Tags (optional)', 'Notes (optional)'])
    await expect(page.getByLabel(label)).toBeVisible()
  await goTo(page, '/')
  await page.click('.card-item-wrapper')
  const card = page.locator('.card-detail-card-flip')
  await expect(card).toHaveClass(/--flipped/)
  await page.locator('.card-detail-card-back').getByRole('button', { name: 'Tap to flip' }).press('Enter')
  await expect(card).not.toHaveClass(/--flipped/)

  await page.getByRole('button', { name: 'Delete' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete Card' })
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: 'Delete' })).toBeFocused()
})
