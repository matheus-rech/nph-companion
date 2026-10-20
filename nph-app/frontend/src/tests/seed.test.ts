import { describe, expect, it } from 'vitest'
import { isSimulated, planSeed, type SeedData } from '../lib/seed'
import type { AssessmentRecord, Patient } from '../lib/types'

const mkPatient = (code: string, extra: Partial<Patient> = {}): Patient => ({ code, createdAt: 1, ...extra })
const mkRec = (patientCode: string, kind: AssessmentRecord['kind'], phase: string, createdAt = 100): AssessmentRecord =>
  ({ patientCode, kind, phase: phase as AssessmentRecord['phase'], createdAt, payload: {} })

const seed: SeedData = {
  patients: [mkPatient('SIM-01'), mkPatient('SIM-02')],
  records: [mkRec('SIM-01', 'icp', 'pre_tap_test', 200), mkRec('SIM-02', 'gait', 'pre_tap_test', 200)],
}

describe('isSimulated', () => {
  it('flags via the simulated field', () => {
    expect(isSimulated(mkPatient('X-9', { simulated: true }))).toBe(true)
  })
  it('flags via the SIM- code prefix', () => {
    expect(isSimulated(mkPatient('SIM-01'))).toBe(true)
  })
  it('is false for regular patients', () => {
    expect(isSimulated(mkPatient('1234'))).toBe(false)
  })
})

describe('planSeed', () => {
  it('adds everything on a fresh database', () => {
    const plan = planSeed({ patients: [], records: [] }, seed)
    expect(plan.addPatients).toHaveLength(2)
    expect(plan.addRecords).toHaveLength(2)
    expect(plan.skippedPatients).toBe(0)
    expect(plan.skippedRecords).toBe(0)
  })

  it('is idempotent: re-loading the seed adds nothing', () => {
    const first = planSeed({ patients: [], records: [] }, seed)
    const second = planSeed({ patients: first.addPatients, records: first.addRecords }, seed)
    expect(second.addPatients).toHaveLength(0)
    expect(second.addRecords).toHaveLength(0)
    expect(second.skippedPatients).toBe(2)
    expect(second.skippedRecords).toBe(2)
  })

  it('skips records stored under a legacy phase name (baseline = pre_tap_test)', () => {
    const existing = {
      patients: [mkPatient('SIM-01')],
      records: [mkRec('SIM-01', 'icp', 'baseline', 200)],
    }
    const plan = planSeed(existing, seed)
    expect(plan.addPatients.map((p) => p.code)).toEqual(['SIM-02'])
    expect(plan.addRecords.map((r) => r.patientCode)).toEqual(['SIM-02'])
  })

  it('adds a record with a different createdAt for the same patient/kind/phase', () => {
    const existing = {
      patients: [mkPatient('SIM-01'), mkPatient('SIM-02')],
      records: [mkRec('SIM-01', 'icp', 'pre_tap_test', 999)],
    }
    const plan = planSeed(existing, seed)
    // SIM-01 icp@200 is new (createdAt differs) and SIM-02 gait has no existing record
    expect(plan.addRecords).toHaveLength(2)
    expect(plan.addRecords.some((r) => r.patientCode === 'SIM-01' && r.kind === 'icp' && r.createdAt === 200)).toBe(true)
  })
})
