// brain4care style ICP pulse morphology analysis (TypeScript port of the backend algorithm).
import { bandpass, findPeaks, median, mean, percentile, savgol, std } from './signal'

export const P2P1_NORMAL_MAX = 1.2   // green (preserved): P2/P1 up to this, inclusive
export const P2P1_HIGH = 1.4         // red (reduced): P2/P1 at or above this
export const TTP_ABNORMAL = 0.2      // separate warning only — not part of the P2/P1 band

export interface PulseMeasure { onsetT: number; durationS: number; p1T: number | null; p1Amp: number | null; p2T: number | null; p2Amp: number | null; p3T: number | null; p3Amp: number | null; p2p1: number | null; ttp: number | null; pulseClass: 1 | 2 | 3 | 4 }

export interface IcpResult {
  ok: boolean
  nPulses: number
  heartRateBpm: number | null
  p2p1Mean: number | null
  p2p1Median: number | null
  p2p1Sd: number | null
  ttpMean: number | null
  ttpSd: number | null
  classDistribution: Record<'1' | '2' | '3' | '4', number>
  interpretation: string
  complianceStatus: 'preserved' | 'borderline' | 'reduced' | 'indeterminate'
  flags: string[]
  pulses: PulseMeasure[]
  meanPulse: { t: number[]; amp: number[] }
  filtered: { t: number[]; amp: number[] }
}

// Paper-specified triage bands, not a diagnostic/compliance validation.
export function interpret(p2p1: number | null, ttp: number | null): [string, IcpResult['complianceStatus']] {
  if (p2p1 === null || !Number.isFinite(p2p1) || p2p1 <= 0) return ['Missing or invalid P2/P1 ratio. Enter a finite positive value.', 'indeterminate']
  if (ttp !== null && (!Number.isFinite(ttp) || ttp < 0 || ttp > 1)) return ['Invalid normalised time to peak: use a value from 0 to 1.', 'indeterminate']
  if (p2p1 <= P2P1_NORMAL_MAX) return ['Green screening band (P2/P1 ≤ 1.2). This does not rule out iNPH; assess symptoms and seek specialist review when clinically indicated.', 'preserved']
  if (p2p1 < P2P1_HIGH) return ['Intermediate / unclassified by the paper (1.2 < P2/P1 < 1.4). Review measurement quality and clinical findings; no diagnostic conclusion.', 'borderline']
  return ['Red screening band (P2/P1 ≥ 1.4): prompts further investigation, not an iNPH diagnosis.', 'reduced']
}

export function parseDecimalInput(value: string): number | null {
  const clean = value.trim().replace(',', '.')
  if (!clean) return null
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(clean)) return NaN
  return Number(clean)
}

export function brain4carePdfFields(row: { p2p1?: number | null; ttp?: number | null; duration_min?: number | null }) {
  const field = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
  return { p2p1: field(row.p2p1), ttp: field(row.ttp), durationMin: field(row.duration_min) }
}

function measurePulse(seg: Float64Array, fs: number, onsetT: number, dur: number): PulseMeasure {
  const n = seg.length
  const win = Math.max(5, Math.floor(0.03 * fs) | 1)
  const sm = n > win ? savgol(seg, win) : Float64Array.from(seg)
  let mx = -Infinity, mn = Infinity
  for (const v of sm) { if (v > mx) mx = v; if (v < mn) mn = v }
  const range = mx - mn + 1e-9
  const peaks = findPeaks(sm, { prominence: 0.02 * range })
  const d1 = new Float64Array(n), d2 = new Float64Array(n)
  for (let i = 0; i < n; i++) d1[i] = i === 0 ? sm[1] - sm[0] : i === n - 1 ? sm[n - 1] - sm[n - 2] : (sm[i + 1] - sm[i - 1]) / 2
  for (let i = 0; i < n; i++) d2[i] = i === 0 ? d1[1] - d1[0] : i === n - 1 ? d1[n - 1] - d1[n - 2] : (d1[i + 1] - d1[i - 1]) / 2
  let d2max = 0
  for (const v of d2) d2max = Math.max(d2max, Math.abs(v))
  const neg = Float64Array.from(d2, (v) => -v)
  const shoulders = findPeaks(neg, { prominence: 0.15 * (d2max + 1e-12) }).filter((c) => sm[c] >= 0.25 * range)
  let cands = Array.from(new Set([...peaks, ...shoulders])).sort((a, b) => a - b)
  cands = cands.filter((c) => c >= 0.02 * n && c <= 0.75 * n && sm[c] >= 0.2 * range)
  const merged: number[] = []
  for (const c of cands) {
    if (merged.length && c - merged[merged.length - 1] < 0.04 * fs) { if (sm[c] > sm[merged[merged.length - 1]]) merged[merged.length - 1] = c }
    else merged.push(c)
  }
  cands = merged
  const lim = Math.max(4, Math.floor(0.75 * n))
  let dominant = 0
  for (let i = 1; i < lim; i++) if (sm[i] > sm[dominant]) dominant = i
  const ttp = Math.round((dominant / n) * 1000) / 1000
  if (!cands.length) return { onsetT, durationS: dur, p1T: null, p1Amp: null, p2T: dominant / fs, p2Amp: sm[dominant], p3T: null, p3Amp: null, p2p1: null, ttp, pulseClass: 4 }
  let p1: number | null = cands.find((c) => c <= 0.35 * n) ?? null
  const later = cands.filter((c) => p1 !== null && c > p1 + 0.04 * fs && c <= 0.62 * n)
  let p2: number | null = later.length ? later.reduce((a, b) => (sm[b] > sm[a] ? b : a)) : null
  const p3: number | null = cands.find((c) => p2 !== null && c > p2 + 0.04 * fs) ?? null
  if (p1 !== null && p2 === null && cands.length === 1 && p1 > 0.25 * n) { p2 = p1; p1 = null }
  const amp = (i: number | null) => (i === null ? null : sm[i])
  const ratio = p1 !== null && p2 !== null && sm[p1] > 0 ? sm[p2] / sm[p1] : null
  const cls: PulseMeasure['pulseClass'] = ratio === null ? 4 : ratio < 0.95 ? 1 : ratio <= 1.05 ? 2 : 3
  return { onsetT, durationS: dur, p1T: p1 === null ? null : p1 / fs, p1Amp: amp(p1), p2T: p2 === null ? null : p2 / fs, p2Amp: amp(p2), p3T: p3 === null ? null : p3 / fs, p3Amp: amp(p3), p2p1: ratio === null ? null : Math.round(ratio * 1000) / 1000, ttp, pulseClass: cls }
}

