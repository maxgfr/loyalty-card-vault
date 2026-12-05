import { defineConfig, devices } from '@playwright/test'

/**
 * E2E_BUILT=1 runs the tests against the production build (vite build, then vite preview), whose
 * index.html carries the Content Security Policy; otherwise against the dev server.
 */
const built = !!process.env.E2E_BUILT
const BUILT_DIR = 'node_modules/.cache/e2e-built'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false, // Run tests serially to avoid IndexedDB conflicts
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['html', { outputFolder: built ? 'playwright-report-built' : 'playwright-report' }]],

  use: {
    baseURL: built ? 'http://localhost:4319' : 'http://localhost:5173',
    trace: 'on-first-retry',
    actionTimeout: 10000,
  },

  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // A camera for the scanner, without a permission prompt
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
      },
    },
  ],

  webServer: built
    ? {
        command: `pnpm exec vite build --outDir ${BUILT_DIR} --emptyOutDir && pnpm exec vite preview --outDir ${BUILT_DIR} --port 4319 --strictPort`,
        url: 'http://localhost:4319/loyalty-card-vault/',
        reuseExistingServer: !process.env.CI,
        timeout: 180000,
      }
    : {
        // Use dev server for testing
        command: 'pnpm dev',
        url: 'http://localhost:5173',
        reuseExistingServer: !process.env.CI,
        timeout: 120000,
      },
})
