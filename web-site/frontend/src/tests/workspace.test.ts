import { describe, expect, it } from 'vitest'
import { getVisitSummary, validatePatientEntry } from '../lib/workspace'
import type { AssessmentRecord } from '../lib/types'

const record = (kind: AssessmentRecord['kind'], phase: string, createdAt: number): AssessmentRecord =>
  ({ kind, phase: phase as AssessmentRecord['phase'], createdAt, patientCode: 'NPH-014', payload: {} })

describe('visit workspace', () => {
  it('counts only the active phase, folds legacy phases, and keeps the last timestamp', () => {
    const s = getVisitSummary([record('gait', 'baseline', 42), record('gait', 'pre_tap_test', 20), record('imaging', 'screening', 50)], 'pre_tap_test')
    expect(s.gait).toEqual({ count: 2, latestAt: 42 })
    expect(s.imaging).toEqual({ count: 0, latestAt: null })
    expect(s.taptest).toEqual({ count: 0, latestAt: null })
  })
  it('does not silently overwrite an existing case and requires a plausible year', () => {
    expect(validatePatientEntry('nph-014', '', ['NPH-014'], 2026)).toMatch(/already/)
    expect(validatePatientEntry('NPH-015', '2027', [], 2026)).toMatch(/year/)
    expect(validatePatientEntry('NPH-015', '1960x', [], 2026)).toMatch(/year/)
    expect(validatePatientEntry('NPH-015', '1960', [], 2026)).toBeNull()
    expect(validatePatientEntry('   ', '', [], 2026)).toMatch(/code/)
  })
})

it('accepts independently measured imaging values and refuses invalid numbers', async () => {
  const { parseImagingEntry } = await import('../lib/workspace')
  expect(parseImagingEntry({ evansIndex: '0,34', callosalAngleDeg: '', temporalHornMm: '7' }))
    .toEqual({ values: { evansIndex: 0.34, temporalHornMm: 7 } })
  expect(parseImagingEntry({ evansIndex: '', callosalAngleDeg: '181', temporalHornMm: '' })).toHaveProperty('error')
  expect(parseImagingEntry({ evansIndex: '', callosalAngleDeg: '', temporalHornMm: '' })).toHaveProperty('error')
})
