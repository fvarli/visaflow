import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ctxFor } from '@/tests/support/applicability'
import {
  applyDocumentUpdate,
  effectiveStatus,
  isExpired,
} from '@/features/documents/document-semantics'
import { deriveNextDocument } from '@/features/documents/documents-model'
import { buildDocumentReadiness } from '@/features/readiness/document-readiness'
import { requiredRequirementCodes } from '@/features/readiness/requirement-readiness'
import { classifyFreshness } from '@/features/timeline/document-freshness'
import { buildSubmissionChecklist } from '@/features/review/review-checklist'
import { runValidation } from '@/domain/rules/runner'
import { resolveVisaTemplate } from '@/config/countries'
import type { Application } from '@/domain/schemas/application.schema'
import type { Document } from '@/domain/schemas/document.schema'

/**
 * A document past its own validity date is not ready, on any surface.
 *
 * It used to count toward the percentage, so a dossier could read as finished
 * with a travel policy that had run out last month.
 */

const TEMPLATE = resolveVisaTemplate('DE', 'short_stay_tourism')
const NOW = new Date('2027-01-10T12:00:00')

const insurance = (over: Partial<Document> = {}): Document => ({
  id: 'ins',
  code: 'TRAVEL_INSURANCE',
  category: 'insurance',
  ownerType: 'applicant',
  ownerId: 'a1',
  required: true,
  status: 'ready',
  verified: false,
  validUntil: '2027-01-09',
  ...over,
})

const application = (appointment?: string): Application => ({
  applicationId: 'app1',
  applicantId: 'a1',
  destinationCountry: 'DE',
  visaType: 'short_stay_tourism',
  status: 'draft',
  createdAt: '2026-01-01T00:00:00.000Z',
  sponsorIds: [],
  documentIds: [],
  notes: [],
  ...(appointment ? { appointment: { date: appointment } } : {}),
})

const findingIds = (document: Document, appointment?: string) =>
  runValidation({
    dossier: {
      schemaVersion: '1.0.0',
      exportedAt: '2026-01-01T00:00:00.000Z',
      applicant: {
        id: 'a1',
        firstName: 'Ada',
        lastName: 'Traveller',
        dateOfBirth: '1990-01-01',
        nationality: 'TR',
        passport: {
          number: 'X1',
          issueDate: '2020-01-01',
          expiryDate: '2035-01-01',
          issuingCountry: 'TR',
          passportType: 'ordinary',
        },
        previousPassports: [],
        previousVisas: [],
        previousRefusals: [],
        travelHistory: [],
      },
      application: application(appointment),
      documents: [document],
      sponsors: [],
    },
    template: undefined,
    applicability: ctxFor(null),
  })
    .findings.filter((f) => f.ruleId.startsWith('document.'))
    .map((f) => f.ruleId)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('isExpired', () => {
  it('counts the last valid day as valid', () => {
    expect(isExpired(insurance({ validUntil: '2027-01-10' }))).toBe(false)
    expect(isExpired(insurance())).toBe(true)
  })

  it('ignores missing and unusable dates', () => {
    expect(isExpired(insurance({ validUntil: undefined }))).toBe(false)
    expect(isExpired(insurance({ validUntil: 'soon' }))).toBe(false)
  })

  it('concerns only documents in hand, and never old travel evidence', () => {
    expect(isExpired(insurance({ status: 'received' }))).toBe(true)
    expect(isExpired(insurance({ status: 'not_started' }))).toBe(false)
    expect(isExpired(insurance({ category: 'previous_travel' }))).toBe(false)
  })
})

describe('every surface agrees that it needs an update', () => {
  it('without rewriting what the applicant recorded', () => {
    const doc = insurance()
    expect(effectiveStatus(doc, TEMPLATE)).toBe('needs_update')
    expect(doc.status).toBe('ready')
  })

  it('in the readiness count', () => {
    const readyWith = (doc: Document) =>
      buildDocumentReadiness({
        // Marked ready the way the app does it, so only the date differs.
        documents: [
          applyDocumentUpdate(
            { ...doc, status: 'not_started' },
            { status: 'ready' },
            TEMPLATE
          ),
        ],
        requiredRequirementCodes: requiredRequirementCodes(
          TEMPLATE,
          ctxFor(null)
        ),
        template: TEMPLATE,
        context: ctxFor(null),
      })
    const valid = readyWith(insurance({ validUntil: '2027-06-01' }))
    const expired = readyWith(insurance())
    expect(expired.applicable).toBe(valid.applicable)
    expect(expired.ready).toBe(valid.ready - 1)
  })

  it('in the next step, the freshness list and the checklist', () => {
    expect(deriveNextDocument([insurance()])?.action).toBe('update')
    expect(
      deriveNextDocument([insurance({ status: 'received' })])?.action
    ).toBe('update')
    expect(classifyFreshness(insurance(), '2027-03-01', false)).toBe(
      'needsUpdate'
    )
    const row = buildSubmissionChecklist(
      [insurance()],
      ctxFor(null),
      undefined,
      '2027-03-01'
    ).rows[0]
    expect(row?.status).toBe('needs_update')
    expect(row?.expiresBeforeAppointment).toBe(true)
  })
})

describe('findings', () => {
  it('names the problem once, with or without an appointment', () => {
    expect(findingIds(insurance(), '2027-03-01')).toHaveLength(1)
    expect(findingIds(insurance())).toHaveLength(1)
    expect(findingIds(insurance({ validUntil: '2027-06-01' }))).toHaveLength(0)
  })
})
