// Timed Up and Go analysis for a phone in the front trouser pocket (TypeScript port of the backend algorithm).
import { bandpass, findPeaks, interp, lowpass, mean, median, percentile, segments, std } from './signal'
import type { ImuSample } from './types'

export const FS = 50

export interface TugPhase { name: string; start: number; end: number; duration: number }

export interface TugResult {
  source?: 'manual' | 'sensor'
  inphgsGait?: number

  ok: boolean
  totalTimeS: number | null
  phases: TugPhase[]
  stepsTotal: number
  cadence: number | null
  stepTimeCv: number | null
  turn1Steps: number
  turn2Steps: number
  turn1DurationS: number | null
  turn2DurationS: number | null
  sitToStandS: number | null
  walkOutS: number | null
  walkBackS: number | null
  sitDownS: number | null
  gaitSpeedMs: number | null
  strideRegularity: number | null
  walkwayM: number
  sampleRateHz: number
  durationS: number
  flags: string[]
  indicators: Record<string, boolean | null>
  series: { t: number[]; theta: number[]; yaw: number[]; step: number[]; stepTimes: number[] }
}

function unit3(v: [number, number, number]): [number, number, number] {
  const n = Math.hypot(v[0], v[1], v[2]) || 1e-9
  return [v[0] / n, v[1] / n, v[2] / n]
}

export function resample(samples: ImuSample[], fs = FS): { t: Float64Array; acc: Float64Array[]; gyr: Float64Array[] } {
  const sorted = [...samples].sort((a, b) => a.t - b.t)
  const dedup: ImuSample[] = []
  for (const s of sorted) if (!dedup.length || s.t - dedup[dedup.length - 1].t > 1e-4) dedup.push(s)
  const t0 = dedup[0].t
  const t = Float64Array.from(dedup, (s) => s.t - t0)
  const n = Math.floor(t[t.length - 1] * fs)
  const grid = Float64Array.from({ length: n }, (_, i) => i / fs)
  const cols = (k: keyof ImuSample) => interp(t, Float64Array.from(dedup, (s) => s[k] as number), grid)
  return { t: grid, acc: [cols('ax'), cols('ay'), cols('az')], gyr: [cols('gx'), cols('gy'), cols('gz')] }
}

function empty(flags: string[], walkwayM: number, fs: number, dur: number): TugResult {
  return { ok: false, totalTimeS: null, phases: [], stepsTotal: 0, cadence: null, stepTimeCv: null, turn1Steps: 0, turn2Steps: 0,
    turn1DurationS: null, turn2DurationS: null, sitToStandS: null, walkOutS: null, walkBackS: null, sitDownS: null,
    gaitSpeedMs: null, strideRegularity: null, walkwayM, sampleRateHz: fs, durationS: dur, flags, indicators: {},
    series: { t: [], theta: [], yaw: [], step: [], stepTimes: [] } }
}

export function manualGaitResult(time: number | null, grade: number): TugResult {
  if (!Number.isInteger(grade) || grade < 0 || grade > 4 || (time !== null && (!Number.isFinite(time) || time <= 0)) || (grade === 4 && time !== null)) throw new Error('Enter a valid gait grade (0–4) and positive TUG time. Unable to walk cannot have a completed TUG.')
  return { ...empty(['Examiner-entered assessment; no sensor-derived step or phase metrics.'], 3, 0, time ?? 0), ok: true, totalTimeS: time, inphgsGait: grade, source: 'manual', indicators: { clinician_gait_impairment: grade > 0 } }
}

