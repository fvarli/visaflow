import { differenceInCalendarDays, parseISO, subDays } from 'date-fns'
import { applicableRequirements } from '@/features/documents/template-sync'
import {
  countsTowardReadiness,
  effectiveStatus,
} from '@/features/documents/document-semantics'
import type { Application } from '@/domain/schemas/application.schema'
import type { Document } from '@/domain/schemas/document.schema'
import type { ApplicabilityContext, VisaTypeTemplate } from '@/config/types'
import type { ValidationFinding } from '@/domain/rules/types'
import {
  resolveTimelinePolicy,
  SPONSOR_EVIDENCE_CODES,
  SPONSOR_EVIDENCE_LEAD_DAYS,
  type TaskDomain,
} from './timeline-policy'
import { toIsoDay, usableDate } from '@/lib/calendar-date'

/**
 * The preparation plan — recommended tasks derived from current dossier state and
 * the timeline policy. Tasks are **derived, never persisted** (ADR): status comes
 * from real document/validation state, and each task is grouped into a proximity
 * **band** computed from today and its recommended target date. Overdue means the
 * recommended date has passed while the task is still incomplete — a plan cue,
 * never an official deadline. Pure and deterministic with an injected `now`.
 */

export type TaskStatus =
  | 'notStarted'
  | 'inProgress'
  | 'ready'
  | 'needsAttention'
  | 'overdue'
  | 'notApplicable'

/**
 * Proximity bands. Date-anchored bands are used when an appointment date exists;
 * the relative phases (`startNow`/`soon`/`finalSteps`) are the calm fallback when
 * it does not (no dates are invented).
 */
export type TaskBand =
  | 'overdue'
  | 'today'
  | 'thisWeek'
  | 'beforeAppointment'
  | 'appointmentDay'
  | 'beforeTravel'
  | 'travel'
  | 'later'
  | 'startNow'
  | 'soon'
  | 'finalSteps'

/** Display order for bands (only non-empty bands render). */
export const BAND_ORDER: TaskBand[] = [
  'overdue',
  'today',
  'thisWeek',
  'startNow',
  'soon',
  'beforeAppointment',
  'appointmentDay',
  'finalSteps',
  'beforeTravel',
  'travel',
  'later',
]

export interface PreparationTask {
  id: string
  milestoneId?: string
  titleKey: string
  reasonKey: string
  /** ISO target date (recommended), or null when it can't be computed. */
  targetDate: string | null
  band: TaskBand
  status: TaskStatus
  domain: TaskDomain
  relatedDocuments: string[]
  source: 'policy' | 'derived'
}

export interface TasksInput {
  application: Application | null
  context: ApplicabilityContext
  documents: Document[]
  template: VisaTypeTemplate | undefined
  findings: ValidationFinding[]
}

const READY_DOC_STATUSES = new Set(['ready', 'received', 'not_applicable'])

/** Status of a doc-backed task, from the applicable related documents' states. */
function docStatusFor(
  codes: string[],
  documents: Document[],
  applicableCodes: Set<string>,
  template: VisaTypeTemplate | undefined,
  now: Date
): TaskStatus {
  const applicable = codes.filter((c) => applicableCodes.has(c))
  if (applicable.length === 0) return 'notApplicable'

  const states = applicable.map((code) => {
    const doc = documents.find((d) => d.code === code)
    return doc ? effectiveStatus(doc, template, now) : 'missing'
  })

  if (states.every((s) => READY_DOC_STATUSES.has(s))) return 'ready'
  if (states.some((s) => s === 'needs_update')) return 'needsAttention'
  if (states.some((s) => READY_DOC_STATUSES.has(s) || s === 'requested'))
    return 'inProgress'
  return 'notStarted'
}

/** Final-review status: attention on errors, ready when everything required is ready. */
function reviewStatus(
  documents: Document[],
  errorCount: number,
  template: VisaTypeTemplate | undefined,
  context: ApplicabilityContext,
  now: Date
): TaskStatus {
  if (errorCount > 0) return 'needsAttention'
  // Effective requiredness. `TasksInput` already carried the template; reading
  // the persisted flag instead left this task stuck on `inProgress` forever
  // because of a withdrawn requirement nobody has to obtain (ADR-051).
  const required = documents.filter((d) =>
    template ? countsTowardReadiness(d, template, context) : d.required
  )
  if (required.length === 0) return 'notStarted'
  const allReady = required.every((d) =>
    READY_DOC_STATUSES.has(effectiveStatus(d, template, now))
  )
  return allReady ? 'ready' : 'inProgress'
}

/**
 * Sponsor-evidence status: findings first, then the sponsor documents this
 * applicant is actually asked for — including one with no record yet, which the
 * checklist already lists as missing.
 */
function sponsorStatus(
  documents: Document[],
  findings: ValidationFinding[],
  applicableCodes: Set<string>,
  template: VisaTypeTemplate | undefined,
  now: Date
): TaskStatus {
  if (findings.some((f) => f.ruleId.startsWith('sponsor.')))
    return 'needsAttention'
  const status = docStatusFor(
    SPONSOR_EVIDENCE_CODES,
    documents,
    applicableCodes,
    template,
    now
  )
  return status === 'notApplicable' ? 'notStarted' : status
}

function isComplete(status: TaskStatus): boolean {
  return status === 'ready' || status === 'notApplicable'
}

