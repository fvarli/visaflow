import { z } from 'zod'
import {
  DateStringSchema,
  CountryCodeSchema,
  CurrencySchema,
} from '../types/common'
import {
  DraftAmountSchema,
  DraftCountrySchema,
  DraftDateSchema,
  DraftOptionalCountrySchema,
  DraftOptionalDateSchema,
  DraftTextSchema,
} from './draft.schema'

export const TransportTypeSchema = z.enum([
  'flight',
  'train',
  'bus',
  'car',
  'ferry',
  'other',
])

export type TransportType = z.infer<typeof TransportTypeSchema>

export const TransportReservationSchema = z.object({
  type: TransportTypeSchema,
  carrier: z.string().optional(),
  reservationNumber: z.string().optional(),
  departureDate: DateStringSchema,
  departureTime: z.string().optional(),
  departureCity: z.string(),
  departureCountry: CountryCodeSchema.optional(),
  arrivalDate: DateStringSchema.optional(),
  arrivalTime: z.string().optional(),
  arrivalCity: z.string(),
  arrivalCountry: CountryCodeSchema.optional(),
  passengerName: z.string().optional(),
  status: z.enum(['pending', 'confirmed', 'ticketed']).default('pending'),
  notes: z.string().optional(),
})

export type TransportReservation = z.infer<typeof TransportReservationSchema>

export const AccommodationReservationSchema = z.object({
  type: z
    .enum(['hotel', 'airbnb', 'hostel', 'apartment', 'friend_family', 'other'])
    .default('hotel'),
  name: z.string(),
  address: z.string().optional(),
  city: z.string(),
  country: CountryCodeSchema.optional(),
  checkInDate: DateStringSchema,
  checkOutDate: DateStringSchema,
  reservationNumber: z.string().optional(),
  guestName: z.string().optional(),
  contactPhone: z.string().optional(),
  contactEmail: z.string().optional(),
  status: z.enum(['pending', 'confirmed', 'paid']).default('pending'),
  notes: z.string().optional(),
})

export type AccommodationReservation = z.infer<
  typeof AccommodationReservationSchema
>

export const InsuranceSchema = z.object({
  provider: z.string(),
  policyNumber: z.string().optional(),
  coverageStartDate: DateStringSchema,
  coverageEndDate: DateStringSchema,
  coverageAmount: z.number().nonnegative().optional(),
  currency: CurrencySchema.default('EUR'),
  medicalCoverage: z.boolean().default(true),
  repatriationCoverage: z.boolean().default(false),
  insuredName: z.string().optional(),
  notes: z.string().optional(),
})

export type Insurance = z.infer<typeof InsuranceSchema>

export const RouteStopSchema = z.object({
  city: z.string(),
  country: CountryCodeSchema,
  arrivalDate: DateStringSchema,
  departureDate: DateStringSchema,
  nights: z.number().int().nonnegative(),
  purpose: z.string().optional(),
})

export type RouteStop = z.infer<typeof RouteStopSchema>

export const TripSchema = z.object({
  entryDate: DateStringSchema,
  exitDate: DateStringSchema,
  firstEntryCountry: CountryCodeSchema,
  mainDestinationCountry: CountryCodeSchema,
  entryCity: z.string().optional(),
  exitCity: z.string().optional(),
  route: z.array(RouteStopSchema).default([]),
  transportReservations: z.array(TransportReservationSchema).default([]),
  accommodationReservations: z
    .array(AccommodationReservationSchema)
    .default([]),
  insurance: InsuranceSchema.optional(),
  tripPurpose: z.string().optional(),
  estimatedBudget: z.number().nonnegative().optional(),
  budgetCurrency: CurrencySchema.default('EUR'),
})

const TransportReservationDraftSchema = TransportReservationSchema.extend({
  departureDate: DraftDateSchema,
  departureCity: DraftTextSchema,
  departureCountry: DraftOptionalCountrySchema,
  arrivalDate: DraftOptionalDateSchema,
  arrivalCity: DraftTextSchema,
  arrivalCountry: DraftOptionalCountrySchema,
})

const AccommodationReservationDraftSchema =
  AccommodationReservationSchema.extend({
    name: DraftTextSchema,
    city: DraftTextSchema,
    country: DraftOptionalCountrySchema,
    checkInDate: DraftDateSchema,
    checkOutDate: DraftDateSchema,
  })

const InsuranceDraftSchema = InsuranceSchema.extend({
  provider: DraftTextSchema,
  coverageStartDate: DraftDateSchema,
  coverageEndDate: DraftDateSchema,
  coverageAmount: DraftAmountSchema,
})

const RouteStopDraftSchema = RouteStopSchema.extend({
  city: DraftTextSchema,
  country: DraftCountrySchema,
  arrivalDate: DraftDateSchema,
  departureDate: DraftDateSchema,
  nights: z
    .number()
    .nullable()
    .default(0)
    .transform((n) => n ?? 0),
})

/**
 * A trip as it may stand mid-entry — down to a single date. Also the source of
 * the defaults a newly started trip gets (`section-defaults.ts`), which is what
 * guarantees the three lists always exist.
 */
export const TripDraftSchema = TripSchema.extend({
  entryDate: DraftDateSchema,
  exitDate: DraftDateSchema,
  firstEntryCountry: DraftCountrySchema,
  mainDestinationCountry: DraftCountrySchema,
  route: z.array(RouteStopDraftSchema).default([]),
  transportReservations: z.array(TransportReservationDraftSchema).default([]),
  accommodationReservations: z
    .array(AccommodationReservationDraftSchema)
    .default([]),
  insurance: InsuranceDraftSchema.optional(),
  estimatedBudget: DraftAmountSchema,
})

export type Trip = z.infer<typeof TripSchema>
