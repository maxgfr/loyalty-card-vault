/**
 * The real-world upgrade: a browser that ran 1.12 (PBKDF2, AES-GCM) gets this version from the
 * same origin, through the service worker's update, and opens the vault it already has.
 *
 * 1.12 (release 1.13.2, commit RELEASE_1_12) is built from a git worktree, this version from the
 * working tree; both are served in turn by a small static server on one origin, to one browser
 * profile. Building 1.12 takes a minute the first time; it is cached in node_modules/.cache.
 *
 * 1.12 is built for the /loyalty-card-vault/ folder it was served from: this version is built for the
 * same folder here, as a service worker only hands its scope over to the next version of itself.
 */
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'

/** The last release that writes the 1.12 format (v1.13.2, which restored it). */
const RELEASE_1_12 = '2441191c34a151abb7a896cd4c81d2c6e3b3023a'
const BASE = '/loyalty-card-vault/'
const PORT = 4317
const ORIGIN = `http://localhost:${PORT}`
const PASSWORD = 'Upgrade-Pass-12'
const CARDS = [
  { name: 'Grocery Club', barcode: '4006381333931' },
  { name: 'Bookshop Étoile', barcode: '9780201379624' },
  { name: 'Hardware', barcode: '5012345678900' },
]

const ROOT = resolve('.')
const CACHE = join(ROOT, 'node_modules', '.cache', 'e2e-upgrade')
const OLD_DIST = join(CACHE, `dist-${RELEASE_1_12.slice(0, 7)}`)
const NEW_DIST = join(CACHE, 'dist-current')

/** pnpm, as the one running this test when it is (the lockfile wants pnpm 10). */
function pnpm(args: string[], cwd: string): void {
  const execPath = process.env.npm_execpath
  const [command, prefix] =
    execPath && /pnpm/.test(execPath) ? [process.execPath, [execPath]] : ['pnpm', [] as string[]]
  execFileSync(command, [...prefix, ...args], { cwd, stdio: 'inherit', env: { ...process.env, CI: 'true' } })
}

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
}

function buildOldRelease(): void {
  if (existsSync(join(OLD_DIST, 'index.html'))) return
  try {
    git(['cat-file', '-e', `${RELEASE_1_12}^{commit}`])
  } catch {
    // A shallow clone (CI): fetch that one commit
    git(['fetch', '--depth', '1', 'origin', RELEASE_1_12])
  }
  const worktree = join(mkdtempSync(join(tmpdir(), 'lcv-1.12-')), 'src')
  git(['worktree', 'add', '--detach', worktree, RELEASE_1_12])
  try {
    pnpm(['install', '--frozen-lockfile'], worktree)
    pnpm(['exec', 'vite', 'build', '--outDir', OLD_DIST, '--emptyOutDir'], worktree)
  } finally {
    git(['worktree', 'remove', '--force', worktree])
  }
}

function buildCurrent(): void {
  pnpm(['exec', 'vite', 'build', '--base', BASE, '--outDir', NEW_DIST, '--emptyOutDir'], ROOT)
}

/** The entry script of a build, as its index.html names it: which version a page runs. */
function entryScript(dist: string): string {
  const match = /<script type="module" crossorigin src="([^"]+)"/.exec(readFileSync(join(dist, 'index.html'), 'utf8'))
  if (!match) throw new Error(`No entry script in ${dist}`)
  return match[1]
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
}

/** What the origin serves: one build, then the other, as a deployment replaces it. */
let served = OLD_DIST
let server: Server

function startServer(): Promise<void> {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', ORIGIN).pathname
    if (!path.startsWith(BASE)) {
      res.writeHead(404).end()
      return
    }
    const relative = normalize(decodeURIComponent(path.slice(BASE.length)) || 'index.html')
    let file = join(served, relative)
    if (!file.startsWith(served) || !existsSync(file) || statSync(file).isDirectory()) file = join(served, 'index.html')
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    })
    createReadStream(file).pipe(res)
  })
  return new Promise(done => server.listen(PORT, 'localhost', () => done()))
}

