/**
 * A plan's name without the product's: "Montara Pass Pro Monthly" reads
 * "Pro Monthly". A name that does not start with it is kept whole.
 */
export function shortPlanName(name: string): string {
  return name.replace(/^Montara Pass\s+/i, '') || name
}
