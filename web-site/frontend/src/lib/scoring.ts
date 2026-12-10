// Cognition scoring (TypeScript mirror of backend services/cognition.py) so the app works offline.

// The four executive tests (Stroop, one-back, TMT A/B, fluency) record the time of
// day they were run and whether the patient was rested, so pre/post comparisons are honest.
// Optional only so records saved by older app versions still type-check.
interface RunConditions { ranAtMs?: number; patientRested?: boolean }
export interface StroopRaw extends RunConditions { medianRtCongruentMs: number; medianRtIncongruentMs: number; accuracyCongruent: number; accuracyIncongruent: number; errorsIncongruent: number; trials: number }
export interface TmtRaw extends RunConditions { tmtAS: number | null; tmtBS: number | null; errorsA: number; errorsB: number }
export interface OneBackRaw extends RunConditions { hits: number; misses: number; falseAlarms: number; correctRejections: number; medianRtMs: number | null; accuracy: number }
export interface TappingRaw { taps: number; itiCvPct: number | null; alternatingTaps: number | null }
export interface ReactionRaw { medianRtMs: number; sdMs: number; lapses: number; trials: number }
export interface FluencyRaw extends RunConditions { phonemicWords: number | null; semanticWords: number | null; letter?: string; category?: string }
export interface DigitSpanRaw { forward: number | null; backward: number | null }
export interface ScalesRaw { mmse?: number | null; moca?: number | null; mocaFormVersion?: string; fab?: number | null; inphgsGait?: number | null; inphgsCognition?: number | null; inphgsUrinary?: number | null; mrs?: number | null }
// AD8: eight yes/no carer questions; score = number of yes, 2 or more screens positive.
export interface Ad8Raw { answers: boolean[]; score: number; positive: boolean }
// Mini Cog: 3-word recall (0-3) plus a clock drawing scored by the examiner (0 or 2).
// wordList records which list version was used so successive visits can rotate.
export interface MiniCogRaw { wordList: 'A' | 'B'; recalledWords: number; clockScore: number; total: number; ranAtMs?: number; scoringVersion?: 'standard-0-5' }

export interface CognitionSession {
  stroop?: StroopRaw
  tmt?: TmtRaw
  oneBack?: OneBackRaw
  tapping?: TappingRaw
  reactionTime?: ReactionRaw
  fluency?: FluencyRaw
  digitSpan?: DigitSpanRaw
  scales?: ScalesRaw
  ad8?: Ad8Raw
  miniCog?: MiniCogRaw
}

export type CogTestId = 'stroop' | 'tmt' | 'oneBack' | 'tapping' | 'reactionTime' | 'fluency' | 'digitSpan' | 'scales' | 'ad8' | 'miniCog'

// Which tests the visit moment unlocks. Screening stays short (the clinician-rated
// iNPHGS cognition item, AD8 and Mini Cog); the executive tests unlock around the
// tap test. AD8 and Mini Cog stay available at every visit (the Mini Cog word list
// rotates between visits).
export function availableCognitionTests(phase: string): CogTestId[] {
  if (phase === 'screening') return ['scales', 'ad8', 'miniCog']
  return ['stroop', 'tmt', 'oneBack', 'fluency', 'tapping', 'reactionTime', 'digitSpan', 'scales', 'ad8', 'miniCog']
}

// Inverse normal CDF (Acklam) for d'
function probit(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239]
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1]
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416]
  const pl = 0.02425, ph = 1 - pl
  let q: number, r: number
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1) }
  if (p <= ph) { q = p - 0.5; r = q * q; return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1) }
  q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
}

export function dprime(hits: number, misses: number, fas: number, crs: number): number | null {
  const ns = hits + misses, nn = fas + crs
  if (!ns || !nn) return null
  return probit((hits + 0.5) / (ns + 1)) - probit((fas + 0.5) / (nn + 1))
}

export type Scored = Record<string, Record<string, number | boolean | null>>

