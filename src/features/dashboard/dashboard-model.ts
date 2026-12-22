import { differenceInCalendarDays, parseISO, subDays } from 'date-fns'
import { useMemo } from 'react'
import type { Applicant } from '@/domain/schemas/applicant.schema'
import { buildApplicabilityContext } from '@/features/documents/applicability'
import type { Application } from '@/domain/schemas/application.schema'
import type { Document } from '@/domain/schemas/document.schema'
import type { Sponsor } from '@/domain/schemas/sponsor.schema'
import type { Dossier } from '@/domain/schemas/dossier.schema'
import type { FinancingSource, VisaType } from '@/domain/types/common'
import { runValidation } from '@/domain/rules/runner'
import type { ValidationFinding, ValidationResult } from '@/domain/rules/types'
import { resolveVisaTemplate, getCountryConfig } from '@/config/countries'
import {
  computeVerificationCoverage,
  type VerificationCoverage,
} from '@/config/countries/verification-coverage'
import type { RequirementSource, ReviewStatus } from '@/config/types'
import type { StatusTone } from '@/components/ui/status-badge'
// Readiness and priority are app-wide concepts owned by the readiness feature,
// not by the Dashboard (ADR-033). This model consumes them like every other
// surface does, so no two pages can disagree about how ready a dossier is.
import { buildDocumentReadiness } from '@/features/readiness/document-readiness'
import type { DocumentReadiness } from '@/features/readiness/readiness-types'
import {
  deriveNextActions,
  deriveReadinessState,
  type ActionDescriptor,
  type ReadinessState,
} from '@/features/readiness/readiness-model'
import { requiredRequirementCodes } from '@/features/readiness/requirement-readiness'
import { useDossier } from '@/app/providers/DossierProvider'
import { toIsoDay, usableDate } from '@/lib/calendar-date'

/**
 * The Dashboard's presentation model.
 *
 * This is the one place dashboard-facing data is *derived*, so the page and its
 * widgets stay pure presentation. It re-encodes no business rule: validation
 * comes from `runValidation`, requirement/source resolution from
 * `resolveVisaTemplate`, and applicability lives in the config layer. What it
 * adds is a single, documented definition of readiness and a small set of
 * derived view descriptors.
 *
 * It is deliberately i18n- and Intl-free (returns raw numbers, ISO dates, and
 * stable keys) so it can be unit-tested without any React provider, and so
 * nothing locale-formatted can leak into it.
 *
 * IMPORTANT: readiness here is an *organizational* signal — how much of the
 * dossier is assembled — never a prediction about whether a visa will be
 * granted (ADR-016).
 */

/** The slice of dossier state the model reads. `DossierState` is a superset. */
export interface DashboardInput {
  applicant: Applicant | null
  application: Application | null
  documents: Document[]
  sponsors: Sponsor[]
}

export type TimelineItemType =
  'appointment' | 'milestone' | 'trip_entry' | 'trip_exit' | 'document_expiry'

export interface TimelineItemModel {
  id: string
  type: TimelineItemType
  /** ISO date. */
  date: string
  status: 'past' | 'today' | 'upcoming'
  /** Translation key, for milestones. */
  nameKey?: string
  /** Document code, for expiries — the label is resolved at the UI boundary. */
  documentCode?: string
}

export interface TripSummaryModel {
  entryDate: string | null
  exitDate: string | null
  entryCity?: string
  exitCity?: string
  destinationCountry?: string
  budget: { amount: number; currency: string } | null
  hasInsurance: boolean
}

export interface FinancingSummaryModel {
  /** null while the user has not said who is paying. */
  source: FinancingSource | null
  currency: string
  selfFundedAmount?: number
  sponsoredAmount?: number
  accountBalance?: number
}

export interface CountdownModel {
  date: string | null
  daysUntil: number | null
}

/**
 * One present-tense fact about the dossier as it stands *now* — never a logged
 * historical event. It is derived live from state (no persistence, no
 * timestamps), but its shape is deliberately event-stream-shaped (`id`, `key`,
 * `tone`, optional `count`/`to`) so it can evolve into a real activity timeline
 * once persistence/event logging exists, without changing the surrounding UI.
 */
export interface SnapshotItem {
  id: string
  /** Suffix under `dashboard:snapshot.item.*`; prose resolved at the UI boundary. */
  key: string
  tone: StatusTone
  /** Present when the fact is quantified (e.g. "7 documents ready"). */
  count?: number
  /** Where this part of the dossier is edited, for a deep-link. */
  to?: string
}

