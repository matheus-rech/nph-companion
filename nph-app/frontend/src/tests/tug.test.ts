import { describe, expect, it } from 'vitest'
import { analyzeTug, syntheticTug, tapTestResponse } from '../lib/tug'

describe('TUG analysis', () => {
  it('segments phases for different phone orientations', () => {
    for (const rot of [[0.4, -0.7, 1.1], [2.0, 0.3, -0.5], [0, 0, 0]] as [number, number, number][]) {
      const r = analyzeTug(syntheticTug({ walkS: 5, cadence: 90, turnS: 2.5, rot }))
      expect(r.ok, r.flags.join()).toBe(true)
      expect(r.phases.map((p) => p.name)).toEqual(['sit_to_stand', 'walk_out', 'turn_1', 'walk_back', 'turn_2', 'sit_down'])
      expect(r.totalTimeS!).toBeGreaterThan(16)
      expect(r.totalTimeS!).toBeLessThan(19.5)
      expect(r.stepsTotal).toBeGreaterThanOrEqual(14)
      expect(r.stepsTotal).toBeLessThanOrEqual(22)
      expect(r.cadence!).toBeGreaterThan(80)
      expect(r.cadence!).toBeLessThan(100)
    }
  })
  it('flags en bloc turning on slow turns', () => {
    const r = analyzeTug(syntheticTug({ walkS: 8, cadence: 70, turnS: 5, seed: 5, noise: 0.4, fs: 30 }))
    expect(r.ok).toBe(true)
    expect(r.turn1Steps).toBeGreaterThanOrEqual(3)
    expect(r.indicators.en_bloc_turning).toBe(true)
  })
  it('computes tap test response', () => {
    const pre = analyzeTug(syntheticTug({ walkS: 7, cadence: 75, turnS: 4 }))
    const post = analyzeTug(syntheticTug({ walkS: 4, cadence: 100, turnS: 2 }))
    const c = tapTestResponse(pre, post)
    expect(c.responderTug10pct).toBe(true)
    expect(c.responder).toBe(true)
    expect(tapTestResponse(pre, pre).responder).toBe(false)
  })
})
