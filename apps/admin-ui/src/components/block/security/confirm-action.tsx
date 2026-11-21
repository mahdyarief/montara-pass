'use client'

import { useState } from 'react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'

interface ConfirmActionProps {
  /** The row's own button: the dialog opens from it. */
  trigger: React.ReactNode
  title: string
  description: string
  /** The action's own name, on the button that does it. */
  confirm: string
  /** The way out: it names what is kept. */
  cancel: string
  onConfirm: () => unknown
}

/**
 * A row action that asks first: revoking a session, removing a passkey,
 * unblocking an address. The question names what happens and what it costs.
 */
export default function ConfirmAction({
  trigger,
  title,
  description,
  confirm,
  cancel,
  onConfirm,
}: ConfirmActionProps) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  return (
    <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{cancel}</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(event) => {
              // Keep the dialog open while the request runs, so a slow one
              // cannot be asked for twice.
              event.preventDefault()
              setBusy(true)
              void Promise.resolve(onConfirm()).finally(() => {
                setBusy(false)
                setOpen(false)
              })
            }}
          >
            {busy ? `${confirm}…` : confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
