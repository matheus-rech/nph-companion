import { describe, expect, it } from 'vitest'
import { parseBrain4carePdfText } from '../lib/brain4carePdfText'

describe('on-device report parsing', () => {
  it('keeps blank metrics blank, and does not copy between positions', () => {
    const { positions, ambiguous } = parseBrain4carePdfText([
      'Deitado P2/P1: 1,42 TTP: 0,24 FC: 68 Duração: 5 min\nSentado P2/P1: 1,18\nEm pé P2/P1: 0,95 TTP: 0,18',
    ])
    expect(positions.map((r) => [r.position, r.p2p1, r.ttp, r.heart_rate, r.duration_min])).toEqual([
      ['lying', 1.42, .24, 68, 5], ['sitting', 1.18, null, null, null], ['standing', .95, .18, null, null],
    ])
    expect(ambiguous).toEqual([])
  })
  it('ignores unlabelled columns and a summary', () => {
    expect(parseBrain4carePdfText(['Standing 1.91 0.15\nSummary P2/P1: 1.99']).positions).toEqual([])
  })
  it('marks conflicting values instead of choosing a row', () => {
    const out = parseBrain4carePdfText(['Lying P2/P1: 1.42\nSitting P2/P1: 1.19', 'Supine P2/P1: 1.71'])
    expect(out.ambiguous).toEqual(['lying'])
    expect(out.positions.map(r => r.position)).toEqual(['sitting'])
  })
  it('does not carry labels into a new page', () => {
    expect(parseBrain4carePdfText(['Sitting', 'P2/P1: 1.10']).positions).toEqual([])
  })
  it.each(['-1.4', '0', '1.45.6', '1000'])('rejects invalid P2/P1 %s', (value) => {
    expect(parseBrain4carePdfText([`Lying P2/P1: ${value}`]).positions).toEqual([])
  })
})
