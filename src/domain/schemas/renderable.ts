import { z } from 'zod'
import { ApplicantDraftSchema } from './applicant.schema'
import { ApplicationDraftSchema } from './application.schema'
import { DocumentDraftSchema } from './document.schema'
import { SponsorDraftSchema } from './sponsor.schema'

const PayloadDraftSchema = z.object({
  applicant: ApplicantDraftSchema.nullable(),
  application: ApplicationDraftSchema.nullable(),
  documents: z.array(DocumentDraftSchema),
  sponsors: z.array(SponsorDraftSchema),
})

/** A value of the wrong *kind*, as opposed to one that is unknown or missing. */
function isWrongKind(issue: z.core.$ZodIssue): boolean {
  if (issue.code === 'invalid_union') {
    return issue.errors.some((branch) => branch.some(isWrongKind))
  }
  return issue.code === 'invalid_type'
}

/** The code is the document's identity: without one there is nothing to show. */
const isDocumentCode = (path: PropertyKey[]) =>
  path[0] === 'documents' && path[path.length - 1] === 'code'

/**
 * Whether pages can safely be handed this stored payload.
 *
 * Much weaker than a parse, on purpose. Refusing a record locks its owner out of
 * it, so only what would crash a page counts: an object where a list belongs, a
 * number where a date does. These all pass, because dossiers that work today
 * contain them:
 *
 * - anything missing or `null`, which `completePayload` fills in
 * - an unknown enum value, written by a newer build
 * - `NaN`, which IndexedDB stores and a cleared number field once produced
 */
export function isRenderable(payload: object): boolean {
  const result = PayloadDraftSchema.safeParse(payload)
  if (result.success) return true

  return !result.error.issues.some((issue) => {
    if (!isWrongKind(issue)) return false
    const value = issue.path.reduce<unknown>(
      (parent, key) => (parent as Record<PropertyKey, unknown>)[key],
      payload
    )
    // A hole in a list is not an absent answer: every page reads each entry.
    const inList = typeof issue.path[issue.path.length - 1] === 'number'
    if (value === undefined || value === null) {
      return inList || isDocumentCode(issue.path)
    }
    return !Number.isNaN(value)
  })
}
