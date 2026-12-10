// Research-prototype reporting. Paper thresholds prompt investigation, never diagnosis/exclusion.
export type Band = 'green' | 'red' | 'unclassified' | null
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export function screeningIcp(records: {phase:string;payload:{p2p1?:number|null}}[]): {ratio:number|null;band:Band} {
  const values = records.filter(r => r.phase === 'screening').map(r => r.payload.p2p1).filter((v): v is number => finite(v) && v > 0)
  if (!values.length) return {ratio:null,band:null}
  const ratio = Math.max(...values)
  return {ratio,band:ratio <= 1.2 ? 'green' : ratio >= 1.4 ? 'red' : 'unclassified'}
}
export function cognitionScreen(c: {raw?:{ad8?:{score:number};miniCog?:{total:number;recalledWords?:number;clockScore?:number;scoringVersion?:string}};scored?:{scales?:Record<string,number|boolean|null>}} | undefined): boolean|null {
  if (!c) return null
  const flags: boolean[] = [], s = c.scored?.scales ?? {}
  if (finite(c.raw?.ad8?.score) && c.raw.ad8.score >= 0 && c.raw.ad8.score <= 8) flags.push(c.raw.ad8.score > 0) // adapted checklist: any reported concern, not an AD8 diagnosis
  if (finite(s.inphgsCognition) && s.inphgsCognition >= 0 && s.inphgsCognition <= 4) flags.push(s.inphgsCognition > 0)
  if (finite(s.mmse) && s.mmse >= 0 && s.mmse <= 30) flags.push(s.mmse < 24)
  if (finite(s.moca) && s.moca >= 0 && s.moca <= 30) flags.push(s.moca < 26)
  const m = c.raw?.miniCog
  if (m?.scoringVersion === 'standard-0-5' && finite(m.recalledWords) && Number.isInteger(m.recalledWords) && m.recalledWords >= 0 && m.recalledWords <= 3 && (m.clockScore === 0 || m.clockScore === 2)) flags.push(m.recalledWords + m.clockScore < 3)
  // Legacy Mini Cog uses a non-standard /6 scale: display raw data but do not interpret it.
  return flags.length ? flags.some(Boolean) : null
}
type UrinaryFields = {urgencyGrade?:number|null;incontinenceFrequency?:number|null;nocturiaPerNight?:number|null}
export function urinaryChange(a:UrinaryFields,b:UrinaryFields):boolean|null {
  const pairs = (['urgencyGrade','incontinenceFrequency','nocturiaPerNight'] as const).filter(k => finite(a[k]) && finite(b[k]))
  return pairs.length ? pairs.some(k => b[k]! < a[k]!) : null
}
export function screeningAdvice(b:Band,s:(boolean|null)[]) {
  if (b === 'red') return {text:'Further investigation flagged',detail:'The highest screening P2/P1 is ≥1.4. Arrange clinician review for further investigation; this is not a diagnosis.'}
  if (s.some(v => v === true)) return {text:'Clinical review of symptoms',detail:'Symptoms or a positive screen are recorded. A green or intermediate waveform reading must not be used to exclude further clinical evaluation.'}
  if (b === null || s.some(v => v === null)) return {text:'Incomplete screening — clinician review needed',detail:'Missing measurements are not normal findings. Complete the assessment; the app cannot exclude iNPH.'}
  if (b === 'unclassified') return {text:'Unclassified interval — clinician review',detail:'P2/P1 is above 1.2 and below 1.4. The supplied paper does not define a referral rule for this interval.'}
  return {text:'Screening review',detail:'P2/P1 is ≤1.2 and no positive finding is recorded in the available screens. This does not rule out iNPH; follow-up and investigation remain clinical decisions.'}
}

export function gaitScreen(g: {inphgsGait?:number|null;source?:string;totalTimeS?:number|null;turn1Steps?:number|null;cadence?:number|null}|undefined):boolean|null {
 if (!g) return null
 const flags:boolean[]=[]
 if (finite(g.inphgsGait) && Number.isInteger(g.inphgsGait) && g.inphgsGait >= 0 && g.inphgsGait <= 4) flags.push(g.inphgsGait > 0)
 if (finite(g.totalTimeS) && g.totalTimeS > 0) flags.push(g.totalTimeS > 12)
 if (g.source !== 'manual') {
   if (finite(g.turn1Steps)) flags.push(g.turn1Steps >= 3)
   if (finite(g.cadence) && g.cadence > 0) flags.push(g.cadence < 100)
 }
 return flags.length ? flags.some(Boolean) : null
}

// Preserve positive findings across separate screening sessions; a different test
// cannot overwrite a clinician-rated impairment. All observations remain in the report.
export function cognitionScreenRecords(records: Parameters<typeof cognitionScreen>[0][]): boolean|null {
 const flags = records.map(cognitionScreen).filter((v): v is boolean => v !== null)
 return flags.length ? flags.some(Boolean) : null
}
