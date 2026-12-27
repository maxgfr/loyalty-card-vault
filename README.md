# 🎫 Loyalty Card Vault

Keep your loyalty cards on your phone: scan the barcode of each card, show it at the till, and share a card by an encrypted link. An installable web app (PWA) that encrypts everything on the device.

**→ [loyalty-card-vault.maxgfr.fr](https://loyalty-card-vault.maxgfr.fr/)**

![PWA](https://img.shields.io/badge/PWA-Ready-brightgreen)
![React 19](https://img.shields.io/badge/React-19-blue)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue)
![Tests](https://img.shields.io/badge/Tests-Vitest%20%2B%20Playwright-success)

[![Demo: a plastic loyalty card is scanned with the camera, saved with a name and a color, shown at the till, then shared by link](docs/demo.webp)](https://loyalty-card-vault.maxgfr.fr/)

## ✨ Features

### 🔐 Security First
- **Encrypted at rest**: Every card is encrypted on your device with XChaCha20-Poly1305 before it reaches IndexedDB, under a key derived from your password with Argon2id, via [pqbox](https://github.com/maxgfr/pqbox)
- **Passwordless Option**: On a device with Touch ID, Face ID or a fingerprint reader, create the vault with a passkey and no password (a password can be added later)
- **Password Protection**: Or a password, asked on every launch unless biometric unlock is on
- **No Lock Option**: Or no lock at all: the app opens straight away on this device (cards still encrypted, the key kept on the device; see the trade-off below). A password or biometrics can be added later
- **Biometric Unlock**: Optionally open the app with Touch ID, Face ID or a fingerprint (a passkey) instead of typing the password
- **Don't Ask on This Device**: Optionally keep the vault unlocked on a device you trust (see the trade-off below)
- **On Your Device**: Everything is stored locally in IndexedDB; nothing leaves the device unless you share a card or set up your own storage, and it is then encrypted first
- **Lock/Unlock Vault**: Neither the password nor the key is ever stored (unless you choose "Don't ask on this device"); the key lives in memory until you lock or close the app
- **Forgotten password**: With biometric unlock on, "Forgot your password?" unlocks with it and lets you choose a new password, cards kept. Without it, the password cannot be recovered: the vault can only be erased to start over
- **Change Password**: Settings → Password re-encrypts every card under the new password, all at once

### 📱 Card Management
- **Barcode Scanning**: Camera-based scanning with ZXing (QR, EAN-13, UPC-A, CODE-128, etc.)
- **Scan a Photo**: Or read the barcode from a photo or a screenshot, on the device, when the camera is not an option
- **Smart Detection**: Suggests known stores as you type a name (with their color and tags), and guesses the format of a number typed by hand
- **Visual Cards**: Beautiful card UI with customizable colors
- **Tags & Search**: Organize with tags and search by name/store
- **Flip Cards**: Front shows card info, back shows barcode
- **Screen Stays On**: While a barcode is shown, the screen does not dim or turn off, for three minutes (where the browser allows it)
- **Reopens Your Last Card**: The card that was open when you closed the app opens again on the next launch (the list, if that was what you had open)

### 📤 Encrypted URL Sharing
- **Share via URL**: Generate encrypted URLs for sharing cards
- **Separate Password**: random 16-character password (80 bits, shown as `ABCD-EFGH-JKMN-PQRS`) shared separately
- **Easy Import**: Recipients enter password to import shared cards; a card already in their vault (same barcode) is not added twice
- **One System**: Same mechanism for single card or multiple cards

### 💾 Backup & Restore
- **Export Backup**: Download a JSON backup file encrypted with your master password
- **Last Backup**: Settings says when the download of the last one was started on this device. A web page is not told whether a download was saved: check that you have the file
- **Import Backup**: Restore a backup; one exported from another vault asks for the password it was exported with. Unencrypted backups from earlier versions still import. A card edited on this device since the backup was made is kept, not overwritten (the import says how many)
- **Theme Switcher**: Light / Dark / Auto theme options
- **Reset Data**: Complete data reset, only after typing `ERASE` and ticking that the file with your cards was checked (or is not needed), with a backup offered first. Records that this version cannot read are counted there: a backup leaves them out, an encrypted copy holds them. On the unlock screen (a forgotten password, a lost passkey), an encrypted copy of the vault is offered before erasing: "Restore an Encrypted Copy" at setup puts it back as it was, and it opens with its password or passkey

### ☁️ Your Own Storage (optional)
- **Same Cards on Every Device**: Settings can keep the cards on a storage of yours (a private GitHub, GitLab or Codeberg repository, S3, WebDAV, or a folder that Google Drive or iCloud syncs), with [localkeep](https://github.com/maxgfr/localkeep). Off until you set it up: until then nothing of it runs, and no request leaves for anywhere but the app's own address. Its files (about 100 kB) are downloaded with the app's, so that it works offline
- **Every Device Its Own Lock**: a new device chooses its password, biometrics or no lock first, then gets the cards with the setup code ("I Already Have Cards on My Storage" on the first screen). A device that already has cards keeps them, and its password. The setup code is all it takes to read the copy, the access to the storage included: keep it as you would a password
- **Nothing Is Lost Silently**: a card edited on two devices keeps both changes; when both changed the same field the most recent shows, and the other can be put back from the panel. A card deleted on one device stays deleted, even if the other one opened it since. A damaged card is neither sent nor taken for a deleted one
- **Not Kept There**: when each card was last opened, which orders the list on each device

### 🖼️ Export
- **Export as Image**: Save card as PNG image
- **Clipboard Fallback**: Automatic fallback for unsupported browsers

## 🚀 Tech Stack

- **React 19** - UI framework with React Compiler
- **TypeScript** - Type safety
- **Vite (Rolldown)** - Lightning-fast build tool
- **IndexedDB** - Local encrypted storage
- **ZXing** - Barcode scanning
- **bwip-js** - Barcode rendering
- **pqbox** - All the cryptography (Argon2id, XChaCha20-Poly1305, HKDF-SHA-256), compiled to WebAssembly
- **Vitest** - Unit testing, **Playwright** - end-to-end tests
- **PWA** - Installable with offline support

## 📦 Installation

```bash
# Install dependencies
pnpm install

# Start development server
pnpm dev

# Build for production
pnpm build

# Preview production build
pnpm preview
```

## 🧪 Testing

```bash
# Run all tests
pnpm test

# Run tests with UI
pnpm test:ui

# Run tests with coverage
pnpm test:coverage

# Lint code
pnpm lint
```

## 📱 PWA Installation

The app can be installed on mobile devices and desktop:

1. Open the app in a browser
2. Look for "Install" or "Add to Home Screen" prompt
3. Follow browser-specific installation steps

## 🔒 Security Features

### Encryption
- **Library**: every cryptographic operation goes through [pqbox](https://github.com/maxgfr/pqbox) (`pqbox` on npm, Rust compiled to WebAssembly and loaded on first use); the app implements none itself. The only exception is reading the format of 1.12 and earlier (see [Cryptography outside pqbox](#cryptography-outside-pqbox))
- **Algorithm**: XChaCha20-Poly1305 with a 256-bit key and a fresh random 192-bit nonce for every write; each sealed value is bound to a label naming the app, the format version and the purpose (`loyalty-card-vault/v2/card:<id>`, `…/v2/backup`, `…/v2/share`, `…/v2/vault-check`, `…/v2/vault-key`, `…/v2/passkey`, `…/v2/legacy-bridge`; all listed in `src/lib/crypto-format.ts`), authenticated with it, so a value cannot pass for another. 256-bit symmetric encryption is considered resistant to quantum computers
- **Keys**: the cards are sealed under the vault's data key, 256 random bits that exist in clear only in the page's memory while the vault is unlocked. It is stored wrapped once per way in: under the master password's key, under the passkey's key, or (only if you choose it) as is on the device
- **Key Derivation**: Argon2id, 64 MiB of memory, 3 passes, 1 lane (pqbox's defaults), random salt per vault, run in a Web Worker. The costs belong to the format version (2): they are never stored, nor read from a vault, a backup or a link
- **Password Requirements**: Minimum 8 characters with letter + number
- **Storage**: IndexedDB (`loyalty-card-vault`) holds the sealed cards (`{ v: 2, data }`, `data` being pqbox's ciphertext object in base64) and the vault record (`{ version: 2, kdf: "argon2id", salt, wrapped, check }`: `wrapped` is the data key sealed under the key Argon2id derives from the password and `salt`, `check` a value sealed under the data key to recognise it). Neither the password nor a key is stored in clear (except the device key below, when chosen)
- **No lock (optional)**: the data key, kept on the device from the start as with "don't ask on this device" (same trade-off). It is the vault's only way in, so it is never removed (Lock Now keeps it) until a password or a passkey is added
- **No password (optional)**: a vault created with a passkey has its data key sealed under the passkey's PRF output only (the `vault` record says `kdf: "none"`). Setting a password later, or changing it, gives the vault a new data key and re-encrypts every card under it, in one transaction (the passkey record and the device key follow), so that nothing the previous password opened (an old copy, an old backup) opens the vault any more
- **Upgrading from plain cards**: cards saved unencrypted by earlier versions are encrypted when you set your password, in one transaction: if it fails, nothing changes
- **Its own origin**: the app is served from `loyalty-card-vault.maxgfr.fr`, so no other site can read its storage. Data left at its first address, `maxgfr.github.io/loyalty-card-vault`, stays on an origin shared with other sites: they see ciphertext only, unless the key is kept on the device
- **Biometric unlock (optional)**: a passkey on the device's platform authenticator (Touch ID, Face ID, Android fingerprint, Windows Hello), used for its WebAuthn PRF output only (nothing goes to a server). The data key is sealed (XChaCha20-Poly1305) under HKDF-SHA-256(PRF output) and stored in the `passkey` settings record with the credential id and PRF salt; only the authenticator, after verifying you, can give that output back. Turning it on asks for the password, to confirm it is you. A passkey only answers the address it was made at: a vault copied from `maxgfr.github.io` with `move.html` opens with its passkey through a window of that address (`https://maxgfr.github.io/move/passkey.html`), which gives the secret back to this app only. A passkey for the new address is then offered, and the window is no longer needed. Needs passkeys with PRF: Safari / iOS 18+, Chrome 132+, Firefox 135+. The password keeps working
- **Don't ask on this device (optional)**: the data key itself is kept in the `vaultDeviceKey` settings record, and the app opens unlocked. Anyone who can use the device, and any script of the app's origin, can then decrypt the cards. Lock Now turns it off
- **Keys are never deleted on a failure**: a key kept on the device is only replaced by a write that stores its successor, never removed because it could not be checked (pqbox failing to load, for instance, is an error, not a wrong key)
- **Two tabs editing the same card**: what each one changed is kept. The same field changed in both is not decided for you: nothing is saved, the edit page shows what the other tab wrote, and saving again replaces it
- **Several tabs**: a tab only writes under the key the vault still uses, checked in the same transaction. When another tab changes the password (a new data key) or erases the vault, it tells the others (BroadcastChannel): they lock, or open again with the device key
- **Your own storage (optional)**: what is sent is the cards, encrypted end to end by localkeep under a random key. The setup code holds that key and the access to the storage: whoever has it reads the cards. The password, the passkey, the keys of the vault, the settings and when each card was last opened (`lastUsed` settings record, sealed) are not sent. On the device, all that localkeep stores (the token of the storage, its safety copies) is sealed under a key that the vault keeps, itself sealed (`syncKey` settings record): it opens with the vault, and a new password seals that key again. The requests leave from a page of their own (`localkeep.html`), so the app's `connect-src` stays `'self'`
- **Content Security Policy**: the built page allows the app's own scripts only (plus `'wasm-unsafe-eval'` for pqbox's WebAssembly), no inline script, no plugin (`csp.ts`; a `<meta>` tag on GitHub Pages, a header in the Docker image)
- **Nothing of a card outside the vault**: a scanned barcode goes to the form in memory, never in the address nor the browser's history, and the selected tag is forgotten when the vault locks
- **Persistent storage**: once the vault is created or opened, the app asks the browser not to evict its storage when space runs low
- **A vault from a newer version** is never offered for erasing: the app asks to be updated, and keeps the cards

### Vaults, backups and links of earlier versions
Nothing written by an earlier version is refused or deleted:
- **A 1.12 vault** (PBKDF2-SHA256 and AES-GCM) opens as before, with the same password, the same passkey, or straight away with the key kept on the device. That first unlock moves it to the current format: every card is decrypted with the 1.12 key and sealed under a new data key, and the vault record, the passkey record (when the passkey was used) and the device key (when there is one) are written in one transaction. If anything fails, nothing changes and the 1.12 vault opens again next time. A record that cannot be decrypted is kept as it is
- **A way in that was not used yet keeps working.** The password cannot be turned into an Argon2id key without being typed, and a 1.12 passkey record only gives the 1.12 key. Until each is used once, the data key is also sealed under the 1.12 key (`bridge` in the vault record, AES-GCM as 1.12 sealed everything): the password then still opens the vault through PBKDF2 (`kdf: "pbkdf2-sha256"`, the 1.12 salt and rounds), and the 1.12 passkey record still opens it. Typing the password wraps the data key under Argon2id; using the passkey seals it again under the passkey. The bridge is removed as soon as no 1.12 way in is left. Until then the password is as strong as it was in 1.12 (PBKDF2, 600,000 rounds), and a backup of such a vault asks for a password of its own
- **A 1.13.0 or 1.13.1 vault** (pqbox, the password's key sealing the cards itself) opens as it is
- **Backups and share links** made by 1.12 and earlier still import and open with their password (6 characters for links); their PBKDF2 round count is bounded (1,000,000) before any work
- Going back to 1.12 after the move cannot open the vault, but cannot damage it either: the device key is kept under a name 1.12 never touches

### Backup file format
```json
{ "version": 2, "exportedAt": 1730000000000, "encrypted": true,
  "cards": { "v": 2, "salt": "…", "key": "…", "data": "…" } }
```
`cards.data` is pqbox's XChaCha20-Poly1305 ciphertext object (base64), with the label `loyalty-card-vault/v2/backup` as additional data. It decrypts to the JSON array of cards. From a vault with a password, `data` is sealed under the vault's data key and `key` is that data key wrapped under the key Argon2id derives from the master password and `salt` (label `…/v2/vault-key`), so the master password opens the file in any vault. From a vault without a password, there is no `key`: `data` is sealed directly under the key Argon2id derives from a password chosen for that backup and `salt`. The Argon2id costs are those of format version 2 (64 MiB, 3 passes, 1 lane). Any other version (of the file or of `cards`) is refused before any key is derived, except version 1 (1.12 and earlier, see above). Share links use the payload without `key`, under their 16-character password (80 bits): the key is derived from it uppercased, without hyphens or spaces, so it may be typed either way.

### Cryptography outside pqbox
- **WebCrypto (PBKDF2-SHA256, AES-256-GCM, HKDF-SHA-256)**, in `src/lib/legacy-crypto.ts` only: reading what 1.12 and earlier wrote, which that format imposes (a 1.12 device key is a non-extractable WebCrypto key that only WebCrypto can use). It writes one thing: the bridge above, the data key sealed under a vault's 1.12 key, removed once no 1.12 way in is left
- **WebAuthn** (passkeys): the authenticator does its own cryptography; the app uses only its PRF output
- **zip.js**: password-protected Catima archives, a format imposed by Catima's export

### Privacy
- ✅ No telemetry or analytics
- ✅ No third-party services (except a storage of your own, if you set one up)
- ✅ Fully offline-capable
- ✅ Data never leaves your device, unless you back up, share or set up your own storage; it is then encrypted first

## 🎨 UI Features

- **Theme Options**: Light / Dark / Auto (system preference)
- **Responsive Design**: Works on mobile, tablet, and desktop
- **Touch-Optimized**: Tap to flip a card, large targets, no zoom on the fields
- **Smooth Animations**: Card flips, transitions, and hover effects
- **Accessible**: Named fields and dialogs, keyboard access, reduced motion

## 📤 Share Protocol

The encrypted URL sharing works as follows:

1. **Sender** selects card(s) to share
2. App generates encrypted URL + a random 16-character password (80 bits), shown in groups of 4 (`ABCD-EFGH-JKMN-PQRS`)
3. Sender shares URL via any channel (email, messaging, QR)
4. Sender shares password separately (secure channel)
5. **Recipient** opens URL, enters password (hyphens, spaces and letter case don't matter)
6. Cards are decrypted and imported into recipient's vault


## 🛠️ Development

### Build Configuration
- **Vite 8**: Builds with the Rolldown bundler
- **React Compiler**: Automatic optimization with babel-plugin-react-compiler (through @rolldown/plugin-babel)
- **PWA Plugin**: Service worker generation with Workbox
- **Base Path**: `/` (GitHub Pages serves the app at https://loyalty-card-vault.maxgfr.fr/)

### Code Quality
- **ESLint**: Code linting with React hooks rules
- **TypeScript**: Strict type checking
- **Immutability**: All state updates use immutable patterns
- **Testing**: Comprehensive test suite with Vitest

## 📝 License

MIT