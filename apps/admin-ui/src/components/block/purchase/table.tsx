import { IconShoppingCart } from '@tabler/icons-react'

import { PURCHASE_STATUSES } from '@/lib/api/models/billing'
import { queries } from '@/lib/api/queries'

import BillingTable from '../billing/table'
import { PurchaseColumn } from './column'

export default function PurchaseTable() {
  return (
    <BillingTable
      title="Purchases"
      description="Every customer's one-time purchases."
      noun="purchases"
      emptyNote="A purchase is listed here once a customer makes one."
      icon={IconShoppingCart}
      statuses={PURCHASE_STATUSES}
      hint="Purchases are one-time. Lemon Squeezy reports each one as it is paid."
      query={queries.purchases.list}
      useColumns={PurchaseColumn}
    />
  )
}