export function analyzeWaveform(tIn: ArrayLike<number>, ampIn: ArrayLike<number>, fsHint?: number): IcpResult {
  const flags: string[] = []
  const fail = (msg: string, extra: string[] = []): IcpResult => ({ ok: false, nPulses: 0, heartRateBpm: null, p2p1Mean: null, p2p1Median: null, p2p1Sd: null, ttpMean: null, ttpSd: null, classDistribution: { '1': 0, '2': 0, '3': 0, '4': 0 }, interpretation: msg, complianceStatus: 'indeterminate', flags: [...flags, ...extra], pulses: [], meanPulse: { t: [], amp: [] }, filtered: { t: [], amp: [] } })
  if (tIn.length < 50 || tIn.length !== ampIn.length) return fail('Waveform too short.', ['Need at least 50 samples.'])
  const idx = Array.from({ length: tIn.length }, (_, i) => i).sort((a, b) => tIn[a] - tIn[b])
  const t = Float64Array.from(idx, (i) => tIn[i])
  const x = Float64Array.from(idx, (i) => ampIn[i])
  const fs = fsHint ?? (t.length - 1) / Math.max(t[t.length - 1] - t[0], 1e-6)
  if (fs < 50) flags.push(`Sample rate ${fs.toFixed(0)} Hz is low for peak morphology (100 Hz or more recommended).`)
  const y = bandpass(x, 0.5, Math.min(15, fs / 2 - 1), fs)
  const dy = new Float64Array(y.length)
  for (let i = 0; i < y.length; i++) dy[i] = (i === 0 ? y[1] - y[0] : i === y.length - 1 ? y[i] - y[i - 1] : (y[i + 1] - y[i - 1]) / 2) * fs
  const up = findPeaks(dy, { distance: 0.4 * fs, prominence: percentile(dy, 90) * 0.4 })
  if (up.length < 3) return fail('Could not find cardiac pulses.', ['Fewer than 3 pulses detected.'])
  const onsets: number[] = []
  for (const p of up) {
    const a = Math.max(0, p - Math.floor(0.25 * fs))
    const b = Math.min(y.length - 1, p + Math.floor(0.3 * fs))
    let trough = a
    for (let q = a; q <= p; q++) if (y[q] < y[trough]) trough = q
    let mx = -Infinity
    for (let q = trough; q <= b; q++) mx = Math.max(mx, y[q])
    const thr = y[trough] + 0.04 * (mx - y[trough])
    let foot = trough
    for (let q = p; q >= trough; q--) if (y[q] <= thr) { foot = q; break }
    onsets.push(foot)
  }
  const uniq = Array.from(new Set(onsets)).sort((a, b) => a - b)
  const ibi = uniq.slice(1).map((v, i) => t[v] - t[uniq[i]])
  const hr = ibi.length ? 60 / median(ibi) : null
  const pulses: PulseMeasure[] = []
  const classes: IcpResult['classDistribution'] = { '1': 0, '2': 0, '3': 0, '4': 0 }
  const segLen = Math.floor(median(uniq.slice(1).map((v, i) => v - uniq[i])))
  const stack: Float64Array[] = []
  for (let i = 0; i < uniq.length - 1; i++) {
    const a = uniq[i], b = uniq[i + 1]
    if (b - a < 0.3 * fs || b - a > 2.0 * fs) continue
    const seg = Float64Array.from(y.slice(a, b), (v) => v - y[a])
    const pm = measurePulse(seg, fs, t[a], (b - a) / fs)
    pulses.push(pm)
    classes[String(pm.pulseClass) as '1' | '2' | '3' | '4']++
    if (seg.length >= segLen && segLen > 2) {
      const res = new Float64Array(segLen)
      for (let q = 0; q < segLen; q++) {
        const pos = (q * (seg.length - 1)) / (segLen - 1)
        const lo = Math.floor(pos), hi = Math.min(seg.length - 1, lo + 1)
        res[q] = seg[lo] + (seg[hi] - seg[lo]) * (pos - lo)
      }
      stack.push(res)
    }
    if (pulses.length >= 400) break
  }
  let vals = pulses.map((p) => p.p2p1).filter((v): v is number => v !== null)
  const ttps = pulses.map((p) => p.ttp).filter((v): v is number => v !== null)
  if (vals.length >= 5) { const lo = percentile(vals, 5), hi = percentile(vals, 95); vals = vals.filter((v) => v >= lo && v <= hi) }
  const p2p1Mean = vals.length ? mean(vals) : null
  const ttpMean = ttps.length ? mean(ttps) : null
  if (pulses.length < 10) flags.push('Fewer than 10 usable pulses; brain4care reports use several minutes of recording.')
  const [interp, status] = interpret(p2p1Mean, ttpMean)
  const meanPulse = { t: [] as number[], amp: [] as number[] }
  if (stack.length) {
    for (let q = 0; q < segLen; q++) { meanPulse.t.push(q / fs); meanPulse.amp.push(mean(stack.map((s) => s[q]))) }
  }
  const dsF = Math.max(1, Math.floor(fs / 100))
  const filtered = { t: [] as number[], amp: [] as number[] }
  for (let q = 0; q < y.length && filtered.t.length < 3000; q += dsF) { filtered.t.push(t[q]); filtered.amp.push(y[q]) }
  const r3 = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000)
  return {
    ok: vals.length > 0, nPulses: pulses.length, heartRateBpm: hr === null ? null : Math.round(hr * 10) / 10,
    p2p1Mean: r3(p2p1Mean), p2p1Median: vals.length ? r3(median(vals)) : null, p2p1Sd: vals.length > 1 ? r3(std(vals)) : null,
    ttpMean: r3(ttpMean), ttpSd: ttps.length > 1 ? r3(std(ttps)) : null, classDistribution: classes, interpretation: interp,
    complianceStatus: status, flags, pulses: pulses.slice(0, 60), meanPulse, filtered,
  }
}

