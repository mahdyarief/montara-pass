import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronsLeft,
  IconChevronsRight,
} from '@tabler/icons-react'
import { Link, type LinkProps } from '@tanstack/react-router'
import { Select as SelectPrimitive } from 'radix-ui'

import { caption } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Pagination, PaginationContent, PaginationItem } from '@/components/ui/pagination'
import { Select, SelectContent, SelectItem } from '@/components/ui/select'

// The footer and the row link of the admin's tables (ReactTable).

const count = new Intl.NumberFormat('en-US')

/** How many page buttons show at once, the current page among them. */
const WINDOW = 5

interface SheetFooterProps {
  /** 0-based index of the first row shown. */
  offset: number
  shown: number
  total: number
  pageIndex: number
  pageSize: number
  onPage: (index: number) => void
  /** What the pages are of, for a screen reader. */
  label: string
  /** The page sizes to choose from, and what a choice does. */
  pageSizes: number[]
  onPageSize: (size: number) => void
}

/** The page size picker, the range shown, and the way to the page before and after. */
export function SheetFooter({
  offset,
  shown,
  total,
  pageIndex,
  pageSize,
  onPage,
  label,
  pageSizes,
  onPageSize,
}: SheetFooterProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const start = Math.max(0, Math.min(pageIndex - Math.floor(WINDOW / 2), pages - WINDOW))
  const numbers = Array.from({ length: Math.min(WINDOW, pages) }, (_, i) => start + i)
  const range =
    shown === 0
      ? `0 of ${count.format(total)}`
      : `${count.format(offset + 1)}–${count.format(offset + shown)} of ${count.format(total)}`
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-[9px]">
      <div className="flex items-center gap-[7px]">
        <span aria-hidden className={caption}>
          Rows per page
        </span>
        <Select value={String(pageSize)} onValueChange={(value) => onPageSize(Number(value))}>
          <SelectPrimitive.Trigger
            aria-label={`Rows per page of ${label.replace(/ pages$/, '')}`}
            className="bg-background hover:bg-hover flex h-(--control-h-sm) items-center gap-1 rounded-sm border px-2 font-mono text-micro font-medium transition-colors duration-[120ms] motion-reduce:transition-none"
          >
            <SelectPrimitive.Value />
            <IconChevronDown aria-hidden className="text-muted-foreground size-2.5" />
          </SelectPrimitive.Trigger>
          <SelectContent>
            {/* A size set by hand in the URL is still listed, so the picker can show it. */}
            {[...new Set([...pageSizes, pageSize])]
              .sort((a, b) => a - b)
              .map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-3.5">
        <span className={caption}>{range}</span>
        <Pagination aria-label={label} className="mx-0 w-auto">
          <PaginationContent>
            <PageButton
              label={`First page of ${label.replace(/ pages$/, '')}`}
              disabled={pageIndex === 0}
              onClick={() => onPage(0)}
            >
              <IconChevronsLeft aria-hidden className="size-3" />
            </PageButton>
            <PageButton
              label={`Previous page of ${label.replace(/ pages$/, '')}`}
              disabled={pageIndex === 0}
              onClick={() => onPage(pageIndex - 1)}
            >
              <IconChevronLeft aria-hidden className="size-3" />
            </PageButton>
            {numbers.map((number) => (
              <PageButton
                key={number}
                label={`Page ${number + 1} of ${label.replace(/ pages$/, '')}`}
                active={number === pageIndex}
                onClick={() => onPage(number)}
              >
                {number + 1}
              </PageButton>
            ))}
            <PageButton
              label={`Next page of ${label.replace(/ pages$/, '')}`}
              disabled={pageIndex + 1 >= pages}
              onClick={() => onPage(pageIndex + 1)}
            >
              <IconChevronRight aria-hidden className="size-3" />
            </PageButton>
            <PageButton
              label={`Last page of ${label.replace(/ pages$/, '')}`}
              disabled={pageIndex + 1 >= pages}
              onClick={() => onPage(pages - 1)}
            >
              <IconChevronsRight aria-hidden className="size-3" />
            </PageButton>
          </PaginationContent>
        </Pagination>
      </div>
    </div>
  )
}

/** A pager button: ghost and square at the row scale, the current page outlined. */
function PageButton({
  label,
  active,
  children,
  ...props
}: { label: string; active?: boolean } & React.ComponentProps<typeof Button>) {
  return (
    <PaginationItem>
      <Button
        variant={active ? 'outline' : 'ghost'}
        mode="icon"
        size="xs"
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        className="h-(--control-h-sm) w-(--control-h-sm) p-0 font-mono text-micro"
        {...props}
      >
        {children}
      </Button>
    </PaginationItem>
  )
}

/** A row's chevron: the way to what the row is about, named for a screen reader. */
export function RowLink({ label, ...props }: { label: string } & LinkProps) {
  return (
    <Link
      aria-label={label}
      className="text-muted-foreground hover:text-foreground ml-auto flex size-3.5 items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none"
      {...props}
    >
      <IconChevronRight aria-hidden className="size-3.5" />
    </Link>
  )
}
