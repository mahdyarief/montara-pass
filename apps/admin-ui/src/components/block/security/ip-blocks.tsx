import { checked } from '@montara-pass/shared/react/form'
import { IconBan, IconShieldCheck } from '@tabler/icons-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import type { Models } from '@/lib/api/models'

import ReactTable, { PAGE_SIZES } from '@/components/block/common/react-table'
import SearchField from '@/components/block/common/search-field'
import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { RowsSkeleton } from '@/components/layout/page'
import { useAppForm } from '@/hooks/form'
import { useDebounce } from '@/hooks/use-debounce'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { CreateIPBlockSchema } from '@/lib/api/dtos/security/schema'
import { queries } from '@/lib/api/queries'

import { IPBlockColumn } from './ip-block-column'
import SecuritySection, { QuietAction } from './section'

const DURATIONS: { label: string; value: Models.IPBlockDuration }[] = [
  { label: 'For an hour', value: '1h' },
  { label: 'For a day', value: '24h' },
  { label: 'For a week', value: '7d' },
  { label: 'Until lifted', value: 'never' },
]

/**
 * The addresses the API refuses: blocked after repeated failed sign-ins, or by
 * a super user's hand. A block holds for every account and lifts at once.
 */
export default function IPBlocks() {
  // Its own page and size, not in the URL: ?page and ?pageSize belong to the audit log above.
  const [pageIndex, setPageIndex] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0])
  const [search, setSearch] = useState('')
  const term = useDebounce({ value: search.trim(), delay: 500 })
  const params = {
    status: 'active' as const,
    offset: pageIndex * pageSize,
    limit: pageSize,
    ...(term ? { search: term } : {}),
  }
  const { data, isPending, error } = useQuery(queries.ipBlocks.list(params))
  const columns = IPBlockColumn()
  const [adding, setAdding] = useState(false)
  const rows = data?.data ?? []
  const total = data?.metadata.total ?? 0

  // Lifting the last block on the last page would leave the table on a page
  // that no longer exists, saying "2 of 1". The page is pulled back as the
  // list is read, not from an effect after it has already been drawn.
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1)
  if (data && pageIndex > lastPage) setPageIndex(lastPage)

  return (
    <SecuritySection
      id="ip-blocks"
      title="IP block"
      description="Addresses refused at sign-in. Blocking one does not revoke a session already signed in."
      framed={false}
    >
      {isPending ? (
        <RowsSkeleton rows={2} />
      ) : error ? (
        <p role="alert" className="text-danger rounded-card border px-5 py-3.5 text-meta">
          {axiosErrorMessage(error)}
        </p>
      ) : (
        // An empty list keeps its toolbar: the search to clear and the way to block one.
        <ReactTable
          toolbar={
            <>
              <div role="search">
                <SearchField
                  label="Search blocked addresses by address or reason"
                  placeholder="Search address or reason"
                  value={search}
                  onChange={(value) => {
                    setSearch(value)
                    setPageIndex(0)
                  }}
                />
              </div>
              <QuietAction disabled={adding} onClick={() => setAdding(true)}>
                <IconBan />
                Block an address
              </QuietAction>
            </>
          }
          tableLabel="Blocked addresses"
          emptyMessage={
            term ? (
              `No blocked address matches “${term}”.`
            ) : (
              <div className="flex flex-col items-center gap-3 px-5 py-7">
                <span className="rounded-card bg-background text-muted-foreground inline-flex size-12 items-center justify-center border">
                  <IconShieldCheck className="size-5" aria-hidden />
                </span>
                <div className="flex max-w-[46ch] flex-col gap-1">
                  <p className="text-body-lg font-semibold text-balance">No address is blocked</p>
                  <p className="text-meta text-muted-foreground text-balance">
                    Repeated failed sign-ins block one on their own; the way to block one by hand is
                    above.
                  </p>
                </div>
              </div>
            )
          }
          columns={columns}
          data={rows}
          total={total}
          pageIndex={pageIndex}
          pageSize={pageSize}
          onPageSizeChange={(size) => {
            setPageSize(size)
            setPageIndex(0)
          }}
          pagesLabel="Blocked addresses pages"
          onPageChange={setPageIndex}
        />
      )}

      <BlockDialog open={adding} onOpenChange={setAdding} />
    </SecuritySection>
  )
}

/**
 * Blocking an address by hand, in the page's own dialog: the address, for how
 * long, and why. It takes what it is given to the API, which answers with the
 * block it made.
 */
function BlockDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const create = useMutation(queries.ipBlocks.create())
  // What the server refused, as opposed to what the fields say about themselves.
  const [refused, setRefused] = useState('')

  const form = useAppForm({
    defaultValues: {
      ip: '',
      duration: '24h' as Models.IPBlockDuration,
      reason: '',
    },
    validationLogic: checked,
    validators: { onDynamic: CreateIPBlockSchema },
    onSubmit: async ({ value }) => {
      setRefused('')
      try {
        const block = await create.mutateAsync({
          // The schema trims to check it; the API is sent the address, not the
          // spaces around it.
          ip: value.ip.trim(),
          duration: value.duration,
          ...(value.reason.trim() ? { reason: value.reason.trim() } : {}),
        })
        toast.success(`${block.ip} is blocked`)
        form.reset()
        onOpenChange(false)
      } catch (error) {
        setRefused(axiosErrorMessage(error))
      }
    },
  })

  return (
    <SimpleAlertScrollableDialogForm
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          form.reset()
          setRefused('')
        }
        onOpenChange(next)
      }}
      title="Block an address"
      description="Sign-ins from it are refused for every account, until the block ends or is lifted."
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
      cancelText="Cancel"
      confirmText="Block"
      loading={create.isPending}
      size="sm"
    >
      <form.AppField
        name="ip"
        children={(field) => (
          <field.TextField
            label="IP address"
            placeholder="203.0.113.4"
            hint="IPv4 or IPv6, such as 203.0.113.4 or 2001:db8::1."
            autoFocus
          />
        )}
      />

      <form.AppField
        name="duration"
        children={(field) => <field.SelectField label="How long" options={DURATIONS} />}
      />

      <form.AppField
        name="reason"
        children={(field) => (
          <field.TextField
            label="Reason (optional)"
            placeholder="Why this address is blocked"
            maxLength={500}
            spellCheck
          />
        )}
      />

      {refused && (
        <p role="alert" className="text-danger text-meta whitespace-pre-line">
          {refused}
        </p>
      )}
    </SimpleAlertScrollableDialogForm>
  )
}
