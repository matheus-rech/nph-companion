// Small DSP toolbox: Butterworth (2nd order biquad) zero-phase filters, peak finding, helpers.

export interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

function biquadLowpass(fc: number, fs: number): Biquad {
  const w0 = 2 * Math.PI * (Math.min(fc, fs / 2 - 1e-3) / fs)
  const q = Math.SQRT1_2
  const alpha = Math.sin(w0) / (2 * q)
  const cosw = Math.cos(w0)
  const a0 = 1 + alpha
  return { b0: (1 - cosw) / 2 / a0, b1: (1 - cosw) / a0, b2: (1 - cosw) / 2 / a0, a1: (-2 * cosw) / a0, a2: (1 - alpha) / a0 }
}

function biquadHighpass(fc: number, fs: number): Biquad {
  const w0 = 2 * Math.PI * (Math.max(fc, 1e-3) / fs)
  const q = Math.SQRT1_2
  const alpha = Math.sin(w0) / (2 * q)
  const cosw = Math.cos(w0)
  const a0 = 1 + alpha
  return { b0: (1 + cosw) / 2 / a0, b1: -(1 + cosw) / a0, b2: (1 + cosw) / 2 / a0, a1: (-2 * cosw) / a0, a2: (1 - alpha) / a0 }
}

function applyBiquad(x: Float64Array, c: Biquad): Float64Array {
  const y = new Float64Array(x.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i]
    const out = c.b0 * v + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2
    x2 = x1; x1 = v; y2 = y1; y1 = out
    y[i] = out
  }
  return y
}

function reflectPad(x: Float64Array, n: number): Float64Array {
  const len = x.length
  n = Math.min(n, len - 1)
  const out = new Float64Array(len + 2 * n)
  for (let i = 0; i < n; i++) out[i] = 2 * x[0] - x[n - i]
  out.set(x, n)
  for (let i = 0; i < n; i++) out[len + n + i] = 2 * x[len - 1] - x[len - 2 - i]
  return out
}

function filtfilt(x: Float64Array, c: Biquad): Float64Array {
  if (x.length < 4) return Float64Array.from(x)
  const pad = Math.min(x.length - 1, 30)
  const padded = reflectPad(x, pad)
  let y = applyBiquad(padded, c)
  y.reverse()
  y = applyBiquad(y, c)
  y.reverse()
  return y.slice(pad, pad + x.length)
}

export function lowpass(x: Float64Array, fc: number, fs: number): Float64Array {
  return filtfilt(x, biquadLowpass(fc, fs))
}

export function highpass(x: Float64Array, fc: number, fs: number): Float64Array {
  return filtfilt(x, biquadHighpass(fc, fs))
}

export function bandpass(x: Float64Array, lo: number, hi: number, fs: number): Float64Array {
  return highpass(lowpass(x, hi, fs), lo, fs)
}

export function findPeaks(x: ArrayLike<number>, opts: { distance?: number; prominence?: number; height?: number } = {}): number[] {
  const n = x.length
  const dist = Math.max(1, Math.floor(opts.distance ?? 1))
  const cands: number[] = []
  for (let i = 1; i < n - 1; i++) {
    if (x[i] > x[i - 1] && x[i] >= x[i + 1]) {
      if (opts.height !== undefined && x[i] < opts.height) continue
      cands.push(i)
    }
  }
  const prom = (i: number): number => {
    // prominence: height above the higher of the two minima found before/after until a higher peak
    let leftMin = x[i]
    for (let j = i - 1; j >= 0; j--) { if (x[j] > x[i]) break; if (x[j] < leftMin) leftMin = x[j] }
    let rightMin = x[i]
    for (let j = i + 1; j < n; j++) { if (x[j] > x[i]) break; if (x[j] < rightMin) rightMin = x[j] }
    return x[i] - Math.max(leftMin, rightMin)
  }
  let list = cands.map((i) => ({ i, p: prom(i), h: x[i] }))
  if (opts.prominence !== undefined) list = list.filter((c) => c.p >= opts.prominence!)
  // enforce min distance: keep highest first
  list.sort((a, b) => b.h - a.h)
  const kept: number[] = []
  for (const c of list) {
    if (kept.every((k) => Math.abs(k - c.i) >= dist)) kept.push(c.i)
  }
  return kept.sort((a, b) => a - b)
}

export function median(a: ArrayLike<number>): number {
  const arr = Array.from(a).sort((x, y) => x - y)
  if (!arr.length) return NaN
  const m = Math.floor(arr.length / 2)
  return arr.length % 2 ? arr[m] : (arr[m - 1] + arr[m]) / 2
}

export function mean(a: ArrayLike<number>): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i]
  return a.length ? s / a.length : NaN
}

export function std(a: ArrayLike<number>): number {
  const m = mean(a)
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2
  return a.length ? Math.sqrt(s / a.length) : NaN
}

export function percentile(a: ArrayLike<number>, p: number): number {
  const arr = Array.from(a).sort((x, y) => x - y)
  if (!arr.length) return NaN
  const idx = (p / 100) * (arr.length - 1)
  const lo = Math.floor(idx), hi = Math.ceil(idx)
  return arr[lo] + (arr[hi] - arr[lo]) * (idx - lo)
}

export function interp(xs: Float64Array, ys: Float64Array, xq: Float64Array): Float64Array {
  const out = new Float64Array(xq.length)
  let j = 0
  for (let i = 0; i < xq.length; i++) {
    const x = xq[i]
    while (j < xs.length - 2 && xs[j + 1] < x) j++
    const x0 = xs[j], x1 = xs[j + 1], y0 = ys[j], y1 = ys[j + 1]
    out[i] = x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
  }
  return out
}

export function segments(mask: ArrayLike<boolean>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let start = -1
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] && start < 0) start = i
    if (!mask[i] && start >= 0) { out.push([start, i]); start = -1 }
  }
  if (start >= 0) out.push([start, mask.length])
  return out
}

export function savgol(x: Float64Array, win: number): Float64Array {
  // quadratic Savitzky-Golay smoothing via least squares over a moving window
  const half = Math.floor(win / 2)
  const n = x.length
  const out = new Float64Array(n)
  // precompute coefficients for quadratic fit (symmetric window)
  const k = Array.from({ length: win }, (_, i) => i - half)
  const s2 = k.reduce((a, v) => a + v * v, 0)
  const s4 = k.reduce((a, v) => a + v ** 4, 0)
  const denom = win * s4 - s2 * s2
  const coef = k.map((v) => (s4 - s2 * v * v) / denom)
  for (let i = 0; i < n; i++) {
    let acc = 0
    for (let j = 0; j < win; j++) {
      let idx = i + k[j]
      if (idx < 0) idx = -idx
      if (idx >= n) idx = 2 * n - idx - 2
      acc += coef[j] * x[Math.max(0, Math.min(n - 1, idx))]
    }
    out[i] = acc
  }
  return out
}
