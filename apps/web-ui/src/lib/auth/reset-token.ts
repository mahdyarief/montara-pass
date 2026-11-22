/**
 * Capture a `?token=` search param into memory and immediately strip it from
 * the URL/history so the bearer reset token does not linger in the address bar.
 */
export function scrubResetToken(
  searchToken: string | undefined,
  onCapture: (token: string) => void,
  scrubUrl: () => void
): boolean {
  if (!searchToken) return false
  onCapture(searchToken)
  scrubUrl()
  return true
}
