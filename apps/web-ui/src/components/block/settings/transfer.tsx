import {
  TransferFormSchema,
  type TransferFormDto,
} from '@montara-pass/shared/api/dtos/vault/schema'
import { openExport, sealExport } from '@montara-pass/shared/crypto/export'
import { unlockVault } from '@montara-pass/shared/crypto/vault'
import { errorMessage } from '@montara-pass/shared/string'
import {
  buildExport,
  exportFileName,
  parseEnvelope,
  type ExportEnvelope,
  type VaultExport,
} from '@montara-pass/shared/vault-export'
import { importVault } from '@montara-pass/shared/vault-import'
import { IconAlertTriangle, IconDownload, IconUpload } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { toast } from 'sonner'

import SimpleAlertDialog from '@/components/block/common/simple-alert-dialog'
import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { Button } from '@/components/ui/button'
import { useAppForm } from '@/hooks/form'
import { UNREADABLE_FOLDER, useAllItems, useFolders } from '@/hooks/use-vault'
import { toastApiError } from '@/lib/api/api-error'
import { queries } from '@/lib/api/queries'
import { FOLDER_QUERY_KEY } from '@/lib/api/queries/folder'
import { ITEM_QUERY_KEY } from '@/lib/api/queries/item'
import { services } from '@/lib/api/services'
import { assertVaultWriteSession } from '@/lib/stores/vault'

import { ListCard, SettingsSection } from './list'

/**
 * Settings' Import & export: the vault saved to a Montara Pass file sealed
 * with a passphrase, and such a file read back into it. Both run here, on
 * decrypted content; the server only ever sees the items encrypted again
 * under new keys.
 */
export default function Transfer() {
  const qc = useQueryClient()
  const { data: userKeys } = useQuery(queries.keys.get())
  const { data: folders, refetch: refetchFolders } = useFolders()
  const { refetch: refetchItems } = useAllItems({ enabled: false })
  const fileInput = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  // The file picked, waiting for its passphrase.
  const [envelope, setEnvelope] = useState<ExportEnvelope | null>(null)
  // The file opened, waiting for the go-ahead.
  const [pending, setPending] = useState<VaultExport | null>(null)
  const [importing, setImporting] = useState(false)

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // So choosing the same file again fires a change.
    event.target.value = ''
    if (!file) return
    try {
      setEnvelope(parseEnvelope(await file.text()))
    } catch (error) {
      toast.error(errorMessage(error, 'The file could not be read.'))
    }
  }

  const runExport = async ({ master_password, passphrase }: TransferFormDto) => {
    if (!userKeys || !folders) return
    await unlockVault(master_password, userKeys)
    const { data: items, error } = await refetchItems()
    if (error || !items) throw error ?? new Error('The vault could not be read.')

    // A folder that could not be decrypted is shown as "(unreadable)":
    // its items are exported unfiled rather than into a folder of that name.
    const file = buildExport(
      items,
      folders.filter((folder) => folder.name !== UNREADABLE_FOLDER)
    )
    const sealed = await sealExport(passphrase, file)
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(sealed, null, 2)], { type: 'application/json' })
    )
    const link = document.createElement('a')
    link.href = url
    link.download = exportFileName()
    link.click()
    // Later: some browsers drop a download whose URL is revoked at once.
    setTimeout(() => URL.revokeObjectURL(url), 1_000)

    toast.success(`Exported ${file.items.length} items`)
    setExporting(false)
  }

  const openFile = async ({ master_password, passphrase }: TransferFormDto) => {
    if (!userKeys || !envelope) return
    await unlockVault(master_password, userKeys)
    setPending(await openExport(passphrase, envelope))
    setEnvelope(null)
  }

  const runImport = async () => {
    if (!pending) return
    setImporting(true)
    try {
      const activeKeys = assertVaultWriteSession()
      const count = await importVault(activeKeys, pending, {
        // Read again: one made since the list loaded would be made twice.
        listFolders: async () => {
          const { data, error } = await refetchFolders()
          if (error || !data) throw error ?? new Error('The folders could not be read.')
          return data
        },
        createFolder: async (encrypted_name) =>
          (await services.folders.store({ encrypted_name })).data,
        importItems: (items, key) => services.items.import(items, key),
      })
      toast.success(`Imported ${count} ${count === 1 ? 'item' : 'items'}`)
    } catch (error) {
      toastApiError(error)
    } finally {
      setImporting(false)
      setPending(null)
      // Also after a failure: folders or a first batch may have landed.
      void qc.invalidateQueries({ queryKey: [ITEM_QUERY_KEY] })
      void qc.invalidateQueries({ queryKey: [FOLDER_QUERY_KEY] })
    }
  }

  const count = pending?.items.length ?? 0

  return (
    <SettingsSection
      id="settings-transfer"
      title="Import & export"
      description="Save the vault to a Montara Pass file, or bring one into this vault."
    >
      <ListCard>
        <div className="flex flex-wrap items-center gap-3 px-4 py-[11px]">
          <p className="text-muted-foreground min-w-0 flex-1 text-[13px]">
            An import adds its items next to the ones already here, folders matched by name.
          </p>
          <div className="flex gap-2">
            <Button
              size="xs"
              variant="secondary"
              className="border"
              onClick={() => setExporting(true)}
            >
              <IconDownload />
              Export
            </Button>
            <Button
              size="xs"
              variant="secondary"
              className="border"
              disabled={!folders || importing}
              onClick={() => fileInput.current?.click()}
            >
              <IconUpload />
              {importing ? 'Importing…' : 'Import'}
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="Montara Pass export file"
              onChange={onFile}
            />
          </div>
        </div>
      </ListCard>

      <PassphraseDialog
        open={exporting}
        onOpenChange={setExporting}
        title="Export vault"
        confirmText="Export"
        note="The file is sealed with this passphrase, not your master password. Without it the file cannot be opened, and it cannot be recovered."
        disabled={!userKeys || !folders}
        onSubmit={runExport}
      />
      <PassphraseDialog
        open={envelope !== null}
        onOpenChange={(open) => !open && setEnvelope(null)}
        title="Import vault"
        confirmText="Open file"
        note="Enter the passphrase the file was exported with."
        disabled={!userKeys}
        onSubmit={openFile}
      />
      <SimpleAlertDialog
        open={pending !== null && !importing}
        onOpenChange={(open) => !open && setPending(null)}
        title={`Import ${count} ${count === 1 ? 'item' : 'items'}?`}
        description="They are added to this vault as new items; nothing already here is changed."
        confirmText="Import"
        variant="primary"
        onConfirm={() => void runImport()}
      />
    </SettingsSection>
  )
}

