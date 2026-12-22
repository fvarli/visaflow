import { describe, it, expect } from 'vitest'
import { importPartial } from '@/features/import-export/services/import.service'
import { exportDossier } from '@/features/import-export/services/export.service'
import { migrateRecord } from '@/features/workspace/migrations'
import type { DossierPayload } from '@/features/workspace/saved-dossier'
import { hasMeaningfulContent } from '@/features/workspace/workspace-model'
import { buildTimeline } from '@/features/dashboard/dashboard-model'
import { buildTimelineModel } from '@/features/timeline/timeline-model'
import { accommodationCoversTrip } from '@/domain/rules/accommodation.rules'
import { LEGACY_BROKEN, UNFINISHED } from '@/tests/fixtures/unfinished-dossiers'

const exportOf = (p: DossierPayload) =>
  exportDossier(p.applicant, p.application, p.documents, p.sponsors)

/** The file's content, minus the one field that is supposed to differ. */
const contentOf = (json: string) => {
  const content = JSON.parse(json) as Record<string, unknown>
  delete content.exportedAt
  return content
}

const reimport = (json: string): DossierPayload => {
  const { data } = importPartial(json)
  return {
    applicant: data?.applicant ?? null,
    application: data?.application ?? null,
    documents: data?.documents ?? [],
    sponsors: data?.sponsors ?? [],
  }
}

const stored = (payload: unknown, storageVersion = 2) => ({
  id: 'record-1',
  storageVersion,
  revision: 1,
  title: null,
  payload,
})

describe("a user's own unfinished backup", () => {
  it.each(Object.entries(UNFINISHED))(
    'survives export, import, storage and re-export: %s',
    (_, payload) => {
      const first = exportOf(payload)
      const result = importPartial(first)
      expect(result.errors).toBeUndefined()
      expect(result.omitted).toBeUndefined()

      const saved = migrateRecord(stored(reimport(first)))
      if (!saved.ok) throw new Error(saved.reason)
      expect(contentOf(exportOf(saved.record.payload))).toEqual(
        contentOf(first)
      )
    }
  )

  it('recovers a backup written by a build that saved broken sections', () => {
    const result = importPartial(exportOf(LEGACY_BROKEN))
    expect(result.omitted).toBeUndefined()
    expect(result.data?.application?.trip).toMatchObject({
      entryDate: '2027-05-01',
      route: [],
      accommodationReservations: [],
    })
    expect(result.data?.application?.employment?.employerName).toBe(
      'Test Employer'
    )
  })

  it('reads the null JSON makes of a NaN as unanswered', () => {
    const file = JSON.parse(
      exportOf(UNFINISHED['a bank name before a funding source']!)
    ) as { application: { financing: Record<string, unknown> } }
    file.application.financing.accountBalance = null
    const result = importPartial(JSON.stringify(file))
    expect(result.omitted).toBeUndefined()
    expect(result.data?.application?.financing?.accountBalance).toBeUndefined()
  })
})

describe('leaving out only what cannot be read', () => {
  const file = () =>
    JSON.parse(
      exportOf(UNFINISHED['a trip with a stop but no countries']!)
    ) as {
      application: Record<string, unknown> & { trip: { route: unknown[] } }
    }

  it('drops malformed list entries, keeps their neighbours, counts each', () => {
    const broken = file()
    const good = broken.application.trip.route[0]
    broken.application.trip.route = [{ city: 1 }, good, 'nonsense']
    const result = importPartial(JSON.stringify(broken))
    expect(result.data?.application?.trip?.route).toEqual([good])
    expect(result.data?.application?.destinationCountry).toBe('DE')
    expect(result.omitted).toBe(2)
    expect(result.errors?.[0]?.path).toBe('application.trip.route.0.city')
  })

  it('drops an unknown answer without the section around it', () => {
    const broken = file()
    broken.application.employment = {
      employmentStatus: 'astronaut',
      employerName: 'Test Employer',
    }
    const { data, omitted } = importPartial(JSON.stringify(broken))
    expect(data?.application?.employment?.employmentStatus).toBeUndefined()
    expect(data?.application?.employment?.employerName).toBe('Test Employer')
    expect(omitted).toBe(1)
  })

  it('loses one unreadable date, not the trip or the passport around it', () => {
    const broken = file() as ReturnType<typeof file> & { applicant: unknown }
    Object.assign(broken.application.trip, { entryDate: 'soon' })
    broken.application.trip.route.push('nonsense')
    broken.applicant = {
      id: 'a1',
      lastName: 'Applicant',
      passport: { number: 'U00000000', expiryDate: '31.12.2034' },
    }
    const result = importPartial(JSON.stringify(broken))
    expect(result.data?.application?.trip?.entryDate).toBe('')
    expect(result.data?.application?.trip?.route).toHaveLength(1)
    expect(result.data?.applicant).toMatchObject({
      lastName: 'Applicant',
      passport: { number: 'U00000000', expiryDate: '' },
    })
    expect(result.omitted).toBe(3)
  })

  it('never lets a default stand in for a value it could not read', () => {
    const broken = file()
    broken.application.financing = { accountBalance: 1000, currency: 'dollars' }
    const result = importPartial(JSON.stringify(broken))
    expect(result.data?.application?.financing).toBeUndefined()
    expect(result.omitted).toBe(1)
  })

  it.each(['null', '5', '"x"'])(
    'refuses %s, which is JSON but no file',
    (j) => {
      expect(importPartial(j)).toMatchObject({ success: false })
    }
  )
})

