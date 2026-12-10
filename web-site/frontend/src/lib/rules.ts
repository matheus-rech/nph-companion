// Offline mirror of backend services/classifier.py rule-based NPH likelihood.
export interface ImagingFeatureSet { evansIndex?: number | null; ventricleBrainRatio?: number | null; callosalAngleDeg?: number | null; deshRatio?: number | null; temporalHornMm?: number | null }
export interface RuleAssessment { probability: number; category: string; points: number; maxPoints: number; contributions: { feature: string; value: number; points: number; rule: string }[]; caveats: string[] }

const clip = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const logistic = (x: number) => 1 / (1 + Math.exp(-x))

export function ruleBasedAssessment(f: ImagingFeatureSet): RuleAssessment {
  const contribs: RuleAssessment['contributions'] = []
  const weights: Record<string, number> = { 'Evans index': 2, 'Ventricle/brain area ratio': 1, 'Callosal angle': 2, 'Sylvian/convexity CSF ratio (DESH)': 2, 'Temporal horn width (mm)': 1 }
  let points = 0
  const maxPoints = 8
  if (f.evansIndex != null) {
    const ei = f.evansIndex
    const p = ei > 0.36 ? 2 : ei > 0.3 ? 1 + (ei - 0.3) / 0.06 : ei > 0.27 ? ((ei - 0.27) / 0.03) * 0.5 : 0
    contribs.push({ feature: 'Evans index', value: ei, points: p, rule: '> 0.30 ventriculomegaly; > 0.36 strongly associated with shunt selection' }); points += p
  }
  if (f.ventricleBrainRatio != null) {
    const p = clip((f.ventricleBrainRatio - 0.06) / 0.1, 0, 1)
    contribs.push({ feature: 'Ventricle/brain area ratio', value: f.ventricleBrainRatio, points: p, rule: 'slice level ventricular fraction' }); points += p
  }
  if (f.callosalAngleDeg != null) {
    const ca = f.callosalAngleDeg
    const p = ca <= 71 ? 2 : ca < 90 ? 1 + (90 - ca) / 19 : ca < 100 ? ((100 - ca) / 10) * 0.5 : 0
    contribs.push({ feature: 'Callosal angle', value: ca, points: p, rule: '< 90 deg supports iNPH; <= 71 deg 95% specific' }); points += p
  }
  if (f.deshRatio != null) {
    const p = clip((f.deshRatio - 1) / 1.5, 0, 1) * 2
    contribs.push({ feature: 'Sylvian/convexity CSF ratio (DESH)', value: f.deshRatio, points: p, rule: 'enlarged Sylvian fissures with tight high convexity' }); points += p
  }
  if (f.temporalHornMm != null) {
    const p = clip((f.temporalHornMm - 4) / 3, 0, 1)
    contribs.push({ feature: 'Temporal horn width (mm)', value: f.temporalHornMm, points: p, rule: '>= 7 mm 95% specific (Radscale)' }); points += p
  }
  const caveats: string[] = []
  if (!contribs.length) return { probability: 0, category: 'indeterminate', points: 0, maxPoints, contributions: [], caveats: ['No usable imaging feature.'] }
  const availableMax = contribs.reduce((a, c) => a + weights[c.feature], 0)
  const fraction = points / availableMax
  const base = logistic(7 * (fraction - 0.5))
  const evidenceWeight = 0.5 + 0.5 * (availableMax / maxPoints)
  const prob = 0.08 + (base - 0.08) * evidenceWeight
  if (availableMax < maxPoints) caveats.push('Missing features: ' + Object.keys(weights).filter((k) => !contribs.some((c) => c.feature === k)).join(', ') + '. Add a coronal slice (callosal angle, DESH) and temporal horn width for a complete score.')
  caveats.push('Imaging supports, but does not establish, the diagnosis. Correlate with gait, cognition and CSF dynamics.')
  const category = prob >= 0.7 ? 'high likelihood of NPH pattern' : prob >= 0.4 ? 'intermediate' : 'low likelihood'
  return { probability: Math.round(prob * 1000) / 1000, category, points: Math.round(points * 100) / 100, maxPoints, contributions: contribs.map((c) => ({ ...c, points: Math.round(c.points * 100) / 100 })), caveats }
}
