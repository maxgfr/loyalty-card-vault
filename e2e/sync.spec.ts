/**
 * The cards on the user's own storage (localkeep, on a GitHub repository in memory). What must hold: no card is ever
 * lost, nothing is asked of the network while sync is off, and nothing readable leaves the device.
 */
import { readFileSync } from 'node:fs'
import type { Browser, Route } from '@playwright/test'
import { test, expect, type Page } from './fixtures'
import {
  connectGithub,
  copySetupCode,
  dumpStorage,
  enterSetupCode,
  eraseBrowserData,
  expectConnected,
  fakeGithub,
  panel,
  requestsOutside,
  serveGithub,
  syncNow,
  type FakeGithub,
} from './fake-github'

// A service worker hides the requests from the fake
test.use({ serviceWorkers: 'block' })
// Real Argon2id keys, several times over
test.setTimeout(90_000)

const PASSWORD = 'Secret123'
/** Of the other devices: each has its own */
const PHONE = 'Phone4567'
const SECRETS = /Bakery|PIN 1234|4006381333931/
const FILE = 'localkeep/loyalty-card-vault.lk'

const goTo = (page: Page, hash: string) => page.evaluate(h => { location.hash = h }, hash)
const cards = (page: Page) => page.locator('.card-item-wrapper')

async function setPassword(page: Page, password: string) {
  await page.goto('/')
  await page.locator('input[type="password"]').nth(0).fill(password)
  await page.locator('input[type="password"]').nth(1).fill(password)
  await page.locator('[data-testid="setup-form"] button[type="submit"]').click()
  await expect(page.locator('.app-layout')).toBeVisible()
}

async function unlock(page: Page, password: string) {
  await page.locator('[data-testid="unlock-form"] input[type="password"]').fill(password)
  await page.locator('[data-testid="unlock-form"] button[type="submit"]').click()
  await expect(page.locator('.app-layout')).toBeVisible()
}

async function addCard(page: Page, name: string, barcode: string) {
  await goTo(page, '/add')
  await page.fill('input[placeholder*="Starbucks"]', name)
  await page.locator('.input-label:has-text("Barcode Data") + input').fill(barcode)
  await page.click('button[type="submit"]')
  await expect(cards(page).filter({ hasText: name })).toBeVisible()
}

async function editNotes(page: Page, name: string, notes: string) {
  await goTo(page, '/')
  await cards(page).filter({ hasText: name }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('textarea').fill(notes)
  await page.click('button[type="submit"]')
  await expect(page.locator('.card-detail-notes-text')).toHaveText(notes)
}

async function rename(page: Page, name: string, to: string) {
  await goTo(page, '/')
  await cards(page).filter({ hasText: name }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.fill('input[placeholder*="Starbucks"]', to)
  await page.click('button[type="submit"]')
  await expect(page.getByRole('heading', { level: 2, name: to })).toBeVisible()
}

const names = async (page: Page) => {
  await goTo(page, '/')
  return cards(page).allTextContents().then(all => all.map(text => text.trim()).sort())
}
const expectNames = (page: Page, expected: string[]) => expect.poll(() => names(page)).toEqual([...expected].sort())
const expectNotes = async (page: Page, name: string, notes: string) => {
  await goTo(page, '/')
  await cards(page).filter({ hasText: name }).click()
  await expect(page.locator('.card-detail-notes-text')).toHaveText(notes)
}

/** Settings, with the panel open. */
async function openPanel(page: Page) {
  await goTo(page, '/settings')
  const open = page.getByRole('button', { name: 'Set Up Your Storage' })
  await expect(open.or(panel(page))).toBeVisible()
  if (await open.isVisible()) await open.click()
  await expect(panel(page)).toBeVisible()
}

async function sync(page: Page) {
  await openPanel(page)
  await syncNow(page)
  await expect(panel(page).getByRole('alert')).toBeEmpty()
}

/** A device of its own: another browser profile that reaches the same storage. */
async function device(browser: Browser, github: FakeGithub) {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, serviceWorkers: 'block' })
  await serveGithub(context, github)
  return context.newPage()
}