const profiles: string[] = []

/** A browser on a profile kept on disk: closing it and launching it again keeps IndexedDB. */
function launch(profile: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(profile, { serviceWorkers: 'allow' })
}

function newProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lcv-profile-'))
  profiles.push(dir)
  return dir
}

async function open(context: BrowserContext): Promise<Page> {
  const page = context.pages()[0] ?? (await context.newPage())
  await page.goto(`${ORIGIN}${BASE}`)
  return page
}

/** The page runs `dist`'s build, served by the service worker. */
async function runs(page: Page, dist: string): Promise<boolean> {
  return page.evaluate(
    entry =>
      document.querySelector('script[type="module"]')?.getAttribute('src') === entry &&
      navigator.serviceWorker.controller !== null,
    entryScript(dist)
  )
}

/** Reloads until the service worker serves `dist`, as a person relaunching the app would. */
async function reloadUntil(page: Page, dist: string): Promise<void> {
  await expect
    .poll(
      async () => {
        await page.reload()
        await page.waitForLoadState('load')
        return runs(page, dist)
      },
      { timeout: 60_000, intervals: [500, 1000, 2000] }
    )
    .toBe(true)
}

/** Waits for the service worker to control the page (a reload after its first install). */
async function controlled(page: Page): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await reloadUntil(page, served)
}

async function setPassword(page: Page, password: string) {
  await page.locator('[data-testid="setup-form"] input[type="password"]').nth(0).fill(password)
  await page.locator('[data-testid="setup-form"] input[type="password"]').nth(1).fill(password)
  await page.locator('[data-testid="setup-form"] button[type="submit"]').click()
}

async function unlock(page: Page, password: string) {
  await page.locator('[data-testid="unlock-form"] input[type="password"]').fill(password)
  await page.locator('[data-testid="unlock-form"] button[type="submit"]').click()
}

async function addCards(page: Page) {
  for (const { name, barcode } of CARDS) {
    await page.evaluate(() => { location.hash = '/add' })
    await page.fill('input[placeholder*="Starbucks"]', name)
    await page.locator('.input-label:has-text("Barcode Data") + input').fill(barcode)
    await page.click('.color-preset')
    await page.click('button[type="submit"]')
    await page.waitForURL(/\/#\/$/, { timeout: 10_000 })
    await expect(page.getByText(name)).toBeVisible()
  }
}

async function expectCards(page: Page) {
  for (const { name } of CARDS) await expect(page.getByText(name)).toBeVisible({ timeout: 20_000 })
}

/** The app's IndexedDB records, CryptoKeys and bytes named by their kind. */
function records(page: Page): Promise<{ cards: unknown[]; settings: Record<string, unknown> }> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('loyalty-card-vault')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction(['cards', 'settings'], 'readonly')
          const cards = tx.objectStore('cards').getAll()
          const keys = tx.objectStore('settings').getAllKeys()
          const values = tx.objectStore('settings').getAll()
          tx.oncomplete = () => {
            db.close()
            const describe = (v: unknown) =>
              v instanceof CryptoKey ? 'CryptoKey' : v instanceof Uint8Array ? 'bytes' : v
            const settings: Record<string, unknown> = {}
            keys.result.forEach((key, i) => (settings[String(key)] = describe(values.result[i])))
            resolve({ cards: cards.result, settings })
          }
        }
      })
  )
}

/** Everything is in the new format, nothing in clear. */
async function expectMigrated(page: Page) {
  const db = await records(page)
  expect(db.cards).toHaveLength(CARDS.length)
  for (const card of db.cards) expect(card).toMatchObject({ v: 2 })
  expect(db.settings.vault).toMatchObject({ version: 2 })
  const text = JSON.stringify(db)
  for (const { name, barcode } of CARDS) {
    expect(text).not.toContain(name)
    expect(text).not.toContain(barcode)
  }
  expect(text).not.toContain(PASSWORD)
  return db
}

