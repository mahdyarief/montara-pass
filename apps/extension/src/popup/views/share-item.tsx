import type { Models } from '@montara-pass/shared/api/models'
import type { VaultItem } from '@montara-pass/shared/types/vault'

import { ShareFormSchema, type ShareFormDto } from '@montara-pass/shared/api/dtos/vault/schema'
import { SHARE_ROLES } from '@montara-pass/shared/constants/vault'
import {
  publicKeyFingerprint,
  wrapItemKeyFor,
  type VaultKeys,
} from '@montara-pass/shared/crypto/vault'
import { checked, submitForm } from '@montara-pass/shared/react/form'
import { errorMessage, initials } from '@montara-pass/shared/string'
import { useEffect, useRef, useState } from 'react'

import { ApiError, getPublicKey, listItemMembers, shareItem, SignedOutError } from '../../lib/api'
import {
  checkPeerPin,
  savePeerPin,
  verifyRecipientEmail,
  type PeerPinCheck,
} from '../../lib/peer-pins'
import { currentTokenSub } from '../../lib/session'
import { getSettings } from '../../lib/storage'
import { useAppForm } from '../form'
import { ItemTile } from '../item-tile'

interface ShareItemProps {
  keys: VaultKeys
  /** An item the signed-in user owns. */
  item: VaultItem
  onDone: () => void
  onSignedOut: () => void
  /** Says what just happened, in the view's toast. */
  onNotice: (notice: string) => void
}

interface PendingShare {
  recipient: Models.PublicKey
  role: ShareFormDto['role']
  ownerSub: string | null
  apiUrl: string
  pin: PeerPinCheck
}

/**
 * Share an item with another user. The recipient's public-key fingerprint is
 * verified against local TOFU pins before wrapping the item key, warning
 * explicitly if a previously pinned key changed. Changing a role or taking
 * access away is done in the web app, which re-encrypts the item for the
 * people who are left.
 */
