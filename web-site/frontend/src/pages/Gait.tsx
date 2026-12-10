import { useEffect, useRef, useState } from 'react'
import { LineChart } from '../components/Chart'
import { Alert, Badge, Card, Ref, Stat, dateStr, fmt, pct } from '../components/ui'
import { apiPost } from '../lib/api'
import { useApp } from '../lib/context'
import { addRecord, deleteRecord, listRecords } from '../lib/db'
import { analyzeTug, manualGaitResult, syntheticTug, tapTestResponse, type TugResult } from '../lib/tug'
import { phaseLabel, phaseMatches, type AssessmentRecord, type ImuSample } from '../lib/types'

type Stage = 'idle' | 'countdown' | 'recording' | 'done'

const PHASE_COLORS: Record<string, string> = { sit_to_stand: '#fbbf24', walk_out: '#38bdf8', turn_1: '#f472b6', walk_back: '#60a5fa', turn_2: '#f472b6', sit_down: '#a3e635' }

async function requestMotionPermission(): Promise<boolean> {
  const DM = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<'granted' | 'denied'> } }).DeviceMotionEvent
  if (DM && typeof DM.requestPermission === 'function') {
    try { return (await DM.requestPermission()) === 'granted' } catch { return false }
  }
  return typeof DeviceMotionEvent !== 'undefined'
}

function beep(freq = 880, ms = 150) {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AC()
    const o = ctx.createOscillator(); const g = ctx.createGain()
    o.frequency.value = freq; o.connect(g); g.connect(ctx.destination); g.gain.value = 0.2
    o.start(); setTimeout(() => { o.stop(); void ctx.close() }, ms)
  } catch { /* ignore */ }
  if (navigator.vibrate) navigator.vibrate(ms)
}