/**
 * The master password again, so an unlocked vault left on screen does not
 * hand the vault over, then the passphrase the file is sealed with, twice.
 */
function PassphraseDialog({
  open,
  onOpenChange,
  title,
  confirmText,
  note,
  disabled,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  confirmText: string
  note: string
  disabled: boolean
  /** Throws to keep the dialog open and show why. */
  onSubmit: (value: TransferFormDto) => Promise<void>
}) {
  const [isLoading, setIsLoading] = useState(false)
  const defaultValues: TransferFormDto = {
    master_password: '',
    passphrase: '',
    confirm_passphrase: '',
  }

  const form = useAppForm({
    defaultValues,
    validators: { onSubmit: TransferFormSchema },
    // Used as typed, like the unlock form: the schema only checks them.
    onSubmit: async ({ value }) => {
      setIsLoading(true)
      try {
        await onSubmit(value)
        form.reset()
      } catch (error) {
        toastApiError(error)
      } finally {
        setIsLoading(false)
      }
    },
  })

  return (
    <SimpleAlertScrollableDialogForm
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) form.reset()
      }}
      title={title}
      confirmText={confirmText}
      loading={isLoading}
      disabled={disabled}
      size="md"
      onSubmit={(e) => {
        e.preventDefault()
        form.handleSubmit()
      }}
    >
      <p className="bg-warn/10 text-warn flex items-start gap-2 rounded-md px-3 py-2.5 text-xs">
        <IconAlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
        {note}
      </p>
      <form.AppField
        name="master_password"
        children={(field) => (
          <field.PasswordField label="Master password" autoComplete="off" asterisk />
        )}
      />
      <form.AppField
        name="passphrase"
        children={(field) => <field.PasswordField label="Passphrase" autoComplete="off" asterisk />}
      />
      <form.AppField
        name="confirm_passphrase"
        children={(field) => (
          <field.PasswordField label="Confirm passphrase" autoComplete="off" asterisk />
        )}
      />
    </SimpleAlertScrollableDialogForm>
  )
}
