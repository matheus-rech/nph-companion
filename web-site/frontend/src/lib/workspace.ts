import { phaseMatches, type AssessmentRecord, type Phase, type RecordKind } from './types'

export const VISIT_AREAS = [
  { kind: 'icp', tab: 'b4c', label: 'brain4care' },
  { kind: 'gait', tab: 'gait', label: 'Gait · Timed Up and Go' },
  { kind: 'imaging', tab: 'imaging', label: 'Imaging' },
  { kind: 'urinary', tab: 'urinary', label: 'Urinary symptoms' },
  { kind: 'cognition', tab: 'cognition', label: 'Cognition' },
  { kind: 'taptest', tab: 'taptest', label: 'Tap test' },
] as const

export function getVisitSummary(records: AssessmentRecord[], phase: Phase) {
  const rows = Object.fromEntries(VISIT_AREAS.map(({ kind }) => [kind, { count: 0, latestAt: null }])) as Record<RecordKind, { count: number; latestAt: number | null }>
  for (const record of records) {
    const row = rows[record.kind]
    if (!row || !phaseMatches(record.phase, phase)) continue
    row.count++
    row.latestAt = Math.max(row.latestAt ?? record.createdAt, record.createdAt)
  }
  return rows
}

export function validatePatientEntry(code: string, year: string, existingCodes: string[], currentYear = new Date().getFullYear()): string | null {
  const normalized = code.trim().toUpperCase()
  if (!normalized) return 'Enter a case code.'
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/i.test(normalized)) return 'Use up to 40 letters, numbers, hyphens, or underscores for the case code.'
  if (existingCodes.some(c => c.trim().toUpperCase() === normalized)) return 'This case code already exists. Select it above.'
  const s = year.trim()
  if (s && (!/^\d{4}$/.test(s) || Number(s) < 1900 || Number(s) > currentYear)) return 'Enter a four-digit birth year between 1900 and the current year.'
  return null
}

const IMAGING_FIELDS = {
  evansIndex: { label: 'Evans index', max: 1 },
  callosalAngleDeg: { label: 'Callosal angle', max: 180 },
  temporalHornMm: { label: 'Temporal horn width', max: Infinity },
}
type ImagingField = keyof typeof IMAGING_FIELDS

export function parseImagingEntry(fields: Record<ImagingField, string>): { values: Partial<Record<ImagingField, number>> } | { error: string } {
  const values: Partial<Record<ImagingField, number>> = {}
  for (const key of Object.keys(IMAGING_FIELDS) as ImagingField[]) {
    const raw = fields[key].trim().replace(',', '.')
    if (!raw) continue
    const n = Number(raw), { label, max } = IMAGING_FIELDS[key]
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(n) || n <= 0 || n > max) return { error: `Check the ${label.toLowerCase()} value.` }
    values[key] = n
  }
  return Object.keys(values).length ? { values } : { error: 'Enter at least one measurement.' }
}
