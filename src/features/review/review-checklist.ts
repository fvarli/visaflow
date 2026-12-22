import type { Document } from '@/domain/schemas/document.schema'
import type { ApplicabilityContext, VisaTypeTemplate } from '@/config/types'
import type {
  DocumentCategory,
  DocumentStatus,
  OwnerType,
} from '@/domain/types/common'
import { applicableRequirements } from '@/features/documents/template-sync'
import {
  completionStanding,
  isExpired,
  resolveDocumentSemantics,
} from '@/features/documents/document-semantics'
import { classifyFreshness } from '@/features/timeline/document-freshness'

/**
 * The submission checklist — "what do I hand over, and is it in hand?"
 *
 * This is the single derivation behind BOTH the item-level checklist and the
 * physical-dossier plan, so the two can never disagree about a document. It is
 * pure, i18n-free and Intl-free (stable codes, keys and ISO dates only).
 *
 * It creates no second document-status store: `status` is the dossier
 * `Document.status` verbatim, plus the `not_instantiated` case the Employment
 * and Finance workspaces already use for an applicable requirement that has no
 * document record yet (ADR-026/ADR-027). `state` is a *presentation grouping*
 * of those statuses for the calm five-way vocabulary the page speaks — it adds
 * no new judgement and never describes an application's chances (ADR-016).
 */

/** A `Document.status`, plus "the requirement exists but no record does". */
export type ChecklistStatus = DocumentStatus | 'not_instantiated'

/**
 * The calm vocabulary. A grouping of `ChecklistStatus`, never a new status.
 *
 * `obtained` (`received`) is deliberately its own state rather than folded into
 * `needsAttention`: the applicant has the document, so calling it a problem is
 * wrong — it simply is not confirmed dossier-ready yet (ADR-033).
 */
export type ChecklistState =
  | 'ready'
  | 'obtained'
  | 'needsAttention'
  | 'missing'
  | 'optional'
  | 'notApplicable'

/**
 * The groups an applicant physically hands over, mapped from the 12 domain
 * `DocumentCategory` values. Presentation only — the stored category is
 * unchanged.
 */
export type SubmissionGroupId =
  | 'identity'
  | 'application'
  | 'employment'
  | 'financial'
  | 'sponsor'
  | 'travel'
  | 'accommodation'
  | 'insurance'
  | 'additional'

export const SUBMISSION_GROUP_ORDER: SubmissionGroupId[] = [
  'identity',
  'application',
  'employment',
  'financial',
  'sponsor',
  'travel',
  'accommodation',
  'insurance',
  'additional',
]

const CATEGORY_TO_GROUP: Record<DocumentCategory, SubmissionGroupId> = {
  identity: 'identity',
  passport: 'identity',
  application_form: 'application',
  employment: 'employment',
  financial: 'financial',
  sponsor: 'sponsor',
  travel: 'travel',
  accommodation: 'accommodation',
  insurance: 'insurance',
  civil_registry: 'additional',
  previous_travel: 'additional',
  supporting: 'additional',
}

export function groupForCategory(
  category: DocumentCategory
): SubmissionGroupId {
  return CATEGORY_TO_GROUP[category] ?? 'additional'
}

export function checklistState(
  status: ChecklistStatus,
  required: boolean,
  /**
   * The requirement tightened after this claim was made (ADR-051). The document
   * is in the package — it is not missing — but presenting it as done would put
   * a green row beside a ring that has already stopped counting it.
   */
  superseded = false
): ChecklistState {
  if (status === 'not_applicable') return 'notApplicable'
  if (status === 'ready') return superseded ? 'needsAttention' : 'ready'
  // In hand, awaiting the applicant's own confirmation. Not a defect.
  if (status === 'received') return 'obtained'
  // In hand but needing correction or renewal.
  if (status === 'needs_update') return 'needsAttention'
  // not_started | requested | not_instantiated
  return required ? 'missing' : 'optional'
}

export interface ChecklistRow {
  /** Stable, language-independent requirement/document code. */
  code: string
  category: DocumentCategory
  group: SubmissionGroupId
  ownerType: OwnerType
  required: boolean
  status: ChecklistStatus
  state: ChecklistState
  /** The dossier document id when a record exists; null for a bare requirement. */
  docId: string | null
  /** Legacy display name from a pre-i18n export, for `documentLabel` fallback. */
  legacyName?: string
  /** Recorded expiry, when the document has one. */
  validUntil: string | null
  /** Factual: the recorded `validUntil` precedes the appointment date. */
  expiresBeforeAppointment: boolean
  /** Where this item is worked on — never a dead end. */
  to: string
}

export interface ChecklistCounts {
  ready: number
  obtained: number
  needsAttention: number
  missing: number
  optional: number
  notApplicable: number
  /** Items that count toward being submission-ready (excludes not-applicable). */
  actionable: number
  total: number
}

export interface SubmissionGroup {
  id: SubmissionGroupId
  rows: ChecklistRow[]
  counts: ChecklistCounts
}

export interface SubmissionChecklist {
  groups: SubmissionGroup[]
  rows: ChecklistRow[]
  counts: ChecklistCounts
}

function emptyCounts(): ChecklistCounts {
  return {
    ready: 0,
    obtained: 0,
    needsAttention: 0,
    missing: 0,
    optional: 0,
    notApplicable: 0,
    actionable: 0,
    total: 0,
  }
}

function tally(rows: ChecklistRow[]): ChecklistCounts {
  const counts = emptyCounts()
  for (const row of rows) {
    counts[row.state] += 1
    counts.total += 1
    if (row.state !== 'notApplicable') counts.actionable += 1
  }
  return counts
}