/** A finding whose fix lives on another page ("Go to fix"). */
export interface FindingLink {
  route: string
}

/** The per-application view model — the unit a future multi-application phase repeats. */
export interface ApplicationDashboardModel {
  hasData: boolean
  /** Given name only for the greeting — never the full legal name (null → neutral). */
  greetingName: string | null
  countryCode?: string
  visaType?: VisaType
  /**
   * The canonical readiness figure. The ring, the Documents breakdown and every
   * other surface read this same object, so there is exactly one arithmetic and
   * one set of counts for the whole application (ADR-033).
   */
  documents: DocumentReadiness
  readiness: {
    percent: number
    state: ReadinessState
    /** Applicable work not yet confirmed ready, for the "N remaining" phrasing. */
    outstanding: number
  }
  appointment: CountdownModel
  trip: (CountdownModel & TripSummaryModel) | null
  validation: ValidationResult
  nextActions: ActionDescriptor[]
  timeline: TimelineItemModel[]
  /** Today + future items only, capped for the dashboard overview. */
  upcomingTimeline: TimelineItemModel[]
  /** The nearest upcoming date, surfaced beside the readiness ring. */
  nextMilestone: TimelineItemModel | null
  /** Live present-tense facts about the current dossier (not an event log). */
  snapshot: SnapshotItem[]
  sponsorCount: number
  financing: FinancingSummaryModel | null
  reviewStatus?: ReviewStatus
  sources: RequirementSource[]
  /** Same helper the Settings pack list uses; never persisted. */
  coverage: VerificationCoverage | null
}

/**
 * Top-level model — the **active dossier only**.
 *
 * This used to carry an `applications: [active]` array, shape-only scaffolding
 * for a future multi-application phase. That phase arrived somewhere else: the
 * workspace holds several *dossiers*, and the dashboard is the command center
 * for whichever one is open. The array was always length one, was never read,
 * and pointed at the wrong level, so it is gone.
 *
 * Nothing here may aggregate across dossiers — no combined readiness, no
 * ranking, no comparison. The dashboard answers "how is this dossier doing",
 * and `/dossiers` answers "what do I have" (ADR-040).
 */
export interface DashboardModel {
  active: ApplicationDashboardModel
}

/** How far ahead a document expiry is worth surfacing on the dashboard. */
const EXPIRY_HORIZON_DAYS = 120
const MAX_UPCOMING = 5

const EMPTY_VALIDATION: ValidationResult = {
  findings: [],
  errorCount: 0,
  warningCount: 0,
  infoCount: 0,
  passedRules: 0,
  totalRules: 0,
}

function dayStatus(iso: string, now: Date): TimelineItemModel['status'] {
  const diff = differenceInCalendarDays(parseISO(iso), now)
  if (diff < 0) return 'past'
  if (diff === 0) return 'today'
  return 'upcoming'
}

function daysUntil(iso: string | null | undefined, now: Date): number | null {
  const day = usableDate(iso)
  return day ? differenceInCalendarDays(parseISO(day), now) : null
}

/**
 * Deep-link for a finding whose fix lives elsewhere. Unlike the Documents
 * workspace's `findingLink` (which returns null for `documents.*` because the
 * fix is already on-screen there), the dashboard links every locatable finding
 * — including document ones — to the page that resolves it.
 */
export function dashboardFindingLink(
  finding: ValidationFinding
): FindingLink | null {
  const field = finding.relatedFields[0] ?? ''
  if (field.startsWith('documents.')) return { route: '/documents' }
  if (field.startsWith('applicant.')) return { route: '/applicant' }
  if (field.startsWith('trip.') || field.startsWith('appointment.'))
    return { route: '/trip' }
  if (field.startsWith('financing.')) return { route: '/finance' }
  if (field.startsWith('sponsors.')) return { route: '/sponsors' }
  return null
}

/**
 * Derive present-tense facts about the dossier as it stands now — what is on
 * file, ready, planned. This is intentionally *not* an activity feed: it invents
 * no history and no timestamps, reading everything from current state. The item
 * shape is event-stream-ready so a future persistence phase can replace this
 * with a real timeline without touching the widget.
 */
