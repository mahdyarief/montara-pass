import z from 'zod'

/** An address as the API takes it: an IPv4 dotted quad, or IPv6 hex and colons. */
const address = z
  .string()
  .trim()
  .min(1, 'an IP address is required')
  .refine(
    (value) => z.ipv4().safeParse(value).success || z.ipv6().safeParse(value).success,
    'enter an IP address as 203.0.113.4 or 2001:db8::1'
  )

/** Blocking an address by hand: the address, for how long, and why. */
export const CreateIPBlockSchema = z.object({
  ip: address,
  duration: z.enum(['1h', '24h', '7d', 'never']),
  /** Left empty, the block carries no reason. */
  reason: z.string().trim().max(500, 'a reason is at most 500 characters'),
})

export type CreateIPBlockDto = z.infer<typeof CreateIPBlockSchema>
