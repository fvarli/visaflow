import {
  completeApplicant,
  completeTrip,
} from '@/domain/schemas/section-defaults'
import type { Application } from '@/domain/schemas/application.schema'
import type { Sponsor } from '@/domain/schemas/sponsor.schema'
import type { DossierPayload } from '@/features/workspace/saved-dossier'

/**
 * Dossiers as real users leave them: stopped halfway. Every one is a state the
 * editors can produce, so every one must render, reload and survive a backup.
 */

const applicant = completeApplicant({ id: 'applicant-1' })

const application: Application = {
  applicationId: 'application-1',
  applicantId: 'applicant-1',
  destinationCountry: 'DE',
  visaType: 'short_stay_tourism',
  status: 'draft',
  createdAt: '2026-12-01T09:00:00.000Z',
  sponsorIds: [],
  documentIds: [],
  notes: [],
}

const dossier = (over: Partial<DossierPayload> = {}): DossierPayload => ({
  applicant,
  application,
  documents: [],
  sponsors: [],
  ...over,
})

const inApplication = (over: Partial<Application>) =>
  dossier({ application: { ...application, ...over } })

const unnamedSponsor: Sponsor = {
  id: 'sponsor-1',
  relationship: 'parent',
  firstName: '',
  lastName: '',
  currency: 'EUR',
  investments: [],
  ownedAssets: [],
  coveredExpenses: [],
  sponsorshipLetter: false,
  proofOfRelationship: false,
  documentIds: [],
}

export const UNFINISHED: Record<string, DossierPayload> = {
  'a completely empty dossier': dossier(),
  'a name and a birth date only': dossier({
    applicant: {
      ...applicant,
      firstName: 'Test',
      lastName: 'Applicant',
      dateOfBirth: '1990-01-01',
    },
  }),
  'everything about the person but no passport': dossier({
    applicant: {
      ...applicant,
      firstName: 'Test',
      lastName: 'Applicant',
      dateOfBirth: '1990-01-01',
      nationality: 'TR',
      email: 'half-typed@',
    },
  }),
  'one trip date': inApplication({
    trip: completeTrip({ entryDate: '2027-05-01', exitDate: '' }),
  }),
  'a trip with a stop but no countries': inApplication({
    trip: completeTrip({
      entryDate: '2027-05-01',
      exitDate: '2027-05-08',
      route: [
        {
          city: 'Berlin',
          country: 'DE',
          arrivalDate: '2027-05-01',
          departureDate: '2027-05-08',
          nights: 7,
        },
      ],
      transportReservations: [
        {
          type: 'flight',
          departureDate: '2027-05-01',
          departureCity: 'Istanbul',
          arrivalCity: 'Berlin',
          status: 'pending',
        },
      ],
    }),
  }),
  'a mistyped six-digit year': inApplication({
    appointment: { date: '20270-04-01' },
    trip: completeTrip({ entryDate: '20270-05-01', exitDate: '2027-05-08' }),
  }),
  'an appointment place with no date': inApplication({
    appointment: { date: '', location: 'Istanbul' },
  }),
  'finances with no sponsor': inApplication({
    financing: { source: 'sponsor', currency: 'EUR' },
  }),
  'a bank name before a funding source': inApplication({
    financing: { currency: 'EUR', bankName: 'Test Bank' },
  }),
  'an employer before a status': inApplication({
    employment: { currency: 'EUR', employerName: 'Test Employer' },
  }),
  'an employee with nothing but the status': inApplication({
    employment: { currency: 'EUR', employmentStatus: 'employed' },
  }),
  'a sponsor with no name': dossier({ sponsors: [unnamedSponsor] }),
}

/**
 * What builds up to 1.1.0 wrote when the first thing entered was a trip date:
 * the one field, and none of the lists every page expects beside it.
 */
export const LEGACY_BROKEN = dossier({
  application: {
    ...application,
    trip: { entryDate: '2027-05-01', exitDate: '' },
    employment: { employerName: 'Test Employer' },
    financing: { bankName: 'Test Bank' },
  } as unknown as Application,
})
