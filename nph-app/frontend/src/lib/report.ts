// Pure helpers for the Report page so the clinical selection logic is unit-testable.
import { phaseLabel, phaseMatches, type AssessmentRecord, type Phase } from './types'

/** Phases that count as "before the tap test", in order of preference. */
export const BASELINE_PHASES: Phase[] = ['pre_tap_test', 'screening']

export interface Baseline<T> { record: AssessmentRecord<T>; phase: Phase }

/**
 * First-visit / baseline record: the latest `pre_tap_test` record if one exists, otherwise the
 * latest `screening` record. The tap test is optional, so a screening-only pathway must still
 * populate the "first visit" items of the report. `arr` is expected newest-first (listRecords).
 */
export function baselineRecord<T>(arr: AssessmentRecord<T>[], filter?: (r: AssessmentRecord<T>) => boolean): Baseline<T> | null {
  for (const ph of BASELINE_PHASES) {
    const r = arr.find((x) => phaseMatches(x.phase, ph) && (filter ? filter(x) : true))
    if (r) return { record: r, phase: ph }
  }
  return null
}

/** Latest record tagged with `ph` (legacy phase names included). */
export function latestInPhase<T>(arr: AssessmentRecord<T>[], ph: Phase, filter?: (r: AssessmentRecord<T>) => boolean): AssessmentRecord<T> | undefined {
  return arr.find((x) => phaseMatches(x.phase, ph) && (filter ? filter(x) : true))
}

/** Human label for the phase a baseline was taken from, e.g. "first visit: Screening". */
export function baselineLabel<T>(b: Baseline<T> | null): string {
  return b ? phaseLabel(b.phase) : '–'
}

export type ImagingSource = 'manual' | 'ml'

export interface ImagingMetric {
  /** Value used for the criterion: the clinician's manual measurement when present, otherwise the ML value. */
  value: number | null
  source: ImagingSource | null
  manual: number | null
  ml: number | null
  /** True when both are available and they fall on different sides of the threshold. */
  discordant: boolean
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/**
 * Reconcile a manually measured imaging metric with the server/ML estimate.
 * The manual value stays primary (it is the clinician's measurement), but the ML value is never
 * hidden: it is returned alongside and flagged when it disagrees on the threshold decision.
 */
export function reconcileMetric(manual: unknown, ml: unknown, meets: (v: number) => boolean): ImagingMetric {
  const m = num(manual), s = num(ml)
  const value = m ?? s
  const source: ImagingSource | null = m !== null ? 'manual' : s !== null ? 'ml' : null
  const discordant = m !== null && s !== null && meets(m) !== meets(s)
  return { value, source, manual: m, ml: s, discordant }
}

export const EVANS_THRESHOLD = 0.3
export const CALLOSAL_ANGLE_THRESHOLD = 90

export function evansMetric(manual: unknown, ml: unknown): ImagingMetric {
  return reconcileMetric(manual, ml, (v) => v > EVANS_THRESHOLD)
}

export function callosalMetric(manual: unknown, ml: unknown): ImagingMetric {
  return reconcileMetric(manual, ml, (v) => v < CALLOSAL_ANGLE_THRESHOLD)
}

/** Short detail text for a criterion row: "manual 0.27 · ML 0.36" (or one of them). */
export function metricDetail(m: ImagingMetric, digits = 2, unit = ''): string {
  const parts: string[] = []
  if (m.manual !== null) parts.push(`manual ${m.manual.toFixed(digits)}${unit}`)
  if (m.ml !== null) parts.push(`ML ${m.ml.toFixed(digits)}${unit}`)
  return parts.join(' · ')
}
