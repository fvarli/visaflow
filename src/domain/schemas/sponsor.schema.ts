import { z } from 'zod'
import {
  DateStringSchema,
  CountryCodeSchema,
  CurrencySchema,
  EmploymentStatusSchema,
  SponsorRelationshipSchema,
  ExpenseTypeSchema,
} from '../types/common'
import {
  DraftAmountSchema,
  DraftOptionalCountrySchema,
  DraftOptionalDateSchema,
  DraftTextSchema,
} from './draft.schema'

export const OwnedAssetSchema = z.object({
  type: z.enum(['property', 'vehicle', 'business', 'investment', 'other']),
  description: z.string(),
  estimatedValue: z.number().nonnegative().optional(),
  currency: CurrencySchema.default('EUR'),
  location: z.string().optional(),
})

export type OwnedAsset = z.infer<typeof OwnedAssetSchema>

export const InvestmentSchema = z.object({
  type: z.enum(['stocks', 'bonds', 'mutual_funds', 'crypto', 'other']),
  description: z.string().optional(),
  value: z.number().nonnegative(),
  currency: CurrencySchema.default('EUR'),
  institution: z.string().optional(),
})

export type Investment = z.infer<typeof InvestmentSchema>

export const SponsorSchema = z.object({
  id: z.string(),
  relationship: SponsorRelationshipSchema,
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  dateOfBirth: DateStringSchema.optional(),
  nationality: CountryCodeSchema.optional(),
  countryOfResidence: CountryCodeSchema.optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  employmentStatus: EmploymentStatusSchema.optional(),
  employerName: z.string().optional(),
  jobTitle: z.string().optional(),
  monthlyIncome: z.number().nonnegative().optional(),
  currency: CurrencySchema.default('EUR'),
  liquidAssets: z.number().nonnegative().optional(),
  investments: z.array(InvestmentSchema).default([]),
  ownedAssets: z.array(OwnedAssetSchema).default([]),
  coveredExpenses: z.array(ExpenseTypeSchema).default([]),
  sponsorshipLetter: z.boolean().default(false),
  proofOfRelationship: z.boolean().default(false),
  documentIds: z.array(z.string()).default([]),
  notes: z.string().optional(),
})

/** A sponsor as they may stand mid-entry — created with no name at all. */
export const SponsorDraftSchema = SponsorSchema.extend({
  firstName: DraftTextSchema,
  lastName: DraftTextSchema,
  dateOfBirth: DraftOptionalDateSchema,
  nationality: DraftOptionalCountrySchema,
  countryOfResidence: DraftOptionalCountrySchema,
  email: z.string().optional(),
  monthlyIncome: DraftAmountSchema,
  liquidAssets: DraftAmountSchema,
  investments: z
    .array(
      InvestmentSchema.extend({
        value: z
          .number()
          .nullable()
          .default(0)
          .transform((n) => n ?? 0),
      })
    )
    .default([]),
  ownedAssets: z
    .array(OwnedAssetSchema.extend({ estimatedValue: DraftAmountSchema }))
    .default([]),
})

export type Sponsor = z.infer<typeof SponsorSchema>