export function syntheticWaveform(p2p1 = 0.8, hrBpm = 70, durationS = 60, fs = 200, seed = 0, noise = 0.02): { t: number[]; amp: number[] } {
  let s = seed + 7
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
  const gauss = () => { const u1 = Math.max(rnd(), 1e-9), u2 = rnd(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) }
  const period = 60 / hrBpm
  const env = (c: number) => Math.exp(-1.2 * c)
  const bump = (ph: number, c: number, w: number, a: number) => a * Math.exp(-0.5 * ((ph - c) / w) ** 2)
  const t: number[] = [], amp: number[] = []
  for (let ti = 0; ti < durationS; ti += 1 / fs) {
    const ph = (ti % period) / period
    let v = bump(ph, 0.12, 0.045, 1 / env(0.12)) + bump(ph, 0.3, 0.06, p2p1 / env(0.3)) + bump(ph, 0.5, 0.06, (0.55 * Math.min(p2p1, 1)) / env(0.5))
    v *= Math.exp(-1.2 * ph)
    v += 0.3 * Math.sin(2 * Math.PI * 0.25 * ti) + gauss() * noise
    t.push(ti); amp.push(v)
  }
  return { t, amp }
}

export function parseWaveformText(raw: string, fsHint?: number): { t: number[]; amp: number[] } {
  const rows: number[][] = []
  for (const line of raw.split(/\r?\n/)) {
    const parts = line.trim().replace(/;/g, ',').replace(/\t/g, ',').split(',').filter((p) => p !== '')
    if (!parts.length) continue
    const vals = parts.map(Number)
    if (vals.some((v) => Number.isNaN(v))) continue
    rows.push(vals)
  }
  if (!rows.length) return { t: [], amp: [] }
  const width = Math.min(...rows.map((r) => r.length))
  if (width >= 2) {
    let t = rows.map((r) => r[0])
    const amp = rows.map((r) => r[1])
    const dts = t.slice(1).map((v, i) => v - t[i])
    if (Math.max(...t) > 1e6) t = t.map((v) => (v - t[0]) / 1000)
    else if (median(dts) > 0.5) t = t.map((v) => v / 1000)
    return { t, amp }
  }
  const fs = fsHint ?? 200
  return { t: rows.map((_, i) => i / fs), amp: rows.map((r) => r[0]) }
}
