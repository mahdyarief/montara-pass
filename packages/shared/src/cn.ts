import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Tailwind class merging for the web app and the admin panel.

/**
 * `text-label`, `text-meta` and the rest of the ramp are registered as font
 * sizes, so a colour beside one does not delete it. The list is the admin
 * panel's; the web app uses `micro`, `label` and `meta` of it. Without this,
 * `text-label text-good` merges to `text-good` alone and the element falls back
 * to the inherited body size.
 */
const merge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        'micro',
        'label',
        'meta',
        'body',
        'body-lg',
        'title',
        'headline',
        'display',
        // The admin's frame sizes, which step with the display.
        'nav',
        'nav-label',
      ],
    },
  },
})

/**
 * Merge Tailwind CSS classes
 * @param inputs - Class names to merge
 * @returns Merged class names
 */
export function cn(...inputs: ClassValue[]) {
  return merge(clsx(inputs))
}
