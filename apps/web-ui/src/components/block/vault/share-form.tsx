import type { Models } from '@montara-pass/shared/api/models'
import type { VaultItem } from '@montara-pass/shared/types/vault'

import { ShareFormSchema, type ShareFormDto } from '@montara-pass/shared/api/dtos/vault/schema'
import { ITEM_ROLE_OWNER, ShareRoleOptions } from '@montara-pass/shared/constants/vault'
import { rotateItemKey, wrapItemKeyFor } from '@montara-pass/shared/crypto/vault'
import { IconAlertTriangle, IconShieldCheck, IconTrash } from '@tabler/icons-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import SelectInput from '@/components/block/common/select-input'
import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAppForm } from '@/hooks/form'
import { apiErrorMessage, isForbidden, isNotFound, toastApiError } from '@/lib/api/api-error'
import { parseDto } from '@/lib/api/dtos/parse'
import { queries } from '@/lib/api/queries'
import { services } from '@/lib/api/services'
import { getStoredSessionSubject } from '@/lib/auth/token-storage'
import {
  getPinnedPeerFingerprint,
  pinPeerFingerprint,
  verifyPeerPublicKey,
  verifyRotationPeers,
  type PeerKeyCheck,
} from '@/lib/crypto/peer-keys'
import { assertVaultWriteSession } from '@/lib/stores/vault'

/** The public key of a user with a vault, or a readable error when there is none. */
async function lookupPublicKey(email: string): Promise<Models.PublicKey> {
  try {
    return (await services.keys.publicKey(email)).data
  } catch (error) {
    if (isNotFound(error)) {
      throw new Error(`${email} has no vault yet. They need to sign up and create one first.`)
    }
    throw error
  }
}

type PendingShare = {
  check: PeerKeyCheck
  role: string
}

type PendingRotation = {
  member: Models.ItemMember
  checks: PeerKeyCheck[]
}

type ShareItemFormProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** An item the signed-in user owns. */
  record: VaultItem
}

/**
 * Share an item with another user, and manage who already has it. Sharing
 * wraps the item's key with the recipient's public key in this browser; the
 * server passes the wrapped key along and cannot open it.
 */
