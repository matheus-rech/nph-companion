import { describe, expect, it } from 'vitest'
import { analyzeWaveform, interpret, parseWaveformText, syntheticWaveform } from '../lib/icp'

describe('ICP waveform analysis', () => {
  it.each([[0.7, 'preserved'], [1.1, 'preserved'], [1.4, 'borderline'], [1.7, 'reduced']] as const)('recovers P2/P1 %s', (ratio, status) => {
    const { t, amp } = syntheticWaveform(ratio, 72, 40, 200, 1)
    const r = analyzeWaveform(t, amp)
    expect(r.ok).toBe(true)
    expect(r.nPulses).toBeGreaterThan(30)
    expect(Math.abs(r.heartRateBpm! - 72)).toBeLessThan(2)
    expect(Math.abs(r.p2p1Mean! - ratio)).toBeLessThan(0.1)
    expect(r.complianceStatus).toBe(status)
    expect(r.meanPulse.amp.length).toBeGreaterThan(10)
  })
  it('interprets thresholds (P2/P1 drives the band)', () => {
    expect(interpret(0.8, 0.1)[1]).toBe('preserved')
    expect(interpret(1.1, 0.1)[1]).toBe('preserved')
    expect(interpret(1.3, 0.1)[1]).toBe('preserved')      // boundary: up to 1.3 stays green
    expect(interpret(1.31, 0.1)[1]).toBe('borderline')
    expect(interpret(1.4, 0.3)[1]).toBe('borderline')
    expect(interpret(1.5, 0.3)[1]).toBe('borderline')     // boundary: up to 1.5 stays yellow
    expect(interpret(1.51, 0.1)[1]).toBe('reduced')
    expect(interpret(1.6, 0.3)[1]).toBe('reduced')
    expect(interpret(null, null)[1]).toBe('indeterminate')
  })
  it('parses CSV text', () => {
    const p = parseWaveformText('time,amp\n0,1\n0.005,2\n0.01,3')
    expect(p.t.length).toBe(3)
    const ms = parseWaveformText('0,1\n5,2\n10,3')
    expect(ms.t[1]).toBeCloseTo(0.005)
    const single = parseWaveformText('1\n2\n3', 100)
    expect(single.t[2]).toBeCloseTo(0.02)
  })
})
