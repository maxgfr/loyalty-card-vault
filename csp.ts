/**
 * The app's Content Security Policy. The production build puts it in index.html (a <meta> tag:
 * GitHub Pages cannot send headers); the Docker image's nginx also sends it as a header, with
 * `frame-ancestors`, which only a header can carry. Not applied to the dev server, whose hot reload
 * needs inline scripts.
 *
 * - scripts: the app's own only; 'wasm-unsafe-eval' lets pqbox compile its WebAssembly, and nothing else
 * - styles: the app's stylesheets only (React's `style` props set properties, which CSP allows)
 * - images: the app's, plus data: and blob: URLs (inlined assets, the exported card image)
 * - workers: the Argon2id worker and the service worker, from the app itself
 * - no plugins, no <base>, no form posting anywhere else; connections to the app's origin only. Sync, once turned on,
 *   goes through a frame of the app (localkeep.html, let in by default-src) that has a policy of its own
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

/** What nginx sends with localkeep.html, on top of the page's own <meta> policy, which allows no more. */
export const COURIER_POLICY_HEADER =
  "default-src 'none'; script-src 'self'; connect-src https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'self'"

/** What the Docker image's nginx sends: the same policy, and no framing by other sites. */
export const CONTENT_SECURITY_POLICY_HEADER = `${CONTENT_SECURITY_POLICY}; frame-ancestors 'none'`
