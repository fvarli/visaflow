import { z } from 'zod'
import {
  DossierSchema,
  SCHEMA_VERSION,
  SUPPORTED_SCHEMA_VERSIONS,
  isSupportedSchemaVersion,
} from '@/domain/schemas/dossier.schema'
import {
  ApplicantDraftSchema,
  ApplicantSchema,
} from '@/domain/schemas/applicant.schema'
import { ApplicationDraftSchema } from '@/domain/schemas/application.schema'
import {
  DocumentDraftSchema,
  DocumentSchema,
} from '@/domain/schemas/document.schema'
import { SponsorDraftSchema } from '@/domain/schemas/sponsor.schema'
import type { Dossier } from '@/domain/schemas/dossier.schema'
import type { Applicant } from '@/domain/schemas/applicant.schema'
import type { Application } from '@/domain/schemas/application.schema'
import type { Document } from '@/domain/schemas/document.schema'
import type { Sponsor } from '@/domain/schemas/sponsor.schema'

export interface ImportError {
  path: string
  message: string
}

export interface ImportResult<T> {
  success: boolean
  data?: T
  errors?: ImportError[]
  warnings?: string[]
  /**
   * How many top-level items in the file were understood but dropped.
   *
   * `errors` cannot answer this: one malformed document can produce several Zod
   * issues, so counting them overstates the loss, and a `documents` key that is
   * not an array produced no issue at all. This counts *things the user would
   * recognise* — an applicant, a trip, one document, one sponsor — which is the
   * only unit worth putting in a sentence they read (ADR-041).
   */
  omitted?: number
  /** Which parts of the dossier those items were in, in reading order. */
  omittedAreas?: ImportArea[]
}

/** The parts of a dossier an import can lose something from. */
export const IMPORT_AREAS = [
  'applicant',
  'appointment',
  'trip',
  'employment',
  'financing',
  'application',
  'documents',
  'sponsors',
] as const
export type ImportArea = (typeof IMPORT_AREAS)[number]

/** Every omission leaves an error behind, and its path says where it was. */
function omittedAreas(errors: ImportError[]): ImportArea[] {
  const found = new Set<string>()
  for (const { path } of errors) {
    const [root = '', section = ''] = path.split(/[.[]/)
    if (root !== 'application') found.add(root)
    else if (section === 'employerDetails') found.add('employment')
    else
      found.add(
        (IMPORT_AREAS as readonly string[]).includes(section)
          ? section
          : 'application'
      )
  }
  return IMPORT_AREAS.filter((area) => found.has(area))
}

export interface PartialDossierImport {
  applicant?: Applicant
  application?: Application
  documents?: Document[]
  sponsors?: Sponsor[]
  schemaVersion?: string
}

/**
 * Parse and validate a JSON string
 */
function parseJson(jsonString: string): ImportResult<unknown> {
  try {
    const data: unknown = JSON.parse(jsonString)
    return { success: true, data }
  } catch (error) {
    return {
      success: false,
      errors: [
        {
          path: 'root',
          message:
            error instanceof Error ? error.message : 'Invalid JSON format',
        },
      ],
    }
  }
}

/**
 * Convert Zod errors to ImportError array
 */
function zodErrorsToImportErrors(error: z.ZodError): ImportError[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }))
}

/** Optional parts of an application that can be left out on their own. */
const DROPPABLE_SECTIONS = new Set<PropertyKey>([
  'appointment',
  'trip',
  'employment',
  'employerDetails',
  'financing',
])

type Path = PropertyKey[]

/** The list entry an issue is in, else the one value it is about. */
function smallestUnit(path: Path): Path | null {
  const index = path.findIndex((key) => typeof key === 'number')
  if (index > 0) return path.slice(0, index + 1)
  return path.length > 0 ? path : null
}

/** The list entry an issue is in, else the optional section it is in. */
function sectionUnit(path: Path): Path | null {
  if (path.some((key) => typeof key === 'number')) return smallestUnit(path)
  return path[0] !== undefined && DROPPABLE_SECTIONS.has(path[0])
    ? [path[0]]
    : null
}

const valueAt = (root: unknown, path: Path): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      typeof value === 'object' && value !== null
        ? (value as Record<PropertyKey, unknown>)[key]
        : undefined,
    root
  )

const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

