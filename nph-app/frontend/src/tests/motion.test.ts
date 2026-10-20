import { describe, expect, it, vi } from 'vitest'

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
  registerPlugin: () => ({}),
}))

import { columnsToSamples, mergeRecordings, recordingFromNative, NativeMotionRecorder, type NativeStopResult } from '../lib/motion'
import { analyzeTug, syntheticTug } from '../lib/tug'
import type { ImuSample } from '../lib/types'

const cols = (s: ImuSample[], gyro = true) => ({
  t: s.map((x) => x.t), ax: s.map((x) => x.ax), ay: s.map((x) => x.ay), az: s.map((x) => x.az),
  ...(gyro ? { gx: s.map((x) => x.gx), gy: s.map((x) => x.gy), gz: s.map((x) => x.gz) } : {}),
})

describe('columnsToSamples', () => {
  it('rebuilds samples and zero-fills missing gyro columns', () => {
    const s = columnsToSamples({ t: [0, 0.01], ax: [1, 2], ay: [3, 4], az: [9.8, 9.7] })
    expect(s).toHaveLength(2)
    expect(s[1]).toEqual({ t: 0.01, ax: 2, ay: 4, az: 9.7, gx: 0, gy: 0, gz: 0 })
  })
  it('tolerates an empty / missing payload', () => {
    expect(columnsToSamples(undefined)).toEqual([])
    expect(columnsToSamples({ t: [], ax: [], ay: [], az: [] })).toEqual([])
  })
})

describe('mergeRecordings', () => {
  const full = syntheticTug({ walkS: 6, cadence: 80, turnS: 3, seed: 3, fs: 100 })
  const total = full.at(-1)!.t

  it('returns the live stream untouched when there is no gap', () => {
    const rec = full.filter((_, i) => i % 2 === 0) // 50 Hz accel-only shadow
    const m = mergeRecordings(full, rec)
    expect(m.samples).toHaveLength(full.length)
    expect(m.filledSeconds).toBe(0)
    expect(m.gaps).toEqual([])
  })

  it('fills only the gap, with gyro zeroed, and reports its length', () => {
    const live = full.filter((s) => s.t < 4 || s.t > 9)            // app suspended between 4 s and 9 s
    const rec = full.filter((_, i) => i % 2 === 0)                  // recorder covered everything at 50 Hz
    const m = mergeRecordings(live, rec)
    expect(m.gaps).toHaveLength(1)
    expect(m.gaps[0][0]).toBeCloseTo(4, 1)
    expect(m.gaps[0][1]).toBeCloseTo(9, 1)
    expect(m.filledSeconds).toBeGreaterThan(4.5)
    expect(m.filledSeconds).toBeLessThan(5.1)
    const inside = m.samples.filter((s) => s.t > 4 && s.t < 9)
    expect(inside.length).toBeGreaterThan(200)                      // ~5 s * 50 Hz
    expect(inside.every((s) => s.gx === 0 && s.gy === 0 && s.gz === 0)).toBe(true)
    const outside = m.samples.filter((s) => s.t <= 4 || s.t >= 9)
    expect(outside.some((s) => s.gz !== 0)).toBe(true)              // live gyro kept
    // strictly increasing time
    for (let i = 1; i < m.samples.length; i++) expect(m.samples[i].t).toBeGreaterThanOrEqual(m.samples[i - 1].t)
  })

  it('fills a missing tail up to endT (app suspended until Stop)', () => {
    const live = full.filter((s) => s.t < 5)
    const rec = full.filter((_, i) => i % 2 === 0)
    const m = mergeRecordings(live, rec, { endT: total })
    expect(m.gaps[0][0]).toBeCloseTo(5, 1)
    expect(m.gaps[0][1]).toBeCloseTo(total, 1)
    expect(m.samples.at(-1)!.t).toBeGreaterThan(total - 0.1)
  })

  it('uses the recorder alone when the live stream is empty', () => {
    const rec = full.filter((_, i) => i % 2 === 0)
    const m = mergeRecordings([], rec)
    expect(m.samples).toHaveLength(rec.length)
    expect(m.filledSeconds).toBeGreaterThan(total - 0.5)
  })

  it('a gap filled from the recorder still yields a usable TUG analysis', () => {
    const live = full.filter((s) => s.t < 3 || s.t > 7)
    const rec = full.filter((_, i) => i % 2 === 0)
    const merged = mergeRecordings(live, rec).samples
    const r = analyzeTug(merged, 3)
    const ref = analyzeTug(full, 3)
    expect(r.ok).toBe(true)
    expect(r.totalTimeS).not.toBeNull()
    expect(Math.abs((r.totalTimeS ?? 0) - (ref.totalTimeS ?? 0))).toBeLessThan(1.0)
  })
})

