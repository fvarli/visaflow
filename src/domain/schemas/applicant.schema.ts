import { z } from 'zod'
import {
  DateStringSchema,
  CountryCodeSchema,
  MaritalStatusSchema,
} from '../types/common'
import {
  DraftCountrySchema,
  DraftDateSchema,
  DraftOptionalCountrySchema,
  DraftTextSchema,
} from './draft.schema'
import {
  PassportDraftSchema,
  PassportSchema,
  PreviousRefusalDraftSchema,
  PreviousRefusalSchema,
  PreviousVisaDraftSchema,
  PreviousVisaSchema,
  TravelHistoryEntryDraftSchema,
  TravelHistoryEntrySchema,
} from './passport.schema'

export const ApplicantSchema = z.object({
  id: z.string(),
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  dateOfBirth: DateStringSchema,
  nationality: CountryCodeSchema,
  countryOfResidence: CountryCodeSchema.optional(),
  maritalStatus: MaritalStatusSchema.optional(),
  occupation: z.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  address: z
    .object({
      street: z.string().optional(),
      city: z.string().optional(),
      postalCode: z.string().optional(),
      country: CountryCodeSchema.optional(),
    })
    .optional(),
  passport: PassportSchema,
  previousPassports: z.array(PassportSchema).default([]),
  previousVisas: z.array(PreviousVisaSchema).default([]),
  /**
   * Refusals are their own fact, not a visa with a bad outcome — see
   * `PreviousRefusalSchema`. Added in dossier schema 1.1.0; a 1.0.0 file gains
   * an empty array by default, which changes nothing it recorded.
   */
  previousRefusals: z.array(PreviousRefusalSchema).default([]),
  travelHistory: z.array(TravelHistoryEntrySchema).default([]),
})

/** An applicant as they may stand mid-entry. See `draft.schema.ts`. */
export const ApplicantDraftSchema = ApplicantSchema.extend({
  firstName: DraftTextSchema,
  lastName: DraftTextSchema,
  dateOfBirth: DraftDateSchema,
  nationality: DraftCountrySchema,
  countryOfResidence: DraftOptionalCountrySchema,
  // Half an address is still what the user typed; format is a form concern.
  email: z.string().optional(),
  address: z
    .object({
      street: z.string().optional(),
      city: z.string().optional(),
      postalCode: z.string().optional(),
      country: DraftOptionalCountrySchema,
    })
    .optional(),
  passport: PassportDraftSchema.prefault({}),
  previousPassports: z.array(PassportDraftSchema).default([]),
  previousVisas: z.array(PreviousVisaDraftSchema).default([]),
  previousRefusals: z.array(PreviousRefusalDraftSchema).default([]),
  travelHistory: z.array(TravelHistoryEntryDraftSchema).default([]),
})

export type Applicant = z.infer<typeof ApplicantSchema>

export const PartialApplicantSchema = ApplicantSchema.partial().extend({
  id: z.string(),
})

export type PartialApplicant = z.infer<typeof PartialApplicantSchema>
