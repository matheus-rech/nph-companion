// The visit moment, in the natural order of the patient journey.
// The tap test is NOT mandatory: patients who never have one simply
// never use the pre_tap_test / post_tap_test phases.
export type Phase = 'screening' | 'pre_tap_test' | 'post_tap_test' | 'pre_op' | 'post_op' | 'follow_up'

export const PHASES: { value: Phase; label: string }[] = [
  { value: 'screening', label: 'Screening' },
  { value: 'pre_tap_test', label: 'Pre tap test' },
  { value: 'post_tap_test', label: 'Post tap test' },
  { value: 'pre_op', label: 'Pre op' },
  { value: 'post_op', label: 'Post op' },
  { value: 'follow_up', label: 'Follow up' },
]

// Phases from earlier app versions that still exist in stored records and exports
export const LEGACY_PHASE: Record<string, Phase> = { baseline: 'pre_tap_test', post_shunt: 'post_op' }

export function phaseLabel(p: string): string {
  const cur = PHASES.find((x) => x.value === p)
  if (cur) return cur.label
  const legacy = LEGACY_PHASE[p]
  return legacy ? PHASES.find((x) => x.value === legacy)?.label ?? p.replace(/_/g, ' ') : p.replace(/_/g, ' ')
}

// True when a stored (possibly legacy) phase value corresponds to the given current phase
export function phaseMatches(stored: string, target: Phase): boolean {
  return stored === target || LEGACY_PHASE[stored] === target
}

// Map any stored phase value (including legacy ones) to the current Phase union
export function normalizePhase(p: unknown): Phase {
  const s = typeof p === 'string' ? p : ''
  if (PHASES.some((x) => x.value === s)) return s as Phase
  return LEGACY_PHASE[s] ?? 'screening'
}

export interface Patient {
  code: string
  sex?: string
  birthYear?: number
  notes?: string
  /** True for fixture patients (SIM-*) used to test the triage flow */
  simulated?: boolean
  createdAt: number
}

export type RecordKind = 'gait' | 'urinary' | 'cognition' | 'imaging' | 'icp' | 'taptest'

export interface AssessmentRecord<T = unknown> {
  id?: number
  patientCode: string
  kind: RecordKind
  phase: Phase
  createdAt: number
  payload: T
  synced?: boolean
}

export interface ImuSample { t: number; ax: number; ay: number; az: number; gx: number; gy: number; gz: number }