/** Parse again without the given units, or give up on this granularity. */
function parseWithout<T>(
  schema: z.ZodType<T>,
  value: unknown,
  issues: z.core.$ZodIssue[],
  unitOf: (path: Path) => Path | null
): { data: T; omitted: number } | null {
  const units = new Map<string, Path>()
  for (const issue of issues) {
    const unit = unitOf(issue.path)
    if (!unit) return null
    units.set(unit.join('.'), unit)
  }

  const salvaged = structuredClone(value)
  for (const unit of units.values()) {
    const parent = valueAt(salvaged, unit.slice(0, -1))
    // Already gone with something that contains it.
    if (typeof parent !== 'object' || parent === null) continue
    // Blanked rather than removed, so the other indices stay valid. JSON has no
    // `undefined`, so nothing the file really holds can be mistaken for it.
    ;(parent as Record<PropertyKey, unknown>)[unit[unit.length - 1]!] =
      undefined
  }
  removeBlanked(salvaged)

  const parsed = schema.safeParse(salvaged)
  if (!parsed.success) return null

  // Leaving a value out must leave it unanswered. Where a default would take its
  // place, an unreadable currency would quietly turn an amount into euros.
  for (const unit of units.values()) {
    const isEntry = typeof unit[unit.length - 1] === 'number'
    if (!isEntry && !isBlank(valueAt(parsed.data, unit))) return null
  }
  return { data: parsed.data, omitted: units.size }
}

/**
 * Parse, and if something is unreadable, lose that and not what surrounds it.
 *
 * One mistyped passport date used to cost the applicant their name and travel
 * history. Everything left out is still counted and reported.
 */
function parseSalvaging<T>(
  schema: z.ZodType<T>,
  value: unknown
): { data?: T; omitted: number; errors: ImportError[] } {
  const first = schema.safeParse(value)
  if (first.success) return { data: first.data, omitted: 0, errors: [] }

  const { issues } = first.error
  const salvaged =
    parseWithout(schema, value, issues, smallestUnit) ??
    parseWithout(schema, value, issues, sectionUnit)
  return {
    ...(salvaged ?? { omitted: 1 }),
    errors: zodErrorsToImportErrors(first.error),
  }
}

function removeBlanked(value: unknown): void {
  if (typeof value !== 'object' || value === null) return
  for (const [key, child] of Object.entries(value)) {
    if (Array.isArray(child)) {
      ;(value as Record<string, unknown>)[key] = child.filter(
        (item) => item !== undefined
      )
    } else removeBlanked(child)
  }
}

/**
 * Import a complete dossier from JSON
 */
export function importDossier(jsonString: string): ImportResult<Dossier> {
  const parseResult = parseJson(jsonString)
  if (!parseResult.success) {
    return parseResult as ImportResult<Dossier>
  }

  const result = DossierSchema.safeParse(parseResult.data)

  if (!result.success) {
    return {
      success: false,
      errors: zodErrorsToImportErrors(result.error),
    }
  }

  return {
    success: true,
    data: result.data,
  }
}

/**
 * Import partial data (flexible import that accepts various formats)
 */
