import { describe, expect, it } from 'vitest'
import { screeningIcp, cognitionScreen, urinaryChange, screeningAdvice, gaitScreen } from '../lib/reportScreening'

describe('paper-aligned report screening', () => {
  it('uses maximum valid screening reading, not latest postoperative reading or stored labels', () => {
    expect(screeningIcp([{ phase: 'screening', payload: { p2p1: 1.2 } }, { phase: 'screening', payload: { p2p1: 1.4 } }, { phase: 'post_tap_test', payload: { p2p1: 1.1 } }])).toEqual({ ratio: 1.4, band: 'red' })
  })
  it('handles exact thresholds and missing data', () => {
    expect(screeningIcp([{phase:'screening',payload:{p2p1:1.2}}]).band).toBe('green')
    expect(screeningIcp([{phase:'screening',payload:{p2p1:1.3}}]).band).toBe('unclassified')
    expect(screeningIcp([{phase:'screening',payload:{p2p1:NaN}}]).band).toBe(null)
  })
  it('recognizes actual screening cognition and does not substitute total triad score', () => {
    expect(cognitionScreen({raw:{ad8:{score:3}},scored:{}})).toBe(true)
    expect(cognitionScreen({raw:{},scored:{scales:{inphgsCognition:2}}})).toBe(true)
    expect(cognitionScreen({raw:{},scored:{scales:{inphgsTotal:8}}})).toBe(null)
    expect(cognitionScreen({raw:{miniCog:{total:6}},scored:{}})).toBe(null)
  })
  it('uses only explicitly versioned standard Mini-Cog scores', () => {
    expect(cognitionScreen({raw:{miniCog:{total:2,recalledWords:0,clockScore:2,scoringVersion:'standard-0-5'}},scored:{}})).toBe(true)
    expect(cognitionScreen({raw:{miniCog:{total:5,recalledWords:3,clockScore:2,scoringVersion:'standard-0-5'}},scored:{}})).toBe(false)
  })
  it('does not turn absent post data into improvement', () => {
    expect(urinaryChange({urgencyGrade:3},{})).toBe(null)
    expect(urinaryChange({urgencyGrade:3},{urgencyGrade:1})).toBe(true)
    expect(urinaryChange({urgencyGrade:3},{urgencyGrade:3})).toBe(false)
  })
  it('never uses green or missing observations to exclude workup', () => {
    expect(screeningAdvice('green',[true,null,null]).text).toContain('Clinical review')
    expect(screeningAdvice('unclassified',[null,null,null]).text).toContain('Incomplete')
    expect(screeningAdvice('red',[null,null,null]).text).toContain('Further investigation')
    for(const b of ['green','unclassified',null] as const) expect(screeningAdvice(b,[false,false,false]).detail).not.toContain('no imaging')
  })
})

it('uses clinical gait grade without inventing a sensor result', () => {
 expect(gaitScreen({inphgsGait:4,source:'manual',totalTimeS:null})).toBe(true)
 expect(gaitScreen({inphgsGait:0,source:'manual',totalTimeS:null})).toBe(false)
 expect(gaitScreen({source:'manual',totalTimeS:null})).toBe(null)
})

it('retains clinician impairment and checklist concerns across separate screening sessions', async () => {
 const { cognitionScreenRecords } = await import('../lib/reportScreening')
 const normal = {raw:{miniCog:{total:3,recalledWords:1,clockScore:2,scoringVersion:'standard-0-5'}}}
 const severe = {scored:{scales:{inphgsCognition:4}}}
 expect(cognitionScreenRecords([normal,severe])).toBe(true)
 expect(cognitionScreenRecords([severe,normal])).toBe(true)
 expect(cognitionScreenRecords([normal,{raw:{ad8:{score:2}}}])).toBe(true)
 expect(cognitionScreenRecords([normal])).toBe(false)
 expect(cognitionScreenRecords([])).toBe(null)
 expect(cognitionScreenRecords([{}])).toBe(null)
})
