import { describe, it, expect } from 'vitest'
import { dossierReducer } from '@/app/providers/DossierProvider'
import { TripDraftSchema } from '@/domain/schemas/trip.schema'
import { EmploymentSchema, FinancingSchema, TripSchema } from '@/domain/schemas'
import { UNFINISHED } from '@/tests/fixtures/unfinished-dossiers'

type State = Parameters<typeof dossierReducer>[0]
type Action = Parameters<typeof dossierReducer>[1]

const START: State = {
  ...UNFINISHED['a completely empty dossier']!,
  generation: 0,
}
const run = (...actions: Action[]) => actions.reduce(dossierReducer, START)

describe('starting a section from its first field', () => {
  it('gives a trip its lists, not just the date that was typed', () => {
    const { trip } = run({
      type: 'UPDATE_TRIP',
      payload: { entryDate: '2027-05-01' },
    }).application!
    expect(trip).toMatchObject({
      entryDate: '2027-05-01',
      exitDate: '',
      route: [],
      transportReservations: [],
      accommodationReservations: [],
      budgetCurrency: 'EUR',
    })
    expect(TripDraftSchema.safeParse(trip).success).toBe(true)
  })

  it('never shares a default list between two trips', () => {
    const first = run({ type: 'UPDATE_TRIP', payload: {} }).application!.trip!
    const second = run({ type: 'UPDATE_TRIP', payload: {} }).application!.trip!
    expect(first.route).not.toBe(second.route)
  })

  it('leaves an unanswered status and source absent instead of guessing', () => {
    const { employment, financing, appointment } = run(
      { type: 'UPDATE_EMPLOYMENT', payload: { employerName: 'Test Employer' } },
      { type: 'UPDATE_FINANCING', payload: { bankName: 'Test Bank' } },
      { type: 'UPDATE_APPOINTMENT', payload: { location: 'Istanbul' } }
    ).application!
    expect(employment).toEqual({
      employerName: 'Test Employer',
      currency: 'EUR',
    })
    expect(financing).toEqual({ bankName: 'Test Bank', currency: 'EUR' })
    expect(appointment).toEqual({ date: '', location: 'Istanbul' })
  })

  it('keeps what is recorded across later partial updates', () => {
    const stop = {
      city: 'Berlin',
      country: 'DE',
      arrivalDate: '2027-05-01',
      departureDate: '2027-05-08',
      nights: 7,
    }
    const { trip } = run(
      { type: 'UPDATE_TRIP', payload: { entryDate: '2027-05-01' } },
      { type: 'UPDATE_TRIP', payload: { route: [stop], entryCity: 'Berlin' } },
      { type: 'UPDATE_TRIP', payload: { exitDate: '2027-05-08' } },
      { type: 'UPDATE_TRIP', payload: { entryCity: undefined } }
    ).application!
    expect(trip).toMatchObject({
      entryDate: '2027-05-01',
      exitDate: '2027-05-08',
      route: [stop],
    })
    expect(trip!.entryCity).toBeUndefined()
  })
})

describe('the strict schemas still mean "finished"', () => {
  it('refuses the unfinished sections the drafts accept', () => {
    expect(TripSchema.safeParse({ entryDate: '2027-05-01' }).success).toBe(
      false
    )
    expect(EmploymentSchema.safeParse({}).success).toBe(false)
    expect(FinancingSchema.safeParse({}).success).toBe(false)
  })
})
