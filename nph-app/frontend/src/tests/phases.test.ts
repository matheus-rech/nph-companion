import { describe, expect, it } from 'vitest'
import { LEGACY_PHASE, PHASES, phaseLabel, phaseMatches, normalizePhase } from '../lib/types'

describe('phase model', () => {
  it('has the six journey moments in order', () => {
    expect(PHASES.map((p) => p.value)).toEqual(['screening', 'pre_tap_test', 'post_tap_test', 'pre_op', 'post_op', 'follow_up'])
  })

  it.each([
    ['baseline', 'pre_tap_test'],
    ['post_shunt', 'post_op'],
  ])('maps legacy %s to %s', (legacy, target) => {
    expect(LEGACY_PHASE[legacy]).toBe(target)
    expect(phaseMatches(legacy, target as 'pre_tap_test')).toBe(true)
    expect(phaseMatches('screening', target as 'pre_tap_test')).toBe(false)
  })

  it('labels current and legacy phases', () => {
    expect(phaseLabel('screening')).toBe('Screening')
    expect(phaseLabel('pre_tap_test')).toBe('Pre tap test')
    expect(phaseLabel('post_tap_test')).toBe('Post tap test')
    expect(phaseLabel('pre_op')).toBe('Pre op')
    expect(phaseLabel('post_op')).toBe('Post op')
    expect(phaseLabel('follow_up')).toBe('Follow up')
    expect(phaseLabel('baseline')).toBe('Pre tap test')
    expect(phaseLabel('post_shunt')).toBe('Post op')
    expect(phaseLabel('weird_value')).toBe('weird value')
  })

  it.each([
    ['baseline', 'pre_tap_test'],
    ['post_shunt', 'post_op'],
    ['screening', 'screening'],
    ['post_tap_test', 'post_tap_test'],
    ['something-unknown', 'screening'],
    [null, 'screening'],
  ] as const)('normalizes %s', (input, expected) => {
    expect(normalizePhase(input)).toBe(expected)
  })
})
