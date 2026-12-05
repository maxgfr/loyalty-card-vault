import { test as base, expect } from '@playwright/test'

/**
 * Every test fails on a Content Security Policy violation: against the production build
 * (E2E_BUILT=1, where index.html carries the policy), the app must work under it as it is.
 */
export const test = base.extend<{ cspViolations: string[] }>({
  cspViolations: [
    async ({ page }, use) => {
      const violations: string[] = []
      page.on('console', message => {
        if (/Content Security Policy/i.test(message.text())) violations.push(message.text())
      })
      await use(violations)
      expect(violations, 'Content Security Policy violations').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
export type { Page } from '@playwright/test'
