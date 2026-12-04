/**
 * The production build carries a Content Security Policy (csp.ts): these run with E2E_BUILT=1 and
 * check that the policy is in force, and that what it could block still works (pqbox's
 * WebAssembly, the Argon2id worker, the camera, the exported image). Every test also fails on any
 * violation (fixtures.ts).
 */
import { ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { test, expect, type Page } from './fixtures'

const CATIMA_CSV = [
  '2',
  '',
  '_id',
  '',
  '_id,store,note,validfrom,expiry,balance,balancetype,cardid,barcodeid,barcodetype,barcodeencoding,headercolor,starstatus,lastused,archive',
  '1,Carrefour,,,,0,,3560070000001,,EAN_13,,-16776961,0,0,0',
  '2,Library,,,,,,4242,,,,,0,0,0',
  '',
  'cardId,groupId',
  '',
].join('\n')

/** A Catima export protected by a password, as Catima writes it (AES or ZipCrypto). */
async function encryptedCatimaExport(password: string, zipCrypto: boolean): Promise<Buffer> {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  await writer.add('catima.csv', new Uint8ArrayReader(new TextEncoder().encode(CATIMA_CSV)), { password, zipCrypto })
  return Buffer.from(await writer.close())
}

async function setUpVault(page: Page): Promise<void> {
  await page.goto('/')
  await page.evaluate(async () => {
    const dbs = indexedDB.databases ? await indexedDB.databases() : []
    await Promise.all(dbs.map(db => new Promise(resolve => {
      const req = indexedDB.deleteDatabase(db.name!)
      req.onsuccess = req.onerror = req.onblocked = resolve
    })))
  })
  await page.reload()
  await page.locator('input[type="password"]').nth(0).fill('Secret123')
  await page.locator('input[type="password"]').nth(1).fill('Secret123')
  await page.locator('[data-testid="setup-form"] button[type="submit"]').click()
  await expect(page.locator('.app-layout')).toBeVisible()
}

test.skip(!process.env.E2E_BUILT, 'The policy is in the production build only (E2E_BUILT=1)')

test('the policy is in force: an injected inline script does not run', async ({ page, cspViolations }) => {
  await page.goto('/')
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'")
  const ran = await page.evaluate(() => {
    const script = document.createElement('script')
    script.textContent = 'window.__injected = true'
    document.head.appendChild(script)
    return (window as unknown as { __injected?: boolean }).__injected === true
  })
  expect(ran).toBe(false)
  // The one violation caused on purpose
  await expect.poll(() => cspViolations.length).toBe(1)
  cspViolations.length = 0
})

test('pqbox, the Argon2id worker, the camera and the card image work under it', async ({ page, context }) => {
  await setUpVault(page)

  await page.evaluate(() => { location.hash = '/add' })
  await page.fill('input[placeholder*="Starbucks"]', 'Grocery')
  await page.locator('.input-label:has-text("Barcode Data") + input').fill('4006381333931')
  await page.click('.color-preset')
  await page.click('button[type="submit"]')
  await page.click('.card-item-wrapper')
  await expect(page.locator('canvas').first()).toBeVisible()

  await context.grantPermissions(['camera'])
  await page.evaluate(() => { location.hash = '/scan' })
  await page.getByRole('button', { name: 'Grant Permission' }).click()
  const video = page.locator('video.scanner-video')
  await expect(video).toBeAttached()
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).readyState), { timeout: 15000 }).toBeGreaterThan(0)
})

for (const [kind, zipCrypto] of [['AES', false], ['ZipCrypto', true]] as const) {
  test(`a password-protected (${kind}) Catima export imports under it`, async ({ page }) => {
    await setUpVault(page)
    await page.evaluate(() => { location.hash = '/settings' })
    await page.locator('input[type="file"][accept*=".zip"]').setInputFiles({
      name: 'catima.zip',
      mimeType: 'application/zip',
      buffer: await encryptedCatimaExport('catima-secret', zipCrypto),
    })
    await page.locator('#catima-password-form input[type="password"]').fill('catima-secret')
    await page.click('.modal button:has-text("Import")')
    await expect(page.getByText('Imported 2 cards from Catima')).toBeVisible()
  })
}
