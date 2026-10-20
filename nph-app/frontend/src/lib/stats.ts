import { daysFromStart, journey, type Journey, type JourneyFirsts } from './journey'
import type { AssessmentRecord, RecordKind } from './types'

// Oldest record of each step for one patient (input is already patient-scoped).
export function firstsFromRecords(records: AssessmentRecord[]): JourneyFirsts {
  const oldest = (kind: RecordKind): number | undefined => {
    let best: number | undefined
    for (const r of records) {
      if (r.kind === kind && (best === undefined || r.createdAt < best)) best = r.createdAt
    }
    return best
  }
  return {
    screeningIcp: oldest('icp'),
    gait: oldest('gait'),
    cognition: oldest('cognition'),
    urinary: oldest('urinary'),
    imaging: oldest('imaging'),
    tapTest: oldest('taptest'),
  }
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export function mean(xs: number[]): number | null {
  if (!xs.length) return null
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

export interface PatientJourney { code: string; journey: Journey; simulated?: boolean }

export interface MilestoneStat {
  key: string
  label: string
  reached: number
  medianDays: number | null
  meanDays: number | null
  minDays: number | null
  maxDays: number | null
}

export interface PatientTotal { code: string; days: number; simulated?: boolean }

export interface ClinicStats {
  nPatients: number
  started: number
  completed: number
  milestones: MilestoneStat[]
  totals: { values: PatientTotal[]; median: number | null; mean: number | null; min: number | null; max: number | null }
}

// Aggregates the per-patient journeys into pathway funnel + total-journey metrics.
export function clinicStats(list: PatientJourney[]): ClinicStats {
  const nPatients = list.length
  let started = 0
  let completed = 0
  const reached = new Map<string, number>()
  const daysByKey = new Map<string, number[]>()
  for (const { journey: j } of list) {
    if (j.start != null) started++
    if (j.totalDays != null) completed++
    for (const row of j.rows) {
      if (row.at == null) continue
      reached.set(row.key, (reached.get(row.key) ?? 0) + 1)
      const days = row.key === 'screening' ? 0 : daysFromStart(row.at, j.start)
      if (days == null) continue
      const arr = daysByKey.get(row.key) ?? []
      arr.push(days)
      daysByKey.set(row.key, arr)
    }
  }
  // Milestone rows in pathway order — every journey has the same template.
  const template = list.length ? list[0].journey.rows : []
  const milestones: MilestoneStat[] = template.map((row) => {
    const days = daysByKey.get(row.key) ?? []
    return {
      key: row.key,
      label: row.label,
      reached: reached.get(row.key) ?? 0,
      medianDays: median(days),
      meanDays: mean(days),
      minDays: days.length ? Math.min(...days) : null,
      maxDays: days.length ? Math.max(...days) : null,
    }
  })
  const values: PatientTotal[] = list
    .filter((x) => x.journey.totalDays != null)
    .map((x) => ({ code: x.code, days: x.journey.totalDays as number, simulated: x.simulated }))
    .sort((a, b) => a.days - b.days)
  const all = values.map((v) => v.days)
  return {
    nPatients,
    started,
    completed,
    milestones,
    totals: {
      values,
      median: median(all),
      mean: mean(all),
      min: all.length ? Math.min(...all) : null,
      max: all.length ? Math.max(...all) : null,
    },
  }
}

export function fmtDays(x: number | null): string {
  if (x == null) return '–'
  return Number.isInteger(x) ? String(x) : x.toFixed(1)
}
