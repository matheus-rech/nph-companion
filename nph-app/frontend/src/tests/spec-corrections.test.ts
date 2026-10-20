import { describe, expect, it } from 'vitest'
import { hasOutletObstruction, suggestInphgsUrinary, usesAnticholinergics } from '../pages/Urinary'
import { tugImprovementPct, tapTugVerdict } from '../lib/tug'
import { availableCognitionTests } from '../lib/scoring'
import { PHASES, phaseLabel } from '../lib/types'
import { journey } from '../lib/journey'

describe('T1–T4: iNPHGS (Kubo 2008) urinary grade from incontinence frequency', () => {
  it('T1: urgency only (no incontinence) scores 1', () => {
    expect(suggestInphgsUrinary({ urgencyGrade: 3, incontinenceFrequency: 0 })).toBe(1)
    expect(suggestInphgsUrinary({ urgencyGrade: 4, incontinenceFrequency: null, daytimeVoidingPerDay: 10, nocturiaPerNight: 3 })).toBe(1)
  })
  it('T2: incontinence 1 to 3 or more times a week, less than once a day, scores 2', () => {
    expect(suggestInphgsUrinary({ incontinenceFrequency: 1, incontinenceType: 'urge' })).toBe(2)
    expect(suggestInphgsUrinary({ incontinenceFrequency: 1, urgencyGrade: 4 })).toBe(2) // frequency dominates urgency
  })
  it('T3: daily urge incontinence scores 3', () => {
    expect(suggestInphgsUrinary({ incontinenceFrequency: 2, incontinenceType: 'urge', urgencyGrade: 4 })).toBe(3)
  })
  it('T4: bladder control almost or completely lost scores 4', () => {
    expect(suggestInphgsUrinary({ incontinenceFrequency: 3, incontinenceType: 'overflow' })).toBe(4)
  })
})

describe('T5: voiding symptoms do not raise the urinary grade', () => {
  it('hesitancy + weak stream with no storage symptoms score 0 and flag outlet obstruction', () => {
    const v = { hesitancy: 1, weakStream: true, incompleteEmptying: false, retentionOverflow: false, incontinenceFrequency: 0, urgencyGrade: 0, daytimeVoidingPerDay: 4, nocturiaPerNight: 0 }
    expect(suggestInphgsUrinary(v)).toBe(0)
    expect(hasOutletObstruction(v)).toBe(true)
  })
})

describe('T6: anticholinergic use flag', () => {
  it('detects anticholinergic use and ignores other bladder meds', () => {
    expect(usesAnticholinergics({ medAnticholinergics: true })).toBe(true)
    expect(usesAnticholinergics({ medAnticholinergics: false, medDiuretics: true, medAlphaBlockers: true })).toBe(false)
    expect(usesAnticholinergics({})).toBe(false)
  })
})

describe('T7–T9: tap test TUG improvement and responder verdict', () => {
  it('T7: 20.0 to 17.5 s is a 12.5% improvement and a responder', () => {
    expect(tugImprovementPct(20, 17.5)).toBe(12.5)
    expect(tapTugVerdict(20, 17.5, null, null)).toEqual({ improvementPct: 12.5, responder: true, basedOn: 'initial' })
  })
  it('T8: 20.0 to 18.5 s is a 7.5% improvement and not a responder', () => {
    expect(tugImprovementPct(20, 18.5)).toBe(7.5)
    expect(tapTugVerdict(20, 18.5, null, null).responder).toBe(false)
  })
  it('T9: day 1 8% and day 3 14% — responder based on the larger (day 3) improvement', () => {
    expect(tugImprovementPct(20, 18.4)).toBe(8.0)
    expect(tugImprovementPct(20, 17.2)).toBe(14.0)
    expect(tapTugVerdict(20, null, 18.4, 17.2)).toEqual({ improvementPct: 14.0, responder: true, basedOn: 'day3' })
    // initial smaller than day 1: day 1 wins
    expect(tapTugVerdict(20, 18.8, 17.6, null).basedOn).toBe('day1')
    // worsening runs never count as responders
    expect(tapTugVerdict(20, 22, 21, null).responder).toBe(false)
  })
})

describe('T10: executive tests locked in the screening phase', () => {
  it('screening exposes only the clinician scales row, AD8 and Mini Cog', () => {
    const s = availableCognitionTests('screening')
    expect(s).not.toContain('stroop')
    expect(s).not.toContain('tmt')
    expect(s).not.toContain('oneBack')
    expect(s).not.toContain('fluency')
    expect(s).toContain('ad8')
    expect(s).toContain('miniCog')
    expect(s).toContain('scales')
  })
  it('pre and post tap test phases unlock the four executive tests', () => {
    for (const p of ['pre_tap_test', 'post_tap_test']) {
      const s = availableCognitionTests(p)
      for (const t of ['stroop', 'tmt', 'oneBack', 'fluency']) expect(s).toContain(t)
    }
  })
})

describe('T11: the saved phase always equals the header phase', () => {
  it('every phase has exactly one canonical label (no raw/legacy mismatch)', () => {
    expect(PHASES.length).toBeGreaterThanOrEqual(3)
    for (const p of PHASES) {
      expect(phaseLabel(p.value)).toBe(p.label)
      // the label never leaks the raw snake_case key
      expect(p.label).not.toMatch(/_/)
    }
  })
})

describe('A1: module order is gait, urinary, cognition', () => {
  it('journey workup rows appear as gait, then urinary, then cognition', () => {
    const j = journey({ screeningIcp: 1, gait: 2, urinary: 3, cognition: 4, imaging: 5, tapTest: 6 }, null, 100)
    const idx = (key: string) => j.rows.findIndex((r) => r.key === key)
    expect(idx('gait')).toBeLessThan(idx('urinary'))
    expect(idx('urinary')).toBeLessThan(idx('cognition'))
    expect(j.rows[idx('gait')]!.label.toLowerCase()).toContain('gait')
  })
})
