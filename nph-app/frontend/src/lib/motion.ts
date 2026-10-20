// Motion recording for the instrumented TUG.
//
// Two implementations behind one interface:
//  * WebMotionRecorder   — `devicemotion` events (PWA / browser). Stops when the screen locks.
//  * NativeMotionRecorder — the app-local Capacitor plugin `NativeMotion` (ios/App/App/NativeMotionPlugin.swift):
//    CoreMotion at 100 Hz buffered natively, display blanked by the proximity sensor while the app
//    stays active, plus the motion coprocessor's accelerometer recorder as a safety net if the app is
//    suspended. See deploy/IOS.md.
import { registerPlugin } from '@capacitor/core'
import type { ImuSample } from './types'
import { isNative } from './platform'

export interface Columns { t: number[]; ax: number[]; ay: number[]; az: number[]; gx?: number[]; gy?: number[]; gz?: number[] }

export interface NativeStopResult {
  live: Columns
  recorded: Columns          // accelerometer only (no gx/gy/gz)
  backgroundEntries: number
  backgroundSeconds: number
  maxGapSeconds: number
  recorderNote: string
  hz: number
}

export interface NativeMotionPlugin {
  isAvailable(): Promise<{ deviceMotion: boolean; backgroundRecorder: boolean; recorderAuthorization: string; platform: string }>
  start(opts: { hz?: number; maxSeconds?: number }): Promise<{ startedAt: number; hz: number; backgroundRecorder: boolean; proximityAvailable: boolean }>
  status(): Promise<{ recording: boolean; count: number; elapsed: number; lastSampleT: number; backgroundEntries: number; displayBlanked: boolean }>
  stop(): Promise<NativeStopResult>
}

export const NativeMotion = registerPlugin<NativeMotionPlugin>('NativeMotion')

export interface Recording {
  samples: ImuSample[]
  source: 'web' | 'native'
  /** Seconds of the recording that came from the accelerometer-only background recorder (0 = none). */
  accelOnlySeconds: number
  /** Human-readable notes about what happened (background, gaps, recorder status). */
  notes: string[]
  /** True when a part of the recording has no gyroscope data (turn detection less reliable). */
  degraded: boolean
}

export interface MotionRecorder {
  readonly kind: 'web' | 'native'
  requestPermission(): Promise<boolean>
  start(opts?: { hz?: number; maxSeconds?: number }): Promise<void>
  /** Number of samples captured so far and seconds elapsed. */
  status(): Promise<{ count: number; elapsed: number; displayBlanked?: boolean }>
  stop(): Promise<Recording>
}

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit-tested)

/** Column payload from the native bridge -> ImuSample[] (missing gyro columns become 0). */
export function columnsToSamples(c: Columns | undefined | null): ImuSample[] {
  if (!c || !Array.isArray(c.t)) return []
  const n = c.t.length
  const out: ImuSample[] = new Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = { t: c.t[i], ax: c.ax[i], ay: c.ay[i], az: c.az[i], gx: c.gx?.[i] ?? 0, gy: c.gy?.[i] ?? 0, gz: c.gz?.[i] ?? 0 }
  }
  return out
}

/**
 * Merge the live (full IMU) stream with the accelerometer-only background recording.
 * The live stream is authoritative wherever it exists; recorder samples are used only inside gaps
 * of the live stream longer than `gapS` (default 0.5 s), including a missing head or tail.
 * Returns the merged, time-sorted samples plus how many seconds were filled from the recorder.
 */
export function mergeRecordings(live: ImuSample[], recorded: ImuSample[], opts: { gapS?: number; endT?: number } = {}): { samples: ImuSample[]; filledSeconds: number; gaps: Array<[number, number]> } {
  const gapS = opts.gapS ?? 0.5
  const liveSorted = [...live].sort((a, b) => a.t - b.t)
  const recSorted = [...recorded].sort((a, b) => a.t - b.t)
  if (!recSorted.length) return { samples: liveSorted, filledSeconds: 0, gaps: [] }
  const endT = opts.endT ?? Math.max(liveSorted.at(-1)?.t ?? 0, recSorted.at(-1)?.t ?? 0)

  // Gaps in the live stream: [prevT, nextT] pairs longer than gapS, plus head (0..first) and tail (last..endT).
  const gaps: Array<[number, number]> = []
  if (!liveSorted.length) gaps.push([-Infinity, Infinity])
  else {
    if (liveSorted[0].t > gapS) gaps.push([-Infinity, liveSorted[0].t])
    for (let i = 1; i < liveSorted.length; i++) {
      if (liveSorted[i].t - liveSorted[i - 1].t > gapS) gaps.push([liveSorted[i - 1].t, liveSorted[i].t])
    }
    if (endT - liveSorted[liveSorted.length - 1].t > gapS) gaps.push([liveSorted[liveSorted.length - 1].t, Infinity])
  }
  if (!gaps.length) return { samples: liveSorted, filledSeconds: 0, gaps: [] }

  const fill: ImuSample[] = []
  let gi = 0
  for (const r of recSorted) {
    while (gi < gaps.length && r.t >= gaps[gi][1]) gi++
    if (gi >= gaps.length) break
    if (r.t > gaps[gi][0] && r.t < gaps[gi][1]) fill.push({ ...r, gx: 0, gy: 0, gz: 0 })
  }
  let filledSeconds = 0
  if (fill.length) {
    // seconds actually covered by recorder samples inside gaps (contiguous runs)
    let runStart = fill[0].t, prev = fill[0].t
    for (let i = 1; i < fill.length; i++) {
      if (fill[i].t - prev > gapS) { filledSeconds += prev - runStart; runStart = fill[i].t }
      prev = fill[i].t
    }
    filledSeconds += prev - runStart
  }
  const samples = liveSorted.concat(fill).sort((a, b) => a.t - b.t)
  const finiteGaps = gaps.map(([a, b]) => [Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : endT] as [number, number])
  return { samples, filledSeconds, gaps: finiteGaps }
}

