import { describe, expect, it } from 'vitest'
import { daysFromStart, journey } from '../lib/journey'

const D = 86400000
const T0 = 1789894800000 // screening day
const NOW = T0 + 40 * D

describe('journey', () => {
  it('lists the milestones in pathway order', () => {
    const j = journey({}, null, NOW)
    expect(j.rows.map((r) => r.key)).toEqual(['screening', 'gait', 'urinary', 'cognition', 'imaging', 'taptest', 'final'])
    expect(j.rows.every((r) => !r.done)).toBe(true)
    expect(j.start).toBeNull()
    expect(j.totalDays).toBeNull()
    expect(j.openDays).toBeNull()
  })

  it('computes days from screening and marks done rows', () => {
    const j = journey(
      { screeningIcp: T0, gait: T0 + 2 * D, cognition: T0 + 2 * D, urinary: T0 + 3 * D, imaging: T0 + 10 * D },
      null,
      NOW,
    )
    const byKey = Object.fromEntries(j.rows.map((r) => [r.key, r]))
    expect(byKey.screening.done).toBe(true)
    expect(byKey.imaging.done).toBe(true)
    expect(byKey.taptest.done).toBe(false)
    expect(byKey.final.done).toBe(false)
    expect(daysFromStart(byKey.gait.at, j.start)).toBe(2)
    expect(daysFromStart(byKey.urinary.at, j.start)).toBe(3)
    expect(daysFromStart(byKey.imaging.at, j.start)).toBe(10)
    expect(j.openDays).toBe(40)
  })

  it('computes totalDays from screening to the final consultation', () => {
    const j = journey(
      { screeningIcp: T0, imaging: T0 + 10 * D },
      T0 + 21 * D,
      NOW,
    )
    expect(j.totalDays).toBe(21)
  })

  it('keeps totalDays null when the final consultation is missing or predates screening', () => {
    expect(journey({ screeningIcp: T0 }, null, NOW).totalDays).toBeNull()
    expect(journey({ screeningIcp: T0 }, T0 - D, NOW).totalDays).toBeNull()
    expect(journey({}, T0 + D, NOW).totalDays).toBeNull()
  })

  it('never reports negative open days', () => {
    const j = journey({ screeningIcp: T0 }, null, T0 - 5 * D)
    expect(j.openDays).toBe(0)
  })
})
