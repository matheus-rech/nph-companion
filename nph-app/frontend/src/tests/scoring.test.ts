import { describe, expect, it } from 'vitest'
import { compareSessions, dprime, scoreSession } from '../lib/scoring'

describe('cognition scoring', () => {
  it('computes d-prime and composite indices', () => {
    expect(dprime(12, 4, 5, 19)!).toBeCloseTo(1.40, 1)
    const pre = scoreSession({ stroop: { medianRtCongruentMs: 800, medianRtIncongruentMs: 1400, accuracyCongruent: 0.95, accuracyIncongruent: 0.8, errorsIncongruent: 4, trials: 20 }, tmt: { tmtAS: 90, tmtBS: 240, errorsA: 0, errorsB: 2 }, scales: { mmse: 24, inphgsGait: 3, inphgsCognition: 2, inphgsUrinary: 2 } })
    expect(pre.scales.inphgsTotal).toBe(7)
    expect(pre.stroop.interferenceMs).toBe(600)
    const post = scoreSession({ stroop: { medianRtCongruentMs: 780, medianRtIncongruentMs: 1150, accuracyCongruent: 0.95, accuracyIncongruent: 0.9, errorsIncongruent: 2, trials: 20 }, tmt: { tmtAS: 70, tmtBS: 190, errorsA: 0, errorsB: 1 } })
    const c = compareSessions(pre, post)
    expect(c.executivePsychomotorImprovementPct!).toBeGreaterThan(10)
    expect(c.responderExecutive10pct).toBe(true)
  })
})