export default function GaitPage() {
  const { patient, phase, apiOnline } = useApp()
  const [stage, setStage] = useState<Stage>('idle')
  const [count, setCount] = useState(3)
  const [elapsed, setElapsed] = useState(0)
  const [samples, setSamples] = useState<ImuSample[]>([])
  const [result, setResult] = useState<TugResult | null>(null)
  const [walkway, setWalkway] = useState(3)
  const [rate, setRate] = useState(0)
  const [err, setErr] = useState('')
  const [manualTime, setManualTime] = useState('')
  const [gaitGrade, setGaitGrade] = useState('')
  const [manualSaved, setManualSaved] = useState('')
  const [history, setHistory] = useState<AssessmentRecord<TugResult>[]>([])
  const [serverResult, setServerResult] = useState<Record<string, unknown> | null>(null)
  const buf = useRef<ImuSample[]>([])
  const t0 = useRef(0)
  const timer = useRef<number | null>(null)
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null)

  const loadHistory = async () => { if (patient) setHistory(await listRecords<TugResult>(patient.code, 'gait')) }
  useEffect(() => { void loadHistory() }, [patient?.code])

  const onMotion = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity, r = e.rotationRate
    if (!a) return
    const t = (performance.now() - t0.current) / 1000
    buf.current.push({ t, ax: a.x ?? 0, ay: a.y ?? 0, az: a.z ?? 0, gx: r?.beta ?? 0, gy: r?.gamma ?? 0, gz: r?.alpha ?? 0 })
  }

  const start = async () => {
    setErr(''); setResult(null); setServerResult(null)
    const ok = await requestMotionPermission()
    if (!ok) { setErr('Motion sensor permission denied. On iOS open the app from Safari (or the home screen) and allow Motion & Orientation.'); return }
    try { wakeLock.current = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null } catch { /* ignore */ }
    setStage('countdown'); setCount(3)
    let c = 3
    beep(660)
    const iv = window.setInterval(() => {
      c -= 1; setCount(c)
      if (c > 0) beep(660)
      else {
        window.clearInterval(iv)
        buf.current = []; t0.current = performance.now()
        window.addEventListener('devicemotion', onMotion)
        setStage('recording')
        beep(880, 300)
        // patient must stay seated 2 s after the first beep; the "go" signal comes at 2 s
        setTimeout(() => beep(1200, 500), 2000)
        timer.current = window.setInterval(() => {
          const el = (performance.now() - t0.current) / 1000
          setElapsed(el); setRate(buf.current.length / Math.max(el, 0.1))
          if (el > 120) void stop()
        }, 100)
      }
    }, 1000)
  }

  const stop = async () => {
    window.removeEventListener('devicemotion', onMotion)
    if (timer.current) window.clearInterval(timer.current)
    try { await wakeLock.current?.release() } catch { /* ignore */ }
    const s = buf.current
    setSamples(s)
    setStage('done')
    if (s.length < 40) { setErr('No motion data received. The browser did not deliver sensor events (check permissions / HTTPS).'); return }
    try { setResult(analyzeTug(s, walkway)) } catch (e) { setErr(`Analysis failed: ${(e as Error).message}`) }
  }

  const demo = () => {
    const s = syntheticTug({ walkS: 6.5, cadence: 82, turnS: 3.6, seed: 11 })
    setSamples(s); setStage('done'); setErr(''); setServerResult(null)
    setResult(analyzeTug(s, walkway))
  }

  const save = async () => {
    if (!patient || !result) return
    await addRecord<TugResult>({ patientCode: patient.code, kind: 'gait', phase, createdAt: Date.now(), payload: { ...result, series: { t: [], theta: [], yaw: [], step: [], stepTimes: result.series.stepTimes } } })
    await loadHistory()
    setStage('idle'); setResult(null)
  }

  const saveExaminer = async () => {
    if (!patient || gaitGrade === '') return
    try {
      const value = manualTime.trim() === '' ? null : Number(manualTime.replace(',', '.'))
      const payload = manualGaitResult(value, Number(gaitGrade))
      await addRecord<TugResult>({ patientCode: patient.code, kind: 'gait', phase, createdAt: Date.now(), payload })
      await loadHistory(); setManualSaved(`Saved examiner gait assessment for ${patient.code} (${phaseLabel(phase)}).`); setErr(''); setManualTime(''); setGaitGrade('')
    } catch (e) { setErr((e as Error).message) }
  }

  const analyzeOnServer = async () => {
    try {
      const r = await apiPost<Record<string, unknown>>('/api/gait/tug/analyze', { samples, walkway_m: walkway, include_series: false })
      setServerResult(r)
    } catch (e) { setErr((e as Error).message) }
  }

  const exportRaw = () => {
    const csv = ['t,ax,ay,az,gx,gy,gz', ...samples.map((s) => `${s.t.toFixed(4)},${s.ax.toFixed(4)},${s.ay.toFixed(4)},${s.az.toFixed(4)},${s.gx.toFixed(3)},${s.gy.toFixed(3)},${s.gz.toFixed(3)}`)].join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `tug-${patient?.code ?? 'demo'}-${Date.now()}.csv`; a.click()
  }

  const baseline = history.find((h) => phaseMatches(h.phase, 'pre_tap_test'))
  const comparison = result && baseline && !phaseMatches(phase, 'pre_tap_test') ? tapTestResponse(baseline.payload, result) : null

  return (
    <>
      <Card title="Examiner gait assessment">
        <p className="muted small">Record the paper's iNPHGS gait grade. Optional TUG time is measured by the examiner, not inferred from the grade. Do not attempt TUG if walking is unsafe.</p>
        <div className="grid2"><div><label htmlFor="gait-grade">iNPHGS gait grade</label><select id="gait-grade" value={gaitGrade} onChange={e => {setGaitGrade(e.target.value);setManualSaved('')}}><option value="">Not assessed</option>{['0 · Normal','1 · Complaints of instability','2 · Walks without supportive devices','3 · Walks with supportive devices','4 · Unable to walk'].map((label,i)=><option key={i} value={i}>{label}</option>)}</select></div>
        <div><label htmlFor="manual-tug">Examiner TUG time (seconds, optional)</label><input id="manual-tug" inputMode="decimal" value={manualTime} onChange={e=>setManualTime(e.target.value)} placeholder="e.g. 20.0" /></div></div>
        <button onClick={()=>void saveExaminer()} disabled={!patient || gaitGrade === ''}>Save examiner gait</button>
        {manualSaved && <Alert tone="good">{manualSaved}</Alert>}
      </Card>
      <Card title="Instrumented Timed Up and Go">
        <p className="muted small">Put the phone in the <b>front trouser pocket</b> (either side, any orientation, screen off is fine). Patient sits on a standard chair with arms resting. After the countdown, a long beep starts the recording: stay seated and still. Two seconds later a high beep says <b>go</b>: stand up, walk {walkway} m at a comfortable pace, turn, walk back, turn and sit down. Then the examiner presses Stop.</p>
        <div className="grid2">
          <div><label>Walkway (m)</label><input type="number" step="0.5" value={walkway} onChange={(e) => setWalkway(parseFloat(e.target.value) || 3)} /></div>
          <div><label>Phase</label><div className="chip on" style={{ marginTop: 6 }}>{phaseLabel(phase)}</div></div>
        </div>
        {stage === 'idle' && <div className="row" style={{ marginTop: 12 }}>
          <button className="big" onClick={() => void start()} disabled={!patient}>{patient ? 'Start TUG recording' : 'Select a patient first'}</button>
          <button className="secondary" onClick={demo}>Load demo recording</button>
        </div>}
        {stage === 'countdown' && <div className="big-timer">{count}</div>}
        {stage === 'recording' && <>
          <div className="big-timer">{elapsed.toFixed(1)}<span className="small muted"> s</span></div>
          <p className="center muted small">{rate.toFixed(0)} samples/s · {elapsed < 2 ? 'stay seated…' : 'GO'}</p>
          <button className="big danger" onClick={() => void stop()}>Stop</button>
        </>}
        {err && <Alert tone="bad">{err}</Alert>}
      </Card>

      {result && <Card title="Result">
        {!result.ok && <Alert tone="bad">Analysis could not segment the test. {result.flags.join(' ')}</Alert>}
        <div className="grid3">
          <Stat label="TUG time" value={fmt(result.totalTimeS, 2)} unit="s" tone={result.totalTimeS === null ? undefined : result.totalTimeS > 13.5 ? 'bad' : result.totalTimeS > 12 ? 'warn' : 'good'} />
          <Stat label="Steps" value={result.stepsTotal} />
          <Stat label="Cadence" value={fmt(result.cadence, 0)} unit="/min" tone={result.cadence !== null && result.cadence < 100 ? 'warn' : undefined} />
          <Stat label="Gait speed" value={fmt(result.gaitSpeedMs, 2)} unit="m/s" tone={result.gaitSpeedMs !== null && result.gaitSpeedMs < 0.8 ? 'warn' : undefined} />
          <Stat label="Turn steps" value={result.turn1Steps} tone={result.turn1Steps >= 3 ? 'warn' : undefined} />
          <Stat label="Step time CV" value={fmt(result.stepTimeCv, 1)} unit="%" tone={result.stepTimeCv !== null && result.stepTimeCv > 10 ? 'warn' : undefined} />
          <Stat label="Sit to stand" value={fmt(result.sitToStandS, 2)} unit="s" />
          <Stat label="Turn 1" value={fmt(result.turn1DurationS, 2)} unit="s" />
          <Stat label="Sit down" value={fmt(result.sitDownS, 2)} unit="s" />
        </div>
        <div className="phases">
          {result.phases.map((p) => <div key={p.name} style={{ flex: Math.max(p.duration, 0.2), background: PHASE_COLORS[p.name] }} title={`${p.name} ${p.duration}s`}>{p.name.replace(/_/g, ' ')}</div>)}
        </div>
        {result.series.t.length > 0 && <>
          <LineChart height={150} yLabel="thigh angle (deg)" xLabel="s" series={[{ x: result.series.t, y: result.series.theta, color: '#fbbf24' }]} spans={result.phases.map((p) => ({ from: p.start, to: p.end, color: PHASE_COLORS[p.name] }))} />
          <LineChart height={130} yLabel="yaw rate (deg/s)" xLabel="s" series={[{ x: result.series.t, y: result.series.yaw, color: '#f472b6' }]} markers={result.series.stepTimes.map((x) => ({ x, color: '#38bdf8' }))} />
        </>}
        <div className="row" style={{ marginTop: 6 }}>
          {Object.entries(result.indicators).filter(([, v]) => v).map(([k]) => <Badge key={k} tone="warn">{k.replace(/_/g, ' ')}</Badge>)}
          {result.flags.map((f) => <Badge key={f} tone="bad">{f}</Badge>)}
        </div>
        {comparison && <Alert tone={comparison.responder ? 'good' : 'warn'}>
          Versus baseline ({dateStr(baseline!.createdAt)}): TUG time {pct(comparison.metrics.totalTimeS?.changePct)}, steps {pct(comparison.metrics.stepsTotal?.changePct)}, cadence {pct(comparison.metrics.cadence?.changePct)}. {comparison.responder ? 'Meets tap test responder criteria (≥10% or ≥5 s faster TUG, or ≥20% fewer steps).' : 'Does not meet the usual responder criteria.'}
        </Alert>}
        <div className="row" style={{ marginTop: 10 }}>
          <button onClick={() => void save()} disabled={!patient}>Save as {phaseLabel(phase)}</button>
          <button className="secondary" onClick={exportRaw}>Export raw IMU CSV</button>
          {apiOnline && <button className="secondary" onClick={() => void analyzeOnServer()}>Re-analyze on server</button>}
          <button className="secondary" onClick={() => { setStage('idle'); setResult(null) }}>Discard</button>
        </div>
        {serverResult && <p className="muted small">Server: TUG {String(serverResult.total_time_s)} s, {String(serverResult.steps_total)} steps, cadence {String(serverResult.cadence_steps_per_min)} /min.</p>}
        <Ref>Cut-offs: TUG &gt; 12 s fall risk (Bischoff 2003), &gt; 13.5 s high risk (Shumway-Cook 2000). iNPH gait: short steps, wide base, low cadence, ≥3 steps to turn (en bloc), speed −60% vs controls (Wang 2025). Tap test responder: TUG ≥10% faster or ≥5 s (Ishikawa 2016), 10 m walk ≥20% fewer steps / faster (Japanese guidelines 3rd ed.).</Ref>
      </Card>}

      {patient && <Card title={`History · ${patient.code}`}>
        {!history.length && <p className="muted small">No TUG recordings yet.</p>}
        <table><tbody>
          {history.map((h) => <tr key={h.id}>
            <td><b>{phaseLabel(h.phase)}</b><br /><span className="muted small">{dateStr(h.createdAt)}</span></td>
            <td>{fmt(h.payload.totalTimeS, 1)} s<br /><span className="muted small">{h.payload.source === 'manual' ? `Examiner · iNPHGS gait ${h.payload.inphgsGait}/4 · sensor metrics not measured` : `${h.payload.stepsTotal} steps · ${fmt(h.payload.cadence, 0)}/min · turn ${h.payload.turn1Steps} steps`}</span></td>
            <td><button className="secondary small" onClick={() => { if (confirm('Delete record?')) void deleteRecord(h.id!).then(loadHistory) }}>✕</button></td>
          </tr>)}
        </tbody></table>
        {(() => {
          const b = history.find((h) => phaseMatches(h.phase, 'pre_tap_test')), p = history.find((h) => h.phase === 'post_tap_test')
          if (!b || !p) return null
          const c = tapTestResponse(b.payload, p.payload)
          return <Alert tone={c.responder ? 'good' : 'warn'}>Tap test: TUG {pct(c.metrics.totalTimeS?.changePct)} ({fmt(c.metrics.totalTimeS?.pre, 1)} → {fmt(c.metrics.totalTimeS?.post, 1)} s), steps {pct(c.metrics.stepsTotal?.changePct)}, speed {pct(c.metrics.gaitSpeedMs?.changePct)} · <b>{c.responder ? 'responder' : 'non responder'}</b></Alert>
        })()}
      </Card>}
    </>
  )
}
