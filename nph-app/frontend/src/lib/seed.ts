import { phaseMatches, type AssessmentRecord, type Patient } from './types'

// Shape of the simulated-patients seed (frontend/public/simulated-patients.json),
// which follows the same structure as exportAll().
export interface SeedData {
  patients?: Patient[]
  records?: AssessmentRecord[]
  exportedAt?: string
}

export interface SeedPlan {
  addPatients: Patient[]
  addRecords: AssessmentRecord[]
  skippedPatients: number
  skippedRecords: number
}

// A patient counts as simulated when it carries the flag or the SIM- code prefix.
export function isSimulated(p: Patient): boolean {
  return p.simulated === true || /^SIM-/.test(p.code)
}

// Decide what the seed import writes, never overwriting: existing patients (by code)
// and existing records (by patient + kind + phase, legacy names included, + createdAt)
// are kept, so the import is idempotent and safe to re-run.
export function planSeed(
  existing: { patients: Patient[]; records: AssessmentRecord[] },
  seed: SeedData,
): SeedPlan {
  const havePatient = new Set(existing.patients.map((p) => p.code))
  const sameRecord = (a: AssessmentRecord, b: AssessmentRecord) =>
    a.patientCode === b.patientCode &&
    a.kind === b.kind &&
    a.createdAt === b.createdAt &&
    (a.phase === b.phase || phaseMatches(a.phase, b.phase))
  const addPatients: Patient[] = []
  const addRecords: AssessmentRecord[] = []
  let skippedPatients = 0
  let skippedRecords = 0
  for (const pt of seed.patients ?? []) {
    if (havePatient.has(pt.code)) {
      skippedPatients++
      continue
    }
    addPatients.push(pt)
  }
  for (const rec of seed.records ?? []) {
    if (existing.records.some((r) => sameRecord(r, rec))) {
      skippedRecords++
      continue
    }
    const { id: _id, ...rest } = rec
    addRecords.push(rest as AssessmentRecord)
  }
  return { addPatients, addRecords, skippedPatients, skippedRecords }
}
