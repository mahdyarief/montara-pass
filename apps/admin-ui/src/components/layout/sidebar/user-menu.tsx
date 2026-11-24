import { initials } from '@montara-pass/shared/string'
import { IconLogout } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useSignOut } from '@/hooks/use-sign-out'
import { queries } from '@/lib/api/queries'

/** The top bar's avatar: who is signed in, and the way out. */
export default function UserMenu() {
  const signOut = useSignOut()
  const { data: profile } = useQuery(queries.auth.profile())
  const [leaving, setLeaving] = useState(false)
  const name = profile?.user.name || profile?.user.email || 'Super user'
  const email = profile?.user.email

  const handleSignOut = async () => {
    setLeaving(true)
    await signOut()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account menu"
        className="focus-visible:ring-ring shrink-0 cursor-pointer rounded-full focus-visible:ring-2 focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          className="bg-avatar text-avatar-foreground inline-flex size-(--control-h) items-center justify-center rounded-full text-xs font-semibold"
        >
          {initials(name)}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56" align="end" sideOffset={6}>
        <DropdownMenuLabel className="font-normal">
          <span className="grid gap-0.5 leading-tight">
            <span className="text-foreground truncate text-sm font-semibold">{name}</span>
            <span className="text-muted-foreground truncate text-xs">{email}</span>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {/* The way out, in the danger colour as the web app's is. */}
        <DropdownMenuItem
          variant="destructive"
          disabled={leaving}
          onSelect={() => void handleSignOut()}
        >
          <IconLogout />
          {leaving ? 'Signing out…' : 'Sign out'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