export function analyzeTug(samples: ImuSample[], walkwayM = 3, gyroUnits: 'deg/s' | 'rad/s' = 'deg/s'): TugResult {
  const flags: string[] = []
  if (samples.length < 40) return empty(['Too few samples (need at least 40).'], walkwayM, 0, 0)
  const rawDur = samples[samples.length - 1].t - samples[0].t
  const rawFs = (samples.length - 1) / Math.max(rawDur, 1e-6)
  if (rawFs < 20) flags.push(`Low sensor rate (${rawFs.toFixed(0)} Hz); phase timing is less precise.`)
  const { t, acc, gyr } = resample(samples)
  const n = t.length
  const duration = t[n - 1] ?? 0
  if (duration < 4) return empty(['Recording shorter than 4 s.'], walkwayM, rawFs, duration)
  const g2d = gyroUnits === 'rad/s' ? 180 / Math.PI : 1
  const gyrD = gyr.map((c) => c.map((v) => v * g2d))

  // gravity and thigh inclination
  const grav = acc.map((c) => lowpass(c, 0.5, FS))
  const u: [number, number, number][] = []
  for (let i = 0; i < n; i++) u.push(unit3([grav[0][i], grav[1][i], grav[2][i]]))
  const nSit = Math.max(5, Math.min(Math.floor(1.0 * FS), Math.floor(n / 8)))
  const uSit = unit3([mean(u.slice(0, nSit).map((v) => v[0])), mean(u.slice(0, nSit).map((v) => v[1])), mean(u.slice(0, nSit).map((v) => v[2]))])
  const thetaRaw = Float64Array.from(u, (v) => (Math.acos(Math.max(-1, Math.min(1, v[0] * uSit[0] + v[1] * uSit[1] + v[2] * uSit[2]))) * 180) / Math.PI)
  const theta = lowpass(thetaRaw, 2.0, FS)
  const mid = n > 100 ? theta.slice(Math.floor(n * 0.25), Math.floor(n * 0.75)) : theta
  const thetaStand = percentile(mid, 85)
  const thetaSit = percentile(theta.slice(0, nSit), 50)
  if (thetaStand - thetaSit < 25) flags.push('Small posture change between seated and standing; phone may not be in a trouser pocket.')
  const midLevel = thetaSit + 0.5 * (thetaStand - thetaSit)
  const loLevel = thetaSit + 0.08 * (thetaStand - thetaSit)
  const hiLevel = thetaSit + 0.85 * (thetaStand - thetaSit)

  const aboveMid = Array.from(theta, (v) => v > midLevel)
  const segs = segments(aboveMid).filter(([a, b]) => (b - a) / FS > 1.0)
  if (!segs.length) return empty([...flags, 'No standing period found.'], walkwayM, rawFs, duration)
  const upIdx = segs[0][0]
  const downIdx = segs[segs.length - 1][1]
  let i = upIdx
  while (i > 0 && theta[i] > loLevel) i--
  const stsStart = i
  let j = upIdx
  while (j < n - 1 && theta[j] < hiLevel) j++
  const stsEnd = j
  let k = downIdx
  while (k > 0 && theta[k] < hiLevel) k--
  const sdStart = k
  let m = Math.min(downIdx, n - 1)
  while (m < n - 1 && theta[m] > loLevel) m++
  let sdEnd = m
  const accMag = Float64Array.from({ length: n }, (_, q) => Math.hypot(acc[0][q], acc[1][q], acc[2][q]))
  const accMean = mean(accMag)
  const dyn = bandpass(Float64Array.from(accMag, (v) => v - accMean), 0.5, 8.0, FS)
  const env = lowpass(Float64Array.from(dyn, Math.abs), 2.0, FS)
  const quiet = percentile(env.slice(0, nSit), 90) * 2 + 0.15
  const limit = Math.min(n - 1, sdEnd + Math.floor(1.5 * FS))
  while (sdEnd < limit && env[sdEnd] > quiet) sdEnd++

  // turns: gyro projected on the standing gravity direction
  let uStand = uSit
  if (sdStart > stsEnd + 5) {
    const sl = u.slice(stsEnd, sdStart)
    uStand = unit3([mean(sl.map((v) => v[0])), mean(sl.map((v) => v[1])), mean(sl.map((v) => v[2]))])
  }
  const yawRaw = Float64Array.from({ length: n }, (_, q) => gyrD[0][q] * uStand[0] + gyrD[1][q] * uStand[1] + gyrD[2][q] * uStand[2])
  const yaw = lowpass(yawRaw, 1.5, FS)
  const ay = Float64Array.from(yaw, Math.abs)
  const strong = Array.from(ay, (v) => v > 25)
  const turnsRaw: Array<[number, number]> = []
  for (const [s0, s1] of segments(strong)) {
    let a = s0, b = s1
    while (a > 0 && ay[a - 1] > 10) a--
    while (b < n && ay[b] > 10) b++
    turnsRaw.push([a, b])
  }
  const merged: Array<[number, number]> = []
  for (const [a, b] of turnsRaw) {
    if (merged.length && a - merged[merged.length - 1][1] < 0.3 * FS) merged[merged.length - 1][1] = b
    else merged.push([a, b])
  }
  const cand: Array<[number, number, number]> = []
  for (const [a, b] of merged) {
    let ang = 0
    for (let q = a; q < b; q++) ang += yaw[q]
    ang = Math.abs(ang / FS)
    if (ang >= 90 && a >= stsStart) cand.push([a, b, ang])
  }
  const inside = cand.filter((c) => c[0] >= stsEnd - 0.5 * FS && c[1] <= sdEnd + 0.5 * FS).sort((x, y) => y[2] - x[2])
  const picked = inside.slice(0, 2).sort((x, y) => x[0] - y[0])
  const turn1 = picked[0] ?? null
  const turn2 = picked[1] ?? null
  if (!turn1) flags.push('No 180 degree turn detected; check that the gyroscope was recorded.')

  // steps
  const stepBand = bandpass(Float64Array.from(accMag, (v) => v - accMean), 0.7, 3.5, FS)
  let w0 = stsEnd, w1 = sdStart
  if (w1 <= w0 + 5) { flags.push('Walking window is empty.'); w0 = stsStart; w1 = sdEnd }
  const segSig = stepBand.slice(w0, w1)
  const prom = Math.max(0.25, 0.4 * std(segSig))
  const peaks = findPeaks(segSig, { distance: 0.35 * FS, prominence: prom }).map((p) => p + w0)
  const stepTimes = peaks.map((p) => t[p])
  const stepsTotal = peaks.length
  const walkDur = (w1 - w0) / FS
  const cadence = walkDur > 0 && stepsTotal ? (stepsTotal / walkDur) * 60 : null
  let stepCv: number | null = null
  if (stepsTotal >= 4) {
    const d = stepTimes.slice(1).map((v, q) => v - stepTimes[q])
    const md = mean(d)
    stepCv = md > 0 ? (std(d) / md) * 100 : null
  }
  const stepsIn = (a: number | null, b: number | null) => (a === null || b === null ? 0 : peaks.filter((p) => p >= a && p < b).length)
  const turn1Steps = turn1 ? stepsIn(turn1[0], turn1[1]) : 0
  const turn2Steps = turn2 ? stepsIn(turn2[0], turn2[1]) : 0

  let strideReg: number | null = null
  if (walkDur > 3 && stepsTotal >= 4) {
    const x = Array.from(segSig, (v) => v - mean(segSig))
    const ac0 = x.reduce((a, v) => a + v * v, 0) || 1e-9
    let best = -1
    for (let lag = Math.floor(0.8 * FS); lag < Math.min(x.length, Math.floor(2.0 * FS)); lag++) {
      let s = 0
      for (let q = 0; q + lag < x.length; q++) s += x[q] * x[q + lag]
      best = Math.max(best, s / ac0)
    }
    strideReg = best
  }

  const phases: TugPhase[] = []
  const push = (name: string, a: number, b: number) => phases.push({ name, start: r2(t[a]), end: r2(t[b]), duration: r2(t[b] - t[a]) })
  push('sit_to_stand', stsStart, stsEnd)
  const walkOutEnd = turn1 ? turn1[0] : sdStart
  push('walk_out', stsEnd, walkOutEnd)
  if (turn1) {
    push('turn_1', turn1[0], Math.min(turn1[1], n - 1))
    const wbStart = Math.min(turn1[1], n - 1)
    const wbEnd = turn2 ? turn2[0] : sdStart
    if (wbEnd > wbStart) push('walk_back', wbStart, wbEnd)
    if (turn2) push('turn_2', turn2[0], Math.min(turn2[1], n - 1))
  }
  push('sit_down', sdStart, sdEnd)
  const total = t[sdEnd] - t[stsStart]
  const walkOut = phases.find((p) => p.name === 'walk_out')?.duration ?? null
  const walkBack = phases.find((p) => p.name === 'walk_back')?.duration ?? null
  const gaitSpeed = walkOut && walkOut > 0.5 ? walkwayM / walkOut : null
  const indicators: Record<string, boolean | null> = {
    tug_over_12s_fall_risk: total > 12,
    tug_over_13_5s_high_fall_risk: total > 13.5,
    en_bloc_turning: turn1 ? turn1Steps >= 3 : null,
    low_cadence_under_100: cadence !== null && cadence < 100,
    slow_gait_under_0_8_m_s: gaitSpeed !== null && gaitSpeed < 0.8,
    high_step_variability_cv_over_10: stepCv !== null && stepCv > 10,
  }
  let ok = true
  if (total < 3 || total > 120) { flags.push('Total time outside plausible range; inspect the recording.'); ok = false }
  const ds = 2
  const pick = (arr: Float64Array) => Array.from(arr.filter((_, q) => q % ds === 0), (v) => r2(v))
  return {
    ok, totalTimeS: r2(total), phases, stepsTotal, cadence: cadence === null ? null : r1(cadence), stepTimeCv: stepCv === null ? null : r1(stepCv),
    turn1Steps, turn2Steps, turn1DurationS: turn1 ? r2((turn1[1] - turn1[0]) / FS) : null, turn2DurationS: turn2 ? r2((turn2[1] - turn2[0]) / FS) : null,
    sitToStandS: phases[0].duration, walkOutS: walkOut, walkBackS: walkBack, sitDownS: phases[phases.length - 1].duration,
    gaitSpeedMs: gaitSpeed === null ? null : r2(gaitSpeed), strideRegularity: strideReg === null ? null : r2(strideReg), walkwayM,
    sampleRateHz: r1(rawFs), durationS: r2(duration), flags, indicators,
    series: { t: pick(t), theta: pick(theta), yaw: pick(yaw), step: pick(stepBand), stepTimes: stepTimes.map(r2) },
  }
}

