import { useQueryState } from 'nuqs'
import { useEffect } from 'react'

/**
 * A page past the end, once the rows have shrunk under it, goes back to the
 * last page there is: otherwise the list would say it is empty when it is not.
 */
export function usePageClamp(pageIndex: number, total: number | undefined, pageSize: number) {
  const [, setPage] = useQueryState('page')
  useEffect(() => {
    if (total === undefined) return
    const last = Math.max(0, Math.ceil(total / pageSize) - 1)
    if (pageIndex > last) void setPage(last === 0 ? null : String(last))
  }, [pageIndex, total, pageSize, setPage])
}
