import { describe, expect, it } from 'vitest'
import { scoreSession } from '../lib/scoring'
describe('screening scores preserve provenance', () => {
 it('scores standard Mini-Cog only with explicit scoring version and valid components', () => {
  const s = scoreSession({miniCog:{wordList:'A',recalledWords:3,clockScore:2,total:5,scoringVersion:'standard-0-5'} as never})
  expect(s.miniCog).toEqual({total:5,positive:false,legacyUninterpreted:false})
  expect(scoreSession({miniCog:{wordList:'A',recalledWords:0,clockScore:0,total:0,scoringVersion:'standard-0-5'} as never}).miniCog.positive).toBe(true)
 })
 it('never silently converts historical /6 or invalid scores to standard scores', () => {
  expect(scoreSession({miniCog:{wordList:'A',recalledWords:3,clockScore:3,total:6}}).miniCog).toEqual({total:null,positive:null,legacyUninterpreted:true})
  expect(scoreSession({miniCog:{wordList:'A',recalledWords:2,clockScore:2,total:4}}).miniCog.positive).toBe(null)
  expect(scoreSession({miniCog:{wordList:'A',recalledWords:3,clockScore:1,total:4,scoringVersion:'standard-0-5'} as never}).miniCog.positive).toBe(null)
 })
 it('preserves the adapted checklist score without claiming validated AD8', () => {
  expect(scoreSession({ad8:{answers:[true,true,false,false,false,false,false,false],score:2,positive:true}}).cognitiveChecklist).toEqual({score:2,validatedInstrument:false})
 })
})