const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100

export interface TugComparison {
  metrics: Record<string, { pre: number; post: number; changePct: number }>
  responderTug10pct: boolean
  responderTug5s: boolean
  responderSteps20pct: boolean
  responder: boolean
}

export function tapTestResponse(pre: TugResult, post: TugResult): TugComparison {
  const metrics: TugComparison['metrics'] = {}
  const keys: Array<keyof TugResult> = ['totalTimeS', 'stepsTotal', 'cadence', 'gaitSpeedMs', 'turn1Steps']
  for (const key of keys) {
    if (key !== 'totalTimeS' && (pre.source === 'manual' || post.source === 'manual')) continue
    const a = pre[key] as number | null, b = post[key] as number | null
    if (a === null || b === null || a === 0) continue
    metrics[key] = { pre: a, post: b, changePct: r1(((b - a) / a) * 100) }
  }
  const tt = metrics.totalTimeS, st = metrics.stepsTotal
  const responderTug10pct = !!tt && tt.changePct <= -10
  const responderTug5s = !!tt && tt.pre - tt.post >= 5
  const responderSteps20pct = !!st && st.changePct <= -20
  return { metrics, responderTug10pct, responderTug5s, responderSteps20pct, responder: responderTug10pct || responderTug5s || responderSteps20pct }
}