export function scoreSession(s: CognitionSession): Scored {
  const out: Scored = {}
  if (s.stroop) {
    const { medianRtCongruentMs: c, medianRtIncongruentMs: i } = s.stroop
    out.stroop = { interferenceMs: Math.round(i - c), interferenceRatio: c ? Math.round((i / c) * 100) / 100 : null, medianRtIncongruentMs: i, accuracyIncongruent: s.stroop.accuracyIncongruent, accuracyCongruent: s.stroop.accuracyCongruent, errorsIncongruent: s.stroop.errorsIncongruent }
  }
  if (s.tmt) {
    const { tmtAS: a, tmtBS: b } = s.tmt
    out.tmt = { tmtAS: a, tmtBS: b, bMinusAS: a !== null && b !== null ? Math.round((b - a) * 10) / 10 : null, bOverA: a && b !== null ? Math.round((b / a) * 100) / 100 : null, errorsA: s.tmt.errorsA, errorsB: s.tmt.errorsB, tmtAOver150sImpaired: a === null ? null : a > 150, tmtBOver300sImpaired: b === null ? null : b > 300 }
  }
  if (s.oneBack) {
    const d = dprime(s.oneBack.hits, s.oneBack.misses, s.oneBack.falseAlarms, s.oneBack.correctRejections)
    out.oneBack = { dPrime: d === null ? null : Math.round(d * 100) / 100, medianRtMs: s.oneBack.medianRtMs, accuracy: s.oneBack.accuracy }
  }
  if (s.tapping) out.tapping = { taps10s: s.tapping.taps, itiCvPct: s.tapping.itiCvPct, alternatingTaps10s: s.tapping.alternatingTaps }
  if (s.reactionTime) out.reactionTime = { medianRtMs: s.reactionTime.medianRtMs, lapses: s.reactionTime.lapses, sdMs: s.reactionTime.sdMs }
  if (s.fluency) out.fluency = { phonemicWords: s.fluency.phonemicWords, semanticWords: s.fluency.semanticWords, semanticUnder15Impaired: s.fluency.semanticWords === null ? null : s.fluency.semanticWords < 15 }
  if (s.digitSpan) out.digitSpan = { forward: s.digitSpan.forward, backward: s.digitSpan.backward }
  if (s.scales) {
    const sc = s.scales
    const o: Record<string, number | boolean | null> = {}
    for (const k of ['mmse', 'moca', 'fab', 'inphgsGait', 'inphgsCognition', 'inphgsUrinary', 'mrs'] as const) if (sc[k] !== undefined && sc[k] !== null) o[k] = sc[k]!
    if (sc.inphgsGait != null && sc.inphgsCognition != null && sc.inphgsUrinary != null) o.inphgsTotal = sc.inphgsGait + sc.inphgsCognition + sc.inphgsUrinary
    if (sc.mmse != null) o.mmseUnder24 = sc.mmse < 24
    if (sc.moca != null) o.mocaUnder26 = sc.moca < 26
    out.scales = o
  }
  if (s.ad8) out.cognitiveChecklist = { score: s.ad8.score, validatedInstrument: false }
  if (s.miniCog) {
    const m = s.miniCog
    const valid = m.scoringVersion === 'standard-0-5' && Number.isInteger(m.recalledWords) && m.recalledWords >= 0 && m.recalledWords <= 3 && (m.clockScore === 0 || m.clockScore === 2)
    const total = valid ? m.recalledWords + m.clockScore : null
    out.miniCog = { total, positive: total === null ? null : total < 3, legacyUninterpreted: !valid }
  }
  return out
}

const HIGHER_BETTER = new Set(['oneBack.dPrime', 'oneBack.accuracy', 'tapping.taps10s', 'tapping.alternatingTaps10s', 'fluency.phonemicWords', 'fluency.semanticWords', 'digitSpan.forward', 'digitSpan.backward', 'stroop.accuracyIncongruent', 'scales.mmse', 'scales.moca', 'scales.fab'])
const LOWER_BETTER = new Set(['stroop.medianRtIncongruentMs', 'stroop.interferenceMs', 'tmt.tmtAS', 'tmt.tmtBS', 'oneBack.medianRtMs', 'reactionTime.medianRtMs', 'tapping.itiCvPct', 'scales.inphgsTotal', 'scales.inphgsCognition'])

export interface CognitiveComparison {
  changes: Record<string, { pre: number; post: number; changePct: number; improvementPct: number }>
  meanImprovementPct: number | null
  executivePsychomotorImprovementPct: number | null
  responderExecutive10pct: boolean | null
}

export function compareSessions(pre: Scored, post: Scored): CognitiveComparison {
  const changes: CognitiveComparison['changes'] = {}
  const improvements: number[] = []
  for (const key of [...HIGHER_BETTER, ...LOWER_BETTER]) {
    const [test, metric] = key.split('.')
    const a = pre[test]?.[metric], b = post[test]?.[metric]
    if (typeof a !== 'number' || typeof b !== 'number' || a === 0) continue
    const pct = ((b - a) / Math.abs(a)) * 100
    const improved = HIGHER_BETTER.has(key) ? pct > 0 : pct < 0
    const imp = improved ? Math.abs(pct) : -Math.abs(pct)
    changes[key] = { pre: a, post: b, changePct: Math.round(pct * 10) / 10, improvementPct: Math.round(imp * 10) / 10 }
    improvements.push(imp)
  }
  const meanImp = improvements.length ? Math.round((improvements.reduce((x, y) => x + y, 0) / improvements.length) * 10) / 10 : null
  const keyVals = ['stroop.medianRtIncongruentMs', 'tmt.tmtBS', 'oneBack.dPrime', 'oneBack.medianRtMs'].map((k) => changes[k]?.improvementPct).filter((v): v is number => v !== undefined)
  const exec = keyVals.length ? Math.round((keyVals.reduce((x, y) => x + y, 0) / keyVals.length) * 10) / 10 : null
  return { changes, meanImprovementPct: meanImp, executivePsychomotorImprovementPct: exec, responderExecutive10pct: exec === null ? null : exec >= 10 }
}

export function miniCogDisplay(m: MiniCogRaw): string {
  return `${m.total}/${m.scoringVersion === 'standard-0-5' ? '5' : '6 · legacy nonstandard, not interpreted'} · list ${m.wordList}`
}