export function buildDossierSnapshot(input: DashboardInput): SnapshotItem[] {
  const { applicant, application, documents, sponsors } = input
  /**
   * Template-aware, because these items say "N documents ready" two grid cells
   * from the canonical ring. A template-free count let a withdrawn, unknown or
   * no-longer-applicable record inflate that sentence while the ring beside it
   * excluded the same record (ADR-051).
   */
  const readiness = buildDocumentReadiness({
    documents,
    template: resolveVisaTemplate(
      application?.destinationCountry,
      application?.visaType
    ),
    context: buildApplicabilityContext({ applicant, application }),
  })
  const items: SnapshotItem[] = []

  if (applicant) {
    items.push({
      id: 'applicant',
      key: 'applicantOnFile',
      tone: 'success',
      to: '/applicant',
    })
    if (applicant.passport?.number) {
      items.push({
        id: 'passport',
        key: 'passportOnFile',
        tone: 'neutral',
        to: '/applicant',
      })
    }
  }
  if (readiness.ready > 0) {
    items.push({
      id: 'documents-ready',
      key: 'documentsReady',
      tone: 'success',
      count: readiness.ready,
      to: '/documents',
    })
  }
  // In hand but unconfirmed — a fact worth surfacing, never an alarm.
  if (readiness.obtained > 0) {
    items.push({
      id: 'documents-obtained',
      key: 'documentsObtained',
      tone: 'info',
      count: readiness.obtained,
      to: '/documents',
    })
  }
  if (readiness.needsUpdate > 0) {
    items.push({
      id: 'documents-needs-update',
      key: 'documentsNeedUpdate',
      tone: 'warning',
      count: readiness.needsUpdate,
      to: '/documents',
    })
  }
  if (application?.appointment?.date) {
    items.push({
      id: 'appointment',
      key: 'appointmentScheduled',
      tone: 'info',
      to: '/trip',
    })
  }
  if (application?.trip) {
    items.push({ id: 'trip', key: 'tripPlanned', tone: 'info', to: '/trip' })
  }
  if (application?.trip?.insurance) {
    items.push({
      id: 'insurance',
      key: 'insuranceReady',
      tone: 'success',
      to: '/trip',
    })
  }
  if (application?.financing) {
    items.push({
      id: 'financing',
      key: 'financingSet',
      tone: 'neutral',
      to: '/trip',
    })
  }
  if (sponsors.length > 0) {
    items.push({
      id: 'sponsors',
      key: 'sponsorPresent',
      tone: 'neutral',
      count: sponsors.length,
      to: '/sponsors',
    })
  }
  return items
}

export function buildTimeline(
  application: Application | null,
  documents: Document[],
  now: Date
): TimelineItemModel[] {
  const items: TimelineItemModel[] = []
  if (!application) return items

  const appointmentDate = usableDate(application.appointment?.date)

  if (appointmentDate) {
    items.push({
      id: 'appointment',
      type: 'appointment',
      date: appointmentDate,
      status: dayStatus(appointmentDate, now),
    })

    // Preparation milestones are dated relative to the appointment — the same
    // derivation the Timeline page uses. Resolved from the template, not stored.
    const template = resolveVisaTemplate(
      application.destinationCountry,
      application.visaType
    )
    for (const milestone of template?.preparationMilestones ?? []) {
      const date = toIsoDay(
        subDays(parseISO(appointmentDate), milestone.daysBeforeAppointment)
      )
      items.push({
        id: `milestone-${milestone.id}`,
        type: 'milestone',
        date,
        status: dayStatus(date, now),
        nameKey: milestone.nameKey,
      })
    }
  }

  if (application.trip && usableDate(application.trip.entryDate)) {
    items.push({
      id: 'trip-entry',
      type: 'trip_entry',
      date: application.trip.entryDate,
      status: dayStatus(application.trip.entryDate, now),
    })
  }
  if (application.trip && usableDate(application.trip.exitDate)) {
    items.push({
      id: 'trip-exit',
      type: 'trip_exit',
      date: application.trip.exitDate,
      status: dayStatus(application.trip.exitDate, now),
    })
  }

  for (const doc of documents) {
    if (!doc.validUntil || doc.status === 'not_applicable') continue
    const diff = differenceInCalendarDays(parseISO(doc.validUntil), now)
    if (diff < 0 || diff > EXPIRY_HORIZON_DAYS) continue
    items.push({
      id: `expiry-${doc.id}`,
      type: 'document_expiry',
      date: doc.validUntil,
      status: dayStatus(doc.validUntil, now),
      documentCode: doc.code,
    })
  }

  return items.sort((a, b) => a.date.localeCompare(b.date))
}

/** The Dossier shape `runValidation` expects, assembled from live state. */
function toDossier(
  applicant: Applicant,
  application: Application,
  documents: Document[],
  sponsors: Sponsor[]
): Dossier {
  return {
    schemaVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    applicant,
    application,
    documents,
    sponsors,
  }
}

