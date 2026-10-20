import { describe, expect, it } from 'vitest'
import { journey } from '../lib/journey'
import { clinicStats, firstsFromRecords, fmtDays, mean, median } from '../lib/stats'
import type { AssessmentRecord, RecordKind } from '../lib/types'

const D = 86400000
const T0 = 1789894800000

function rec(kind: RecordKind, createdAt: number): AssessmentRecord {
  return { patientCode: 'P', kind, phase: 'pre_tap_test', createdAt, payload: {} }
}

describe('firstsFromRecords', () => {
  it('picks the oldest record of each kind', () => {
    const f = firstsFromRecords([rec('icp', T0 + 2 * D), rec('icp', T0), rec('gait', T0 + D), rec('urinary', T0 + 3 * D)])
    expect(f.screeningIcp).toBe(T0)
    expect(f.gait).toBe(T0 + D)
    expect(f.urinary).toBe(T0 + 3 * D)
    expect(f.cognition).toBeUndefined()
    expect(f.imaging).toBeUndefined()
    expect(f.tapTest).toBeUndefined()
  })

  it('empty records → all undefined', () => {
    const f = firstsFromRecords([])
    expect(f.screeningIcp).toBeUndefined()
    expect(f.gait).toBeUndefined()
    expect(f.tapTest).toBeUndefined()
  })
})

describe('median / mean', () => {
  it('empty → null', () => {
    expect(median([])).toBeNull()
    expect(mean([])).toBeNull()
  })
  it('odd and even counts', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([7])).toBe(7)
    expect(mean([2, 4])).toBe(3)
  })
})

describe('clinicStats', () => {
  it('aggregates the funnel and totals across patients', () => {
    // A: full journey, final at +25d. B: screening + gait at +2d, no final. C: no data.
    const jA = journey({ screeningIcp: T0, gait: T0, cognition: T0, urinary: T0, imaging: T0 }, T0 + 25 * D)
    const jB = journey({ screeningIcp: T0, gait: T0 + 2 * D }, null)
    const jC = journey({}, null)
    const s = clinicStats([
      { code: 'A', journey: jA },
      { code: 'B', journey: jB, simulated: true },
      { code: 'C', journey: jC },
    ])
    expect(s.nPatients).toBe(3)
    expect(s.started).toBe(2)
    expect(s.completed).toBe(1)

    const screen = s.milestones.find((m) => m.key === 'screening')!
    expect(screen.reached).toBe(2)
    expect(screen.medianDays).toBe(0)

    const gait = s.milestones.find((m) => m.key === 'gait')!
    expect(gait.reached).toBe(2)
    expect(gait.medianDays).toBe(1) // A:+0, B:+2 → median 1
    expect(gait.meanDays).toBe(1)

    const imaging = s.milestones.find((m) => m.key === 'imaging')!
    expect(imaging.reached).toBe(1)
    expect(imaging.medianDays).toBe(0)

    const tap = s.milestones.find((m) => m.key === 'taptest')!
    expect(tap.reached).toBe(0)
    expect(tap.medianDays).toBeNull()

    const final = s.milestones.find((m) => m.key === 'final')!
    expect(final.reached).toBe(1)
    expect(final.medianDays).toBe(25)

    expect(s.totals.values).toEqual([{ code: 'A', days: 25, simulated: undefined }])
    expect(s.totals.median).toBe(25)
    expect(s.totals.min).toBe(25)
    expect(s.totals.max).toBe(25)
  })

  it('empty clinic → zeros and nulls', () => {
    const s = clinicStats([])
    expect(s.nPatients).toBe(0)
    expect(s.started).toBe(0)
    expect(s.completed).toBe(0)
    expect(s.milestones).toEqual([])
    expect(s.totals.median).toBeNull()
    expect(s.totals.values).toEqual([])
  })

  it('milestone reached without a screening start counts reached but has no days', () => {
    const jX = journey({ gait: T0 + D }, null) // gait but no icp → no journey start
    const s = clinicStats([{ code: 'X', journey: jX }])
    const gait = s.milestones.find((m) => m.key === 'gait')!
    expect(gait.reached).toBe(1)
    expect(gait.medianDays).toBeNull()
    expect(s.started).toBe(0)
  })

  it('multiple completed journeys sort by days', () => {
    const j1 = journey({ screeningIcp: T0 }, T0 + 40 * D)
    const j2 = journey({ screeningIcp: T0 + D }, T0 + D + 10 * D)
    const s = clinicStats([
      { code: 'Z', journey: j1 },
      { code: 'Y', journey: j2, simulated: true },
    ])
    expect(s.totals.values).toEqual([
      { code: 'Y', days: 10, simulated: true },
      { code: 'Z', days: 40, simulated: undefined },
    ])
    expect(s.totals.median).toBe(25)
    expect(s.totals.min).toBe(10)
    expect(s.totals.max).toBe(40)
  })
})

describe('fmtDays', () => {
  it('formats null, integers and halves', () => {
    expect(fmtDays(null)).toBe('–')
    expect(fmtDays(25)).toBe('25')
    expect(fmtDays(2.5)).toBe('2.5')
  })
})
