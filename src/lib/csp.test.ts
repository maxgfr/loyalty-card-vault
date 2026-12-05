import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY_HEADER } from '../../csp'

describe('Content Security Policy', () => {
  it('lets pqbox compile its WebAssembly, and no other script than the app’s', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'")
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self' 'wasm-unsafe-eval'")
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-inline')
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/'unsafe-eval'/)
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'")
  })

  it('is the one nginx sends with every page of the Docker image', () => {
    const dockerfile = readFileSync(resolve('Dockerfile'), 'utf8')
    const headers = dockerfile.match(/add_header Content-Security-Policy "([^"]*)" always;/g) ?? []
    // The HTML location and the SPA fallback
    expect(headers).toHaveLength(2)
    for (const header of headers) expect(header).toBe(`add_header Content-Security-Policy "${CONTENT_SECURITY_POLICY_HEADER}" always;`)
  })
})