/** Deep-link: an existing record opens its detail panel, a bare requirement its category. */
function rowLink(docId: string | null, category: DocumentCategory): string {
  return docId
    ? `/documents?doc=${encodeURIComponent(docId)}`
    : `/documents?category=${category}`
}

/**
 * Build the checklist from the applicant's own documents **and** the applicable
 * template requirements.
 *
 * Both sources matter: a requirement with no record yet is the thing most
 * likely to be forgotten, and a custom document the applicant added themselves
 * still has to go in the folder. Deduped by `code`, with the dossier record
 * winning — the dossier is the truth about what the applicant has.
 */
export function buildSubmissionChecklist(
  documents: Document[],
  context: ApplicabilityContext,
  template: VisaTypeTemplate | undefined,
  appointmentDate: string | null
): SubmissionChecklist {
  /**
   * A retired requirement the applicant actually holds still belongs in the
   * appointment package. One they never obtained is not "missing" — printing it
   * tells them to fetch a document nobody asks for any more (ADR-051).
   */
  const inPackage = documents.filter((doc) => {
    const { membership } = resolveDocumentSemantics(doc, template, context)
    // Only a *withdrawn* requirement is dropped, and only when the applicant
    // never obtained it. Their own records — custom, or written by a build this
    // one does not recognise — stay: hiding a document someone filed would lose
    // more than it protects.
    if (membership !== 'retired') return true
    return doc.status === 'ready' || doc.status === 'received'
  })

  const byCode = new Map(inPackage.map((doc) => [doc.code, doc]))

  const rows: ChecklistRow[] = inPackage.map((doc) => {
    // Requiredness from the pack as it stands, not the copy frozen into the
    // record when it was seeded (ADR-049).
    const effective = resolveDocumentSemantics(doc, template, context)
    // An expired document reads as needing an update; a superseded claim keeps
    // the applicant's own word beside its "needs attention" state.
    const status = isExpired(doc) ? 'needs_update' : doc.status
    // A document that has already run out also expires before the appointment.
    const expiresBeforeAppointment =
      classifyFreshness(doc, appointmentDate, false) ===
        'expiresBeforeAppointment' ||
      (isExpired(doc) &&
        appointmentDate !== null &&
        (doc.validUntil ?? '') < appointmentDate)
    return {
      code: doc.code,
      category: effective.category,
      group: groupForCategory(effective.category),
      ownerType: effective.ownerType,
      required: effective.required,
      status,
      state: checklistState(
        status,
        effective.required,
        completionStanding(doc, template) === 'superseded'
      ),
      docId: doc.id,
      legacyName: doc.name,
      validUntil: doc.validUntil ?? null,
      expiresBeforeAppointment,
      to: rowLink(doc.id, doc.category),
    }
  })

  // Applicable **required** requirements the applicant has no record for yet.
  //
  // Optional requirements without a record are deliberately excluded: an
  // optional requirement nobody has added is a *suggestion*, not something in
  // this applicant's package. Discovery belongs to the Documents workspace;
  // a final pre-appointment check should list what you actually carry. Optional
  // documents the applicant did create stay in the package (ADR-034).
  const applicable = template
    ? applicableRequirements(template, context).filter((req) => req.required)
    : []
  for (const req of applicable) {
    if (byCode.has(req.code)) continue
    rows.push({
      code: req.code,
      category: req.category,
      group: groupForCategory(req.category),
      ownerType: req.ownerType,
      required: req.required,
      status: 'not_instantiated',
      state: checklistState('not_instantiated', req.required),
      docId: null,
      validUntil: null,
      expiresBeforeAppointment: false,
      to: rowLink(null, req.category),
    })
  }

  const groups: SubmissionGroup[] = []
  for (const id of SUBMISSION_GROUP_ORDER) {
    const groupRows = rows.filter((row) => row.group === id)
    if (groupRows.length === 0) continue
    groups.push({ id, rows: groupRows, counts: tally(groupRows) })
  }

  return { groups, rows, counts: tally(rows) }
}

/**
 * Whether a row still asks something of the applicant.
 *
 * `obtained` belongs here: the document is in hand but the dossier is not ready
 * until it is confirmed. `ready` and `notApplicable` are settled; an optional
 * row that was never started is a choice, not a gap.
 */
export function needsAttention(row: ChecklistRow): boolean {
  return (
    row.state === 'missing' ||
    row.state === 'obtained' ||
    row.state === 'needsAttention'
  )
}

export function attentionCount(counts: ChecklistCounts): number {
  return counts.missing + counts.obtained + counts.needsAttention
}

export type ChecklistFilter = 'all' | 'attention'

/**
 * Filter the checklist without building a second model.
 *
 * `all` returns the same object by identity. `attention` rebuilds the groups
 * from the surviving rows, drops groups with no matches, preserves
 * `SUBMISSION_GROUP_ORDER`, and re-tallies — counts are always derived, never
 * carried across.
 */
export function filterChecklist(
  checklist: SubmissionChecklist,
  filter: ChecklistFilter
): SubmissionChecklist {
  if (filter === 'all') return checklist

  const rows = checklist.rows.filter(needsAttention)
  const groups: SubmissionGroup[] = []
  for (const group of checklist.groups) {
    const groupRows = group.rows.filter(needsAttention)
    if (groupRows.length === 0) continue
    groups.push({ id: group.id, rows: groupRows, counts: tally(groupRows) })
  }
  return { groups, rows, counts: tally(rows) }
}