export function ShareItemForm({ open, onOpenChange, record }: ShareItemFormProps) {
  // A refusal the user can act on, such as the plan gate on sharing, in the
  // server's own words and kept where the action was taken.
  const [refusal, setRefusal] = useState('')
  const [lookingUp, setLookingUp] = useState(false)
  const [pendingShare, setPendingShare] = useState<PendingShare | null>(null)
  const [pendingRotation, setPendingRotation] = useState<PendingRotation | null>(null)
  const [pinsVersion, setPinsVersion] = useState(0)

  const { data: profile } = useQuery(queries.auth.profile())
  const { data, isLoading } = useQuery({ ...queries.items.members(record.id), enabled: open })
  const members = useMemo(() => data?.data ?? [], [data?.data])

  const ownerMember = members.find((m) => m.role === ITEM_ROLE_OWNER)
  const ownerId = profile?.user.id ?? getStoredSessionSubject() ?? ownerMember?.user_id ?? ''

  const pinnedByMember = useMemo(() => {
    const map = new Map<string, string>()
    if (pinsVersion < 0 || !ownerId) return map
    for (const member of members) {
      const fp = getPinnedPeerFingerprint(ownerId, member.user_id, member.email)
      if (fp) map.set(member.user_id, fp)
    }
    return map
  }, [ownerId, members, pinsVersion])

  const shareMutation = useMutation(queries.items.share(record.id))
  const roleMutation = useMutation(queries.items.setMemberRole(record.id))
  const removeMutation = useMutation(queries.items.removeMember(record.id))
  const rotateMutation = useMutation(queries.items.rotateKey(record.id))

  const defaultValues: ShareFormDto = { email: '', role: 'viewer' }

  const form = useAppForm({
    defaultValues,
    validators: {
      onSubmit: ShareFormSchema,
    },
    onSubmit: async ({ value }) => {
      setRefusal('')
      setLookingUp(true)
      try {
        assertVaultWriteSession()
        if (!ownerId) {
          throw new Error('Could not verify your account identity. Reload the page and try again.')
        }
        const { email, role } = parseDto(ShareFormSchema, value)
        const recipient = await lookupPublicKey(email)
        const check = await verifyPeerPublicKey(ownerId, recipient, email)
        setPendingShare({ check, role })
      } catch (error) {
        if (isForbidden(error)) {
          setRefusal(apiErrorMessage(error))
          return
        }
        toastApiError(error)
      } finally {
        setLookingUp(false)
      }
    },
  })

  const confirmShare = async () => {
    if (!pendingShare || !ownerId) return
    setRefusal('')
    try {
      const activeKeys = assertVaultWriteSession()
      const { check, role } = pendingShare
      await shareMutation.mutateAsync({
        user_id: check.peer.user_id,
        role,
        encrypted_item_key: await wrapItemKeyFor(activeKeys, record, check.peer),
      })
      pinPeerFingerprint(ownerId, check.peer.user_id, check.fingerprint, check.peer.email)
      setPinsVersion((version) => version + 1)
      setPendingShare(null)
      toast.success(`Shared with ${check.peer.email}`)
      form.reset()
    } catch (error) {
      if (isForbidden(error)) {
        setRefusal(apiErrorMessage(error))
        return
      }
      toastApiError(error)
    }
  }

  const handleRoleChange = async (member: Models.ItemMember, role: string) => {
    try {
      assertVaultWriteSession()
      await roleMutation.mutateAsync({ userId: member.user_id, role })
      toast.success(`${member.name || member.email} is now ${role}`)
    } catch (error) {
      toastApiError(error)
    }
  }

  const executeRemovalAndRotation = async (
    member: Models.ItemMember,
    checks: readonly PeerKeyCheck[]
  ) => {
    let activeKeys
    try {
      activeKeys = assertVaultWriteSession()
      await removeMutation.mutateAsync(member.user_id)
    } catch (error) {
      toastApiError(error)
      return
    }

    try {
      if (!record.secret) {
        throw new Error('The item could not be decrypted')
      }
      if (!ownerId) {
        throw new Error('Could not determine the item owner')
      }

      const rotated = await rotateItemKey(
        record,
        record.secret,
        checks.map((check) => check.peer),
        { user_id: ownerId, publicKey: activeKeys.publicKey }
      )
      await rotateMutation.mutateAsync(rotated)
      for (const check of checks) {
        pinPeerFingerprint(ownerId, check.peer.user_id, check.fingerprint, check.peer.email)
      }
      setPinsVersion((version) => version + 1)
      setPendingRotation(null)
      toast.success(`${member.name || member.email} no longer has access`)
    } catch {
      setPendingRotation(null)
      toast.warning(
        `${member.name || member.email} was removed, but the item could not be re-encrypted. Change the secret it holds if they should not know it.`
      )
    }
  }

  // Removing a member only stops the server from serving them the item; they
  // may have kept the item key. So the item is re-encrypted under a new key
  // for everyone who is left, using the owner's locally verified public key
  // for self and TOFU-verifying remaining peers before rotating.
  const handleRemove = async (member: Models.ItemMember) => {
    try {
      assertVaultWriteSession()
      if (!record.secret) {
        throw new Error('The item could not be decrypted')
      }
      if (!ownerId) {
        throw new Error('Could not verify your account identity. Reload the page and try again.')
      }

      const checks = await verifyRotationPeers(ownerId, members, member.user_id, lookupPublicKey)
      if (checks.some((check) => check.status !== 'matched')) {
        setPendingRotation({ member, checks })
        return
      }
      await executeRemovalAndRotation(member, checks)
    } catch (error) {
      toastApiError(error)
    }
  }

  const busy =
    lookingUp ||
    shareMutation.isPending ||
    removeMutation.isPending ||
    rotateMutation.isPending ||
    roleMutation.isPending

  const unverifiedRotationPeers = pendingRotation
    ? pendingRotation.checks.filter((check) => check.status !== 'matched')
    : []
  const hasChangedRotationPeer = unverifiedRotationPeers.some((check) => check.status === 'changed')

  return (
    <SimpleAlertScrollableDialogForm
      onSubmit={(e) => {
        e.preventDefault()
        if (pendingShare) {
          void confirmShare()
          return
        }
        form.handleSubmit()
      }}
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setPendingShare(null)
          setPendingRotation(null)
          setRefusal('')
        }
        onOpenChange(next)
      }}
      title={`Share "${record.secret?.name ?? 'item'}"`}
      description="The other person needs an account with a vault. Verify their key fingerprint before encrypting the item for them."
      cancelText="Close"
      confirmText={
        pendingShare
          ? pendingShare.check.status === 'changed'
            ? 'Trust new key & share'
            : 'Confirm & share'
          : 'Continue'
      }
      loading={lookingUp || shareMutation.isPending}
      disabled={Boolean(pendingRotation)}
      size="lg"
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <form.AppField
          name="email"
          children={(field) => (
            <field.TextField
              asterisk
              label="Email"
              placeholder="their account email"
              disabled={Boolean(pendingShare)}
            />
          )}
        />

        <form.AppField
          name="role"
          children={(field) => (
            <field.SelectField
              asterisk
              label="Access"
              options={ShareRoleOptions}
              disabled={Boolean(pendingShare)}
            />
          )}
        />
      </div>

      {pendingShare && (
        <div
          role={pendingShare.check.status === 'changed' ? 'alert' : 'status'}
          className={
            pendingShare.check.status === 'changed'
              ? 'border-danger/40 bg-danger/10 flex flex-col gap-2.5 rounded-md border p-3.5 text-[13px]'
              : 'border-border bg-panel flex flex-col gap-2.5 rounded-md border p-3.5 text-[13px]'
          }
        >
          <div className="flex items-start gap-2">
            {pendingShare.check.status === 'changed' ? (
              <IconAlertTriangle className="text-danger mt-0.5 size-4 shrink-0" aria-hidden />
            ) : (
              <IconShieldCheck className="text-good mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold">
                {pendingShare.check.status === 'changed'
                  ? `Public key changed for ${pendingShare.check.peer.email}`
                  : pendingShare.check.status === 'matched'
                    ? `Verified pinned key for ${pendingShare.check.peer.email}`
                    : `Verify key fingerprint for ${pendingShare.check.peer.email}`}
              </p>
              <p className="text-muted-foreground text-xs">
                {pendingShare.check.status === 'changed'
                  ? 'This recipient’s public key does not match the key previously pinned on this device. Confirm the new fingerprint with them out of band before sharing.'
                  : 'Compare this SHA-256 fingerprint with the recipient out of band to prevent server-side key substitution.'}
              </p>
            </div>
          </div>

          {pendingShare.check.status === 'changed' && (
            <div className="space-y-1">
              <p className="text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase">
                Previous pinned fingerprint
              </p>
              <p className="bg-background rounded border px-2.5 py-1.5 font-mono text-[11px] break-all">
                {pendingShare.check.previousFingerprint}
              </p>
            </div>
          )}

          <div className="space-y-1">
            <p className="text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase">
              {pendingShare.check.status === 'changed'
                ? 'New fingerprint'
                : 'Recipient key fingerprint'}
            </p>
            <p className="bg-background rounded border px-2.5 py-1.5 font-mono text-[11px] break-all">
              {pendingShare.check.fingerprint}
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={shareMutation.isPending}
              onClick={() => setPendingShare(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {pendingRotation && (
        <div
          role="alert"
          className="border-danger/40 bg-danger/10 flex flex-col gap-3 rounded-md border p-3.5 text-[13px]"
        >
          <div className="flex items-start gap-2">
            <IconAlertTriangle className="text-danger mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold">
                {hasChangedRotationPeer
                  ? 'Key change detected before rotating item key'
                  : 'Verify unpinned member keys before rotating item key'}
              </p>
              <p className="text-muted-foreground text-xs">
                {hasChangedRotationPeer
                  ? `Removing ${pendingRotation.member.name || pendingRotation.member.email} will re-encrypt this item for the remaining members, but a remaining member’s public key changed from the pinned key on this device. Confirm the new fingerprint out of band before continuing.`
                  : `Removing ${pendingRotation.member.name || pendingRotation.member.email} will re-encrypt this item for the remaining members, including keys not yet pinned on this device. Verify each fingerprint out of band before continuing.`}
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            {unverifiedRotationPeers.map((check) => (
              <div key={check.peer.user_id} className="space-y-1">
                <p className="font-medium">{check.peer.email}</p>
                {check.status === 'changed' && (
                  <>
                    <p className="text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase">
                      Previous pinned fingerprint
                    </p>
                    <p className="bg-background rounded border px-2.5 py-1.5 font-mono text-[11px] break-all">
                      {check.previousFingerprint}
                    </p>
                  </>
                )}
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase">
                  {check.status === 'changed' ? 'New fingerprint' : 'Unpinned key fingerprint'}
                </p>
                <p className="bg-background rounded border px-2.5 py-1.5 font-mono text-[11px] break-all">
                  {check.fingerprint}
                </p>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => setPendingRotation(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void executeRemovalAndRotation(pendingRotation.member, pendingRotation.checks)
              }
            >
              {hasChangedRotationPeer ? 'Trust new key & rotate' : 'Trust & rotate'}
            </Button>
          </div>
        </div>
      )}

      {/* What the server refused, in its own words: the plan gate on sharing
          says what to do about it, and the sidebar's Billing page is where. */}
      {refusal && (
        <p role="alert" className="text-danger text-[13px] whitespace-pre-line">
          {refusal}
        </p>
      )}

      <div className="flex flex-col gap-2 border-t pt-4">
        <h3 className="text-[15px] font-semibold">People with access</h3>

        {isLoading && <Skeleton className="h-10 w-full" />}

        {members.map((member) => {
          const pinned = pinnedByMember.get(member.user_id)
          return (
            <div key={member.user_id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{member.name || member.email}</p>
                <p className="text-muted-foreground truncate text-[13px]">{member.email}</p>
                {member.role !== ITEM_ROLE_OWNER && pinned && (
                  <p className="text-muted-foreground mt-0.5 font-mono text-[10px] break-all">
                    Pinned key: {pinned}
                  </p>
                )}
              </div>

              {member.role === ITEM_ROLE_OWNER ? (
                <span className="text-muted-foreground pr-2 text-[13px]">Owner</span>
              ) : (
                <div className="flex shrink-0 items-center gap-2">
                  <SelectInput
                    // Remount when the role changes elsewhere: the select is uncontrolled.
                    key={member.role}
                    className="h-9 w-28"
                    placeholder="Access"
                    options={ShareRoleOptions}
                    defaultValue={member.role}
                    onSelect={(role) => void handleRoleChange(member, role)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    mode="icon"
                    size="icon"
                    aria-label={`Remove ${member.email}`}
                    disabled={busy}
                    onClick={() => void handleRemove(member)}
                  >
                    <IconTrash />
                  </Button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </SimpleAlertScrollableDialogForm>
  )
}
