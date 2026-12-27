# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## Project

Loyalty Card Vault - A Progressive Web App (PWA) for managing loyalty cards with barcode scanning and encrypted URL sharing. Built with React 19, TypeScript, Vite (Rolldown), and IndexedDB.

**Tech Stack**: React 19, TypeScript, Vite (Rolldown), IndexedDB (idb), pqbox (all cryptography, WebAssembly), ZXing (barcode), bwip-js (barcode rendering), Zod (validation), Vitest (testing)

## Development Commands

```bash
pnpm dev              # Start development server with hot reload
pnpm build            # TypeScript compilation + Vite production build
pnpm preview          # Preview production build locally
pnpm test             # Run unit tests with Vitest
pnpm test:ui          # Run tests with Vitest UI interface
pnpm test:coverage    # Run tests with coverage report
pnpm lint             # Lint code with ESLint
```

**Package Manager**: pnpm 10 (`overrides` in `pnpm-workspace.yaml` pins the stable semantic-release plugins; pnpm 11 and later ignore the `pnpm` field of package.json)

## Test Coverage

Unit tests (Vitest), plus Playwright end-to-end tests (`e2e/`)
- Unit tests for hooks (useCards)
- Component tests (CardList)
- Library tests (crypto, validation, backup, share-url, storage with `fake-indexeddb`: vault, migration, backups)

## Architecture Overview

### Entry Point & Routing
- `src/App.tsx` - Main application component with hash-based routing
- `src/hooks/useHashRouter.ts` - Custom client-side router using window.location.hash
- Routes: `home`, `card/:id`, `scan`, `add`, `edit/:id`, `settings`, `help`, `share/:encodedData`

### Component Organization
Feature-based structure under `src/components/`:
- `ui/` - Reusable UI primitives (Button, Card, Input, Modal, Toast, etc.)
- `cards/` - Card management (CardList, CardItem, CardDetail, CardForm, AddCardPage, EditCardPage)
- `share/` - Encrypted URL sharing (SharePage, ShareURLModal)
- `scanner/` - Barcode scanner component
- `layout/` - Layout wrappers (Header, BottomNav, Layout)
- `settings/` - Settings page (theme, backup, reset)
- `setup/` - `SetupPage` (first launch: passkey, password or no lock; encrypts cards left in clear by earlier versions) and `UnlockPage` (passkey and/or password on every launch, "forgot password" reset with the passkey or erase)
- `help/` - Help/documentation page

### State Management Pattern
- Custom React hooks in `src/hooks/` handle domain logic
- `useCards(unlocked)` - CRUD operations for cards; empty while the vault is locked. `App` holds the vault state (`none` / `locked` / `unlocked`) from `getVaultState()`
- `useHashRouter()` - Hash-based routing
- `useScanner()` - Barcode scanning with camera
- `useScreenAwake(active)` - Screen wake lock while a barcode is shown, three minutes at most
- All state updates use immutable patterns (spread operators, no mutation)

