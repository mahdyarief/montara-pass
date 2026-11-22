import { cn } from '@montara-pass/shared/cn'

import Page from '@/components/layout/page'

interface SectionCardProps {
  title: string
  description?: string
  toolbar?: React.ReactNode
  /** Caps the heading's width, so a wide toolbar keeps its place beside it. */
  headingClassName?: string
  children: React.ReactNode
}

/** A page that holds a table: its heading and tools, then the table on the sheet itself. */
export default function SectionCard({
  title,
  description,
  toolbar,
  headingClassName,
  children,
}: SectionCardProps) {
  return (
    <Page
      title={title}
      description={description}
      actions={toolbar}
      headingClassName={cn('gap-1.5', headingClassName)}
    >
      {children}
    </Page>
  )
}
