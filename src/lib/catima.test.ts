import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } from '@zip.js/zip.js'
import {
  parseCSV,
  parseCatimaCSV,
  catimaColorToHex,
  readCatimaFile,
  importCatima,
  CatimaPasswordError,
} from './catima'
import { getAllCards, importCardsRaw } from './storage'
import type { LoyaltyCard } from '../types'

vi.mock('./storage', () => ({
  getAllCards: vi.fn(),
  importCardsRaw: vi.fn(),
}))

const CARDS_HEADER =
  '_id,store,note,validfrom,expiry,balance,balancetype,cardid,barcodeid,barcodetype,barcodeencoding,headercolor,starstatus,lastused,archive'

const CATIMA_V2 = [
  '2',
  '',
  '_id',
  'Groceries',
  'Travel',
  '',
  CARDS_HEADER,
  '1,Carrefour,"Family card, shared",,,0,,3560070000001,,EAN_13,,-16776961,1,1700000000,0',
  '2,SNCF,"Line one',
  'line two",,1767225600000,12.5,EUR,ABC123,XYZ-789,AZTEC,ISO-8859-1,-65536,0,0,0',
  '3,Library,,,,,,4242,,,,,0,0,0',
  '4,Broken EAN,,,,,,1234,,EAN_13,,,0,0,0',
  '',
  'cardId,groupId',
  '1,Groceries',
  '2,Travel',
  '2,Groceries',
  '',
].join('\n')

async function makeZip(csv: string, password?: string, zipCrypto = true): Promise<Blob> {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const data = new Uint8ArrayReader(new TextEncoder().encode(csv))
  await writer.add('catima.csv', data, password ? { password, zipCrypto } : undefined)
  return new Blob([await writer.close()], { type: 'application/zip' })
}