/** Brings the cards to a device that has no vault yet, from its first screen, under a password of its own. */
async function bringCards(page: Page, code: string, password = PHONE) {
  await page.goto('/')
  await page.getByRole('button', { name: 'I Already Have Cards on My Storage' }).click()
  await page.locator('input[type="password"]').nth(0).fill(password)
  await page.locator('input[type="password"]').nth(1).fill(password)
  await page.locator('[data-testid="setup-form"] button[type="submit"]').click()
  await enterSetupCode(page, code)
  await expectConnected(page)
  await page.getByRole('button', { name: 'See My Cards' }).click()
  await expect(page.locator('.app-layout')).toBeVisible()
}

/** A vault with these cards, on the storage. */
async function connect(page: Page, ...added: string[]): Promise<void> {
  await setPassword(page, PASSWORD)
  for (const [i, name] of added.entries()) await addCard(page, name, String(42 + i))
  await openPanel(page)
  await connectGithub(page)
  await expectConnected(page)
}

/** Another device, with the cards of `page`, whose panel is open. */
async function secondDevice(browser: Browser, page: Page) {
  const phone = await device(browser, github)
  await bringCards(phone, await copySetupCode(page))
  return phone
}

async function changePassword(page: Page, from: string, to: string) {
  await goTo(page, '/settings')
  await page.getByRole('button', { name: 'Change Password' }).click()
  await page.getByLabel('Current Password').fill(from)
  await page.getByLabel('New Password', { exact: true }).fill(to)
  await page.getByLabel('Confirm New Password').fill(to)
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Password changed')).toBeVisible({ timeout: 20_000 })
}

async function deleteCard(page: Page, name: string) {
  await goTo(page, '/')
  await cards(page).filter({ hasText: name }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Card deleted successfully').last()).toBeVisible()
  // The app goes back to the list by itself
  await expect(page.getByRole('heading', { level: 2, name })).toBeHidden()
  await page.waitForURL(/#\/$/)
}

/** Writes over the first stored card, as a failing disk would: `cut` keeps its shape, `lost` does not. */
const damageCard = (page: Page, how: 'cut' | 'lost') =>
  page.evaluate(
    how =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('loyalty-card-vault')
        request.onsuccess = () => {
          const tx = request.result.transaction('cards', 'readwrite')
          const cursor = tx.objectStore('cards').openCursor()
          cursor.onsuccess = () => {
            const { data } = cursor.result!.value as { data: string }
            cursor.result!.update(how === 'cut' ? { v: 2, data: data.slice(0, 80) } : { v: 2 })
          }
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
    how
  )

/** The app's own backup file, exported from Settings. */
async function exportBackup(page: Page): Promise<Buffer> {
  await goTo(page, '/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Export Backup/ }).click()
  return readFileSync((await (await download).path())!)
}

async function importBackup(page: Page, buffer: Buffer, password?: string) {
  await goTo(page, '/settings')
  await page
    .locator('.settings-content input[type="file"][accept=".json"]')
    .setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer })
  if (!password) return
  await page.getByRole('dialog').getByRole('textbox', { name: 'Password' }).fill(password)
  await page.getByRole('dialog').getByRole('button', { name: 'Import' }).click()
}

/** What localkeep keeps that the dump cannot show: a file, or a key that anyone in this browser could use. */
const opaqueValues = (page: Page) =>
  page.evaluate(async () => {
    const found: string[] = []
    const look = (value: unknown, path: string) => {
      if (value instanceof Blob || value instanceof CryptoKey) found.push(`${path}: ${value.constructor.name}`)
      else if (value instanceof Map) for (const [k, v] of value) look(v, `${path}/${k}`)
      else if (value && typeof value === 'object' && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer))
        for (const [k, v] of Object.entries(value)) look(v, `${path}/${k}`)
    }
    const db = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open('localkeep:loyalty-card-vault')
      request.onsuccess = () => resolve(request.result)
    })
    for (const store of db.objectStoreNames)
      await new Promise<void>(resolve => {
        const request = db.transaction(store).objectStore(store).getAll()
        request.onsuccess = () => {
          look(request.result, store)
          resolve()
        }
      })
    db.close()
    return found
  })

/** The database a user of the version before localkeep has: three cards under `Secret123`, `Library` without tags. */
async function openOldVault(page: Page) {
  const before = JSON.parse(readFileSync('src/test/fixtures/v1.17/vault.json', 'utf8')) as {
    cards: Array<[string, unknown]>
    settings: Array<[string, unknown]>
  }
  // A page of the origin that is not the app
  await page.goto('/robots.txt')
  await page.evaluate(
    ({ cards, settings }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('loyalty-card-vault', 1)
        request.onupgradeneeded = () => {
          const [c, s] = ['cards', 'settings'].map(name => request.result.createObjectStore(name))
          for (const [key, value] of cards) c.put(value, key)
          for (const [key, value] of settings) s.put(value, key)
        }
        request.onsuccess = () => resolve(request.result.close())
        request.onerror = () => reject(request.error)
      }),
    before
  )
}

