import { describe, expect, it } from 'vitest'
import { brain4carePdfFields, parseDecimalInput } from '../lib/icp'

describe('brain4care PDF form values', () => {
  it('preserves the same decimals through Apply as Portuguese manual entry', () => {
    const fields = brain4carePdfFields({ p2p1: 1.42, ttp: 0.24, duration_min: 5 })
    expect(parseDecimalInput(fields.p2p1)).toBe(parseDecimalInput('1,42'))
    expect(parseDecimalInput(fields.ttp)).toBe(parseDecimalInput('0,24'))
    expect(fields.durationMin).toBe('5')
  })

  it('clears omitted values when replacing a previous row', () => {
    let fields = brain4carePdfFields({ p2p1: 1.42, ttp: 0.24, duration_min: 5 })
    fields = { ...fields, ...brain4carePdfFields({ p2p1: 1.18, ttp: null }) }
    expect(fields).toEqual({ p2p1: '1.18', ttp: '', durationMin: '' })
    expect(parseDecimalInput(fields.ttp)).toBeNull()
  })

  it('does not turn a recorded zero into a missing value', () => {
    expect(brain4carePdfFields({ ttp: 0 }).ttp).toBe('0')
  })
})
