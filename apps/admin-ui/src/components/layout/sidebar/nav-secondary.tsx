import { IconBook, IconBrandGithub, IconMessageReport } from '@tabler/icons-react'

import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'

const REPO_URL = 'https://github.com/montara-project/montara-pass'

const LINKS = [
  { title: 'Documentation', url: 'https://docs.montarapass.com', icon: IconBook },
  { title: 'GitHub', url: REPO_URL, icon: IconBrandGithub },
  { title: 'Feedback', url: `${REPO_URL}/issues`, icon: IconMessageReport },
] as const

/** Small links out, pinned under the pages; each opens in a new tab. */
export default function NavSecondary() {
  return (
    <SidebarGroup className="mt-auto p-0">
      <SidebarMenu className="gap-px">
        {LINKS.map(({ title, url, icon: Icon }) => (
          <SidebarMenuItem key={url}>
            <SidebarMenuButton
              asChild
              size="sm"
              tooltip={title}
              className="text-muted-foreground hover:text-foreground gap-2.5 rounded-sm px-2.5 text-meta [&>svg]:size-4"
            >
              <a href={url} target="_blank" rel="noreferrer">
                <Icon stroke={1.75} />
                <span>{title}</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}