test.describe('Upgrading from 1.12 in the browser', () => {
  test.describe.configure({ mode: 'serial', timeout: 300_000 })

  test.beforeAll(async () => {
    test.setTimeout(600_000)
    buildOldRelease()
    buildCurrent()
    await startServer()
  })

  test.afterAll(async () => {
    await new Promise(done => server?.close(done))
    for (const dir of profiles) rmSync(dir, { recursive: true, force: true })
  })

  test.beforeEach(() => {
    served = OLD_DIST
  })

  test('a password vault: after the update, the usual password opens every card', async () => {
    const profile = newProfile()
    let context = await launch(profile)
    let page = await open(context)
    await controlled(page)
    await setPassword(page, PASSWORD)
    await addCards(page)
    expect((await records(page)).settings.vault).toMatchObject({ version: 1, kdf: 'PBKDF2-SHA256' })
    await context.close()

    // The new version is deployed; the browser is launched again on the same profile
    served = NEW_DIST
    context = await launch(profile)
    page = await open(context)
    // The first launch may still be 1.12, from the service worker's cache: it opens the vault as before
    await expect(page.getByTestId('unlock-form')).toBeVisible()
    await reloadUntil(page, NEW_DIST)

    await expect(page.getByTestId('unlock-form')).toBeVisible()
    await unlock(page, PASSWORD)
    await expectCards(page)
    const migrated = await expectMigrated(page)
    expect(migrated.settings.vault).toMatchObject({ kdf: 'argon2id' })

    // Next launch: the new format, the same password
    await context.close()
    context = await launch(profile)
    page = await open(context)
    expect(await runs(page, NEW_DIST)).toBe(true)
    await unlock(page, PASSWORD)
    await expectCards(page)
    await context.close()
  })

  test('a vault without a lock (a 1.12 CryptoKey on the device): it opens straight away after the update', async () => {
    const profile = newProfile()
    let context = await launch(profile)
    let page = await open(context)
    await controlled(page)
    await page.getByTestId('setup-without-lock').click()
    await page.click('.modal .btn--danger:has-text("No Lock")')
    await addCards(page)
    expect((await records(page)).settings.deviceKey).toBe('CryptoKey')
    await context.close()

    served = NEW_DIST
    context = await launch(profile)
    page = await open(context)
    await reloadUntil(page, NEW_DIST)
    await expectCards(page)
    const migrated = await expectMigrated(page)
    expect(migrated.settings.deviceKey).toBeUndefined()
    expect(migrated.settings.vaultDeviceKey).toBe('bytes')

    await context.close()
    context = await launch(profile)
    page = await open(context)
    await expectCards(page)
    await context.close()
  })

  test('a password vault with biometrics: the passkey opens it first, the password still works', async () => {
    const context = await launch(newProfile())
    const page = await open(context)
    const cdp = await context.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        ctap2Version: 'ctap2_1',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
        hasPrf: true,
      },
    })
    await controlled(page)
    await page.click('button:has-text("Use a Password Instead")')
    await setPassword(page, PASSWORD)
    await page.click('button:has-text("Use Biometrics")')
    await expect(page.locator('.app-layout')).toBeVisible()
    await addCards(page)
    expect((await records(page)).settings.passkey).toMatchObject({ version: 1 })

    served = NEW_DIST
    await reloadUntil(page, NEW_DIST)
    // The passkey prompt shows by itself, and opens the vault
    await expectCards(page)
    const migrated = await expectMigrated(page)
    expect(migrated.settings.passkey).toMatchObject({ version: 2 })
    expect(migrated.settings.vault).toMatchObject({ kdf: 'pbkdf2-sha256' })

    // Lock Now, then the password: it still opens the vault, and moves to Argon2id
    await page.evaluate(() => { location.hash = '/settings' })
    await page.click('button:has-text("Lock Now")')
    await unlock(page, PASSWORD)
    await expectCards(page)
    expect((await expectMigrated(page)).settings.vault).toMatchObject({ kdf: 'argon2id' })
    await context.close()
  })
})
