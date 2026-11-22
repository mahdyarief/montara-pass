import type { ColumnDef, RowData, TableFeatures } from '@tanstack/react-table'

import type { features } from '@/components/block/common/react-table'

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TFeatures extends TableFeatures, TData extends RowData, TValue> {
    headerClassName?: string
    cellClassName?: string
  }
}

export type BaseColumnProps = {
  loading: boolean
}

/** Column definition bound to the shared table features. */
export type AppColumnDef<T extends RowData> = ColumnDef<typeof features, T, unknown>
