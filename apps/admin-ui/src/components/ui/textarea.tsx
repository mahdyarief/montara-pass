import { cn } from '@montara-pass/shared/cn'
import * as React from 'react'

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'field-box bg-field text-body placeholder:text-muted-foreground flex min-h-20 w-full rounded-control px-3 py-2.5 outline-none disabled:cursor-not-allowed disabled:opacity-60',
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