function buildTripSummary(
  application: Application | null,
  now: Date
): (CountdownModel & TripSummaryModel) | null {
  const trip = application?.trip
  if (!trip) return null
  return {
    date: trip.entryDate ?? null,
    daysUntil: daysUntil(trip.entryDate, now),
    entryDate: trip.entryDate ?? null,
    exitDate: trip.exitDate ?? null,
    entryCity: trip.entryCity,
    exitCity: trip.exitCity,
    destinationCountry:
      application?.destinationCountry ?? trip.mainDestinationCountry,
    budget:
      trip.estimatedBudget !== undefined
        ? { amount: trip.estimatedBudget, currency: trip.budgetCurrency }
        : null,
    hasInsurance: Boolean(trip.insurance),
  }
}

function buildApplicationModel(
  input: DashboardInput,
  now: Date
): ApplicationDashboardModel {
  const { applicant, application, documents, sponsors } = input
  const applicability = buildApplicabilityContext({ applicant, application })
  const hasData = applicant !== null || application !== null

  // Resolved before validation runs, because validation needs it too: two rules
  // decide requiredness from the template rather than from the record's seeded
  // flag, which is what kept this ring and the findings list in agreement.
  const template = resolveVisaTemplate(
    application?.destinationCountry,
    application?.visaType
  )

  const validation =
    applicant && application
      ? runValidation({
          dossier: toDossier(applicant, application, documents, sponsors),
          template,
          applicability,
        })
      : EMPTY_VALIDATION

  const readiness = buildDocumentReadiness({
    documents,
    requiredRequirementCodes: requiredRequirementCodes(template, applicability),
    template,
    context: applicability,
  })

  const state = deriveReadinessState(
    readiness,
    documents,
    validation.errorCount,
    Boolean(application?.appointment),
    template,
    applicability
  )

  const timeline = buildTimeline(application, documents, now)
  const upcomingTimeline = timeline
    .filter((item) => item.status !== 'past')
    .slice(0, MAX_UPCOMING)
  const packConfig = application?.destinationCountry
    ? getCountryConfig(application.destinationCountry)
    : undefined
  /**
   * The pack's sources, not just the template-level ones.
   *
   * This section is a pack-level statement, the same one Settings makes, so it
   * shows the same records. Reading only `template.sourceIds` meant the
   * dashboard saw a single undated ministry link, fell to the unverified
   * branch and reported a pack as unevidenced while Settings — looking at the
   * same pack — showed 4 of 27 verified. Two surfaces, one pack, two answers
   * (ADR-047).
   */
  const sources = packConfig?.sources ?? []
  const coverage =
    packConfig && template
      ? computeVerificationCoverage(packConfig, template)
      : null

  const financing: FinancingSummaryModel | null = application?.financing
    ? {
        source: application.financing.source ?? null,
        currency: application.financing.currency,
        selfFundedAmount: application.financing.selfFundedAmount,
        sponsoredAmount: application.financing.sponsoredAmount,
        accountBalance: application.financing.accountBalance,
      }
    : null

  return {
    hasData,
    greetingName: applicant?.firstName ?? null,
    countryCode: application?.destinationCountry || undefined,
    visaType: application?.visaType,
    documents: readiness,
    readiness: {
      percent: readiness.percent,
      state,
      outstanding: readiness.outstanding,
    },
    appointment: {
      date: usableDate(application?.appointment?.date),
      daysUntil: daysUntil(usableDate(application?.appointment?.date), now),
    },
    trip: buildTripSummary(application, now),
    validation,
    nextActions: deriveNextActions(readiness, validation, application),
    timeline,
    upcomingTimeline,
    nextMilestone: upcomingTimeline[0] ?? null,
    snapshot: buildDossierSnapshot(input),
    sponsorCount: sponsors.length,
    financing,
    reviewStatus: template?.reviewStatus,
    sources,
    coverage,
  }
}

/**
 * Build the full dashboard model from dossier state.
 *
 * `now` is injectable so tests are deterministic; production passes the current
 * date. The result always wraps exactly one application today.
 */
export function buildDashboardModel(
  input: DashboardInput,
  now: Date = new Date()
): DashboardModel {
  return { active: buildApplicationModel(input, now) }
}

/** Component-facing hook: derives the model once per state change. */
export function useDashboardModel(): DashboardModel {
  const { state } = useDossier()
  return useMemo(
    () =>
      buildDashboardModel({
        applicant: state.applicant,
        application: state.application,
        documents: state.documents,
        sponsors: state.sponsors,
      }),
    [state]
  )
}