export function importPartial(
  jsonString: string
): ImportResult<PartialDossierImport> {
  const parseResult = parseJson(jsonString)
  if (!parseResult.success) {
    return parseResult as ImportResult<PartialDossierImport>
  }
  // `null`, `5` and `"x"` are all valid JSON, and none of them is a dossier.
  if (typeof parseResult.data !== 'object' || parseResult.data === null) {
    return {
      success: false,
      errors: [{ path: 'root', message: 'Expected a JSON object' }],
    }
  }

  const data = parseResult.data as Record<string, unknown>
  const result: PartialDossierImport = {}
  const errors: ImportError[] = []
  const warnings: string[] = []
  // Counted separately from `errors` — see `ImportResult.omitted`.
  let omitted = 0

  // Check schema version.
  //
  // Warn on versions this build cannot read, not merely on versions it does not
  // *write*. A 1.0.0 export is read exactly as it always was, so warning about
  // it would be noise; a version from a newer build is worth saying out loud,
  // because whatever it added is being dropped here (ADR-043).
  if ('schemaVersion' in data && typeof data.schemaVersion === 'string') {
    result.schemaVersion = data.schemaVersion
    if (!isSupportedSchemaVersion(data.schemaVersion)) {
      warnings.push(
        `Schema version mismatch: this build reads ${SUPPORTED_SCHEMA_VERSIONS.join(
          ' / '
        )} and writes ${SCHEMA_VERSION}, but the file says ${data.schemaVersion}`
      )
    }
  }

  // Draft schemas throughout: a file is judged on whether it can be *read*, not
  // on whether the dossier in it is finished. Completeness is the validation
  // engine's job, and it says so in the UI instead of discarding the work.
  const read = <T>(key: string, schema: z.ZodType<T>): T | undefined => {
    if (!(key in data) || data[key] === null) return undefined
    const parsed = parseSalvaging(schema, data[key])
    omitted += parsed.omitted
    errors.push(
      ...parsed.errors.map((e) => ({ ...e, path: `${key}.${e.path}` }))
    )
    return parsed.data
  }

  const applicant = read('applicant', ApplicantDraftSchema)
  if (applicant) result.applicant = applicant

  const application = read('application', ApplicationDraftSchema)
  if (application) result.application = application

  // Try to parse documents
  if ('documents' in data && Array.isArray(data.documents)) {
    const documents: Document[] = []
    data.documents.forEach((doc, index) => {
      const docResult = DocumentDraftSchema.safeParse(doc)
      if (docResult.success) {
        documents.push(docResult.data)
      } else {
        omitted += 1
        errors.push(
          ...zodErrorsToImportErrors(docResult.error).map((e) => ({
            ...e,
            path: `documents[${index}].${e.path}`,
          }))
        )
      }
    })
    result.documents = documents
  } else if ('documents' in data) {
    // A `documents` key that is not a list used to vanish without a trace:
    // no parse attempt, no error, no count. The whole collection was dropped
    // and the import still reported success.
    omitted += 1
    errors.push({
      path: 'documents',
      message: 'Expected an array of documents',
    })
  }

  // Try to parse sponsors
  if ('sponsors' in data && Array.isArray(data.sponsors)) {
    const sponsors: Sponsor[] = []
    data.sponsors.forEach((sponsor, index) => {
      const sponsorResult = SponsorDraftSchema.safeParse(sponsor)
      if (sponsorResult.success) {
        sponsors.push(sponsorResult.data)
      } else {
        omitted += 1
        errors.push(
          ...zodErrorsToImportErrors(sponsorResult.error).map((e) => ({
            ...e,
            path: `sponsors[${index}].${e.path}`,
          }))
        )
      }
    })
    result.sponsors = sponsors
  } else if ('sponsors' in data) {
    omitted += 1
    errors.push({ path: 'sponsors', message: 'Expected an array of sponsors' })
  }

  // Determine if import was successful (at least partial data was imported)
  const hasData =
    result.applicant !== undefined ||
    result.application !== undefined ||
    (result.documents?.length ?? 0) > 0 ||
    (result.sponsors?.length ?? 0) > 0

  // `success` deliberately means "something survived", not "everything did":
  // rescuing four of five documents from a file the user can no longer edit is
  // the right outcome. What was wrong was reporting only the first half of that
  // sentence — hence `omitted`, which every caller must now say out loud.
  return {
    success: hasData,
    data: hasData ? result : undefined,
    errors: errors.length > 0 ? errors : undefined,
    warnings: warnings.length > 0 ? warnings : undefined,
    omitted: omitted > 0 ? omitted : undefined,
    omittedAreas: omitted > 0 ? omittedAreas(errors) : undefined,
  }
}

/**
 * Import only applicant data
 */
export function importApplicant(jsonString: string): ImportResult<Applicant> {
  const parseResult = parseJson(jsonString)
  if (!parseResult.success) {
    return parseResult as ImportResult<Applicant>
  }

  const data = parseResult.data as Record<string, unknown>
  const applicantData = 'applicant' in data ? data.applicant : data

  const result = ApplicantSchema.safeParse(applicantData)

  if (!result.success) {
    return {
      success: false,
      errors: zodErrorsToImportErrors(result.error),
    }
  }

  return { success: true, data: result.data }
}

/**
 * Import only documents
 */
export function importDocuments(jsonString: string): ImportResult<Document[]> {
  const parseResult = parseJson(jsonString)
  if (!parseResult.success) {
    return parseResult as ImportResult<Document[]>
  }

  const data = parseResult.data as Record<string, unknown>
  const documentsData =
    'documents' in data && Array.isArray(data.documents)
      ? data.documents
      : Array.isArray(parseResult.data)
        ? parseResult.data
        : []

  const DocumentArraySchema = z.array(DocumentSchema)
  const result = DocumentArraySchema.safeParse(documentsData)

  if (!result.success) {
    return {
      success: false,
      errors: zodErrorsToImportErrors(result.error),
    }
  }

  return { success: true, data: result.data }
}

/**
 * Read a file and return its contents as a string
 */
export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to read file as text'))
      }
    }
    reader.onerror = () => {
      reject(new Error('Failed to read file'))
    }
    reader.readAsText(file)
  })
}