describe('a stored record this build cannot show', () => {
  const damaged = (change: (payload: DossierPayload) => void) => {
    const payload = structuredClone(
      UNFINISHED['a trip with a stop but no countries']!
    )
    change(payload)
    return migrateRecord(stored(payload)).ok
  }
  const set = (path: string, value: unknown) =>
    damaged((payload) => {
      const keys = path.split('.')
      let parent = payload as unknown as Record<string, unknown>
      for (const key of keys.slice(0, -1)) {
        parent = parent[key] as Record<string, unknown>
      }
      parent[keys[keys.length - 1]!] = value
    })

  it.each([
    ['documents', {}],
    ['documents', [null]],
    ['documents', [{ id: 'd1', status: 'ready' }]],
    ['sponsors', {}],
    ['application.trip', 'x'],
    ['application.trip.route', {}],
    ['application.trip.entryDate', 5],
    ['application.appointment', { date: 5 }],
  ])('is set aside: %s = %j', (path, value) => {
    expect(set(path, value)).toBe(false)
  })

  it.each([
    ['documents', undefined],
    ['application.trip', null],
    ['application.visaType', 'from-a-newer-build'],
    ['application.employment', { employmentStatus: 'astronaut' }],
    ['application.financing', { accountBalance: NaN }],
    ['application.trip.entryDate', '20-1-1'],
  ])('is not locked away over %s = %j', (path, value) => {
    expect(set(path, value)).toBe(true)
  })
})

describe('a stored dossier the old reducer damaged', () => {
  it.each([1, 2])('is repaired, not dropped (storage v%i)', (version) => {
    const payload = structuredClone(LEGACY_BROKEN) as DossierPayload & {
      application: { somethingFromTheFuture?: boolean }
    }
    payload.application.somethingFromTheFuture = true
    const result = migrateRecord(stored(payload, version))
    if (!result.ok) throw new Error(result.reason)
    expect(result.record.payload.application).toMatchObject({
      somethingFromTheFuture: true,
      trip: { entryDate: '2027-05-01', route: [], transportReservations: [] },
      employment: { employerName: 'Test Employer', currency: 'EUR' },
      financing: { bankName: 'Test Bank', currency: 'EUR' },
    })
  })

  it('returns an intact payload unchanged', () => {
    for (const payload of Object.values(UNFINISHED)) {
      const result = migrateRecord(stored(payload))
      expect(result.ok && result.record.payload).toEqual(payload)
    }
  })
})

describe('dates that are not usable yet', () => {
  it('does not enumerate two thousand years of nights while a year is typed', () => {
    const { applicant, application } =
      UNFINISHED['a trip with a stop but no countries']!
    const stay = {
      type: 'hotel' as const,
      name: 'Test Hotel',
      city: 'Berlin',
      checkInDate: '2027-05-01',
      checkOutDate: '2027-05-08',
      status: 'pending' as const,
    }
    const startedAt = performance.now()
    const findings = accommodationCoversTrip({
      dossier: {
        schemaVersion: '1.4.0',
        exportedAt: '2026-12-01T09:00:00.000Z',
        applicant: applicant!,
        application: {
          ...application!,
          trip: {
            ...application!.trip!,
            entryDate: '0002-05-01',
            accommodationReservations: [stay],
          },
        },
        documents: [],
        sponsors: [],
      },
    } as unknown as Parameters<typeof accommodationCoversTrip>[0])
    expect(findings).toEqual([])
    expect(performance.now() - startedAt).toBeLessThan(200)
  })

  it('puts dashboard milestones on the same day as the timeline', () => {
    const application = {
      ...UNFINISHED['a completely empty dossier']!.application!,
      appointment: { date: '2027-04-20' },
    }
    const now = new Date(2026, 11, 1)
    const onDashboard = buildTimeline(application, [], now)
      .filter((item) => item.type === 'milestone')
      .map((item) => item.date)
    const onTimeline = buildTimelineModel(
      { applicant: null, application, documents: [], sponsors: [] },
      now
    )
    const targets = new Set(onTimeline.tasks.map((task) => task.targetDate))
    expect(onDashboard.length).toBeGreaterThan(0)
    for (const date of onDashboard) expect(targets).toContain(date)
  })
})

it('counts a surname on its own as work worth keeping', () => {
  const empty = UNFINISHED['a completely empty dossier']!
  expect(hasMeaningfulContent(empty)).toBe(false)
  expect(
    hasMeaningfulContent({
      ...empty,
      applicant: { ...empty.applicant!, lastName: 'Applicant' },
    })
  ).toBe(true)
})
