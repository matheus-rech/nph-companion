import { describe, expect, it } from 'vitest'
import { baselineLabel, baselineRecord, callosalMetric, evansMetric, latestInPhase, metricDetail } from '../lib/report'
import { isPdfRowSaved, pdfRowKey } from '../lib/icp'
import type { AssessmentRecord, Phase } from '../lib/types'

const rec = <T,>(phase: Phase | string, payload: T, createdAt = 0): AssessmentRecord<T> =>
  ({ patientCode: 'X', kind: 'gait', phase: phase as Phase, createdAt, payload })

describe('report baseline selection (issue 1: screening data was ignored)', () => {
  it('uses the Screening record when no pre-tap-test record exists', () => {
    const arr = [rec('screening', { tug: 22.6 }, 2)]
    const b = baselineRecord(arr)
    expect(b?.phase).toBe('screening')
    expect(b?.record.payload.tug).toBe(22.6)
    expect(baselineLabel(b)).toBe('Screening')
  })

  it('prefers the pre-tap-test record over Screening when both exist', () => {
    const arr = [rec('pre_tap_test', { tug: 18.4 }, 3), rec('screening', { tug: 22.6 }, 2)]
    const b = baselineRecord(arr)
    expect(b?.phase).toBe('pre_tap_test')
    expect(b?.record.payload.tug).toBe(18.4)
  })

  it('accepts the legacy "baseline" phase as pre-tap-test', () => {
    const b = baselineRecord([rec('baseline', { tug: 15 })])
    expect(b?.phase).toBe('pre_tap_test')
  })

  it('never uses post-tap-test or later phases as the baseline', () => {
    expect(baselineRecord([rec('post_tap_test', {}), rec('post_op', {}), rec('follow_up', {})])).toBeNull()
    expect(baselineLabel(null)).toBe('–')
  })

  it('applies an extra filter (e.g. lying position) across the fallback chain', () => {
    const arr = [rec('pre_tap_test', { position: 'sitting' }), rec('screening', { position: 'lying' })]
    const b = baselineRecord(arr, (r) => r.payload.position === 'lying')
    expect(b?.phase).toBe('screening')
    expect(latestInPhase(arr, 'pre_tap_test', (r) => r.payload.position === 'lying')).toBeUndefined()
  })
})

describe('imaging metric reconciliation (issue 2: manual value silently hid the ML value)', () => {
  it('keeps the manual measurement primary but exposes the ML value and flags discordance', () => {
    const m = evansMetric(0.27, 0.357)
    expect(m.value).toBe(0.27)
    expect(m.source).toBe('manual')
    expect(m.ml).toBe(0.357)
    expect(m.discordant).toBe(true)
    expect(metricDetail(m)).toBe('manual 0.27 · ML 0.36')
  })

  it('is not discordant when both agree on the threshold', () => {
    expect(evansMetric(0.34, 0.357).discordant).toBe(false)
    expect(evansMetric(0.25, 0.28).discordant).toBe(false)
  })

  it('falls back to the ML value when there is no manual measurement', () => {
    const m = evansMetric(undefined, 0.357)
    expect(m.value).toBe(0.357)
    expect(m.source).toBe('ml')
    expect(m.discordant).toBe(false)
    expect(metricDetail(m)).toBe('ML 0.36')
  })

  it('returns null when neither is available and ignores non-numeric server features', () => {
    const m = evansMetric(undefined, 'n/a')
    expect(m.value).toBeNull()
    expect(m.source).toBeNull()
    expect(metricDetail(m)).toBe('')
  })

  it('handles the callosal angle (lower is abnormal)', () => {
    const m = callosalMetric(95, 70)
    expect(m.value).toBe(95)
    expect(m.discordant).toBe(true)
    expect(metricDetail(m, 0, '°')).toBe('manual 95° · ML 70°')
  })
})

describe('brain4care PDF row duplicate protection (issue 3)', () => {
  const row = { position: 'lying', p2p1: 1.42, ttp: 0.24 }
  const saved = (phase: string, extra: Partial<{ position: string; p2p1: number; ttp: number | null; notes: string; source: string }> = {}) => ({
    phase,
    payload: { source: 'pdf_report', position: 'lying', p2p1: 1.42, ttp: 0.24, notes: 'PDF report.pdf · regex', ...extra },
  })

  it('builds a stable key per report file, position and values', () => {
    expect(pdfRowKey(row, 'report.pdf')).toBe('report.pdf|lying|1.42|0.24')
    expect(pdfRowKey({ position: 'sitting', p2p1: null })).toBe('|sitting||')
  })

  it('detects an already saved identical row in the same phase', () => {
    expect(isPdfRowSaved([saved('screening')], row, 'screening', 'report.pdf')).toBe(true)
  })

  it('does not block saving in a different phase, position, value or file', () => {
    expect(isPdfRowSaved([saved('screening')], row, 'pre_tap_test', 'report.pdf')).toBe(false)
    expect(isPdfRowSaved([saved('screening', { position: 'sitting' })], row, 'screening', 'report.pdf')).toBe(false)
    expect(isPdfRowSaved([saved('screening', { p2p1: 1.31 })], row, 'screening', 'report.pdf')).toBe(false)
    expect(isPdfRowSaved([saved('screening')], row, 'screening', 'other.pdf')).toBe(false)
  })

  it('ignores manual / waveform records with the same numbers', () => {
    expect(isPdfRowSaved([saved('screening', { source: 'manual' })], row, 'screening', 'report.pdf')).toBe(false)
  })

  it('treats a missing TTP consistently', () => {
    expect(isPdfRowSaved([saved('screening', { ttp: null })], { position: 'lying', p2p1: 1.42 }, 'screening', 'report.pdf')).toBe(true)
    expect(isPdfRowSaved([saved('screening', { ttp: null })], row, 'screening', 'report.pdf')).toBe(false)
  })
})
