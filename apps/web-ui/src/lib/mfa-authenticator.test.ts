import type { VaultItem } from '@montara-pass/shared/types/vault'
import type { ReactNode } from 'react'

import { ItemEditFormSchema } from '@montara-pass/shared/api/dtos/vault/schema'
import { itemTileVisual, MASK, scannedTotpFields } from '@montara-pass/shared/item'
import { fieldContext } from '@montara-pass/shared/react/form-context'
import { parseScannedOtpauth } from '@montara-pass/shared/totp'
import { useForm } from '@tanstack/react-form'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import PasswordField from '@/components/block/form/password-field'
import { sharedItemMeta } from '@/components/block/settings/shared'
import { People, summarizeSharedMembers } from '@/components/block/sharing/sharing'
import ItemDetail from '@/components/block/vault/item-detail'
import ItemTile from '@/components/block/vault/item-tile'
import { Countdown, TotpCode } from '@/components/block/vault/totp'

const VALID_SECRET = 'JBSWY3DPEHPK3PXP'
const VALID_URI = `otpauth://totp/GitHub:alice%40example.com?secret=${VALID_SECRET}&issuer=GitHub`

function makeItem(overrides: Partial<VaultItem> = {}): VaultItem {
  const now = '2026-11-24T12:00:00Z'
  return {
    id: '11111111-1111-4111-8111-111111111111',
    type: 'authenticator',
    cipher_version: 2,
    encrypted_data: 'enc',
    encrypted_item_key: 'key',
    folder_id: null,
    favorite: false,
    role: 'owner',
    revision: 1,
    created_at: now,
    updated_at: now,
    secret: {
      name: 'GitHub',
      username: 'alice@example.com',
      totp: VALID_URI,
      url: 'https://github.com',
    },
    ...overrides,
  }
}

function renderWithQuery(element: ReactNode): string {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element))
}

describe('MFA #1: ItemEditFormSchema type-switching', () => {
  const baseValues = {
    name: 'Work account',
    username: 'alice@example.com',
    password: '',
    url: '',
    notes: '',
    folder_id: '',
    visible: true,
    contact: {},
    card: {},
  }

  test('authenticator rejects partial or blank totp with a single issue', () => {
    const partial = ItemEditFormSchema.safeParse({
      ...baseValues,
      type: 'authenticator',
      totp: 'JBSW',
    })
    expect(partial.success).toBe(false)
    if (!partial.success) {
      expect(partial.error.issues.filter((i) => i.path[0] === 'totp')).toHaveLength(1)
    }

    const blank = ItemEditFormSchema.safeParse({
      ...baseValues,
      type: 'authenticator',
      totp: '   ',
    })
    expect(blank.success).toBe(false)
    if (!blank.success) {
      const totpIssues = blank.error.issues.filter((i) => i.path[0] === 'totp')
      expect(totpIssues).toHaveLength(1)
      expect(totpIssues[0]?.message).toBe('The setup key is required.')
    }
  })

  test('switching from authenticator with dirty totp to login passes validation', () => {
    const result = ItemEditFormSchema.safeParse({
      ...baseValues,
      type: 'login',
      totp: 'JBSW',
    })
    expect(result.success).toBe(true)
  })
})

describe('MFA #3 & #19: QR scanning, autofill, and tile visuals', () => {
  test('parseScannedOtpauth accepts otpauth:// URIs and rejects bare keys', () => {
    expect(parseScannedOtpauth(VALID_URI)?.secret).toBe(VALID_SECRET)
    expect(parseScannedOtpauth(VALID_SECRET)).toBeNull()
    expect(parseScannedOtpauth('https://example.com')).toBeNull()
    expect(parseScannedOtpauth(null)).toBeNull()
  })

  test('scannedTotpFields fills empty fields and preserves existing non-blank fields', () => {
    const parsed = parseScannedOtpauth(VALID_URI)!
    expect(scannedTotpFields(parsed)).toEqual({
      totp: parsed.uri,
      name: 'GitHub',
      username: 'alice@example.com',
      url: 'https://github.com',
    })

    expect(
      scannedTotpFields(parsed, {
        name: 'Personal GitHub',
        username: 'bob@example.com',
        url: 'https://enterprise.example.com',
      })
    ).toEqual({
      totp: parsed.uri,
    })
  })

  test('itemTileVisual resolves bundled brands, avoids Object.prototype.constructor, and falls back', () => {
    const github = itemTileVisual(makeItem({ secret: { name: 'GitHub' } }))
    expect(github.kind).toBe('brand')

    const ctor = itemTileVisual(makeItem({ secret: { name: 'Constructor' } }))
    expect(ctor).toEqual({ kind: 'type' })

    const favicon = itemTileVisual(
      makeItem({
        type: 'login',
        secret: { name: 'Custom', icon: 'data:image/png;base64,AAA' },
      })
    )
    expect(favicon).toEqual({ kind: 'favicon', src: 'data:image/png;base64,AAA' })

    const html = renderToStaticMarkup(createElement(ItemTile, { item: makeItem() }))
    expect(html).toContain('<img')
  })
})

