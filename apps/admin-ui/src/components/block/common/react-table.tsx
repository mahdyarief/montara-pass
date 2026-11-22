/* eslint-disable react-hooks/incompatible-library */

'use client'

import { cn } from '@montara-pass/shared/cn'
import { IconArrowDown } from '@tabler/icons-react'
import {
  columnFilteringFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  globalFilteringFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnSort,
  type ColumnVisibilityState,
  type FilterFnOption,
  type PaginationState,
  type ReactTable,
  type RowData,
  type RowSelectionState,
  type SortingState,
} from '@tanstack/react-table'
import { useQueryState } from 'nuqs'
import { useState } from 'react'

import { DataGrid, DataGridContainer } from '@/components/ui/data-grid'
import { DataGridTable } from '@/components/ui/data-grid-table'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'

import { SheetFooter } from './sheet-table'

export const features = tableFeatures({
  columnFilteringFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
})

/** Column meta for a column a narrow table can do without: the row still says who, what state and how much. */
const NARROW_HIDDEN = {
  headerClassName: '@max-[560px]:hidden',
  cellClassName: '@max-[560px]:hidden',
}

/** Column meta for a column a medium-width table can do without. */
const WIDE_HIDDEN = {
  headerClassName: '@max-[880px]:hidden',
  cellClassName: '@max-[880px]:hidden',
}

/**
 * Column meta: a fixed width from 880px of table up (the design's columns),
 * and where the column hides below that. Widths are full Tailwind classes, so
 * the scanner finds them where they are written.
 */
export function columnMeta({
  width,
  hide,
}: {
  /** Such as '@min-[880px]:w-[368px]'; left out, the column takes what is left. */
  width?: string
  hide?: 'wide' | 'narrow'
}) {
  const hidden = hide === 'wide' ? WIDE_HIDDEN : hide === 'narrow' ? NARROW_HIDDEN : undefined
  return {
    headerClassName: cn(width, hidden?.headerClassName),
    cellClassName: hidden?.cellClassName,
  }
}

// Every admin table as the design draws it (Wiring - Plans): column heads in
// monospace capitals, 12px between columns and 16px at the edges, 8px above
// and below each cell, hairlines between rows.
const headerRow = cn(
  '[&>th]:h-auto [&>th]:px-(--cell-x) [&>th]:py-(--cell-y) [&>th:first-child]:pl-4 [&>th:last-child]:pr-4',
  '[&>th]:text-muted-foreground [&>th]:font-mono [&>th]:text-micro [&>th]:font-medium [&>th]:tracking-[0.6px] [&>th]:uppercase'
)
// A row lights under the pointer and while one of its controls holds focus, so a
// keyboard sees where it is as surely as a mouse does.
const bodyRow =
  '[&>td]:px-(--cell-x) [&>td]:py-(--cell-y) [&>td:first-child]:pl-4 [&>td:last-child]:pr-4 hover:bg-hover focus-within:bg-hover'

/** The page sizes every table's footer offers. */
export const PAGE_SIZES = [10, 25, 50]

interface ReactTableProps<T extends RowData> {
  columns: ColumnDef<typeof features, T, unknown>[]
  data: T[]
  pageSize?: number
  pageIndex?: number
  total: number
  columnSort?: ColumnSort[]
  /** What the pages are of, for a screen reader: "Users pages". */
  pagesLabel: string
  /** Where a page change goes; left out, it is the URL's ?page. */
  onPageChange?: (index: number) => void
  /** What a page size picked in the footer does; left out, it is the URL's ?pageSize. */
  onPageSizeChange?: (size: number) => void
  /** Pages and sorts every row it is given, rather than one page from the API. */
  clientPaging?: boolean
  /** Search and actions in a bar at the top of the table's box. */
  toolbar?: React.ReactNode
  /** Said in the table when no row is left, such as after a search. */
  emptyMessage?: React.ReactNode
  /** What the table lists, for a screen reader: "Blocked addresses". */
  tableLabel?: string
  globalFilterFn?: FilterFnOption<typeof features, T>
  getRowId?: (row: T) => string
}

export default function ReactTable<T extends RowData>({
  columns,
  data,
  pageSize = 10,
  pageIndex = 0,
  total,
  columnSort = [],
  pagesLabel,
  onPageChange,
  onPageSizeChange,
  clientPaging,
  toolbar,
  emptyMessage,
  tableLabel,
  globalFilterFn,
  getRowId,
}: ReactTableProps<T>) {
  const [, setPage] = useQueryState('page')
  const [, setPageSize] = useQueryState('pageSize')
  const [sorting, setSorting] = useState<SortingState>(columnSort)
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({})
  const [globalFilter, setGlobalFilter] = useState('')
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex,
    pageSize,
  })
  const [prevPageProps, setPrevPageProps] = useState({ pageIndex, pageSize })

  // Sync pagination state when the controlled page props change.
  if (prevPageProps.pageIndex !== pageIndex || prevPageProps.pageSize !== pageSize) {
    setPrevPageProps({ pageIndex, pageSize })
    setPagination({ pageIndex, pageSize })
  }

  const table = useTable({
    features,
    columns,
    data,
    pageCount: clientPaging ? undefined : Math.ceil(total / pagination.pageSize),
    getRowId: getRowId ? getRowId : (row: T) => String((row as Record<string, unknown>).id),
    getRowCanExpand: (row) => Boolean(row.original as Record<string, unknown>),
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      rowSelection,
      globalFilter,
      pagination,
    },
    globalFilterFn,
    manualPagination: !clientPaging,
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onRowSelectionChange: setRowSelection,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
  })

  return (
    <DataGrid
      table={table as unknown as ReactTable<any, any>}
      recordCount={total}
      emptyMessage={emptyMessage}
      tableLabel={tableLabel}
      tableLayout={{ width: 'auto', headerBackground: false }}
      tableClassNames={{
        headerRow,
        bodyRow,
      }}
    >
      {/* The container a column's narrow rules (NARROW_HIDDEN, WIDE_HIDDEN) are measured against. */}
      <DataGridContainer className="fade-in @container">
        {toolbar && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5">
            {toolbar}
          </div>
        )}
        <ScrollArea>
          <DataGridTable />
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
        <SheetFooter
          label={pagesLabel}
          offset={pagination.pageIndex * pagination.pageSize}
          shown={table.getRowModel().rows.length}
          total={total}
          pageIndex={pagination.pageIndex}
          pageSize={pagination.pageSize}
          onPage={onPageChange ?? ((index) => void setPage(index === 0 ? null : String(index)))}
          pageSizes={PAGE_SIZES}
          onPageSize={
            onPageSizeChange ??
            ((size) => {
              void setPageSize(size === PAGE_SIZES[0] ? null : String(size))
              void setPage(null)
            })
          }
        />
      </DataGridContainer>
    </DataGrid>
  )
}

/**
 * A column head for the order the API lists in, which the table cannot change:
 * the arrow says it, and a screen reader hears it.
 */
export function OrderHeader({ label, order }: { label: string; order: string }) {
  return (
    <span className="flex items-center gap-[5px]">
      {label}
      <IconArrowDown aria-hidden className="size-2.5" />
      <span className="sr-only">, {order}</span>
    </span>
  )
}