### Storage Layer (`src/lib/storage.ts`)
- IndexedDB via `idb` library for persistent storage
- **Mandatory** XChaCha20-Poly1305 encryption (pqbox) under the vault's **data key** (random, 256 bits), kept in a module variable while unlocked and stored only wrapped, once per way in: `createVault(password)` / `unlockVault(password)` derive the password's key (Argon2id, 64 MiB, 3 passes, 1 lane, in a Web Worker; the salt in the `vault` settings record, the costs constants of the format version in `crypto-format.ts`, never stored), which opens the data key wrapped in the record (`wrapped`, label `vault-key`); `lockVault()` forgets it (and the device key below). Card reads and writes throw `VaultLockedError` while locked. A 1.13 record has no `wrapped`: the password's key is the data key
- Biometric unlock (`src/lib/passkey.ts`, WebAuthn PRF, the only module touching `navigator.credentials`): `enablePasskeyUnlock(password)` seals the data key under HKDF(PRF output) in the `passkey` settings record; `unlockWithPasskey()` opens it; `disablePasskeyUnlock()`, `hasPasskeyUnlock()`. Unit tests mock `./passkey`; e2e tests use a CDP virtual authenticator with `hasPrf`
- No password: `createVaultWithPasskey()` makes a random key sealed under a new passkey only (`VaultMeta` with `kdf: 'none'`; `hasPassword()` false, `vaultKdf()` null, so `exportBackup(password)` needs a backup password). `setVaultPassword(newPassword, currentPassword?)` sets or changes the password: the vault gets a new data key and every card is re-sealed under it with the passkey record and the device key, through `writeAll` (one transaction); it confirms with the passkey when there is one (the session keeps the PRF key after a passkey unlock, so no second prompt), else with the current password. It also resets a forgotten password from the unlock screen
- No lock: `createVaultWithoutLock()` makes a random data key kept under `vaultDeviceKey` from the start. The last way in (password, passkey or device key) is never removed: `lockVault()` keeps a device key that is the only one, `setRememberDevice(false)` and `disablePasskeyUnlock()` refuse to remove it. Each decides on the `vault`, `passkey` and device key records read together, and `writeAll` (guard `settings` + `keepWayIn`) re-checks them in its transaction: another tab removing another way in meanwhile makes it decide again, and a write that would leave no way in is refused (`LastWayInError`) `enablePasskeyUnlock()` without a password seals the same data key under the passkey
- "Don't ask on this device": `setRememberDevice(true)` stores the data key's bytes under `vaultDeviceKey` (not `deviceKey`, which 1.12 deletes when it cannot use it: a rollback must not lose a vault's only way in); `getVaultState()` then opens the vault with it
- Each card is stored sealed (`{ v: 2, data }`, `data` a pqbox ciphertext object in base64), with the label `loyalty-card-vault/v2/card:<id>` as additional authenticated data (`LABELS` in `crypto-format.ts` lists every label: `<app>/v<format>/<purpose>`)
- **Migration from 1.12** (format version 1: PBKDF2-SHA256, AES-GCM, read by `legacy-crypto.ts`, the only WebCrypto module, kept indefinitely): `getVaultState()` (1.12 device key, a non-extractable `CryptoKey`), `unlockVault()` and `unlockWithPasskey()` open a 1.12 vault and call `migrateLegacyVault()`, which re-seals every card it can decrypt under a new data key and writes the cards, the vault record, the passkey record and the device key in one `writeAll` transaction, guarded by the 1.12 vault record (another tab changing it aborts). Failure: nothing changes. A way in not used yet keeps working through the `bridge` (the data key sealed under the 1.12 key): a password vault opened first by the passkey or the device key has `kdf: 'pbkdf2-sha256'` until the password is typed (then Argon2id), and a 1.12 passkey record works until it is used (then re-sealed). `pruneBridge()` drops the bridge once no 1.12 way in is left. Fixtures written by the 1.12 code (`src/test/fixtures/v1.12`, generator and frozen 1.12 modules in `src/test/legacy-1.12`) and by 1.13 (`src/test/fixtures/v1.13`) are tested in `src/lib/migration.test.ts`; `e2e/upgrade.spec.ts` builds 1.12 and upgrades a real browser profile through the service worker
- **Never delete what cannot be read**: setting up a vault (refused while any `vault` record exists, whatever its format: such a vault is never "none", and checked again in the transaction that records it) and every migration leave undecryptable records as they are. "Erase" (`clearAllData()`) is the only wipe, and the UI asks for `ERASE` typed and for the file to be checked (`components/ui/EraseConfirm`: a page is not told whether a download was saved, so nothing says it was) after offering a backup (Settings) or an encrypted copy (`exportEncryptedCopy()`, the records as stored without the device keys; `restoreEncryptedCopy()` puts them back on a device without a vault, from the setup page). `countUnreadableCards()` counts the records a backup leaves out: the reset dialog and the export say so. `importCardsRaw()` skips a card whose stored copy has a newer `updatedAt`, or that this version cannot read (`{ imported, skipped }`)
- **Only a failed check is a wrong key**: `unseal`/`unwrapKey` throw `DecryptionError` for another key, label or tampered data; anything else (pqbox failing to load, which is not cached: the next call retries) is another error. `opensVault()` returns false on `DecryptionError` only. A key kept on the device is never deleted for not opening the vault: only a write that stores its replacement removes one (`deviceKeyFor()`, `openWithDeviceKey()`); `isDeviceRemembered()` counts a key that opens the vault only
- **Tabs**: writes sealed under the session's key go through `writeForSession()`: the transaction checks that the vault record still has the session's check (the check is sealed once per data key: it names the key), or refuses (`VaultKeyChangedError`, the session ends). Re-keys, erases, set-ups and record changes are announced on the `loyalty-card-vault:vault` BroadcastChannel; other tabs end a session whose key is gone, and `onVaultChange()` makes `App` read `getVaultState()` again. Cards written or deleted are announced on the same channel (`onCardsChange()`: `useCards` reads them again), and `saveCard()` never overwrites a copy edited later than the one it is given. An edit goes through `editCard(id, updates, opened)`: the fields changed since the form opened are merged into the card as it is stored now, dated after it whatever the clocks say; the same field changed in both tabs throws `CardConflictError`, nothing is written and the edit page says what the other tab wrote. Cards of a share link go through `importNewBarcodes()`, which checks their barcodes against the whole store in the transaction that adds them. Work that reads cards then writes them (migration, re-seal, set-up, import) passes the cards it read to `writeAll`, which compares them in the transaction and retries (`retryOnCardsChange`) if another tab changed one
- **Passkeys of the former address** (`maxgfr.github.io/loyalty-card-vault/`, before the app's own domain): a passkey only answers its host, so `openFormerAddress()` (`passkey.ts`, to call in the click itself) opens `https://maxgfr.github.io/move/passkey.html` (repository `maxgfr.github.io`), which asks for it there and posts the PRF output back. The passkey record notes its host (`rpId`, absent from the records of 1.17 and earlier: the unlock page then shows a button for each address, prompts for nothing by itself, and `unlockWithPasskey()` notes the one that worked). `enablePasskeyUnlock()` replaces such a passkey by one of this address, in the write that stores the new record
- **Keys in memory** are cleared (`wipe()`) once no longer needed: the session's on lock, erase or re-key, password and PRF keys after use; `vaultKdf()` hands out a copy. An operation still running when its session ends (Lock Now, another unlock) never uses zeros: the 1.12 password and passkey record moves work on their own copies and write through `writeForSession`, and `seal`/`unseal`/`wrapKey` refuse a cleared (all-zero) key (`KeyClearedError`, never taken for a wrong key). The formats and labels (AAD) are unchanged
- `isVaultFormatSupported()`: false for a vault record of a newer version; `UnlockPage` then asks to update the app (`lib/app-update.ts`) and offers no erase
- `navigator.storage.persist()` is requested (best effort, never awaited) whenever a session opens
- **Content Security Policy** (`csp.ts`): injected into the built `index.html` by a Vite plugin (not in dev), sent by nginx in the Docker image. `E2E_BUILT=1 pnpm test:e2e` runs the e2e tests against the production build; `e2e/fixtures.ts` fails any test on a CSP violation. zip.js (encrypted Catima exports) loads its WebAssembly module from the app's own file (`configure({ wasmURI })` in `catima.ts`, precached by the service worker), not from a `data:` URL, so `connect-src` stays `'self'`
- `createVault` encrypts plain cards left by earlier versions in the same transaction that records the vault (all or nothing)
- Theme settings (light/dark/auto)
- `saveLastOpenCard(id | null)` / `getLastOpenCard()`: the card open when the app was closed (`lastOpenCardId` settings key, id only, not encrypted). `App` reopens it after the first unlock when the app was launched on the list, and clears it whenever the list is shown
- `clearAllData()` for complete reset (also locks): the only operation that deletes what it cannot read
- Settings stored separately from card data

### The User's Own Storage (`src/lib/sync.ts`)
- [localkeep](https://github.com/maxgfr/localkeep) keeps the cards on the user's GitHub repository or S3 bucket. `sync-switch.ts` (`localkeep/switch`) is all that loads at start: `sync.ts` and localkeep are imported once sync is set up or its panel opens
- A record is the opened card (`readCardsToSync()`), which localkeep encrypts under the key of its setup code; `writeSyncedCards()` seals what comes under this vault's key. Each device has its own vault, password and passkey: a change of password changes no record
- The keep exists only while the vault is open: `App` closes it at each `onVaultChange()`, whatever it shows. `keep.changed` makes it too: that is how a tab opened before another one set sync up starts syncing. All that localkeep stores on the device (its settings and token, safety copies) is sealed under `getSyncKey()` (its `atRest` option), a key kept in the `syncKey` settings record, sealed under the data key and again when that one changes
- A card that does not open is named (`unreadable`) and skipped: neither sent nor deleted there, and the panel says how many. A locked vault, or one whose key changed, makes `read` fail: never an empty list
- Opening a card is no change of it: `markCardUsed()` writes the `lastUsed` settings record (sealed, id → time) and never the card. `lastUsedAt` in a card is what earlier versions wrote: still read, not synced
- `mergeCards()` dates a card that neither device had after both, so that a backup of one of them does not pass for it; `importCardsRaw()` keeps the stored card when another one has its date. `writeSyncedCards()` does the same for a version put back, older than the card it replaces
- Nothing in a record is `undefined`: a sealed one (JSON) drops it, and the difference would pass for an edit
- Every write calls `announce()`, which tells the keep; `clearAllData()` makes it forget everything first, and erases nothing when that fails
- Its requests leave from `localkeep.html`, a page with a policy of its own that `localkeep/vite` takes from the package: `connect-src` stays `'self'`
- `e2e/sync.spec.ts` runs it against a GitHub in memory (`e2e/fake-github.ts`)

### Encrypted URL Sharing (`src/lib/share-url.ts`)
**Flow**: Create share URL → Generate 16-char password (80 bits) → Encrypt cards → Encode as base64 → URL format `#/share/{encoded}`

Key functions:
- `createShareURL(cards)` - Returns `{ url, password }`, the password formatted for display in groups of 4 (`ABCD-EFGH-JKMN-PQRS`, `formatSharePassword`)
- `decodeShareURL(encoded, password)` - Returns decrypted cards; the password goes through `normalizeSharePassword` (uppercase, no hyphens or spaces) before the key is derived, which leaves the 6-character passwords of earlier links unchanged
- Uses `crypto.ts`: XChaCha20-Poly1305 under Argon2id(password) with the label `loyalty-card-vault/v2/share`; links of 1.12 and earlier (PBKDF2, AES-GCM, 6-character password) still open through `legacy-crypto.ts`; a payload of another version is refused before any work
- Password contains only unambiguous characters (no 0/O, 1/I): 32 symbols, 5 bits each, mapped from random bytes without bias

### Validation (`src/lib/validation.ts`)
- Zod schemas for runtime type checking
- Barcode format validation (QR_CODE, EAN_13, UPC_A, CODE_128, CODE_39, DATA_MATRIX, etc.)

### Barcode Scanning (`src/lib/scanner.ts`)
- ZXing browser library for camera-based scanning
- Multiple format support
- Auto-detection of store names from barcode data
- `mapZXingFormat()` maps ZXing's `BarcodeFormat` (a numeric enum: pass `result.getBarcodeFormat()`, never its `toString()`) or a format name to the app's format; a format the app cannot render falls back to `QR_CODE`, logged

### Barcode Rendering (`src/components/cards/CardBarcode.tsx`)
- bwip-js library for rendering barcodes on canvas
- Supports all major barcode formats
- Used in card detail view and export image
- `src/lib/barcode-render.ts` (`BWIP_BCID`, `bwipBcid()`): the bwip-js symbology of each format, shared by both

### Testing Setup
- Unit tests: Vitest with jsdom environment
- Test setup: `src/test/setup.ts` (auto-cleanup after each test, @testing-library/jest-dom)
- Component testing: React Testing Library
- Test utilities: mocks for IndexedDB and crypto
- All tests use immutable patterns and proper act() wrapping for async updates

## Important Implementation Notes

### Build Configuration
- Vite 8, which bundles with **Rolldown**
- Vite PWA plugin with Workbox for service worker
- Base path: `/` (GitHub Pages serves the app at https://loyalty-card-vault.maxgfr.fr/)
- React Compiler enabled via `babel-plugin-react-compiler`, run by `@rolldown/plugin-babel` (`reactCompilerPreset()`)

### Encryption Flow
1. Encryption is **mandatory**: setup creates the vault with a passkey (no password) when the device has a platform authenticator, with a password, or with no lock (the key kept on the device). A forgotten password is reset with the passkey when there is one; otherwise it cannot be recovered
2. Neither the password nor the derived key is persisted; the key lives in memory while unlocked
3. Each card is sealed with XChaCha20-Poly1305 (pqbox) under the vault key before IndexedDB storage
4. Every launch shows the unlock screen (it prompts for the passkey by itself when one is set up, except right after "Lock Now"), unless "Don't ask on this device" is on; "Lock Now" in Settings forgets the key and turns that off
5. Backups are always exported encrypted (`BackupData` with an `EncryptedPayload` that the master password opens; see README). Import detects the format from the file: plain (earlier versions), encrypted by 1.12 (PBKDF2, AES-GCM, rounds bounded) or encrypted (asks for the password when it is not this vault's)

### Theme System
- Settings stored in IndexedDB (`theme` key, not encrypted: preferences only)
- Options: `light`, `dark`, `auto`
- `auto` mode respects `prefers-color-scheme` media query
- CSS classes applied to document root: `theme-light`, `theme-dark`, `theme-auto`

### Share URL Format
```
https://example.com/app#share/{base64-encoded-encrypted-data}
```
- URL contains encrypted card data (base64 encoded)
- Password (16 chars, 80 bits, shown as `ABCD-EFGH-JKMN-PQRS`) shared separately via secure channel
- Recipient opens URL → enters password → cards imported

### Data Reset
- `clearAllData()` in storage.ts deletes all cards, settings and the vault record
- User must go through setup again after reset
- Confirmation modal required before reset

### Custom Hook Pattern
All custom hooks follow this structure:
- Accept config/params
- Return state + operations
- Use useCallback for operations to maintain referential equality
- Handle errors with try/catch, throw descriptive errors

### Type Definitions
Core types in `src/types/index.ts`:
- `LoyaltyCard` - Main card entity
- `Route` - Hash-based route types (includes `share` route)
- `ScanResult` - Barcode scan result
- `EncryptedPayload` - data encrypted under a password (`{ v: 2, salt, data, key? }`; the Argon2id costs are those of format version 2; `key` is the vault's data key wrapped under the master password's key, in backups of a password vault)
- Barcode format types

## Development Workflow Notes

- Barcode scanning requires HTTPS or localhost for camera access
- PWA testing requires serving over HTTPS (or localhost)
- IndexedDB data persists across sessions - clear browser storage for fresh testing
- A full page load locks the vault (the key is in memory only): in e2e tests navigate with `location.hash`, not `page.goto`, once unlocked
- When modifying share logic, test full cycle (create URL → decode → import)
- When modifying theme, test all three modes (light/dark/auto)