describe('MFA #11, #12, #20 & Overflow #4: TotpCode, ItemDetail, and PasswordField', () => {
  test('TotpCode omits aria-live by default and sets aria-live="polite" only when live=true', () => {
    const rowHtml = renderToStaticMarkup(createElement(TotpCode, { uri: VALID_URI }))
    expect(rowHtml).not.toContain('aria-live')

    const detailHtml = renderToStaticMarkup(createElement(TotpCode, { uri: VALID_URI, live: true }))
    expect(detailHtml).toContain('aria-live="polite"')

    const invalidHtml = renderToStaticMarkup(createElement(TotpCode, { uri: 'invalid' }))
    expect(invalidHtml).toContain('Invalid setup key')
  })

  test('Countdown applies transition only when remaining < period to prevent backwards sweep on rollover', () => {
    const tickingHtml = renderToStaticMarkup(
      createElement(Countdown, { remaining: 29, period: 30 })
    )
    expect(tickingHtml).toContain('transition-[stroke-dashoffset]')

    const rolloverHtml = renderToStaticMarkup(
      createElement(Countdown, { remaining: 30, period: 30 })
    )
    expect(rolloverHtml).not.toContain('transition-[stroke-dashoffset]')
  })

  test('ItemDetail masks account & setup key, uses live TotpCode, and omits toggle when setup key is invalid', () => {
    const validHtml = renderWithQuery(
      createElement(ItemDetail, {
        item: makeItem(),
        folders: [],
        onClose: () => {},
      })
    )
    expect(validHtml).toContain('aria-live="polite"')
    expect(validHtml).toContain('al••••@example.com')
    expect(validHtml).not.toContain('alice@example.com')
    expect(validHtml).toContain(MASK)
    expect(validHtml).not.toContain(VALID_SECRET)
    expect(validHtml).toContain('aria-label="Show account"')
    expect(validHtml).toContain('aria-label="Show setup key"')

    const invalidSetupHtml = renderWithQuery(
      createElement(ItemDetail, {
        item: makeItem({
          secret: { name: 'Broken', username: '', totp: 'not-a-valid-key' },
        }),
        folders: [],
        onClose: () => {},
      })
    )
    expect(invalidSetupHtml).toContain('Invalid setup key')
    expect(invalidSetupHtml).not.toContain(MASK)
    expect(invalidSetupHtml).not.toContain('Show setup key')
    expect(invalidSetupHtml).not.toContain('Show account')
    expect(invalidSetupHtml).toContain('None')
  })

  test('PasswordField derives aria-label from label prop', () => {
    function Harness({ label }: { label?: string }) {
      const form = useForm({ defaultValues: { secret: '' } })
      return createElement(form.Field, {
        name: 'secret',
        children: (field) =>
          createElement(
            fieldContext.Provider,
            { value: field as never },
            createElement(PasswordField, { label })
          ),
      })
    }

    const setupKeyHtml = renderToStaticMarkup(createElement(Harness, { label: 'Setup key' }))
    expect(setupKeyHtml).toContain('aria-label="Show setup key"')

    const defaultHtml = renderToStaticMarkup(createElement(Harness, {}))
    expect(defaultHtml).toContain('aria-label="Show password"')
  })
})

describe('Overflow #1: defensive members ?? [] handling in sharing views', () => {
  test('summarizeSharedMembers, People, and sharedItemMeta tolerate null or undefined members', () => {
    const nullMembersItem = {
      ...makeItem(),
      members: null,
    }
    const undefinedMembersItem = {
      ...makeItem({ role: 'viewer' }),
      members: undefined,
    }

    expect(summarizeSharedMembers([nullMembersItem, undefinedMembersItem], 'me')).toEqual({
      people: 0,
      editors: 0,
      viewers: 0,
    })

    expect(sharedItemMeta(nullMembersItem, 'me')).toBe('Authenticator · 0 people')
    expect(sharedItemMeta(undefinedMembersItem, 'me')).toBe('Authenticator')

    const peopleHtml = renderToStaticMarkup(createElement(People, { members: null }))
    expect(peopleHtml).toContain('role="img"')
  })
})
