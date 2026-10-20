// Journey timeline: how long each step of the iNPH pathway took for one patient.
// Milestone dates come from the FIRST record of each kind in the app (screening
// with brain4care, the initial medical workup — TUG / cognition / urinary,
// imaging, the optional tap test); the final verdict consultation is the only
// manual timestamp (a date typed in on the Report tab, stored per patient).

export interface JourneyRow {
  key: string
  label: string
  at: number | null
  done: boolean
}

export interface Journey {
  rows: JourneyRow[]
  start: number | null
  totalDays: number | null
  openDays: number | null
}

const DAY = 86400000

export interface JourneyFirsts {
  screeningIcp?: number
  gait?: number
  cognition?: number
  urinary?: number
  imaging?: number
  tapTest?: number
}

export function journey(firsts: JourneyFirsts, finalConsultAt: number | null, now = Date.now()): Journey {
  const rows: JourneyRow[] = [
    { key: 'screening', label: 'Screening + brain4care', at: firsts.screeningIcp ?? null, done: firsts.screeningIcp != null },
    { key: 'gait', label: 'Initial workup — Gait (TUG)', at: firsts.gait ?? null, done: firsts.gait != null },
    { key: 'urinary', label: 'Initial workup — Urinary (questionnaire)', at: firsts.urinary ?? null, done: firsts.urinary != null },
    { key: 'cognition', label: 'Initial workup — Cognition', at: firsts.cognition ?? null, done: firsts.cognition != null },
    { key: 'imaging', label: 'Imaging', at: firsts.imaging ?? null, done: firsts.imaging != null },
    { key: 'taptest', label: 'Tap test (optional)', at: firsts.tapTest ?? null, done: firsts.tapTest != null },
    { key: 'final', label: 'Final consultation — verdict / procedure planning', at: finalConsultAt, done: finalConsultAt != null },
  ]
  const start = firsts.screeningIcp ?? null
  const totalDays = start != null && finalConsultAt != null && finalConsultAt >= start
    ? Math.round((finalConsultAt - start) / DAY)
    : null
  const openDays = start != null ? Math.max(0, Math.floor((now - start) / DAY)) : null
  return { rows, start, totalDays, openDays }
}

// Whole number of days from the start milestone to a row's date (0 for the start itself)
export function daysFromStart(at: number | null, start: number | null): number | null {
  return at != null && start != null ? Math.round((at - start) / DAY) : null
}
