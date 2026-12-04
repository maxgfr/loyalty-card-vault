// Frozen copy of src/types/index.ts at 2441191 (release 1.13.2, the 1.12 storage format), imports
// pointed at this folder. It writes vaults, backups and share links exactly as 1.12 did, for the
// migration tests. Never edit it: it is what real browsers hold.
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

/**
 * Encrypted payload structure for secure storage
 */
export interface EncryptedPayload {
  iv: string // Base64 encoded initialization vector
  data: string // Base64 encoded encrypted data
  salt: string // Base64 encoded salt for key derivation
  iterations?: number // PBKDF2-SHA256 rounds (absent: 100,000, the count before this field existed)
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
  | { page: 'add'; barcodeData?: string; barcodeFormat?: BarcodeFormat }
  | { page: 'edit'; cardId: string }
  | { page: 'settings' }
  | { page: 'setup' }
  | { page: 'share'; encodedData: string }
