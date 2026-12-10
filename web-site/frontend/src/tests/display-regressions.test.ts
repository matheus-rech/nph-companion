import { describe, expect, it } from 'vitest'
import { miniCogDisplay } from '../lib/scoring'
describe('Mini Cog saved-score display', () => {
  it('uses /5 for new scores', () => expect(miniCogDisplay({wordList:'A',recalledWords:1,clockScore:2,total:3,scoringVersion:'standard-0-5'})).toBe('3/5 · list A'))
  it('marks unversioned historical scores as nonstandard', () => expect(miniCogDisplay({wordList:'B',recalledWords:1,clockScore:2,total:3})).toBe('3/6 · legacy nonstandard, not interpreted · list B'))
})
