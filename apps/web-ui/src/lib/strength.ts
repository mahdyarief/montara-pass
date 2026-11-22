import { STRENGTH as BASE } from '@montara-pass/shared/password'

/**
 * A password strength as the web app shows it: the shared name and bar count,
 * with the colours of its text and bars. The classes live here, not in
 * packages/shared, because Tailwind scans only this app's sources.
 */
export const STRENGTH = {
  weak: { ...BASE.weak, text: 'text-danger', bar: 'bg-danger' },
  fair: { ...BASE.fair, text: 'text-warn', bar: 'bg-warn' },
  strong: { ...BASE.strong, text: 'text-good', bar: 'bg-good' },
} as const
