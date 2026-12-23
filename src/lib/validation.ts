import { z } from 'zod'
import type { LoyaltyCard } from '../types'
import { LEGACY_MAX_ITERATIONS } from './legacy-crypto'

/**
 * Barcode format enum
 */
export const barcodeFormatSchema = z.enum([
  'QR_CODE',
  'EAN_13',
  'EAN_8',
  'CODE_128',
  'CODE_39',
  'UPC_A',
  'UPC_E',
  'ITF',
  'CODABAR',
  'DATA_MATRIX',
  'AZTEC',
  'PDF_417',
  'CODE_93',
])

/**
 * Card color validation (hex color)
 */
export const colorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Invalid hex color')

/**
 * Barcode data validation by format
 */
export const barcodeDataValidators: Record<string, z.ZodString> = {
  QR_CODE: z.string().min(1, 'QR code cannot be empty').max(4296, 'QR code too long'),
  EAN_13: z.string().regex(/^\d{13}$/, 'EAN-13 must be exactly 13 digits'),
  EAN_8: z.string().regex(/^\d{8}$/, 'EAN-8 must be exactly 8 digits'),
  CODE_128: z.string().min(1, 'CODE-128 cannot be empty').max(80, 'CODE-128 too long'),
  CODE_39: z.string().regex(/^[0-9A-Z\-. $/+%%]+$/, 'CODE-39 contains invalid characters').max(43, 'CODE-39 too long'),
  UPC_A: z.string().regex(/^\d{12}$/, 'UPC-A must be exactly 12 digits'),
  UPC_E: z.string().regex(/^\d{8}$/, 'UPC-E must be exactly 8 digits'),
  ITF: z.string().regex(/^\d+$/, 'ITF must contain only digits').refine(data => data.length % 2 === 0, 'ITF must have even number of digits'),
  CODABAR: z.string().regex(/^[A-D][0-9\-$.:/.+]+[A-D]$/, 'CODABAR must start and end with A-D'),
  DATA_MATRIX: z.string().min(1, 'Data Matrix cannot be empty').max(2335, 'Data Matrix too long'),
  AZTEC: z.string().min(1, 'Aztec code cannot be empty').max(3067, 'Aztec code too long'),
  PDF_417: z.string().min(1, 'PDF417 cannot be empty').max(1850, 'PDF417 too long'),
  CODE_93: z.string().min(1, 'CODE-93 cannot be empty').max(80, 'CODE-93 too long'),
}

/**
 * Loyalty card schema
 */
export const cardSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100, 'Name too long'),
  storeName: z.string().max(100, 'Store name too long').optional().or(z.literal('')),
  barcodeData: z.string().min(1, 'Barcode data is required').max(500, 'Barcode data too long'),
  barcodeFormat: barcodeFormatSchema,
  color: colorSchema,
  notes: z.string().max(500, 'Notes too long').optional(),
  tags: z.array(z.string().min(1).max(30)).max(10).optional(),
}).superRefine((data, ctx) => {
  const validator = barcodeDataValidators[data.barcodeFormat]
  if (validator) {
    const result = validator.safeParse(data.barcodeData)
    if (!result.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.error.issues[0].message,
        path: ['barcodeData'],
      })
    }
  }
})

const DEFAULT_COLOR = '#6366f1'

/** A number written where a text goes is read as one; anything else counts as no text. */
function asText(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

function asTime(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/**
 * A card as the app can show it, from what a file, a link or the vault holds: a field of the wrong
 * type gets a plain value, so that one damaged card never keeps the others from showing. A card
 * that is fine comes back the same; fields this version does not know are kept.
 */
export function repairCard(value: Record<string, unknown>): LoyaltyCard {
  const { storeName, notes, tags, lastUsedAt, ...rest } = value
  const barcodeData = asText(value.barcodeData)
  const name = asText(value.name)
  return {
    ...rest,
    id: asText(value.id),
    name: name.trim() ? name : asText(storeName).trim() || barcodeData || 'Unnamed card',
    ...(typeof storeName === 'string' ? { storeName } : {}),
    barcodeData,
    barcodeFormat: barcodeFormatSchema.safeParse(value.barcodeFormat).data ?? 'QR_CODE',
    color: colorSchema.safeParse(value.color).data ?? DEFAULT_COLOR,
    ...(typeof notes === 'string' || typeof notes === 'number' ? { notes: asText(notes) } : {}),
    ...(Array.isArray(tags) ? { tags: tags.filter((tag): tag is string => typeof tag === 'string' && tag !== '') } : {}),
    createdAt: asTime(value.createdAt),
    updatedAt: asTime(value.updatedAt),
    ...(typeof lastUsedAt === 'number' && Number.isFinite(lastUsedAt) ? { lastUsedAt } : {}),
  }
}

/**
 * Encrypted payload schema (backups, share links), format version 2. No key derivation cost is
 * read from it: they are those of the format version. `key` is the vault's data key wrapped under
 * the password's key, in backups of a password vault.
 */
export const encryptedPayloadSchema = z
  .object({
    v: z.literal(2),
    salt: z.string().min(1),
    data: z.string().min(1),
    key: z.string().min(1).optional(),
  })
  .strict()

/**
 * A payload encrypted under a password by 1.12 and earlier (format version 1: PBKDF2-SHA256,
 * AES-GCM), still read. Its round count is bounded before any work (absent: 100,000).
 */
export const legacyPayloadSchema = z
  .object({
    iv: z.string().min(1),
    data: z.string().min(1),
    salt: z.string().min(1),
    iterations: z.number().int().min(1).max(LEGACY_MAX_ITERATIONS).optional(),
  })
  .strict()

/**
 * Backup data schema: version 2 (encrypted, the only one written), or version 1, from earlier
 * exports: a plain list of cards, or encrypted in format version 1. Any other version is refused.
 */
export const backupSchema = z.union([
  z.object({
    version: z.literal(1),
    exportedAt: z.number().int().positive(),
    encrypted: z.literal(false),
    cards: z.array(z.any()),
  }),
  z.object({
    version: z.literal(1),
    exportedAt: z.number().int().positive(),
    encrypted: z.literal(true),
    cards: legacyPayloadSchema,
  }),
  z.object({
    version: z.literal(2),
    exportedAt: z.number().int().positive(),
    encrypted: z.literal(true),
    cards: encryptedPayloadSchema,
  }),
])

/**
 * Password validation (min 8 chars, at least one letter and one number)
 */
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[a-zA-Z]/, 'Password must contain at least one letter')
  .regex(/[0-9]/, 'Password must contain at least one number')

/**
 * Validate card data
 */
export function validateCard(data: unknown): z.infer<typeof cardSchema> {
  return cardSchema.parse(data)
}

/**
 * Validate backup data
 */
export function validateBackup(data: unknown): z.infer<typeof backupSchema> {
  return backupSchema.parse(data)
}
