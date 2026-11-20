type DateLike = Date | string | number | null | undefined

// en-GB writes a date as dd/MM/yyyy.
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short' })
const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'medium' })
// en-US names September "Sep"; newer en-GB data says "Sept". The day leads, as in en-GB.
const month = new Intl.DateTimeFormat('en-US', { month: 'short' })
const dayMonthOf = (d: Date) => `${String(d.getDate()).padStart(2, '0')} ${month.format(d)}`
const day = { format: (d: Date) => `${dayMonthOf(d)} ${d.getFullYear()}` }
const dayMonth = { format: dayMonthOf }
const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** The date, or null for none and for one that cannot be read: formatting that would throw. */
const parse = (value: DateLike) => {
  const parsed = value ? new Date(value) : null
  return parsed && Number.isFinite(parsed.getTime()) ? parsed : null
}

/** dd/MM/yyyy, or '-' for no date. */
export function formatDate(value: DateLike): string {
  const parsed = parse(value)
  return parsed ? date.format(parsed) : '-'
}

/** dd/MM/yyyy, HH:mm:ss, or '-' for no date. */
export function formatDateTime(value: DateLike): string {
  const parsed = parse(value)
  return parsed ? dateTime.format(parsed) : '-'
}

/** 12 Feb 2026, or '-' for no date. */
export function formatDay(value: DateLike): string {
  const parsed = parse(value)
  return parsed ? day.format(parsed) : '-'
}

/** 12 Feb 2026 · 09:24, local time. */
export function formatStamp(value: DateLike): string {
  const parsed = parse(value)
  return parsed ? `${day.format(parsed)} · ${clock.format(parsed)}` : '-'
}

// Narrow rows keep the time whole: the month short, the year only when it is
// not this one, and the seconds dropped.
const shortDay = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' })
const shortClock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** 10 Nov, 14:33, or 08 Nov 2026, 17:06 for a year other than this one. */
export function formatStampShort(value: DateLike): string {
  const parsed = parse(value)
  if (!parsed) return '-'
  const day = shortDay.format(parsed)
  const year = parsed.getFullYear() === new Date().getFullYear() ? '' : ` ${parsed.getFullYear()}`
  return `${day}${year}, ${shortClock.format(parsed)}`
}

/** 12 Feb – 12 Mar; the end names its year when it is not the start's. */
export function formatPeriod(start: DateLike, end: DateLike): string {
  const from = parse(start)
  const to = parse(end)
  if (!from || !to) return '-'
  const sameYear = from.getFullYear() === to.getFullYear()
  return `${dayMonth.format(from)} – ${(sameYear ? dayMonth : day).format(to)}`
}

const utcDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeZone: 'UTC' })
const utcTime = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', timeZone: 'UTC' })

/** dd/MM/yyyy and HH:mm:ss UTC, apart, for a log that is read across time zones. */
export function formatUtc(value: DateLike): { date: string; time: string } {
  const parsed = parse(value)
  return parsed
    ? { date: utcDate.format(parsed), time: `${utcTime.format(parsed)} UTC` }
    : { date: '-', time: '' }
}
