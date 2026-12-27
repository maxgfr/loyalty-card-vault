## [1.18.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.17.6...v1.18.0) (2026-12-27)

### Features

* keep the cards on your own GitHub or S3 storage ([3fb0959](https://github.com/maxgfr/loyalty-card-vault/commit/3fb09593544c7f7c88ae79c2d8e2ca6e09c0b442))

### Bug Fixes

* **catima:** ask again for every wrong password ([2453711](https://github.com/maxgfr/loyalty-card-vault/commit/2453711df440f12bbdbddbe914321887b42a7d74))
* keep a canceled scan, a paused sync and a restored card as the user left them ([df72a00](https://github.com/maxgfr/loyalty-card-vault/commit/df72a002bed957ec4391543aea5a59d08eb53a9e))
* **privacy:** keep the scanned barcode and the selected tag in memory ([5e66e24](https://github.com/maxgfr/loyalty-card-vault/commit/5e66e245926ffd2330a12cc4fd8114c1b5b7ddad))

### Documentation

* show the app in a short film ([678286b](https://github.com/maxgfr/loyalty-card-vault/commit/678286be59cf7d3ff9599feb67c08dcfda95f419))

## [1.17.6](https://github.com/maxgfr/loyalty-card-vault/compare/v1.17.5...v1.17.6) (2026-12-24)

### Bug Fixes

* write the digits of EAN and UPC barcodes off the bars ([d8aab06](https://github.com/maxgfr/loyalty-card-vault/commit/d8aab06b3cfc8ba17e3f7193dce0cdbe3c633bba))

### Documentation

* show the app in a short film ([e97e17b](https://github.com/maxgfr/loyalty-card-vault/commit/e97e17b5768f1e2a8154c2ab948c7d08eea3b389))

## [1.17.5](https://github.com/maxgfr/loyalty-card-vault/compare/v1.17.4...v1.17.5) (2026-12-24)

### Bug Fixes

* **catima:** say what to do when the app was updated before a zip import ([680f6d4](https://github.com/maxgfr/loyalty-card-vault/commit/680f6d4eae46350a70f1a274e38567a3b18084fe))

## [1.17.4](https://github.com/maxgfr/loyalty-card-vault/compare/v1.17.3...v1.17.4) (2026-12-24)

### Bug Fixes

* **cards:** opening a card never brings back one deleted in another tab ([7f491e3](https://github.com/maxgfr/loyalty-card-vault/commit/7f491e337c82132b03ba80efa1d68131e1ee9d21))
* **catima:** keep the spaces that are part of a barcode ([1567f9e](https://github.com/maxgfr/loyalty-card-vault/commit/1567f9e2cc96b3b560fab736e2bb5e7faf0c92a1))
* **update:** reload into the new version, not the one it replaces ([62b81f3](https://github.com/maxgfr/loyalty-card-vault/commit/62b81f31cea812122cad1e9e4ebce6cfb71fe6f7))
* **vault:** do not call a vault lost when it could not be locked ([0767572](https://github.com/maxgfr/loyalty-card-vault/commit/0767572b695c34fa2d92140adcbfc91217b45d41))
* **vault:** forget the last tag chosen when the vault is erased ([6a8543d](https://github.com/maxgfr/loyalty-card-vault/commit/6a8543dc19c00a76198d0516282bac5d9e2214fa))
* **vault:** unlock a vault whose page was open while the app updated ([a0d0817](https://github.com/maxgfr/loyalty-card-vault/commit/a0d0817b1de8db3f6a35c945eebf21909ca9743a))

## [1.17.3](https://github.com/maxgfr/loyalty-card-vault/compare/v1.17.2...v1.17.3) (2026-12-24)

### Bug Fixes

* **deps:** bump [@zip](https://github.com/zip).js/zip.js ([#65](https://github.com/maxgfr/loyalty-card-vault/issues/65)) ([a2e9a36](https://github.com/maxgfr/loyalty-card-vault/commit/a2e9a365e07f94cef25b3c97b1dfe3c1c7017899))

## [1.17.2](https://github.com/maxgfr/loyalty-card-vault/compare/v1.17.1...v1.17.2) (2026-12-24)

### Bug Fixes

* move "Tap to flip" off the label of the card ([d79fef6](https://github.com/maxgfr/loyalty-card-vault/commit/d79fef690791f679244d74d2d9789e9678dbeb23))

## [1.17.1](https://github.com/maxgfr/loyalty-card-vault/compare/v1.17.0...v1.17.1) (2026-12-23)

### Bug Fixes

* open a vault copied from the former address with its passkey ([00777ec](https://github.com/maxgfr/loyalty-card-vault/commit/00777ec8e914210dc4304e6030b31a07c4e00a8f))

## [1.17.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.16.1...v1.17.0) (2026-12-23)

### Features

* keep the screen on while a barcode is shown ([489e86d](https://github.com/maxgfr/loyalty-card-vault/commit/489e86d5a1319209acc4850170c95ed0014f192b))

## [1.16.1](https://github.com/maxgfr/loyalty-card-vault/compare/v1.16.0...v1.16.1) (2026-12-23)

### Bug Fixes

* tell who opens a share link first that cards are waiting ([96aebb4](https://github.com/maxgfr/loyalty-card-vault/commit/96aebb4986993ec8c70bffcc5242e32ee1fa4bd2))

## [1.16.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.15.0...v1.16.0) (2026-12-23)

### Features

* describe the site to search engines ([58a36a5](https://github.com/maxgfr/loyalty-card-vault/commit/58a36a52a3362b9cba3a4be415c0b5c60e58ce02))

## [1.15.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.8...v1.15.0) (2026-12-23)

### Features

* serve the site from its own domain ([04adedb](https://github.com/maxgfr/loyalty-card-vault/commit/04adedb89a2f65b741deb2dc7937a147cd3568c2))

### Bug Fixes

* add the cards of a link once when two tabs import it together ([dd9cb2f](https://github.com/maxgfr/loyalty-card-vault/commit/dd9cb2f02d8f5676b71ed7e07f2dbdcd17eab330))
* ask whether the file was saved before erasing, never say that it was ([b91f6b6](https://github.com/maxgfr/loyalty-card-vault/commit/b91f6b6cf8510ea90bcded206b94001d8b5e7ca4))
* keep an edit made in another tab, and one of a card dated in the future ([692af9b](https://github.com/maxgfr/loyalty-card-vault/commit/692af9be5780f48887945ec98dba02412a8d2c0a))
* keep the spaces typed for a text format chosen by hand ([0f65e70](https://github.com/maxgfr/loyalty-card-vault/commit/0f65e70612535b0a765ded89c858571a0673de63))
* open the right card when its id holds a slash or a question mark ([e769030](https://github.com/maxgfr/loyalty-card-vault/commit/e769030dda6b73e4dd6905e5f849c59a25e03efe))
* read the day of a Catima date in any time zone ([62a8e03](https://github.com/maxgfr/loyalty-card-vault/commit/62a8e03b0d9a6d5e8f4f680a1d6272b5f8b6b959))
* say which records a backup leaves out before the vault is erased ([4d87409](https://github.com/maxgfr/loyalty-card-vault/commit/4d874094a10e9fec90734b5cc93fdc999ddf3c63))

## [1.14.8](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.7...v1.14.8) (2026-12-23)

### Bug Fixes

* do not blame a card's number when it is the drawing that fails ([1b4f865](https://github.com/maxgfr/loyalty-card-vault/commit/1b4f865f856179c8b669279c6d81a741e82e8e7b))
* keep cards edited in another tab, and say when something is not saved ([20a5743](https://github.com/maxgfr/loyalty-card-vault/commit/20a5743c8913d00a604a1d4a3bf9107650a000dc))
* keep the Copy button of the share link inside the dialog on a phone ([37af86b](https://github.com/maxgfr/loyalty-card-vault/commit/37af86b5ebb587121abf83e3ed581d30af334015))

## [1.14.7](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.6...v1.14.7) (2026-12-23)

### Bug Fixes

* **deps:** bump [@zip](https://github.com/zip).js/zip.js ([#58](https://github.com/maxgfr/loyalty-card-vault/issues/58)) ([4225e84](https://github.com/maxgfr/loyalty-card-vault/commit/4225e8448d6f301c31fa7d1cb9c1e0e2b351dd30))

## [1.14.6](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.5...v1.14.6) (2026-12-23)

### Bug Fixes

* **deps:** update parse5 and date the advisories of the icon generator ([472e825](https://github.com/maxgfr/loyalty-card-vault/commit/472e825facb2bc163fc029913010d1aca8db4945))
* **deps:** update pqbox to 1.4.2 ([2961040](https://github.com/maxgfr/loyalty-card-vault/commit/2961040d6e1e7205571501194a9de9d8da9988f4))
* **deps:** update semver ([c09cfb7](https://github.com/maxgfr/loyalty-card-vault/commit/c09cfb7b118f1ad59213c0ae2d92b22bd004e422))

## [1.14.5](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.4...v1.14.5) (2026-12-07)

### Bug Fixes

* **deps:** update PQBox while preserving existing vaults ([62740ec](https://github.com/maxgfr/loyalty-card-vault/commit/62740ec2b173c2fa633e0300d87622de928cfb41))

## [1.14.4](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.3...v1.14.4) (2026-12-06)

### Bug Fixes

* **ci:** pin PQBox policy at its merged main commit ([0d86662](https://github.com/maxgfr/loyalty-card-vault/commit/0d86662983802e31a840c5f3b5eb41c40d6dbe35))
* **security:** align application cryptography with pqbox ([05daa90](https://github.com/maxgfr/loyalty-card-vault/commit/05daa9003dabb7560b6a514a7dbebeff288de412))
* **security:** use patched glob in build tooling ([4ed982d](https://github.com/maxgfr/loyalty-card-vault/commit/4ed982d1a2af237be1e5e595176ecb518b16a2b9))

## [1.14.3](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.2...v1.14.3) (2026-12-05)

### Bug Fixes

* **scanner:** keep the format of a scanned barcode instead of saving a QR code ([#43](https://github.com/maxgfr/loyalty-card-vault/issues/43)) ([82f6563](https://github.com/maxgfr/loyalty-card-vault/commit/82f656330d80033e6ef4f3bd5125f025478a05a0)), closes [#42](https://github.com/maxgfr/loyalty-card-vault/issues/42)

## [1.14.2](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.1...v1.14.2) (2026-12-05)

### Bug Fixes

* **deps:** bump the dependencies group across 1 directory with 3 updates ([#25](https://github.com/maxgfr/loyalty-card-vault/issues/25)) ([29552cd](https://github.com/maxgfr/loyalty-card-vault/commit/29552cd1850a470bc1682ad77b384c0337bfc73a))

## [1.14.1](https://github.com/maxgfr/loyalty-card-vault/compare/v1.14.0...v1.14.1) (2026-12-05)

### Bug Fixes

* **vault:** never lose a key or seal under a replaced one; confirm erases; add a CSP ([#37](https://github.com/maxgfr/loyalty-card-vault/issues/37)) ([663f536](https://github.com/maxgfr/loyalty-card-vault/commit/663f536bc94741d69efb366c331aba0c9dd62831)), closes [#34](https://github.com/maxgfr/loyalty-card-vault/issues/34)

## [1.14.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.13.2...v1.14.0) (2026-12-04)

### Features

* **crypto:** move all cryptography to pqbox, migrating 1.12 vaults without loss ([#33](https://github.com/maxgfr/loyalty-card-vault/issues/33)) ([e2baaa4](https://github.com/maxgfr/loyalty-card-vault/commit/e2baaa4cf4c83acf12a9b30d917a26e83f86d7d3)), closes [#32](https://github.com/maxgfr/loyalty-card-vault/issues/32) [#24](https://github.com/maxgfr/loyalty-card-vault/issues/24) [#29](https://github.com/maxgfr/loyalty-card-vault/issues/29) [#32](https://github.com/maxgfr/loyalty-card-vault/issues/32)

## [1.13.2](https://github.com/maxgfr/loyalty-card-vault/compare/v1.13.1...v1.13.2) (2026-12-04)

### Bug Fixes

* **vault:** restore the 1.12 vault format until the migration reads it ([2441191](https://github.com/maxgfr/loyalty-card-vault/commit/2441191c34a151abb7a896cd4c81d2c6e3b3023a))

## [1.13.1](https://github.com/maxgfr/loyalty-card-vault/compare/v1.13.0...v1.13.1) (2026-12-04)

### Bug Fixes

* **share:** raise share link passwords to 16 characters (80 bits) ([4ba0351](https://github.com/maxgfr/loyalty-card-vault/commit/4ba0351d3965c4498cdb9358410fabf1c50cc456)), closes [#29](https://github.com/maxgfr/loyalty-card-vault/issues/29)

## [1.13.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.12.0...v1.13.0) (2026-12-03)

### Features

* **crypto:** move all cryptography to pqbox ([72e8764](https://github.com/maxgfr/loyalty-card-vault/commit/72e8764dad4e655c214aed89f62f92bedd741d2c)), closes [#24](https://github.com/maxgfr/loyalty-card-vault/issues/24)

## [1.12.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.11.0...v1.12.0) (2026-11-12)

### Features

* set up the vault without a lock ([#23](https://github.com/maxgfr/loyalty-card-vault/issues/23)) ([639a4a9](https://github.com/maxgfr/loyalty-card-vault/commit/639a4a91183387cc0546990b9a51f9a68b74aaaa))

## [1.11.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.10.0...v1.11.0) (2026-11-12)

### Features

* create the vault without a password, and reset a forgotten one with biometrics ([#22](https://github.com/maxgfr/loyalty-card-vault/issues/22)) ([19f27fc](https://github.com/maxgfr/loyalty-card-vault/commit/19f27fc12bd346bd3aae5d11982cb1f97cd54bcb))

## [1.10.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.9.0...v1.10.0) (2026-11-12)

### Features

* unlock with Face ID / Touch ID, and an optional "don't ask" setting ([#21](https://github.com/maxgfr/loyalty-card-vault/issues/21)) ([efa9566](https://github.com/maxgfr/loyalty-card-vault/commit/efa9566320541c653209dc6f4ae53f777bf092c1)), closes [#18](https://github.com/maxgfr/loyalty-card-vault/issues/18)

## [1.9.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.8.4...v1.9.0) (2026-11-12)

### Features

* reopen the last opened card on launch ([#20](https://github.com/maxgfr/loyalty-card-vault/issues/20)) ([3f434d7](https://github.com/maxgfr/loyalty-card-vault/commit/3f434d7187d802faf0a5eb03b80523fa052ffc91)), closes [#19](https://github.com/maxgfr/loyalty-card-vault/issues/19)

## [1.8.4](https://github.com/maxgfr/loyalty-card-vault/compare/v1.8.3...v1.8.4) (2026-11-02)

### Bug Fixes

* **deps:** clear high-severity advisories ([#17](https://github.com/maxgfr/loyalty-card-vault/issues/17)) ([151492d](https://github.com/maxgfr/loyalty-card-vault/commit/151492dfb6de3a93ea04a8e0f6f069200d09cae2))

## [1.8.3](https://github.com/maxgfr/loyalty-card-vault/compare/v1.8.2...v1.8.3) (2026-11-02)

### Bug Fixes

* **security:** encrypt every card under a mandatory password, as documented ([#16](https://github.com/maxgfr/loyalty-card-vault/issues/16)) ([905158c](https://github.com/maxgfr/loyalty-card-vault/commit/905158c02eb5f9f75c32aa187c223e57dc82e0e1))

## [1.8.2](https://github.com/maxgfr/loyalty-card-vault/compare/v1.8.1...v1.8.2) (2026-11-02)

### Bug Fixes

* reset only this app's service worker, caches and storage ([#15](https://github.com/maxgfr/loyalty-card-vault/issues/15)) ([ff5d9b0](https://github.com/maxgfr/loyalty-card-vault/commit/ff5d9b072c6f069d9af8c273b33b1071aac8b7e2))

## [1.8.1](https://github.com/maxgfr/loyalty-card-vault/compare/v1.8.0...v1.8.1) (2026-10-02)

### Bug Fixes

* keep existing tags when editing a card ([b787e59](https://github.com/maxgfr/loyalty-card-vault/commit/b787e59373aa6d473b88575eaf7df8d825466fa2)), closes [#13](https://github.com/maxgfr/loyalty-card-vault/issues/13)

## [1.8.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.7.1...v1.8.0) (2026-10-01)

### Features

* dense two-column card list without barcodes ([#12](https://github.com/maxgfr/loyalty-card-vault/issues/12)) ([2ccd0d5](https://github.com/maxgfr/loyalty-card-vault/commit/2ccd0d525c86bec05b282ccde223adb83b6a1b8c)), closes [#8](https://github.com/maxgfr/loyalty-card-vault/issues/8)
* order cards by most recently used ([#9](https://github.com/maxgfr/loyalty-card-vault/issues/9)) ([d979205](https://github.com/maxgfr/loyalty-card-vault/commit/d979205f3790155e3960e075234f5c71960cbfd5)), closes [#5](https://github.com/maxgfr/loyalty-card-vault/issues/5)
* remember the last selected tag on the main screen ([#10](https://github.com/maxgfr/loyalty-card-vault/issues/10)) ([16af387](https://github.com/maxgfr/loyalty-card-vault/commit/16af387bba090cbead305bff468095e69d086f64)), closes [#6](https://github.com/maxgfr/loyalty-card-vault/issues/6)
* show the barcode side by default when opening a card ([#11](https://github.com/maxgfr/loyalty-card-vault/issues/11)) ([c38aa21](https://github.com/maxgfr/loyalty-card-vault/commit/c38aa2142ace134f5edf42444b9c66beb7e80497)), closes [#7](https://github.com/maxgfr/loyalty-card-vault/issues/7)

## [1.7.1](https://github.com/maxgfr/loyalty-card-vault/compare/v1.7.0...v1.7.1) (2026-09-29)

### Bug Fixes

* **docker:** pin pnpm to v10 to match the lockfile ([#4](https://github.com/maxgfr/loyalty-card-vault/issues/4)) ([a9a7a93](https://github.com/maxgfr/loyalty-card-vault/commit/a9a7a9310ea7b5c37a07cd73f56d6d19f9c4bebc))

## [1.7.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.6.0...v1.7.0) (2026-09-29)

### Features

* import cards from Catima exports ([#3](https://github.com/maxgfr/loyalty-card-vault/issues/3)) ([7c2130b](https://github.com/maxgfr/loyalty-card-vault/commit/7c2130be5df24b6fc444eaff2e3329e31d82aa5f)), closes [#2](https://github.com/maxgfr/loyalty-card-vault/issues/2)

## [1.6.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.5.0...v1.6.0) (2026-02-07)

### Features

* add safe area insets for iPhone notch in card list header ([6a71c52](https://github.com/maxgfr/loyalty-card-vault/commit/6a71c5248aa2555122c2a96ef7eb3d4096a5c7ff))

## [1.5.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.4.0...v1.5.0) (2026-02-07)

### Features

* enhance layout with safe area insets for edge-to-edge devices across multiple components ([706280e](https://github.com/maxgfr/loyalty-card-vault/commit/706280ea7d4c77f5d47633b03377614ac14742fe))

## [1.4.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.3.0...v1.4.0) (2026-02-04)

### Features

* sync selectedCamera with active device during scanning; improve camera handling on mobile ([95401de](https://github.com/maxgfr/loyalty-card-vault/commit/95401de60e863fc52965f99f2460821f67eef0c3))

## [1.3.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.2.0...v1.3.0) (2026-02-04)

### Features

* move installation prompt to help section in SettingsPage; improve user experience ([ea47e9f](https://github.com/maxgfr/loyalty-card-vault/commit/ea47e9fe53b6399b2d3ae56a02a81f35a56dcdf4))

## [1.2.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.1.0...v1.2.0) (2026-02-04)

### Features

* add loading state and spinner to Button component; implement app update functionality in SettingsPage ([221be3f](https://github.com/maxgfr/loyalty-card-vault/commit/221be3ff72da03b202cecf9a1d5b4607c679b6f0))
* improve camera selection logic for BarcodeScanner; enhance error handling during scanning ([ac5df62](https://github.com/maxgfr/loyalty-card-vault/commit/ac5df6266d85d9a459c0acc00e24833c55a4ac1c))

## [1.1.0](https://github.com/maxgfr/loyalty-card-vault/compare/v1.0.1...v1.1.0) (2026-02-04)

### Features

* update build process and enhance PWA asset generation with background color ([40ab523](https://github.com/maxgfr/loyalty-card-vault/commit/40ab523d8e6f8f8b958f3b85909238eb121839f8))

## [1.0.1](https://github.com/maxgfr/loyalty-card-vault/compare/v1.0.0...v1.0.1) (2026-02-04)

### Bug Fixes

* Update CI workflow to enable Docker image loading ([8858a43](https://github.com/maxgfr/loyalty-card-vault/commit/8858a4372022c401209834237fd55217e26ccaae))

## 1.0.0 (2026-02-03)

### Features

* add CLAUDE.md for project documentation and development guidance ([37c98c2](https://github.com/maxgfr/loyalty-card-vault/commit/37c98c2915ee0f0bc78e5fc7fd231c58c0497799))
* add compact mode to ColorPicker and enhance TagInput with suggestion navigation ([f6a0985](https://github.com/maxgfr/loyalty-card-vault/commit/f6a09857dc4ea03cd2bd374f02ca38c175746a97))
* add help page with installation guide and usage instructions ([73dcdb4](https://github.com/maxgfr/loyalty-card-vault/commit/73dcdb44bac75d984227603ec9d5fdfc69c53a44))
* add share-url system foundation ([20d3218](https://github.com/maxgfr/loyalty-card-vault/commit/20d3218b99b7077616293fd7981db468287ceee2))
* add smart features, validation, camera selection, and tests ([07c3b02](https://github.com/maxgfr/loyalty-card-vault/commit/07c3b028a558a78b9ab9e86e8997f1112fb3bb13))
* enhance card item styles with backdrop filter and transform properties ([e7f3c9b](https://github.com/maxgfr/loyalty-card-vault/commit/e7f3c9b290f5040de038bbd892eb842799b8f36d))
* enhance CardForm with color and tag inputs, and implement auto-suggestions for tags based on store name ([be272a0](https://github.com/maxgfr/loyalty-card-vault/commit/be272a0bf408bd1e0ff12bb1fe56dd82baf924aa))
* enhance ColorPicker with grouped color presets and improved styles ([aac81a6](https://github.com/maxgfr/loyalty-card-vault/commit/aac81a6e237f9e83925ff34bab222f287b537d55))
* implement app foundation and infrastructure ([31bab31](https://github.com/maxgfr/loyalty-card-vault/commit/31bab31c4d3e099421c1a28ff1e2ff63ba716b9d))
* implement complete loyalty card vault app ([69d638c](https://github.com/maxgfr/loyalty-card-vault/commit/69d638cb54bee328d78b19915672f0bdf274aefc))
* implement install banner for PWA installation prompts and enhance mobile compatibility ([efdf6b2](https://github.com/maxgfr/loyalty-card-vault/commit/efdf6b22606541103fefd724f50c87542bf93501))
* implement peer-to-peer device synchronization ([2f3dd75](https://github.com/maxgfr/loyalty-card-vault/commit/2f3dd75ff5dcde5fd7275c4b8b32b04eb4b10714))
* implement sharing functionality for loyalty cards ([bf601ce](https://github.com/maxgfr/loyalty-card-vault/commit/bf601cea22ef8db7d5bd077ddf98f5ac291316a0))
* improve code quality and consistency by refactoring error handling, updating dependencies, and enhancing barcode validation ([03f2666](https://github.com/maxgfr/loyalty-card-vault/commit/03f2666136934223b1cd17413746e5fef9e10543))
* update app icons and splash screens for better branding ([244587c](https://github.com/maxgfr/loyalty-card-vault/commit/244587c837356859a284f74ea45520c06dbb1ebc))

### Bug Fixes

* create new Uint8Array for Web Crypto API compatibility ([8573327](https://github.com/maxgfr/loyalty-card-vault/commit/85733271fb5af17e2e473209adb3552ba145291a))
* disable eslint ban-ts-comment for crypto type workaround ([cac7967](https://github.com/maxgfr/loyalty-card-vault/commit/cac7967665ea906331a31958bafcdbee058b3d5d))
* explicitly copy bytes to new ArrayBuffer for crypto ops ([3794809](https://github.com/maxgfr/loyalty-card-vault/commit/379480991f7377a390237204d03066f55ff02505))
* force encryption, fix headers width, fix backup import, improve share ([30b1dc4](https://github.com/maxgfr/loyalty-card-vault/commit/30b1dc46ed72c5a0b0548d7bb5a4444e378b3f67))
* improve PWA on iOS and enhance scanner UX ([4360c19](https://github.com/maxgfr/loyalty-card-vault/commit/4360c196812fc4910da93f4f6798b1e8eec64ed3)), closes [#6366f1](https://github.com/maxgfr/loyalty-card-vault/issues/6366f1)
* multiple bug fixes and improvements, add comprehensive unit tests ([d27e7c1](https://github.com/maxgfr/loyalty-card-vault/commit/d27e7c19073b2ccb5de2aafe2343111f48f92161))
* redesign CardList header to be consistent and full-width ([0374f1b](https://github.com/maxgfr/loyalty-card-vault/commit/0374f1b076593ecf4ce8694e68597680fab199c9))
* resolve crypto type errors and force cache clear on reset ([0d86c7d](https://github.com/maxgfr/loyalty-card-vault/commit/0d86c7dcfda6ca845751506602595da3330c6c2d))
* revert to original crypto implementation with ts-ignore ([0a24a7f](https://github.com/maxgfr/loyalty-card-vault/commit/0a24a7f61031f52090ffb68d6aedd7bfd8338916))
* skip crypto tests in CI due to jsdom limitations ([bbf74df](https://github.com/maxgfr/loyalty-card-vault/commit/bbf74df2f761edf7590957b2ba3430fc59c154c4))
* suppress normal scanning errors in barcode scanner ([df568b5](https://github.com/maxgfr/loyalty-card-vault/commit/df568b5d16d5d1aa197951f647c2b9e49d594f2b))
* update camera handling in BarcodeScanner and improve permission request for mobile devices ([0d92842](https://github.com/maxgfr/loyalty-card-vault/commit/0d92842570ebf75902f0880205a7c216ab038014))
* use helper function for BufferSource type compatibility ([766c63e](https://github.com/maxgfr/loyalty-card-vault/commit/766c63e9fcfe22ef7a322efc168675e6ecddff2c))
* use Uint8Array directly in Web Crypto API calls ([cdf5d32](https://github.com/maxgfr/loyalty-card-vault/commit/cdf5d325078fc2b8d84c32087576a6ecd20e7847))

### Code Refactoring

* integrate help guide into settings and reduce spacing ([a405102](https://github.com/maxgfr/loyalty-card-vault/commit/a40510253fd4dbbb83af4e814da1811d007103df))
* remove WebRTC sync and encryption toggle, simplify architecture ([809dede](https://github.com/maxgfr/loyalty-card-vault/commit/809dede4818b96871aefd3aa32bfac62f62ad612))
* restore pwa-asset-generator and remove unused functions ([afbb1dc](https://github.com/maxgfr/loyalty-card-vault/commit/afbb1dc129745531649d5c695230fb40bdacd7fc))
* synchronize titles and clean unused code ([a5bb759](https://github.com/maxgfr/loyalty-card-vault/commit/a5bb7597ebd393ef580c77d9dc13e1ef16fbe096))

### Documentation

* add comprehensive README and GitHub Actions deployment ([26a54e6](https://github.com/maxgfr/loyalty-card-vault/commit/26a54e6527c080b84d33f076fe26c996055f5ed7))
