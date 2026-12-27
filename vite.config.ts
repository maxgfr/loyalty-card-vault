import { defineConfig } from 'vitest/config'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { VitePWA } from 'vite-plugin-pwa'
import type { Plugin } from 'vite'
import packageJson from './package.json'
import { localkeepCourier } from 'localkeep/vite'
import { CONTENT_SECURITY_POLICY } from './csp'

/** The Content Security Policy, in the built index.html only (see csp.ts), right after the charset. */
function contentSecurityPolicy(): Plugin {
  const charset = '<meta charset="UTF-8" />'
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!html.includes(charset)) throw new Error('index.html: no charset meta to put the CSP after')
        const policy = CONTENT_SECURITY_POLICY.replaceAll('"', '&quot;')
        return html.replace(charset, `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
      },
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  // The Argon2id worker (src/lib/kdf.worker.ts) is an ES module, like the page.
  worker: {
    format: 'es',
  },
  plugins: [
    contentSecurityPolicy(),
    localkeepCourier(),
    react(),
    // React Compiler: @vitejs/plugin-react 6 no longer runs Babel itself
    babel({
      presets: [reactCompilerPreset()],
    }),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'icons/*.png'],
      manifest: {
        name: 'Loyalty Card Vault',
        short_name: 'CardVault',
        description: 'Secure loyalty card manager with barcode scanning',
        theme_color: '#6366f1',
        background_color: '#1a1a2e',
        display: 'standalone',
        orientation: 'portrait',
        id: '/',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'icons/manifest-icon-192.maskable.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/manifest-icon-192.maskable.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icons/manifest-icon-512.maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/manifest-icon-512.maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icons/apple-icon-180.png',
            sizes: '180x180',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        // wasm: zip.js's module (encrypted Catima exports), served by the app under its CSP, offline too
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,wasm}'],
        // move.html copies the data of the former address: it always comes from the network
        // and so do the pages and the picture made for search engines
        globIgnores: ['move.html', 'about/**', 'og.png'],
        navigateFallbackDenylist: [/^\/(?:move\.html|localkeep\.html|about(?:\/|$)|robots\.txt|sitemap\.xml|og\.png)/],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              // Cache Storage belongs to the origin, which other apps may share: the name carries this one's
              cacheName: 'loyalty-card-vault-google-fonts',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // The vault, backup and share tests derive real Argon2id keys (64 MiB, 3 passes): about a second each.
    testTimeout: 60_000,
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
  },
})