let github: FakeGithub
test.beforeEach(async ({ context }) => {
  github = fakeGithub()
  await serveGithub(context, github)
})

test('off, nothing is asked of the network nor loaded, Settings and its panel included', async ({ page, context, baseURL }) => {
  const outside = requestsOutside(context, baseURL!)
  const loaded: string[] = []
  context.on('request', request => loaded.push(request.url()))
  await setPassword(page, PASSWORD)
  await addCard(page, 'Bakery', '42')
  await page.reload()
  await unlock(page, PASSWORD)
  await goTo(page, '/settings')
  await expect(page.getByRole('button', { name: 'Set Up Your Storage' })).toBeVisible()
  expect(loaded.filter(url => /localkeep(?!_switch)|\/sync[.-](?!switch)/.test(url))).toEqual([])
  expect(await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name))).toEqual(['loyalty-card-vault'])

  await page.getByRole('button', { name: 'Set Up Your Storage' }).click()
  await expect(panel(page).getByText(/^Off\./)).toBeVisible()
  await addCard(page, 'Florist', '43')
  await page.waitForTimeout(500)
  expect(page.frames()).toHaveLength(1)
  expect(outside).toEqual([])
})

test('erased with the browser’s data, the cards come back with the setup code, under any password', async ({ page }) => {
  await setPassword(page, PASSWORD)
  await goTo(page, '/settings')
  await expect(page.getByTestId('last-backup')).toContainText('Your cards are only here')
  await addCard(page, 'Bakery', '42')
  await addCard(page, 'Florist', '43')
  await editNotes(page, 'Bakery', 'PIN 1234')
  await openPanel(page)
  await connectGithub(page)
  await expectConnected(page)
  await expect(page.getByTestId('last-backup')).not.toContainText('only here')
  const code = await copySetupCode(page)

  await eraseBrowserData(page)
  await page.goto('about:blank')
  await bringCards(page, code)
  await expectNames(page, ['Bakery', 'Florist'])
  await expectNotes(page, 'Bakery', 'PIN 1234')

  // It goes on by itself: still on after a reload, and a new card is sent
  await page.reload()
  await unlock(page, PHONE)
  await openPanel(page)
  await expectConnected(page)
  const before = github.files.get(FILE)!.sha
  await addCard(page, 'Pharmacy', '44')
  await sync(page)
  expect(github.files.get(FILE)!.sha).not.toBe(before)
})

test('two devices that changed the same card keep both changes, or set one aside', async ({ page, browser }) => {
  await connect(page, 'Bakery')
  const phone = await secondDevice(browser, page)

  // Different fields: both stay
  await rename(page, 'Bakery', 'My bakery')
  await editNotes(phone, 'Bakery', 'PIN 1234')
  await sync(page)
  await sync(phone)
  await sync(page)
  for (const p of [page, phone]) {
    await expectNames(p, ['My bakery'])
    await expectNotes(p, 'My bakery', 'PIN 1234')
  }

  // The same one: the last edit shows, the other can be put back
  await editNotes(page, 'My bakery', 'from the computer')
  await editNotes(phone, 'My bakery', 'from the phone')
  await sync(page)
  await sync(phone)
  await expectNotes(phone, 'My bakery', 'from the phone')
  await sync(page)
  await expectNotes(page, 'My bakery', 'from the phone')
  // Under another password still, a new device puts it back
  const tablet = await device(browser, github)
  await changePassword(page, PASSWORD, 'Changed789')
  await openPanel(page)
  await bringCards(tablet, await copySetupCode(page), 'Tablet123')
  const older = await exportBackup(tablet)
  await openPanel(tablet)
  await panel(tablet).getByRole('button', { name: /^Put back My bakery/ }).first().click()
  await expect(panel(tablet).getByRole('status')).toContainText('Put back')
  await expectNotes(tablet, 'My bakery', 'from the computer')
  await sync(tablet)
  await sync(page)
  await expectNotes(page, 'My bakery', 'from the computer')
  // The choice made last: a backup from before does not undo it
  await importBackup(tablet, older)
  await expect(tablet.getByText(/^Imported 0 cards successfully \(1 kept/)).toBeVisible()
  await expectNotes(tablet, 'My bakery', 'from the computer')
  await tablet.context().close()
  await phone.context().close()
})

test('off, the service worker of the build asks nothing outside either', async ({ browser, baseURL }) => {
  test.skip(!process.env.E2E_BUILT, 'The service worker is in the production build only (E2E_BUILT=1)')
  const context = await browser.newContext({ baseURL, serviceWorkers: 'allow' })
  const outside = requestsOutside(context, baseURL!)
  const page = await context.newPage()
  await setPassword(page, PASSWORD)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await unlock(page, PASSWORD)
  await addCard(page, 'Bakery', '42')
  expect(outside).toEqual([])
  // The files of the sync are kept with the app's, for later: nothing runs them
  expect(await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name))).toEqual(['loyalty-card-vault'])
  // Offline, its page is the one of localkeep, not the app
  await context.setOffline(true)
  expect(await page.evaluate(async () => (await fetch('/localkeep.html')).text())).toContain('localkeep-courier.js')
  await context.close()
})