// Tap test TUG improvement: (pre - post) / pre * 100, one decimal.
export function tugImprovementPct(pre: number | null, post: number | null): number | null {
  if (pre === null || post === null || !Number.isFinite(pre) || !Number.isFinite(post) || pre <= 0 || post <= 0) return null
  return Math.round(((pre - post) / pre) * 1000) / 10
}

export interface TapTugVerdict {
  improvementPct: number | null // largest improvement among initial / day 1 / day 3
  responder: boolean // 10% or more TUG improvement
  basedOn: 'initial' | 'day1' | 'day3' | null
}

// After a tap test, retests on day 1 and day 3 are both stored; the larger improvement counts.
export function tapTugVerdict(pre: number | null, initial: number | null, day1: number | null, day3: number | null): TapTugVerdict {
  const cands: Array<{ p: number; which: 'initial' | 'day1' | 'day3' }> = []
  const tryAdd = (post: number | null, which: 'initial' | 'day1' | 'day3') => {
    const p = tugImprovementPct(pre, post)
    if (p !== null) cands.push({ p, which })
  }
  tryAdd(initial, 'initial')
  tryAdd(day1, 'day1')
  tryAdd(day3, 'day3')
  if (!cands.length) return { improvementPct: null, responder: false, basedOn: null }
  const best = cands.reduce((a, b) => (b.p > a.p ? b : a))
  return { improvementPct: best.p, responder: best.p >= 10, basedOn: best.which }
}

