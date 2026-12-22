import type { z } from 'zod'
import { ApplicantDraftSchema, type Applicant } from './applicant.schema'
import {
  AppointmentDraftSchema,
  FinancingDraftSchema,
  type Application,
  type Appointment,
  type Financing,
} from './application.schema'
import type { Document } from './document.schema'
import { EmploymentDraftSchema, type Employment } from './employment.schema'
import { SponsorDraftSchema, type Sponsor } from './sponsor.schema'
import { TripDraftSchema, type Trip } from './trip.schema'

/**
 * The one way a dossier section comes into being, and the one way a section with
 * missing parts is made whole.
 *
 * The defaults are read out of the draft schemas rather than written again here,
 * so "what an unanswered trip looks like" cannot differ between starting one,
 * importing one and reopening one. The reducer used to create a section by
 * casting whichever single field was edited first, and the pages that then read
 * `trip.route` crashed on it.
 *
 * Merging, not parsing: a value that is present is returned exactly as it was,
 * including keys this build does not know. Only absence is filled in.
 */
function fillMissing(
  defaults: [string, unknown][],
  value: object
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...value }
  for (const [key, fallback] of defaults) {
    if (result[key] === undefined || result[key] === null) {
      result[key] = fallback
    }
  }
  return result
}

/** `parse` each time, so no two sections ever share a default array. */
const completer =
  <T extends object>(schema: z.ZodType<T>, seed: object = {}) =>
  (value: Partial<T>): T => {
    const defaults = Object.entries(schema.parse(seed)).filter(
      ([key]) => !(key in seed)
    )
    return fillMissing(defaults, value) as T
  }

export const completeTrip = completer<Trip>(TripDraftSchema)
export const completeEmployment = completer<Employment>(EmploymentDraftSchema)
export const completeFinancing = completer<Financing>(FinancingDraftSchema)
export const completeAppointment = completer<Appointment>(
  AppointmentDraftSchema
)

/** Identity is never defaulted, so the seed keys are the caller's to supply. */
export const completeApplicant = (
  value: Partial<Applicant> & Pick<Applicant, 'id'>
): Applicant => completer<Applicant>(ApplicantDraftSchema, { id: '' })(value)

const completeSponsor = completer<Sponsor>(SponsorDraftSchema, {
  id: '',
  relationship: 'other',
})

/**
 * Make a stored payload safe to render, losing nothing.
 *
 * Builds up to 1.1.0 saved trips with no lists in them. Those records are intact
 * in every other respect, so they are repaired on the way out of storage rather
 * than reported as unreadable.
 */
export function completePayload(payload: {
  applicant?: Applicant | null
  application?: Application | null
  documents?: Document[]
  sponsors?: Sponsor[]
}): {
  applicant: Applicant | null
  application: Application | null
  documents: Document[]
  sponsors: Sponsor[]
} {
  const { applicant, application } = payload
  return {
    ...payload,
    applicant: applicant ? completeApplicant(applicant) : null,
    application: application
      ? {
          ...application,
          sponsorIds: application.sponsorIds ?? [],
          documentIds: application.documentIds ?? [],
          notes: application.notes ?? [],
          ...(application.trip && { trip: completeTrip(application.trip) }),
          ...(application.employment && {
            employment: completeEmployment(application.employment),
          }),
          ...(application.financing && {
            financing: completeFinancing(application.financing),
          }),
          ...(application.appointment && {
            appointment: completeAppointment(application.appointment),
          }),
        }
      : null,
    documents: payload.documents ?? [],
    sponsors: (payload.sponsors ?? []).map(completeSponsor),
  }
}