test('a database of the version before localkeep opens, and an update changes nothing in it', async ({ page }) => {
  await openOldVault(page)
  const stored = await dumpStorage(page)
  await page.goto('/')
  await unlock(page, 'Secret123')
  // The card that was open when the app was closed
  await expect(page.getByRole('heading', { level: 2, name: 'Library' })).toBeVisible()
  await page.reload()
  await unlock(page, 'Secret123')
  await expect(page.getByRole('heading', { level: 2, name: 'Library' })).toBeVisible()
  expect(await dumpStorage(page)).toBe(stored)
  await expectNames(page, ['Bakery', 'Florist', 'Library'])
  await expectNotes(page, 'Bakery', 'PIN 1234')
})

test('a card deleted on one device stays deleted when the other one only opened it', async ({ page, browser }) => {
  await connect(page, 'Bakery', 'Florist')
  const phone = await secondDevice(browser, page)
  await deleteCard(phone, 'Bakery')
  await sync(phone)

  await goTo(page, '/')
  await cards(page).filter({ hasText: 'Bakery' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Bakery' })).toBeVisible()
  await sync(page)
  await sync(phone)
  for (const p of [page, phone]) await expectNames(p, ['Florist'])
  await phone.context().close()
})

test('a card that both devices changed stays deleted afterwards, even without tags', async ({ page, browser }) => {
  await openOldVault(page)
  await page.goto('/#/settings')
  await unlock(page, PASSWORD)
  await openPanel(page)
  await connectGithub(page)
  await expectConnected(page)
  const phone = await secondDevice(browser, page)
  await rename(phone, 'Library', 'My library')
  await sync(phone)
  await editNotes(page, 'Library', 'PIN 1234')
  await sync(page)
  await sync(phone)
  for (const p of [page, phone]) await expectNotes(p, 'My library', 'PIN 1234')

  await deleteCard(page, 'My library')
  await sync(page)
  // Saved as it was: not an edit
  await goTo(phone, '/')
  await cards(phone).filter({ hasText: 'My library' }).click()
  await phone.getByRole('button', { name: 'Edit' }).click()
  await phone.click('button[type="submit"]')
  await expect(phone.getByRole('heading', { level: 2, name: 'My library' })).toBeVisible()
  await sync(phone)
  await sync(page)
  for (const p of [page, phone]) await expectNames(p, ['Bakery', 'Florist'])
  await phone.context().close()
})

for (const how of ['cut', 'lost'] as const)
  test(`a damaged card (${how}) never replaces nor deletes the readable copy of another device`, async ({ page, browser }) => {
    await connect(page, 'Bakery')
    const phone = await secondDevice(browser, page)
    await expectNames(phone, ['Bakery'])

    await damageCard(phone, how)
    await addCard(phone, 'Florist', '43')
    await sync(phone)
    await sync(page)
    await expectNames(page, ['Bakery', 'Florist'])
    // And what the storage holds still is the readable one
    const tablet = await device(browser, github)
    await openPanel(page)
    await bringCards(tablet, await copySetupCode(page))
    await expectNames(tablet, ['Bakery', 'Florist'])
    await tablet.context().close()
    await phone.context().close()
  })

test('a card deleted elsewhere while it is being edited: what is typed stays, and can be saved', async ({ page, browser }) => {
  await connect(page, 'Bakery', 'Florist')
  const phone = await secondDevice(browser, page)
  await goTo(page, '/')
  await cards(page).filter({ hasText: 'Bakery' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('textarea').fill('a long note')

  await deleteCard(phone, 'Bakery')
  await sync(phone)
  // The deletion comes through another tab of this device
  const tab = await page.context().newPage()
  // Launched on the list, it would reopen the last card
  await tab.goto('/#/settings')
  await unlock(tab, PASSWORD)
  await sync(tab)
  await expectNames(tab, ['Florist'])
  await tab.close()

  await expect(page.getByText(/This card was deleted/)).toBeVisible()
  await expect(page.locator('textarea')).toHaveValue('a long note')
  await page.click('button[type="submit"]')
  await expectNames(page, ['Bakery', 'Florist'])
  await expectNotes(page, 'Bakery', 'a long note')
  await sync(page)
  await sync(phone)
  await expectNames(phone, ['Bakery', 'Florist'])
  await phone.context().close()
})

test('a backup imported while connected: what is newer stays, and another vault’s cards come with their password', async ({
  page,
  browser,
}) => {
  await setPassword(page, PASSWORD)
  await addCard(page, 'Bakery', '42')
  await addCard(page, 'Florist', '43')
  const own = await exportBackup(page)
  await openPanel(page)
  await connectGithub(page)
  await expectConnected(page)
  // One way to export and import: the app's
  await expect(panel(page).getByRole('button', { name: 'Export to a file' })).toHaveCount(0)
  await expect(panel(page).getByLabel('File to import')).toHaveCount(0)
  const phone = await secondDevice(browser, page)

  // Both edits are in the card, that no backup has: one of before the sync does not undo the other
  await rename(phone, 'Florist', 'My florist')
  await sync(phone)
  await editNotes(page, 'Florist', 'PIN 1234')
  const older = await exportBackup(page)
  await sync(page)
  await importBackup(page, older)
  await expect(page.getByText(/^Imported 1 card successfully \(1 kept/)).toBeVisible()
  await sync(page)
  await sync(phone)
  for (const p of [page, phone]) {
    await expectNames(p, ['Bakery', 'My florist'])
    await expectNotes(p, 'My florist', 'PIN 1234')
  }

  await editNotes(page, 'Bakery', 'after the file')
  await importBackup(page, own)
  await expect(page.getByText(/^Imported 0 cards successfully \(2 kept/)).toBeVisible()
  await expectNotes(page, 'Bakery', 'after the file')

  const other = await device(browser, github)
  await setPassword(other, 'Phone4567')
  await addCard(other, 'Pharmacy', '44')
  await importBackup(page, await exportBackup(other), 'Phone4567')
  await expect(page.getByText(/^Imported 1 card successfully$/)).toBeVisible()
  await sync(page)
  await sync(phone)
  for (const p of [page, phone]) {
    await expectNames(p, ['Bakery', 'My florist', 'Pharmacy'])
    await expectNotes(p, 'Bakery', 'after the file')
  }
  await other.context().close()
  await phone.context().close()
})

test('nothing can be read in what is sent or kept, and a reset forgets the storage', async ({ page, browser }) => {
  await setPassword(page, PASSWORD)
  await addCard(page, 'Bakery', '4006381333931')
  await openPanel(page)
  await connectGithub(page)
  await expectConnected(page)
  const phone = await secondDevice(browser, page)
  // A conflict and its copy, and the safety copies
  await editNotes(phone, 'Bakery', 'PIN 1234 of the phone')
  await editNotes(page, 'Bakery', 'PIN 1234')
  await sync(phone)
  await sync(page)
  await expect(panel(page).getByRole('button', { name: /^Put back Bakery/ }).first()).toBeVisible()
  const code = await copySetupCode(page)
  await phone.context().close()
  const databases = await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name).sort())
  expect(databases).toEqual(['localkeep:loyalty-card-vault', 'loyalty-card-vault'])
  const stored = await dumpStorage(page)
  expect(stored).not.toMatch(SECRETS)
  // Nor what opens the storage
  expect(stored).not.toContain('me/data')
  expect(stored).not.toContain(code)
  expect(await opaqueValues(page)).toEqual([])
  expect(github.files.get(FILE)!.bytes.toString('latin1')).not.toMatch(SECRETS)

  // With a password that was forgotten: nothing is open
  await page.reload()
  await page.getByRole('button', { name: 'Forgot your password?' }).click()
  await page.getByTestId('erase-confirm').fill('ERASE')
  await page.getByTestId('erase-file-checked').check()
  await page.getByRole('button', { name: 'Erase All Cards' }).click()
  await expect(page.locator('[data-testid="setup-form"]')).toBeVisible({ timeout: 15_000 })
  // Its database may stay, empty
  expect(await dumpStorage(page)).not.toMatch(/localkeep:[\w-]+(\/\w+: \[[^\]]|":)/)
  await setPassword(page, 'Another123')
  await expectNames(page, [])
  await openPanel(page)
  await expect(panel(page).getByText(/^Off\./)).toBeVisible()

  // What is on the storage is not touched by it
  await eraseBrowserData(page)
  await page.goto('about:blank')
  await bringCards(page, code)
  await expectNotes(page, 'Bakery', 'PIN 1234')
})

test('a password changed offline while the other device deletes a card: it stays deleted', async ({ page, browser }) => {
  await connect(page, 'Bakery', 'Florist', 'Library', 'Pharmacy')
  const phone = await secondDevice(browser, page)
  // Only the storage: without its service worker, the page itself needs the network
  const cut = (route: Route) => route.abort('internetdisconnected')
  await page.context().route('https://api.github.com/**', cut)
  await deleteCard(phone, 'Bakery')
  await sync(phone)
  const { sha } = github.files.get(FILE)!
  await changePassword(page, PASSWORD, 'Changed789')
  await page.context().unroute('https://api.github.com/**', cut)
  await sync(page)
  await expectNames(page, ['Florist', 'Library', 'Pharmacy'])
  // A new password sends nothing
  expect(github.files.get(FILE)!.sha).toBe(sha)
  await sync(phone)
  await expectNames(phone, ['Florist', 'Library', 'Pharmacy'])

  // The other way round: deleted on the phone before it hears of the new password
  await deleteCard(phone, 'Library')
  await changePassword(page, 'Changed789', PASSWORD)
  await sync(page)
  await sync(phone)
  await sync(page)
  for (const p of [page, phone]) await expectNames(p, ['Florist', 'Pharmacy'])
  await page.reload()
  await unlock(page, PASSWORD)
  await expectNames(page, ['Florist', 'Pharmacy'])
  await openPanel(page)
  await expectConnected(page)
  await phone.context().close()
})

test('a card damaged here, then a new password: another device still gets every card', async ({ page, browser }) => {
  await connect(page, 'Bakery', 'Florist', 'Library')
  await damageCard(page, 'cut')
  await changePassword(page, PASSWORD, 'Changed789')
  await sync(page)
  const phone = await secondDevice(browser, page)
  await expectNames(phone, ['Bakery', 'Florist', 'Library'])
  await phone.context().close()
})

test('the key of what is kept here is lost: the cards stay, and the storage is connected again', async ({ page }) => {
  await connect(page, 'Bakery')
  const code = await copySetupCode(page)
  // As a tab of the version before leaves it, that changes the password without it
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        const request = indexedDB.open('loyalty-card-vault')
        request.onsuccess = () => {
          const tx = request.result.transaction('settings', 'readwrite')
          tx.objectStore('settings').put({ data: 'UFFC' }, 'syncKey')
          tx.oncomplete = () => resolve(request.result.close())
        }
      })
  )
  await page.reload()
  await unlock(page, PASSWORD)
  await expectNames(page, ['Bakery'])
  await openPanel(page)
  await expect(panel(page).getByText(/^Off\./)).toBeVisible()
  await expect(page.getByTestId('last-backup')).toContainText('Your cards are only here')
  await enterSetupCode(page, code)
  await expectConnected(page)
  await sync(page)
  await expectNames(page, ['Bakery'])
})

test('a device that has cards already joins, and keeps its own password', async ({ page, browser }) => {
  await connect(page, 'Bakery')
  const phone = await device(browser, github)
  await setPassword(phone, PHONE)
  await addCard(phone, 'Florist', '43')
  await openPanel(phone)
  await enterSetupCode(phone, await copySetupCode(page))
  await expectConnected(phone)
  await sync(phone)
  await sync(page)
  for (const p of [page, phone]) await expectNames(p, ['Bakery', 'Florist'])
  await phone.reload()
  await unlock(phone, PHONE)
  await expectNames(phone, ['Bakery', 'Florist'])
  await phone.context().close()
})

test('a vault without a lock connects too, from the first screen', async ({ page, browser }) => {
  await connect(page, 'Bakery')
  const phone = await device(browser, github)
  await phone.goto('/')
  await phone.getByRole('button', { name: 'I Already Have Cards on My Storage' }).click()
  await expect(phone.getByRole('status')).toContainText('Step 1 of 2')
  await phone.getByTestId('setup-without-lock').click()
  await phone.getByRole('button', { name: 'No Lock' }).click()
  await enterSetupCode(phone, await copySetupCode(page))
  await phone.getByRole('button', { name: 'See My Cards' }).click()
  await expectNames(phone, ['Bakery'])
  await phone.context().close()
})

test('what was typed on a card is gone with its vault, erased from another tab', async ({ page }) => {
  await setPassword(page, PASSWORD)
  await addCard(page, 'Bakery', '42')
  await cards(page).filter({ hasText: 'Bakery' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('textarea').fill('a long note')
  const tab = await page.context().newPage()
  await tab.goto('/#/settings')
  await unlock(tab, PASSWORD)
  await tab.getByRole('button', { name: 'Reset All Data' }).click()
  await tab.getByTestId('erase-confirm').fill('ERASE')
  await tab.getByTestId('erase-file-checked').check()
  await tab.getByRole('button', { name: 'Reset Everything' }).click()
  await expect(page.locator('[data-testid="setup-form"]')).toBeVisible({ timeout: 15_000 })
  await tab.close()
  // Not reloaded: the address still is the one of the form
  await page.locator('input[type="password"]').nth(0).fill('Another123')
  await page.locator('input[type="password"]').nth(1).fill('Another123')
  await page.locator('[data-testid="setup-form"] button[type="submit"]').click()
  await expect(page.locator('.app-layout')).toBeVisible()
  await expect(page.getByText('Card not found')).toBeVisible()
  await expect(page.locator('textarea')).toHaveCount(0)
  await expectNames(page, [])
})

test('connecting from the first screen: the sync stops when another tab changes the lock, or erases the vault', async ({
  page,
  browser,
}) => {
  await connect(page, 'Bakery')
  const code = await copySetupCode(page)
  const phone = await device(browser, github)
  const toStep2 = async () => {
    await phone.goto('/')
    await phone.getByRole('button', { name: 'I Already Have Cards on My Storage' }).click()
    await phone.locator('input[type="password"]').nth(0).fill(PHONE)
    await phone.locator('input[type="password"]').nth(1).fill(PHONE)
    await phone.locator('[data-testid="setup-form"] button[type="submit"]').click()
    await enterSetupCode(phone, code)
    await expect(phone.getByRole('button', { name: 'See My Cards' })).toBeVisible()
  }
  await toStep2()
  const tab = await phone.context().newPage()
  await tab.goto('/#/settings')
  await unlock(tab, PHONE)
  await changePassword(tab, PHONE, 'Changed789')
  await expect(phone.getByTestId('unlock-form')).toBeVisible()
  await tab.close()
  const asked: string[] = []
  phone.on('request', request => asked.push(request.url()))
  const later = Date.now() + 3_600_000
  await phone.evaluate(later => {
    Date.now = () => later
    document.dispatchEvent(new Event('visibilitychange'))
  }, later)
  await phone.waitForTimeout(1000)
  expect(asked.filter(url => url.includes('api.github.com'))).toEqual([])
  // And goes on with the vault
  await phone.reload()
  await unlock(phone, 'Changed789')
  await expectNames(phone, ['Bakery'])
  await sync(phone)

  await eraseBrowserData(phone)
  await phone.goto('about:blank')
  await toStep2()
  const other = await phone.context().newPage()
  await other.goto('/#/settings')
  await unlock(other, PHONE)
  await other.getByRole('button', { name: 'Reset All Data' }).click()
  await other.getByTestId('erase-confirm').fill('ERASE')
  await other.getByTestId('erase-file-checked').check()
  await other.getByRole('button', { name: 'Reset Everything' }).click()
  await expect(phone.getByRole('button', { name: 'I Already Have Cards on My Storage' })).toBeVisible({ timeout: 15_000 })
  await phone.context().close()
})

test('a tab opened before the storage was set up in another one syncs too', async ({ page }) => {
  await setPassword(page, PASSWORD)
  const tab = await page.context().newPage()
  await tab.goto('/#/settings')
  await unlock(tab, PASSWORD)
  await openPanel(tab)
  await connectGithub(tab)
  await expectConnected(tab)
  await tab.close()
  const { sha } = github.files.get(FILE)!
  await addCard(page, 'Bakery', '42')
  // A sync by itself leaves a minute after the one before
  await expect.poll(() => github.files.get(FILE)!.sha, { timeout: 90_000 }).not.toBe(sha)
})

test('a damaged card that the storage does not get is said', async ({ page }) => {
  await setPassword(page, PASSWORD)
  await addCard(page, 'Bakery', '42')
  await addCard(page, 'Florist', '43')
  await damageCard(page, 'cut')
  await openPanel(page)
  await expect(page.getByTestId('sync-left-out')).toBeHidden()
  await connectGithub(page)
  await expectConnected(page)
  await expect(page.getByTestId('sync-left-out')).toHaveText('1 card of this device cannot be read: it is left out of the sync.')
})

test('a deleted card that is put back stays as it was put back, whatever an older backup says', async ({ page, browser }) => {
  await connect(page, 'Bakery', 'Florist')
  const phone = await secondDevice(browser, page)
  await rename(page, 'Bakery', 'My bakery')
  await sync(page)
  await sync(phone)
  const older = await exportBackup(phone)
  await deleteCard(page, 'My bakery')
  await sync(page)
  await sync(phone)
  await expectNames(phone, ['Florist'])

  await openPanel(phone)
  // The copies made before the card was renamed here, and before it was deleted
  await panel(phone).getByRole('button', { name: /^Put back Before a sync/ }).last().click()
  await expect(panel(phone).getByRole('status')).toContainText('Put back')
  await expectNames(phone, ['Bakery', 'Florist'])
  await sync(phone)
  await sync(page)
  for (const p of [page, phone]) {
    await importBackup(p, older, p === phone ? undefined : PHONE)
    await expect(p.getByText(/^Imported 1 card successfully \(1 kept/)).toBeVisible()
    await expectNames(p, ['Bakery', 'Florist'])
  }
  await phone.context().close()
})

test('with automatic sync off, opening the reset dialog sends nothing until asked to', async ({ page }) => {
  await connect(page, 'Bakery', 'Library')
  await panel(page).getByRole('switch').click()
  await expect(panel(page).getByRole('switch')).not.toBeChecked()
  await deleteCard(page, 'Bakery')
  const { sha } = github.files.get(FILE)!
  await goTo(page, '/settings')
  await page.getByRole('button', { name: 'Reset All Data' }).click()
  const reset = page.getByTestId('reset-latest')
  await expect(reset).toContainText('Automatic sync is off')
  expect(github.files.get(FILE)!.sha).toBe(sha)
  await page.getByRole('dialog').getByRole('button', { name: 'Sync Now' }).click()
  await expect(reset).toHaveText('It has your latest changes.')
  expect(github.files.get(FILE)!.sha).not.toBe(sha)
})

test('before a reset, what was not sent yet is, or the dialog says so', async ({ page }) => {
  await connect(page, 'Bakery')
  const reset = page.getByTestId('reset-latest')
  const openReset = async () => {
    await goTo(page, '/settings')
    await page.getByRole('button', { name: 'Reset All Data' }).click()
  }
  const { sha } = github.files.get(FILE)!
  await addCard(page, 'Florist', '43')
  await openReset()
  await expect(reset).toHaveText('It has your latest changes.')
  expect(github.files.get(FILE)!.sha).not.toBe(sha)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()

  await addCard(page, 'Library', '44')
  await page.context().route('https://api.github.com/**', route => route.abort('internetdisconnected'))
  await openReset()
  await expect(reset).toContainText('could not be sent')
  // It does not stop anyone
  await page.getByTestId('erase-confirm').fill('ERASE')
  await page.getByTestId('erase-file-checked').check()
  await page.getByRole('button', { name: 'Reset Everything' }).click()
  await expect(page.locator('[data-testid="setup-form"]')).toBeVisible({ timeout: 15_000 })
})