describe('catima', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('parseCSV', () => {
    it('handles quoted fields, escaped quotes, newlines and blank lines', () => {
      expect(parseCSV('a,"b,""c"""\r\n\r\n"multi\nline",d')).toEqual([
        ['a', 'b,"c"'],
        [],
        ['multi\nline', 'd'],
      ])
    })

    it('strips a UTF-8 BOM', () => {
      expect(parseCSV('﻿a,b')).toEqual([['a', 'b']])
    })
  })

  describe('catimaColorToHex', () => {
    it('converts signed ARGB integers to hex', () => {
      expect(catimaColorToHex('-16776961')).toBe('#0000ff')
      expect(catimaColorToHex('-65536')).toBe('#ff0000')
      expect(catimaColorToHex('-16777216')).toBe('#000000')
    })

    it('returns null for empty or invalid values', () => {
      expect(catimaColorToHex('')).toBeNull()
      expect(catimaColorToHex('abc')).toBeNull()
    })
  })

  describe('parseCatimaCSV', () => {
    it('parses a version 2 export', () => {
      const cards = parseCatimaCSV(CATIMA_V2)
      expect(cards).toHaveLength(4)

      expect(cards[0]).toEqual({
        name: 'Carrefour',
        storeName: 'Carrefour',
        barcodeData: '3560070000001',
        barcodeFormat: 'EAN_13',
        color: '#0000ff',
        notes: 'Family card, shared',
        tags: ['Groceries'],
      })
    })

    it('prefers barcodeid and keeps extra fields in notes', () => {
      const [, sncf] = parseCatimaCSV(CATIMA_V2)
      expect(sncf.barcodeData).toBe('XYZ-789')
      expect(sncf.barcodeFormat).toBe('AZTEC')
      expect(sncf.color).toBe('#ff0000')
      expect(sncf.tags).toEqual(['Travel', 'Groceries'])
      expect(sncf.notes).toBe(
        'Line one\nline two\nCard ID: ABC123\nBalance: 12.5 EUR\nExpires: 2026-01-01'
      )
    })

    it('falls back to CODE_128 when there is no or an invalid barcode type', () => {
      const [, , library, broken] = parseCatimaCSV(CATIMA_V2)
      expect(library.barcodeFormat).toBe('CODE_128')
      expect(library.color).toMatch(/^#[0-9a-f]{6}$/i)
      expect(library.tags).toBeUndefined()
      expect(broken.barcodeFormat).toBe('CODE_128')
    })

    it('parses a version 1 export (cards section only)', () => {
      const cards = parseCatimaCSV(
        '_id,store,note,cardid,headercolor,barcodetype\n1,Shop,,12345678,,EAN_8\n'
      )
      expect(cards).toHaveLength(1)
      expect(cards[0]).toMatchObject({ name: 'Shop', barcodeData: '12345678', barcodeFormat: 'EAN_8' })
    })

    describe('a date read in another time zone than the one it was chosen in', () => {
      const ownTZ = process.env.TZ
      afterEach(() => {
        if (ownTZ === undefined) delete process.env.TZ
        else process.env.TZ = ownTZ
      })

      const ZONES = ['America/New_York', 'Pacific/Honolulu', 'UTC', 'Europe/Paris', 'Asia/Kolkata', 'Pacific/Auckland']
      const expiresIn = (zone: string, expiry: number) => {
        process.env.TZ = zone
        // The zone is really the one asked for: noon UTC on 1 July is another hour in each
        const hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: zone }).format(Date.UTC(2027, 6, 1, 12)))
        expect(new Date(Date.UTC(2027, 6, 1, 12)).getHours()).toBe(hour)
        return parseCatimaCSV(`${CARDS_HEADER}\n1,Gym,,,${expiry},,,42,,CODE_128,,,0,0,0\n`)[0].notes
      }

      it.each(ZONES)('midnight UTC, as Catima writes it, read in %s', zone => {
        expect(expiresIn(zone, Date.UTC(2026, 0, 1))).toBe('Expires: 2026-01-01')
        expect(expiresIn(zone, Date.UTC(2027, 6, 1))).toBe('Expires: 2027-07-01')
      })

      // Noon in Honolulu is midnight in Paris: read as the noon some versions wrote there
      const OLD_ZONES = ZONES.filter(zone => zone !== 'Pacific/Honolulu')
      it.each(OLD_ZONES)('midnight in Paris, New York or Tokyo, as earlier versions wrote it, read in %s', zone => {
        for (const offset of [2, -4, 9]) {
          expect(expiresIn(zone, Date.UTC(2027, 6, 1, -offset))).toBe('Expires: 2027-07-01')
        }
      })
    })

    it('keeps the day a card expires on when it is read where it was chosen', () => {
      // Earlier versions of Catima wrote midnight of that day where the phone is
      const expiry = new Date(2027, 6, 1).getTime()
      const [card] = parseCatimaCSV(`${CARDS_HEADER}\n1,Gym,,,${expiry},,,42,,CODE_128,,,0,0,0\n`)
      expect(card.notes).toBe('Expires: 2027-07-01')
    })

    it('a date out of range does not refuse the whole file', () => {
      const [card] = parseCatimaCSV(`${CARDS_HEADER}\n1,Gym,,,99999999999999999,,,42,,CODE_128,,,0,0,0\n`)
      expect(card).toMatchObject({ name: 'Gym', barcodeData: '42' })
    })

    it('keeps a Codabar card a Codabar: Catima leaves its start and stop letters out', () => {
      const [card] = parseCatimaCSV(`${CARDS_HEADER}\n1,Library,,,,,,29012345678,,CODABAR,,,0,0,0\n`)
      expect(card).toMatchObject({ barcodeFormat: 'CODABAR', barcodeData: 'A29012345678A' })
    })

    it('a long note never pushes the card number and the dates out', () => {
      const [card] = parseCatimaCSV(`${CARDS_HEADER}\n1,Gym,${'n'.repeat(600)},,,,,ID-1,42,CODE_128,,,0,0,0\n`)
      expect(card.notes).toHaveLength(500)
      expect(card.notes).toMatch(/\nCard ID: ID-1$/)
    })

    it('keeps the spaces of a barcode that holds some: they are part of what is scanned', () => {
      const [qr, ean, blank] = parseCatimaCSV(
        `${CARDS_HEADER}\n1,Gym,,,,,, A42 ,,QR_CODE,,,0,0,0\n2,Shop,,,,,, 3560070000001 ,,EAN_13,,,0,0,0\n3,None,,,,,,  ,,QR_CODE,,,0,0,0\n`
      )
      expect(qr).toMatchObject({ barcodeData: ' A42 ', barcodeFormat: 'QR_CODE' })
      expect(ean).toMatchObject({ barcodeData: '3560070000001', barcodeFormat: 'EAN_13' })
      expect(blank).toBeUndefined()
    })

    it('skips cards without a card id', () => {
      const cards = parseCatimaCSV(`${CARDS_HEADER}\n1,Empty,,,,,,,,,,,0,0,0\n`)
      expect(cards).toEqual([])
    })

    it('rejects files that are not Catima exports', () => {
      expect(() => parseCatimaCSV('foo,bar\n1,2')).toThrow('Not a valid Catima export')
    })
  })

  describe('readCatimaFile', () => {
    it('reads a plain CSV file', async () => {
      const cards = await readCatimaFile(new Blob([CATIMA_V2], { type: 'text/csv' }))
      expect(cards).toHaveLength(4)
    })

    it('reads a ZIP export', async () => {
      const cards = await readCatimaFile(await makeZip(CATIMA_V2))
      expect(cards).toHaveLength(4)
    })

    it.each([
      ['ZipCrypto', true],
      ['AES', false],
    ])('reads a password-protected (%s) ZIP export', async (_, zipCrypto) => {
      const zip = await makeZip(CATIMA_V2, 'secret', zipCrypto)
      await expect(readCatimaFile(zip)).rejects.toBeInstanceOf(CatimaPasswordError)
      await expect(readCatimaFile(zip, 'wrong')).rejects.toThrow('Incorrect password')
      expect(await readCatimaFile(zip, 'secret')).toHaveLength(4)
    })

    // ZipCrypto tells a wrong password by one byte: these ones pass for the right one
    it.each([
      ['deflated', 'wrong12', 'UEsDBBQADQAIAIqKm10AAAAAAAAAAAAAAAAKAAAAY2F0aW1hLmNzdrBcGLO1Egj0bYUxiRYEaFRU7kVCX+qg3Ch93L6M01b6KT57YnIM/Eg+BOdQSwcIHPSpsisAAAAdAAAAUEsBAgADFAANAAgAioqbXRz0qbIrAAAAHQAAAAoAAAAAAAAAAAAAAKSBAAAAAGNhdGltYS5jc3ZQSwUGAAAAAAEAAQA4AAAAYwAAAAAA'],
      ['stored', 'wrong382', 'UEsDBBQACQAAAIqKm10AAAAAAAAAAAAAAAAKAAAAY2F0aW1hLmNzdp0fRde4WTrbsdM45idgZvtoTb/JCuNL4scEFrNF96ZTS448oTtPYXWOUEsHCBz0qbIpAAAAHQAAAFBLAQIAAxQACQAAAIqKm10c9KmyKQAAAB0AAAAKAAAAAAAAAAAAAACkgQAAAABjYXRpbWEuY3N2UEsFBgAAAAABAAEAOAAAAGEAAAAAAA=='],
    ])('asks again for a wrong password that passes the check of a %s archive', async (_, password, base64) => {
      const zip = new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))])
      expect(await readCatimaFile(zip, 'secret')).toHaveLength(1)
      const result = await importCatima(zip, password)
      expect(result).toMatchObject({ success: false, needsPassword: true })
      expect(result.error).toContain('Incorrect password')
      expect(importCardsRaw).not.toHaveBeenCalled()
    })
  })

  describe('importCatima', () => {
    it('imports new cards and skips duplicates', async () => {
      vi.mocked(getAllCards).mockResolvedValue([
        { barcodeData: '3560070000001', barcodeFormat: 'EAN_13' } as LoyaltyCard,
      ])
      vi.mocked(importCardsRaw).mockImplementation(async cards => ({ imported: cards.length, skipped: 0 }))

      const result = await importCatima(new Blob([CATIMA_V2]))

      expect(result).toEqual({ success: true, cardCount: 3, skippedCount: 1 })
      const imported = vi.mocked(importCardsRaw).mock.calls[0][0] as LoyaltyCard[]
      expect(imported.map(c => c.name)).toEqual(['SNCF', 'Library', 'Broken EAN'])
      expect(imported.every(c => c.id && c.createdAt && c.updatedAt)).toBe(true)
    })

    it('reports when a password is required', async () => {
      const result = await importCatima(await makeZip(CATIMA_V2, 'secret'))
      expect(result.success).toBe(false)
      expect(result.needsPassword).toBe(true)
      expect(importCardsRaw).not.toHaveBeenCalled()
    })

    it('reports invalid files', async () => {
      const result = await importCatima(new Blob(['hello']))
      expect(result).toMatchObject({ success: false, needsPassword: false })
      expect(result.error).toContain('Not a valid Catima export')
    })
  })
})

describe('a zip.js that cannot be loaded', () => {
  const importOnPage = async (replaced: boolean) => {
    vi.resetModules()
    vi.doMock('@zip.js/zip.js', () => {
      throw new Error('Failed to fetch dynamically imported module')
    })
    vi.doMock('./app-update', () => ({ wasReplaced: () => replaced }))
    const page = await import('./catima')
    return page.importCatima(await makeZip(CATIMA_V2))
  }
  afterEach(() => {
    vi.doUnmock('@zip.js/zip.js')
    vi.doUnmock('./app-update')
    vi.resetModules()
  })

  it('says what to do on a page whose version was replaced', async () => {
    expect(await importOnPage(true)).toMatchObject({ success: false, cardCount: 0, error: expect.stringContaining('Update App') })
  })

  it('gives the reason otherwise', async () => {
    const result = await importOnPage(false)
    expect(result.success).toBe(false)
    expect(result.error).not.toContain('Update App')
  })
})
