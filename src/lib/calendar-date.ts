import { format, isValid, parseISO } from 'date-fns'

/**
 * A recorded date that arithmetic can be done on, or null.
 *
 * Unfinished dossiers legitimately hold blank dates, and a half-typed or damaged
 * one can hold a string that is no date at all. `format` throws on the latter,
 * which takes a whole page down, so the derivations that anchor on a date ask
 * here first and treat "unusable" exactly like "not entered".
 */
export function usableDate(value: string | null | undefined): string | null {
  return value && isValid(parseISO(value)) ? value : null
}

/**
 * The calendar day of a `Date`, in local time — the inverse of `parseISO`.
 *
 * Never `toISOString().slice(0, 10)`: that converts to UTC first, so east of
 * Greenwich (all of Türkiye) local midnight becomes the previous day.
 */
export function toIsoDay(date: Date): string {
  return format(date, 'yyyy-MM-dd')
}

/**
 * A real day in a year a trip could be in.
 *
 * A date field reports the year while it is being typed (`0002`, `0020`, `0202`)
 * and accepts `9999` as readily as this year, so "is a date" is not enough to
 * tell somebody whether what they entered can be right.
 */
export function isPlausibleDay(value: string | null | undefined): boolean {
  const day = usableDate(value)
  if (!day) return false
  const year = parseISO(day).getFullYear()
  return year >= 1900 && year <= 2100
}
