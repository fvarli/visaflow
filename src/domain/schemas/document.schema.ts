import { z } from 'zod'
import {
  DateStringSchema,
  DocumentStatusSchema,
  DocumentCategorySchema,
  OwnerTypeSchema,
} from '../types/common'
import { DraftOptionalDateSchema } from './draft.schema'

export const DocumentSchema = z.object({
  id: z.string(),
  /**
   * Stable, language-independent identifier. This — not `name` — is what
   * identifies a document, and what the UI translates for display.
   */
  code: z.string().min(1, 'Document code is required'),
  /**
   * @deprecated Transitional. Documents created from a country template no
   * longer write this, because a stored display name would make exported JSON
   * depend on the UI language. Kept optional so every existing schemaVersion
   * 1.0.0 export still imports; legacy values are accepted and used only as a
   * display fallback for codes with no translation. Do not write new values.
   */
  name: z.string().optional(),
  category: DocumentCategorySchema,
  ownerType: OwnerTypeSchema,
  ownerId: z.string(),
  required: z.boolean().default(true),
  status: DocumentStatusSchema.default('not_started'),
  requestedAt: DateStringSchema.optional(),
  receivedAt: DateStringSchema.optional(),
  issuedAt: DateStringSchema.optional(),
  validUntil: DateStringSchema.optional(),
  fileReference: z.string().optional(),
  notes: z.string().optional(),
  verified: z.boolean().default(false),
  /**
   * The requirement revision this document is **currently** claimed to satisfy.
   *
   * Written when the user marks it `ready` — the moment they assert the
   * requirement is met — and cleared when it leaves `ready`, so the field never
   * contradicts the status beside it. It is a claim about *now*, not a history
   * of past claims.
   *
   * Absent means the claim predates this field, or none is being made. Absence
   * is never evidence of staleness: treating it that way would demote every
   * user whose completion we simply cannot assess (ADR-051).
   */
  satisfiedRevision: z.number().int().positive().optional(),
  /**
   * *Which* requirement definition the claim was made against, as opposed to
   * how far that definition had tightened.
   *
   * `satisfiedRevision` alone cannot answer it. Since a mission layer may add
   * composition-scoped acceptance detail, one code carries a different bar in
   * each pack, and two of those bars can hold the same number — Greece and
   * Germany both rendered `PHOTOS` at revision 2 while asking for different
   * photographs. A dossier whose destination is changed in Settings keeps its
   * documents, so the claim would have been read against the other pack's bar
   * and found satisfied.
   *
   * Written and cleared exactly like `satisfiedRevision`. **Absent means the
   * claim predates this field**, and is then judged on the number alone, which
   * is what the product did before: absence must not demote work whose
   * provenance we simply do not have.
   */
  satisfiedContract: z.string().min(1).optional(),
})

/** A document whose dates may still be blank. See `draft.schema.ts`. */
export const DocumentDraftSchema = DocumentSchema.extend({
  requestedAt: DraftOptionalDateSchema,
  receivedAt: DraftOptionalDateSchema,
  issuedAt: DraftOptionalDateSchema,
  validUntil: DraftOptionalDateSchema,
})

export type Document = z.infer<typeof DocumentSchema>

/**
 * The template counterpart of a Document lives in the configuration layer as
 * `DocumentRequirement` (src/config/types.ts). A duplicate schema previously
 * existed here but was never referenced; keeping one definition avoids the
 * two drifting apart.
 */
