import { z } from 'zod'
import { CountryCodeSchema } from '../types/common'

/**
 * Building blocks for the *draft* schemas — structural validity, as opposed to
 * completeness.
 *
 * Every entity has two contracts. The strict one (`TripSchema`,
 * `ApplicantSchema`, …) says what a finished section looks like. The draft one
 * (`TripDraftSchema`, …) says what the editor may legitimately be holding
 * halfway through: the same shape, where a required answer may still be blank.
 *
 * Import and the reducer use the drafts. Demanding completeness there meant a
 * user's own unfinished backup lost its whole applicant or application, and that
 * the first trip date produced a "trip" with no route list to render.
 *
 * A draft is lenient about **absence**, never about **type**: a number where a
 * name belongs, or an enum value this build does not know, is still refused.
 */

/**
 * Blank, or a date as a browser date field can emit it. Years up to six digits
 * are accepted because that is what `<input type="date">` allowed while a year
 * was being mistyped, and such a value may already sit in somebody's backup.
 */
const DateValue = z.union([
  z.literal(''),
  z.string().regex(/^\d{4,6}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
])

/** A required date that may not have been answered yet. */
export const DraftDateSchema = DateValue.default('')
export const DraftOptionalDateSchema = DateValue.optional()

const CountryValue = z.union([z.literal(''), CountryCodeSchema])

export const DraftCountrySchema = CountryValue.default('')
export const DraftOptionalCountrySchema = CountryValue.optional()

/** A required text answer that may not have been given yet. */
export const DraftTextSchema = z.string().default('')

/**
 * A recorded amount. `null` is what JSON makes of a `NaN`, so it reads as "not
 * answered" rather than as a malformed file. Range is a completeness question.
 */
export const DraftAmountSchema = z
  .number()
  .nullable()
  .transform((value) => value ?? undefined)
  .optional()
