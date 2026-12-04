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

**Package Manager**: pnpm (with Rolldown override configured in package.json)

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
- All state updates use immutable patterns (spread operators, no mutation)

### Storage Layer (`src/lib/storage.ts`)
- IndexedDB via `idb` library for persistent storage
- **Mandatory** XChaCha20-Poly1305 encryption (pqbox): `createVault(password)` / `unlockVault(password)` derive the vault key (Argon2id, 64 MiB, 3 passes, 1 lane, in a Web Worker; the salt in the `vault` settings record, the costs constants of the format version in `crypto-format.ts`, never stored) and keep it in a module variable; `lockVault()` forgets it (and the `deviceKey` below). Card reads and writes throw `VaultLockedError` while locked
- Biometric unlock (`src/lib/passkey.ts`, WebAuthn PRF, the only module touching `navigator.credentials`): `enablePasskeyUnlock(password)` seals the vault key's raw bytes under HKDF(PRF output) in the `passkey` settings record; `unlockWithPasskey()` opens it; `disablePasskeyUnlock()`, `hasPasskeyUnlock()`. Unit tests mock `./passkey`; e2e tests use a CDP virtual authenticator with `hasPrf`
- No password: `createVaultWithPasskey()` makes a random key sealed under a new passkey only (`VaultMeta` with `kdf: 'none'`; `hasPassword()` false, `vaultKdf()` null, so `exportBackup(password)` needs a backup password). `setVaultPassword(newPassword, currentPassword?)` sets or changes the password: every card is re-sealed under the new key with the passkey record and the device key, through `writeAll` (one transaction); it confirms with the passkey when there is one (the session keeps the PRF key after a passkey unlock, so no second prompt), else with the current password. It also resets a forgotten password from the unlock screen
- No lock: `createVaultWithoutLock()` makes a random key kept under `deviceKey` from the start. The last way in (password, passkey or device key) is never removed: `lockVault()` keeps a device key that is the only one, `setRememberDevice(false)` and `disablePasskeyUnlock()` refuse to remove it. `enablePasskeyUnlock()` without a password gives such a vault a new random key (cards re-sealed through `writeAll`)
- "Don't ask on this device": `setRememberDevice(true)` stores the key's bytes under `deviceKey`; `getVaultState()` then opens the vault with it
- Each card is stored sealed (`{ v: 2, data }`, `data` a pqbox ciphertext object in base64), with the label `loyalty-card-vault/v2/card:<id>` as additional authenticated data (`label()` in `crypto-format.ts` builds every label: `<app>/v<format>/<purpose>`). Records of any other version (version 1 was PBKDF2, AES-GCM) are not read: such a vault counts as none, and creating a vault removes what it left
- `createVault` encrypts plain cards left by earlier versions in the same transaction that records the vault (all or nothing)
- Theme settings (light/dark/auto)
- `saveLastOpenCard(id | null)` / `getLastOpenCard()`: the card open when the app was closed (`lastOpenCardId` settings key, id only, not encrypted). `App` reopens it after the first unlock when the app was launched on the list, and clears it whenever the list is shown
- `clearAllData()` for complete reset (also locks)
- Settings stored separately from card data

### Encrypted URL Sharing (`src/lib/share-url.ts`)
**Flow**: Create share URL → Generate 16-char password (80 bits) → Encrypt cards → Encode as base64 → URL format `#/share/{encoded}`

Key functions:
- `createShareURL(cards)` - Returns `{ url, password }`, the password formatted for display in groups of 4 (`ABCD-EFGH-JKMN-PQRS`, `formatSharePassword`)
- `decodeShareURL(encoded, password)` - Returns decrypted cards; the password goes through `normalizeSharePassword` (uppercase, no hyphens or spaces) before the key is derived, which leaves the 6-character passwords of earlier links unchanged
- Uses `crypto.ts`: XChaCha20-Poly1305 under Argon2id(password) with the label `loyalty-card-vault/v2/share`; a payload of another version is refused before any work
- Password contains only unambiguous characters (no 0/O, 1/I): 32 symbols, 5 bits each, mapped from random bytes without bias

### Validation (`src/lib/validation.ts`)
- Zod schemas for runtime type checking
- Barcode format validation (QR_CODE, EAN_13, UPC_A, CODE_128, CODE_39, DATA_MATRIX, etc.)

### Barcode Scanning (`src/lib/scanner.ts`)
- ZXing browser library for camera-based scanning
- Multiple format support
- Auto-detection of store names from barcode data

### Barcode Rendering (`src/components/cards/CardBarcode.tsx`)
- bwip-js library for rendering barcodes on canvas
- Supports all major barcode formats
- Used in card detail view and export image

### Testing Setup
- Unit tests: Vitest with jsdom environment
- Test setup: `src/test/setup.ts` (auto-cleanup after each test, @testing-library/jest-dom)
- Component testing: React Testing Library
- Test utilities: mocks for IndexedDB and crypto
- All tests use immutable patterns and proper act() wrapping for async updates

## Important Implementation Notes

### Build Configuration
- Uses **Rolldown** (via `rolldown-vite` override) for faster builds
- Vite PWA plugin with Workbox for service worker
- Base path: `/loyalty-card-vault/` (GitHub Pages deployment)
- React Compiler enabled via Babel plugin

### Encryption Flow
1. Encryption is **mandatory**: setup creates the vault with a passkey (no password) when the device has a platform authenticator, with a password, or with no lock (the key kept on the device). A forgotten password is reset with the passkey when there is one; otherwise it cannot be recovered
2. Neither the password nor the derived key is persisted; the key lives in memory while unlocked
3. Each card is sealed with XChaCha20-Poly1305 (pqbox) under the vault key before IndexedDB storage
4. Every launch shows the unlock screen (it prompts for the passkey by itself when one is set up, except right after "Lock Now"), unless "Don't ask on this device" is on; "Lock Now" in Settings forgets the key and turns that off
5. Backups are always exported encrypted (`BackupData` with an `EncryptedPayload` that the master password opens; see README). Import detects the format from the file: plain (earlier versions) or encrypted (asks for the password when it is not this vault's)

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
- `EncryptedPayload` - data encrypted under a password (`{ v: 2, salt, data }`; the Argon2id costs are those of format version 2)
- Barcode format types

## Development Workflow Notes

- Barcode scanning requires HTTPS or localhost for camera access
- PWA testing requires serving over HTTPS (or localhost)
- IndexedDB data persists across sessions - clear browser storage for fresh testing
- A full page load locks the vault (the key is in memory only): in e2e tests navigate with `location.hash`, not `page.goto`, once unlocked
- When modifying share logic, test full cycle (create URL → decode → import)
- When modifying theme, test all three modes (light/dark/auto)