// Synthetic TUG (same model as the backend) used for the in-app demo and tests.
export function syntheticTug(opts: { walkS?: number; cadence?: number; turnS?: number; fs?: number; seed?: number; noise?: number; rot?: [number, number, number] } = {}): ImuSample[] {
  const walkS = opts.walkS ?? 4, cadence = opts.cadence ?? 100, turnS = opts.turnS ?? 2, fs = opts.fs ?? 100, noise = opts.noise ?? 0.15
  let seed = (opts.seed ?? 0) + 1
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const gauss = () => { const u1 = Math.max(rnd(), 1e-9), u2 = rnd(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) }
  const durs = [2.0, 1.5, walkS, turnS, walkS, turnS * 0.9, 1.6, 2.0]
  const edges = [0]
  for (const d of durs) edges.push(edges[edges.length - 1] + d)
  const rot = opts.rot ?? [0.4, -0.7, 1.1]
  const R = rotvecToMatrix(rot)
  const out: ImuSample[] = []
  const stepF = cadence / 60
  for (let ti = 0; ti < edges[8]; ti += 1 / fs) {
    let thigh = 0
    if (ti < edges[1]) thigh = 0
    else if (ti < edges[2]) thigh = 0.5 - 0.5 * Math.cos((Math.PI * (ti - edges[1])) / durs[1])
    else if (ti < edges[6]) thigh = 1
    else if (ti < edges[7]) thigh = 0.5 + 0.5 * Math.cos((Math.PI * (ti - edges[6])) / durs[6])
    const ang = (thigh * 80 * Math.PI) / 180
    const g = 9.81
    const a: [number, number, number] = [-g * Math.sin(ang), 0, -g * Math.cos(ang)]
    const w: [number, number, number] = [0, 0, 0]
    const walking = ti >= edges[2] && ti < edges[6]
    if (walking) {
      a[2] += 1.8 * Math.sin(2 * Math.PI * stepF * ti) + 0.6 * Math.sin(4 * Math.PI * stepF * ti + 0.3)
      a[0] += 0.4 * Math.sin(2 * Math.PI * stepF * ti + 1.0)
      w[1] = 40 * Math.cos(2 * Math.PI * stepF * ti)
    }
    for (const [s, e] of [[edges[3], edges[4]], [edges[5], edges[6]]]) {
      if (ti >= s && ti < e) w[0] = (180 / (e - s)) * (1 - Math.cos((2 * Math.PI * (ti - s)) / (e - s)))
    }
    // pitch rate from posture change
    let dAng = 0
    if (ti >= edges[1] && ti < edges[2]) dAng = (80 * Math.PI / 2 / durs[1]) * Math.sin((Math.PI * (ti - edges[1])) / durs[1])
    if (ti >= edges[6] && ti < edges[7]) dAng = -(80 * Math.PI / 2 / durs[6]) * Math.sin((Math.PI * (ti - edges[6])) / durs[6])
    w[1] += dAng
    const ar = apply(R, a), wr = apply(R, w)
    out.push({ t: ti, ax: ar[0] + gauss() * noise, ay: ar[1] + gauss() * noise, az: ar[2] + gauss() * noise, gx: wr[0] + gauss() * 2, gy: wr[1] + gauss() * 2, gz: wr[2] + gauss() * 2 })
  }
  return out
}

function rotvecToMatrix(r: [number, number, number]): number[][] {
  const th = Math.hypot(r[0], r[1], r[2])
  if (th < 1e-9) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const [x, y, z] = [r[0] / th, r[1] / th, r[2] / th]
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ]
}

function apply(R: number[][], v: [number, number, number]): [number, number, number] {
  return [R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2], R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2], R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2]]
}

export { median }