/** Band from the recommended target date, today, and the appointment/trip anchors. */
export function classifyBand(
  targetDate: string,
  status: TaskStatus,
  now: Date,
  appointmentIso: string,
  tripEntryIso: string | null
): TaskBand {
  const target = parseISO(targetDate)
  const dToTarget = differenceInCalendarDays(target, now)
  const dTargetToAppt = differenceInCalendarDays(
    target,
    parseISO(appointmentIso)
  )

  if (!isComplete(status) && dToTarget < 0) return 'overdue'
  if (dTargetToAppt === 0) return 'appointmentDay'
  if (dTargetToAppt > 0) {
    // After the appointment: before travel, unless it falls on/after departure.
    if (
      tripEntryIso &&
      differenceInCalendarDays(target, parseISO(tripEntryIso)) >= 0
    )
      return 'travel'
    return 'beforeTravel'
  }
  if (dToTarget === 0) return 'today'
  if (dToTarget >= 1 && dToTarget <= 7) return 'thisWeek'
  return 'beforeAppointment'
}

/** Calm relative phase when no appointment date exists (no dates invented). */
function relativePhase(leadDays: number): TaskBand {
  if (leadDays >= 14) return 'startNow'
  if (leadDays >= 7) return 'soon'
  if (leadDays >= 3) return 'beforeAppointment'
  return 'finalSteps'
}

export function deriveTasks(input: TasksInput, now: Date): PreparationTask[] {
  const { application, context, documents, template, findings } = input
  const appointmentIso = usableDate(application?.appointment?.date)
  const tripEntryIso = usableDate(application?.trip?.entryDate)
  const applicableCodes = new Set(
    template ? applicableRequirements(template, context).map((r) => r.code) : []
  )
  const errorCount = findings.filter((f) => f.severity === 'error').length

  const bandFor = (
    targetDate: string | null,
    status: TaskStatus,
    leadDays: number
  ): TaskBand => {
    if (appointmentIso && targetDate)
      return classifyBand(targetDate, status, now, appointmentIso, tripEntryIso)
    return relativePhase(leadDays)
  }

  const targetFor = (leadDays: number): string | null =>
    appointmentIso
      ? toIsoDay(subDays(parseISO(appointmentIso), leadDays))
      : null

  const tasks: PreparationTask[] = []

  for (const item of resolveTimelinePolicy(template)) {
    const status =
      item.id === 'final-review'
        ? reviewStatus(documents, errorCount, template, context, now)
        : docStatusFor(
            item.relatedDocuments,
            documents,
            applicableCodes,
            template,
            now
          )
    const targetDate = targetFor(item.leadDays)
    const band = bandFor(targetDate, status, item.leadDays)
    tasks.push({
      id: `task-${item.id}`,
      milestoneId: item.id,
      titleKey: item.nameKey,
      reasonKey: item.reasonKey,
      targetDate,
      band,
      status: band === 'overdue' ? 'overdue' : status,
      domain: item.domain,
      relatedDocuments: item.relatedDocuments,
      source: 'policy',
    })
  }

  // Derived pre-travel task: organise the dossier a few days before departure.
  // Only when a trip exists; a VisaFlow default of 3 days before travel. Without
  // an appointment the plan promises an order and no dates, so this has none.
  if (tripEntryIso) {
    const targetDate = appointmentIso
      ? toIsoDay(subDays(parseISO(tripEntryIso), 3))
      : null
    const status = reviewStatus(documents, errorCount, template, context, now)
    const band =
      appointmentIso && targetDate
        ? classifyBand(targetDate, status, now, appointmentIso, tripEntryIso)
        : relativePhase(1)
    tasks.push({
      id: 'task-travel-prep',
      titleKey: 'timeline:derived.travelPrep.title',
      reasonKey: 'timeline:derived.travelPrep.reason',
      targetDate,
      band,
      status: band === 'overdue' ? 'overdue' : status,
      domain: 'review',
      relatedDocuments: [],
      source: 'derived',
    })
  }

  // Derived (non-milestone) sponsor-evidence task, only when a sponsor funds the trip.
  const source = application?.financing?.source
  if (source === 'sponsor' || source === 'mixed') {
    const status = sponsorStatus(
      documents,
      findings,
      applicableCodes,
      template,
      now
    )
    const targetDate = targetFor(SPONSOR_EVIDENCE_LEAD_DAYS)
    const band = bandFor(targetDate, status, SPONSOR_EVIDENCE_LEAD_DAYS)
    tasks.push({
      id: 'task-sponsor-evidence',
      titleKey: 'timeline:derived.sponsorEvidence.title',
      reasonKey: 'timeline:derived.sponsorEvidence.reason',
      targetDate,
      band,
      status: band === 'overdue' ? 'overdue' : status,
      domain: 'sponsor',
      relatedDocuments: SPONSOR_EVIDENCE_CODES,
      source: 'derived',
    })
  }

  return tasks
}

export interface TaskBandGroup {
  band: TaskBand
  tasks: PreparationTask[]
}

/**
 * Group tasks into bands in display order; non-empty bands only. A task that does
 * not apply is not work, so it is never placed under "Start now" or any band.
 */
export function groupTasksByBand(tasks: PreparationTask[]): TaskBandGroup[] {
  return BAND_ORDER.map((band) => ({
    band,
    tasks: tasks.filter((t) => t.band === band && t.status !== 'notApplicable'),
  })).filter((g) => g.tasks.length > 0)
}

/** Count of tasks past their recommended date and still incomplete. */
export function overdueCount(tasks: PreparationTask[]): number {
  return tasks.filter((t) => t.band === 'overdue').length
}
