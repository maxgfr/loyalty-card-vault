/**
 * Barcode format types supported by the scanner
 */
export type BarcodeFormat =
  | 'QR_CODE'
  | 'EAN_13'
  | 'EAN_8'
  | 'CODE_128'
  | 'CODE_39'
  | 'UPC_A'
  | 'UPC_E'
  | 'ITF'
  | 'CODABAR'
  | 'DATA_MATRIX'
  | 'AZTEC'
  | 'PDF_417'
  | 'CODE_93'

/**
 * Loyalty card data structure
 */
export interface LoyaltyCard {
  id: string
  name: string
  storeName?: string
  barcodeData: string
  barcodeFormat: BarcodeFormat
  color: string
  notes?: string
  tags?: string[]
  createdAt: number
  updatedAt: number
  lastUsedAt?: number // Last time the card was opened
}

/** What the edit form changes on a card */
export type CardEdit = Partial<Omit<LoyaltyCard, 'id' | 'createdAt' | 'updatedAt' | 'lastUsedAt'>>

/**
 * Data encrypted under a password (backups, share links), format version 2: `data` is pqbox's
 * XChaCha20-Poly1305 ciphertext object in base64. Without `key`, it is sealed under the key
 * Argon2id derives from the password and `salt` (base64) with the costs of the format version.
 * With `key` (a backup of a password vault), that derived key opens `key`, the vault's data key
 * (as the vault record wraps it), which `data` is sealed under.
 */
export interface EncryptedPayload {
  v: 2
  salt: string
  data: string
  key?: string
}

/**
 * Backup file structure
 */
export interface BackupData {
  version: number
  exportedAt: number
  encrypted: boolean
  cards: LoyaltyCard[] | EncryptedPayload
}

/**
 * Application settings
 */
export interface AppSettings {
  useEncryption: boolean
  theme: 'light' | 'dark' | 'auto'
  defaultBarcodeFormat: BarcodeFormat
  lastBackupAt?: number
}

/**
 * Scan result from barcode scanner
 */
export interface ScanResult {
  text: string
  format: BarcodeFormat
  timestamp: number
}

/**
 * Hash route types
 */
export type Route =
  | { page: 'home' }
  | { page: 'card'; cardId: string }
  | { page: 'scan' }
  /** The barcode of an address of an earlier version: this one never writes it there */
  | { page: 'add'; barcodeData?: string; barcodeFormat?: BarcodeFormat }
  | { page: 'edit'; cardId: string }
  | { page: 'settings' }
  | { page: 'setup' }
  | { page: 'share'; encodedData: string }