export default function ShareItem({ keys, item, onDone, onSignedOut, onNotice }: ShareItemProps) {
  const [members, setMembers] = useState<Models.ItemMember[] | null>(null)
  // What sharing said, as opposed to what the fields say about themselves.
  const [error, setError] = useState('')
  const [pending, setPending] = useState<PendingShare | null>(null)
  const [acceptKeyChange, setAcceptKeyChange] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const sharing = useRef(false)

  useEffect(() => {
    void listItemMembers(item.id)
      .then(setMembers)
      // The list only informs; sharing works without it.
      .catch(() => setMembers([]))
  }, [item.id])

  const defaultValues: ShareFormDto = { email: '', role: 'viewer' }

  const form = useAppForm({
    defaultValues,
    validationLogic: checked,
    validators: { onDynamic: ShareFormSchema },
    onSubmit: async ({ value }) => {
      // A second submit can arrive before the button is drawn as disabled.
      if (sharing.current) return
      sharing.current = true
      setError('')
      setPending(null)
      setAcceptKeyChange(false)

      const { email, role } = ShareFormSchema.parse(value)

      try {
        const recipient = await getPublicKey(email)
        if (!recipient) {
          setError(`${email} has no vault yet. They need to sign up and create one first.`)
          return
        }
        if (!verifyRecipientEmail(recipient, email)) {
          setError(`The key returned by the server does not match ${email}.`)
          return
        }

        const [fingerprint, ownerSub, { apiUrl }] = await Promise.all([
          publicKeyFingerprint(recipient.public_key),
          currentTokenSub(),
          getSettings(),
        ])
        const pin: PeerPinCheck = ownerSub
          ? await checkPeerPin(ownerSub, recipient.user_id, fingerprint, recipient.email, apiUrl)
          : { status: 'new', fingerprint }

        setPending({ recipient, role, ownerSub, apiUrl, pin })
      } catch (err) {
        if (err instanceof SignedOutError) {
          onSignedOut()
          return
        }
        setError(errorMessage(err, 'Could not look up the recipient'))
      } finally {
        sharing.current = false
      }
    },
  })

  const confirmShare = async () => {
    if (!pending || confirming) return
    if (pending.pin.status === 'changed' && !acceptKeyChange) return
    setConfirming(true)
    setError('')

    try {
      await shareItem(item.id, {
        user_id: pending.recipient.user_id,
        role: pending.role,
        encrypted_item_key: await wrapItemKeyFor(keys, item, pending.recipient),
      })
      if (pending.ownerSub) {
        await savePeerPin(
          pending.ownerSub,
          pending.recipient.user_id,
          pending.pin.fingerprint,
          pending.recipient.email,
          pending.apiUrl
        )
      }
      onNotice(`Shared with ${pending.recipient.email}`)
      setPending(null)
      setAcceptKeyChange(false)
      // Ready for the next person, with the same access as the last.
      form.resetField('email')
      // The share went through; a list that fails to reload stays as it was.
      await listItemMembers(item.id)
        .then(setMembers)
        .catch(() => undefined)
    } catch (err) {
      if (err instanceof SignedOutError) {
        onSignedOut()
        return
      }
      if (err instanceof ApiError && err.status === 409) {
        setError('They already have access to this item.')
        setPending(null)
      } else {
        setError(errorMessage(err, 'Could not share the item'))
      }
    } finally {
      setConfirming(false)
    }
  }

  return (
    <form
      className="stack detail-body"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submitForm(e.currentTarget, form)
      }}
    >
      <header className="detail-head">
        <ItemTile item={item} large />
        <div className="item-text">
          <h2 className="detail-title">Share {item.secret!.name}</h2>
          <span className="muted">Encrypted for them in this browser.</span>
        </div>
      </header>

      <div className="share-grid">
        <form.AppField
          name="email"
          children={(field) => (
            <field.TextField
              label="Email"
              type="email"
              placeholder="their account email"
              autoFocus
            />
          )}
        />

        <form.AppField
          name="role"
          children={(field) => (
            <field.SelectField label="Access">
              {SHARE_ROLES.map((value) => (
                <option key={value} value={value}>
                  {value[0].toUpperCase() + value.slice(1)}
                </option>
              ))}
            </field.SelectField>
          )}
        />

        {/* In the row it sends: who, with what access, and the way to say so. */}
        <div className="share-submit">
          <form.AppForm>
            <form.SubmitButton label="Review key" busyLabel="Checking…" />
          </form.AppForm>
        </div>
      </div>

      {pending && (
        <section
          className="stack"
          role={pending.pin.status === 'changed' ? 'alert' : 'region'}
          aria-label="Verify recipient public key"
          style={{
            padding: '12px',
            borderRadius: '10px',
            border:
              pending.pin.status === 'changed'
                ? '1px solid var(--danger)'
                : '1px solid var(--border)',
            background: 'var(--card)',
          }}
        >
          {pending.pin.status === 'changed' ? (
            <>
              <strong className="error">Warning: Recipient key changed</strong>
              <p className="muted">
                The public key returned for <strong>{pending.recipient.email}</strong> does not
                match the key you previously trusted. Verify the new fingerprint with them before
                sharing.
              </p>
              <div className="stack" style={{ gap: '4px' }}>
                <span className="muted">Previously trusted fingerprint:</span>
                <code className="mono" style={{ wordBreak: 'break-word', fontSize: '12px' }}>
                  {pending.pin.previousFingerprint}
                </code>
                <span className="muted">New fingerprint:</span>
                <code className="mono" style={{ wordBreak: 'break-word', fontSize: '12px' }}>
                  {pending.pin.fingerprint}
                </code>
              </div>
              <label className="row" style={{ alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={acceptKeyChange}
                  onChange={(e) => setAcceptKeyChange(e.target.checked)}
                />
                <span>I verified the new key fingerprint with {pending.recipient.email}</span>
              </label>
            </>
          ) : (
            <>
              <strong>
                {pending.pin.status === 'match'
                  ? `Verified key for ${pending.recipient.email}`
                  : `Verify key for ${pending.recipient.email}`}
              </strong>
              <p className="muted">
                {pending.pin.status === 'match'
                  ? 'Matches your previously pinned key fingerprint.'
                  : 'First time sharing with this recipient. Confirm their public key fingerprint out-of-band if needed.'}
              </p>
              <code className="mono" style={{ wordBreak: 'break-word', fontSize: '12px' }}>
                {pending.pin.fingerprint}
              </code>
            </>
          )}

          <div className="row">
            <button
              type="button"
              disabled={confirming || (pending.pin.status === 'changed' && !acceptKeyChange)}
              onClick={() => void confirmShare()}
            >
              {confirming
                ? 'Sharing…'
                : pending.pin.status === 'changed'
                  ? 'Trust new key & share'
                  : 'Confirm & share'}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={confirming}
              onClick={() => {
                setPending(null)
                setAcceptKeyChange(false)
              }}
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="share-people" aria-labelledby="share-people">
        <h3 id="share-people">People with access</h3>
        {members === null ? (
          <p className="muted">Loading…</p>
        ) : (
          members.length > 0 && (
            // Rows in one card, a line between them: who, and what they may do.
            <ul className="share-members">
              {members.map((member) => (
                <li key={member.user_id}>
                  <span className="avatar" aria-hidden="true">
                    {initials(member.name || member.email)}
                  </span>
                  <div className="item-text">
                    <span className="item-name">{member.name || member.email}</span>
                    <span className="muted">{member.email}</span>
                  </div>
                  <span className="muted role">{member.role}</span>
                </li>
              ))}
            </ul>
          )
        )}
        <p className="muted meta">
          To change someone's access or take it away, use the web app: it re-encrypts the item for
          the people who are left.
        </p>
      </section>

      <div className="row form-actions">
        <button type="button" className="secondary" onClick={onDone}>
          Done
        </button>
      </div>
    </form>
  )
}