describe('recordingFromNative', () => {
  const full = syntheticTug({ walkS: 6, cadence: 80, turnS: 3, seed: 5, fs: 100 })
  const base: NativeStopResult = { live: cols(full), recorded: { t: [], ax: [], ay: [], az: [] }, backgroundEntries: 0, backgroundSeconds: 0, maxGapSeconds: 0.01, recorderNote: 'not needed', hz: 100 }

  it('clean foreground recording: not degraded, one note', () => {
    const r = recordingFromNative(base)
    expect(r.source).toBe('native')
    expect(r.degraded).toBe(false)
    expect(r.accelOnlySeconds).toBe(0)
    expect(r.samples).toHaveLength(full.length)
    expect(r.notes[0]).toMatch(/native CoreMotion 100 Hz/)
  })

  it('suspended recording: gap filled, degraded flag and notes set', () => {
    const live = full.filter((s) => s.t < 4 || s.t > 8)
    const rec = full.filter((_, i) => i % 2 === 0)
    const r = recordingFromNative({ ...base, live: cols(live), recorded: cols(rec, false), backgroundEntries: 1, backgroundSeconds: 4.1, maxGapSeconds: 4.0, recorderNote: 'ok' })
    expect(r.degraded).toBe(true)
    expect(r.accelOnlySeconds).toBeGreaterThan(3.5)
    expect(r.notes.join(' ')).toMatch(/suspended 1×/)
    expect(r.notes.join(' ')).toMatch(/filled from the background accelerometer recorder/)
  })

  it('suspended but recorder unavailable: keeps live data and explains', () => {
    const live = full.filter((s) => s.t < 4 || s.t > 8)
    const r = recordingFromNative({ ...base, live: cols(live), backgroundEntries: 1, backgroundSeconds: 4, maxGapSeconds: 4, recorderNote: 'no recorder data (permission denied or not yet available)' })
    expect(r.degraded).toBe(false)
    expect(r.samples).toHaveLength(live.length)
    expect(r.notes.join(' ')).toMatch(/background recorder: no recorder data/)
  })
})

describe('NativeMotionRecorder over a fake bridge', () => {
  it('drives start/status/stop and converts the payload', async () => {
    const full = syntheticTug({ walkS: 5, cadence: 85, turnS: 3, seed: 9, fs: 100 })
    const calls: string[] = []
    const fake = {
      isAvailable: async () => { calls.push('isAvailable'); return { deviceMotion: true, backgroundRecorder: true, recorderAuthorization: 'authorized', platform: 'ios' } },
      start: async (o: { hz?: number }) => { calls.push(`start:${o.hz}`); return { startedAt: 0, hz: o.hz ?? 100, backgroundRecorder: true, proximityAvailable: true } },
      status: async () => { calls.push('status'); return { recording: true, count: 123, elapsed: 1.23, lastSampleT: 1.22, backgroundEntries: 0, displayBlanked: true } },
      stop: async () => { calls.push('stop'); return { live: cols(full), recorded: { t: [], ax: [], ay: [], az: [] }, backgroundEntries: 0, backgroundSeconds: 0, maxGapSeconds: 0.01, recorderNote: 'not needed', hz: 100 } },
    }
    const r = new NativeMotionRecorder(fake)
    expect(r.kind).toBe('native')
    expect(await r.requestPermission()).toBe(true)
    await r.start({ hz: 100 })
    const st = await r.status()
    expect(st.count).toBe(123); expect(st.displayBlanked).toBe(true)
    const rec = await r.stop()
    expect(rec.samples).toHaveLength(full.length)
    expect(analyzeTug(rec.samples, 3).ok).toBe(true)
    expect(calls).toEqual(['isAvailable', 'start:100', 'status', 'stop'])
  })
})

describe('CoreMotion -> DOM convention (mirrors NativeMotionPlugin.swift)', () => {
  // The Swift plugin applies: a_dom = -(user + gravity) * 9.80665 ; rot_dom = rad/s * 180/pi.
  const g = 9.80665, rad2deg = 180 / Math.PI
  const toDom = (user: number[], grav: number[], rot: number[]) => ({
    ax: -(user[0] + grav[0]) * g, ay: -(user[1] + grav[1]) * g, az: -(user[2] + grav[2]) * g,
    gx: rot[0] * rad2deg, gy: rot[1] * rad2deg, gz: rot[2] * rad2deg,
  })
  it('phone lying flat, screen up: CoreMotion gravity z = -1 g -> DOM az = +9.81 (what Safari reports)', () => {
    const d = toDom([0, 0, 0], [0, 0, -1], [0, 0, 0])
    expect(d.az).toBeCloseTo(9.80665, 4); expect(d.ax).toBeCloseTo(0); expect(d.ay).toBeCloseTo(0)
  })
  it('phone upright in a pocket (gravity along -y in CoreMotion) -> DOM ay = +9.81, as the web path sees it', () => {
    const d = toDom([0, 0, 0], [0, -1, 0], [0, 0, 0])
    expect(d.ay).toBeCloseTo(9.80665, 4)
  })
  it('rotation: 1 rad/s about z -> 57.3 deg/s on gz (alpha)', () => {
    expect(toDom([0, 0, 0], [0, 0, -1], [0, 0, 1]).gz).toBeCloseTo(57.2958, 3)
  })
})
