import { createFileRoute } from '@tanstack/react-router'

import Vault from '@/components/block/vault/vault'
import PageSkeleton from '@/components/layout/page-skeleton'
import { validateVaultSearch, type VaultSearch } from '@/lib/vault-search'

export type { VaultSearch }

export const Route = createFileRoute('/(app)/vault/')({
  validateSearch: validateVaultSearch,
  component: Vault,
  pendingComponent: PageSkeleton,
})