/** Turn a native stop() payload into a Recording (pure). */
export function recordingFromNative(res: NativeStopResult): Recording {
  const live = columnsToSamples(res.live)
  const recorded = columnsToSamples(res.recorded)
  const endT = Math.max(live.at(-1)?.t ?? 0, recorded.at(-1)?.t ?? 0)
  const merged = mergeRecordings(live, recorded, { endT })
  const notes: string[] = [`native CoreMotion ${Math.round(res.hz)} Hz, ${live.length} samples`]
  if (res.backgroundEntries > 0) notes.push(`app suspended ${res.backgroundEntries}× (${res.backgroundSeconds.toFixed(1)} s)`)
  if (res.maxGapSeconds > 0.5) notes.push(`largest gap in live stream ${res.maxGapSeconds.toFixed(1)} s`)
  if (merged.filledSeconds > 0) notes.push(`${merged.filledSeconds.toFixed(1)} s filled from the background accelerometer recorder (no gyroscope)`)
  else if (res.recorderNote !== 'not needed' && res.recorderNote !== 'ok') notes.push(`background recorder: ${res.recorderNote}`)
  return { samples: merged.samples, source: 'native', accelOnlySeconds: merged.filledSeconds, notes, degraded: merged.filledSeconds > 0 }
}

// ---------------------------------------------------------------------------------------------
// Implementations

export class WebMotionRecorder implements MotionRecorder {
  readonly kind = 'web' as const
  private buf: ImuSample[] = []
  private t0 = 0
  private wakeLock: { release: () => Promise<void> } | null = null
  private maxSeconds = 180
  private onMotion = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity, r = e.rotationRate
    if (!a) return
    const t = (performance.now() - this.t0) / 1000
    if (t > this.maxSeconds) return
    this.buf.push({ t, ax: a.x ?? 0, ay: a.y ?? 0, az: a.z ?? 0, gx: r?.beta ?? 0, gy: r?.gamma ?? 0, gz: r?.alpha ?? 0 })
  }

  async requestPermission(): Promise<boolean> {
    const DM = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<'granted' | 'denied' | 'prompt'> } }).DeviceMotionEvent
    if (DM && typeof DM.requestPermission === 'function') {
      // iOS Safari answers 'granted' | 'denied'. Chromium also implements requestPermission() and answers
      // 'prompt' when nothing was decided yet while still delivering events, so only an explicit 'denied'
      // blocks the recording; a missing stream is caught later by the "no motion data" check.
      try { return (await DM.requestPermission()) !== 'denied' } catch { return false }
    }
    return typeof DeviceMotionEvent !== 'undefined'
  }

  async start(opts: { hz?: number; maxSeconds?: number } = {}): Promise<void> {
    this.maxSeconds = opts.maxSeconds ?? 180
    this.buf = []; this.t0 = performance.now()
    try {
      this.wakeLock = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null
    } catch { this.wakeLock = null }
    window.addEventListener('devicemotion', this.onMotion)
  }

  async status() { return { count: this.buf.length, elapsed: (performance.now() - this.t0) / 1000 } }

  async stop(): Promise<Recording> {
    window.removeEventListener('devicemotion', this.onMotion)
    try { await this.wakeLock?.release() } catch { /* ignore */ }
    this.wakeLock = null
    return { samples: this.buf, source: 'web', accelOnlySeconds: 0, degraded: false, notes: [`browser devicemotion, ${this.buf.length} samples${this.wakeLock ? '' : ''}`] }
  }
}

export class NativeMotionRecorder implements MotionRecorder {
  readonly kind = 'native' as const
  constructor(private plugin: NativeMotionPlugin = NativeMotion) {}

  async requestPermission(): Promise<boolean> {
    // CoreMotion device motion needs no prompt; the background recorder prompts (Motion & Fitness) on first use.
    try { return (await this.plugin.isAvailable()).deviceMotion } catch { return false }
  }
  async start(opts: { hz?: number; maxSeconds?: number } = {}): Promise<void> {
    await this.plugin.start({ hz: opts.hz ?? 100, maxSeconds: opts.maxSeconds ?? 180 })
  }
  async status() {
    const s = await this.plugin.status()
    return { count: s.count, elapsed: s.elapsed, displayBlanked: s.displayBlanked }
  }
  async stop(): Promise<Recording> {
    return recordingFromNative(await this.plugin.stop())
  }
}

/** Pick the native recorder inside the iOS shell when the plugin is present, else the web one. */
export async function createMotionRecorder(): Promise<MotionRecorder> {
  // Test hook: end-to-end tests inject a fake bridge to exercise the native UI path in a browser.
  const mock = (globalThis as unknown as { __nphNativeMotionMock?: NativeMotionPlugin }).__nphNativeMotionMock
  if (mock) return new NativeMotionRecorder(mock)
  if (isNative()) {
    try {
      const a = await NativeMotion.isAvailable()
      if (a.deviceMotion) return new NativeMotionRecorder()
    } catch { /* plugin not registered on this platform -> web fallback */ }
  }
  return new WebMotionRecorder()
}
