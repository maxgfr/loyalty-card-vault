/**
 * The production build carries a Content Security Policy (csp.ts): these run with E2E_BUILT=1 and
 * check that the policy is in force, and that what it could block still works (pqbox's
 * WebAssembly, the Argon2id worker, the camera, the exported image). Every test also fails on any
 * violation (fixtures.ts).
 */
import { test, expect } from './fixtures'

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
