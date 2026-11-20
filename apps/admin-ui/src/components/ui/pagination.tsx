import { cn } from '@montara-pass/shared/cn'
import { IconDots } from '@tabler/icons-react'
import * as React from 'react'

// ReUI v1 Pagination (https://v1.reui.io/docs/pagination): the frame only.
// Its page links are Buttons, laid in a PaginationItem each.

const Pagination = ({ className, ...props }: React.ComponentProps<'nav'>) => (
  <nav
    data-slot="pagination"
    aria-label="Pagination"
    className={cn('mx-auto flex w-full justify-center', className)}
    {...props}
  />
)

function PaginationContent({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="pagination-content"
      className={cn('m-0 flex list-none flex-row items-center gap-1 p-0', className)}
      {...props}
    />
  )
}

function PaginationItem({ className, ...props }: React.ComponentProps<'li'>) {
  return <li data-slot="pagination-item" className={cn('', className)} {...props} />
}

const PaginationEllipsis = ({ className, ...props }: React.ComponentProps<'span'>) => (
  <span
    data-slot="pagination-ellipsis"
    aria-hidden
    className={cn('text-muted-foreground flex size-8 items-center justify-center', className)}
    {...props}
  >
    <IconDots className="size-4" />
  </span>
)

export { Pagination, PaginationContent, PaginationEllipsis, PaginationItem }
