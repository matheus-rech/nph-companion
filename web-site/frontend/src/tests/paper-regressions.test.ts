import { describe, expect, it } from 'vitest'
import { interpret } from '../lib/icp'
import { hasUrinaryAnswers, compareUrinary } from '../pages/Urinary'

describe('paper screening boundaries',()=>{
 it.each([[1.2,'preserved'],[1.2001,'borderline'],[1.3,'borderline'],[1.3999,'borderline'],[1.4,'reduced'],[1.5,'reduced']] as const)('%s maps to %s',(v,s)=>expect(interpret(v,null)[1]).toBe(s))
 it.each([-1,0,NaN,Infinity])('rejects invalid ratio %s',(v)=>expect(interpret(v,null)[1]).toBe('indeterminate'))
 it('allows saving frequency-only input',()=>expect(hasUrinaryAnswers({incontinenceFrequency:2})).toBe(true))
 it('does not count missing followup as improvement',()=>expect(compareUrinary({urgencyGrade:3,incontinenceFrequency:2,nocturiaPerNight:3},{})).toEqual({urg:null,inct:null,noct:null}))
 it('compares actual paired responses',()=>expect(compareUrinary({urgencyGrade:3,incontinenceFrequency:2,nocturiaPerNight:3},{urgencyGrade:1,incontinenceFrequency:1,nocturiaPerNight:1})).toEqual({urg:-2,inct:-1,noct:-2}))
})

import { parseDecimalInput } from '../lib/icp'
import { tapTugVerdict, tugImprovementPct } from '../lib/tug'
it('parses decimal commas without truncating',()=>expect(parseDecimalInput('1,45')).toBe(1.45))
it('rejects trailing garbage rather than parseFloat truncation',()=>expect(Number.isNaN(parseDecimalInput('1.4oops'))).toBe(true))
it('preserves unchanged TUG measurements',()=>expect(tapTugVerdict(20,20,null,null)).toEqual({improvementPct:0,responder:false,basedOn:'initial'}))
it('preserves worsening TUG measurements',()=>expect(tapTugVerdict(20,22,null,null)).toEqual({improvementPct:-10,responder:false,basedOn:'initial'}))
it('rejects impossible followup TUG',()=>expect(tugImprovementPct(20,-5)).toBe(null))
import { manualGaitResult, tapTestResponse } from '../lib/tug'
it('stores paper gait grade without fabricating TUG for nonambulatory resident',()=>{
 const r=manualGaitResult(null,4)
 expect(r.inphgsGait).toBe(4);expect(r.totalTimeS).toBe(null);expect(r.source).toBe('manual')
})
it('stores examiner timed gait without claiming sensor measurements',()=>{
 const r=manualGaitResult(20,2);expect(r.totalTimeS).toBe(20);expect(r.cadence).toBe(null);expect(r.gaitSpeedMs).toBe(null)
 expect(tapTestResponse(r,manualGaitResult(17,2)).metrics.stepsTotal).toBeUndefined()
})
it('rejects contradictory unable-to-walk grade with measured TUG',()=>expect(()=>manualGaitResult(20,4)).toThrow())
