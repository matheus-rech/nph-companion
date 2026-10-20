import { useEffect, useState } from 'react'
import { LineChart } from '../components/Chart'
import { Alert, Badge, Card, Ref, Stat, dateStr, fmt } from '../components/ui'
import { useApp } from '../lib/context'
import { addRecord, deleteRecord, listRecords } from '../lib/db'
import { apiFetch } from '../lib/api'
import { analyzeWaveform, interpret, isPdfRowSaved, parseWaveformText, pdfRowKey, syntheticWaveform, type IcpResult } from '../lib/icp'
import { phaseLabel, phaseMatches, type AssessmentRecord } from '../lib/types'

type Position = 'lying' | 'sitting' | 'standing'
export interface IcpRecordPayload { source: 'manual' | 'waveform' | 'pdf_report'; position: Position; p2p1: number | null; ttp: number | null; status: string; interpretation: string; nPulses?: number; heartRate?: number | null; classDistribution?: Record<string, number>; durationMin?: number | null; notes?: string; meanPulse?: { t: number[]; amp: number[] } }

const toneOf = (s: string) => (s === 'preserved' ? 'good' : s === 'borderline' ? 'warn' : s === 'reduced' ? 'bad' : undefined)
type PdfRow = { position: string; p2p1: number | null; ttp: number | null; heart_rate?: number | null; duration_min?: number | null; compliance_status?: string; interpretation?: string }

export default function Brain4carePage() {
  const { patient, phase } = useApp()
  const [position, setPosition] = useState<Position>('lying')
  const [p2p1, setP2p1] = useState('')
  const [ttp, setTtp] = useState('')
  const [durationMin, setDurationMin] = useState('5')
  const [notes, setNotes] = useState('')
  const [res, setRes] = useState<IcpResult | null>(null)
  const [fsHint, setFsHint] = useState('')
  const [err, setErr] = useState('')
  const [pdf, setPdf] = useState<{ positions: PdfRow[]; method: string; summary: string; filename?: string } | null>(null)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [history, setHistory] = useState<AssessmentRecord<IcpRecordPayload>[]>([])
  const loadHistory = async () => { if (patient) setHistory(await listRecords<IcpRecordPayload>(patient.code, 'icp')) }
  useEffect(() => { void loadHistory() }, [patient?.code])

  const manual = p2p1 !== '' ? interpret(parseFloat(p2p1), ttp === '' ? null : parseFloat(ttp)) : null

  const saveManual = async () => {
    if (!patient || !manual) return
    await addRecord<IcpRecordPayload>({ patientCode: patient.code, kind: 'icp', phase, createdAt: Date.now(), payload: { source: 'manual', position, p2p1: parseFloat(p2p1), ttp: ttp === '' ? null : parseFloat(ttp), status: manual[1], interpretation: manual[0], durationMin: durationMin ? parseFloat(durationMin) : null, notes } })
    await loadHistory(); setP2p1(''); setTtp(''); setNotes('')
  }

  const importFile = async (f: File | undefined) => {
    if (!f) return
    setErr('')
    try {
      const { t, amp } = parseWaveformText(await f.text(), fsHint ? parseFloat(fsHint) : undefined)
      if (t.length < 50) throw new Error('No numeric samples found (expected CSV with time,amplitude or a single amplitude column).')
      setRes(analyzeWaveform(t, amp, fsHint ? parseFloat(fsHint) : undefined))
    } catch (e) { setErr((e as Error).message) }
  }

  const importPdf = async (f: File | undefined) => {
    if (!f) return
    setPdfBusy(true); setErr(''); setPdf(null)
    try {
      const fd = new FormData()
      fd.append('file', f)
      const r = await apiFetch('/api/icp/report/pdf', { method: 'POST', body: fd })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.error) throw new Error(j.error || (j.detail as string) || `HTTP ${r.status}`)
      setPdf(j)
      if (j.positions?.length) setErr('')
      else if (j.method === 'none') setErr(j.summary || 'Nenhum valor localizado no PDF.')
    } catch (e) { setErr((e as Error).message) } finally { setPdfBusy(false) }
  }

  const applyPdfRow = (row: PdfRow) => {
    if (row.position) setPosition(row.position as Position)
    if (row.p2p1 !== null && row.p2p1 !== undefined) setP2p1(String(row.p2p1).replace('.', ','))
    if (row.ttp !== null && row.ttp !== undefined) setTtp(String(row.ttp).replace('.', ','))
    if (row.duration_min) setDurationMin(String(row.duration_min))
  }

  // Duplicate protection: rows already saved (this session or found in history) are disabled.
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const rowSaved = (row: PdfRow) => isPdfRowSaved(history, row, phase, pdf?.filename ?? '')

  const savePdfRow = async (row: PdfRow) => {
    if (!patient || row.p2p1 === null || row.p2p1 === undefined) return
    const key = pdfRowKey(row, pdf?.filename ?? '')
    if (savingKey === key || rowSaved(row)) return
    setSavingKey(key)
    try {
    const interp = row.interpretation ?? ''
    await addRecord<IcpRecordPayload>({ patientCode: patient.code, kind: 'icp', phase, createdAt: Date.now(), payload: { source: 'pdf_report', position: row.position as Position, p2p1: row.p2p1, ttp: row.ttp ?? null, status: row.compliance_status ?? 'pending', interpretation: interp || 'PDF brain4care', notes: `PDF ${pdf?.filename ?? ''} · ${pdf?.method ?? ''}${row.heart_rate ? ` · HR ${row.heart_rate}` : ''}` } })
    await loadHistory()
    } finally { setSavingKey(null) }
  }

  const demo = (ratio: number) => { const { t, amp } = syntheticWaveform(ratio, 68, 30, 200, 3); setRes(analyzeWaveform(t, amp)) }

  const saveWaveform = async () => {
    if (!patient || !res) return
    await addRecord<IcpRecordPayload>({ patientCode: patient.code, kind: 'icp', phase, createdAt: Date.now(), payload: { source: 'waveform', position, p2p1: res.p2p1Mean, ttp: res.ttpMean, status: res.complianceStatus, interpretation: res.interpretation, nPulses: res.nPulses, heartRate: res.heartRateBpm, classDistribution: res.classDistribution, notes, meanPulse: res.meanPulse } })
    await loadHistory(); setRes(null)
  }

  const pulseMarkers = res && res.meanPulse.amp.length ? (() => {
    const m = res.meanPulse
    const pk = (tt: number | null) => { if (tt === null) return null; const i = Math.min(m.t.length - 1, Math.round(tt / (m.t[1] || 0.005))); return { x: m.t[i], y: m.amp[i] } }
    const first = res.pulses.find((p) => p.p1T !== null && p.p2T !== null) ?? res.pulses[0]
    if (!first) return []
    return [{ ...pk(first.p1T), label: 'P1', color: '#a3e635' }, { ...pk(first.p2T), label: 'P2', color: '#fbbf24' }, { ...pk(first.p3T), label: 'P3', color: '#f472b6' }].filter((p) => p.x !== undefined) as { x: number; y: number; label: string; color: string }[]
  })() : []

  return (
    <>
      <Card title="brain4care non-invasive intracranial compliance">
        <p className="muted small">The brain4care sensor records the cardiac pulsation of the skull (nanometric expansion) and returns a surrogate ICP pulse with the percussion (P1), tidal (P2) and dicrotic (P3) peaks. Enter the values from the brain4care report per position, or import the exported waveform to recompute P2/P1 and time to peak on the phone. Protocol used in iNPH: 5 min lying, sitting and standing, before and after the tap test.</p>
        <div className="row">{(['lying', 'sitting', 'standing'] as Position[]).map((p) => <button key={p} className={`chip ${position === p ? 'on' : ''}`} onClick={() => setPosition(p)}>{p}</button>)}</div>
      </Card>

      <Card title="Enter report values">
        <div className="grid3">
          <div><label>P2/P1 ratio</label><input inputMode="decimal" value={p2p1} onChange={(e) => setP2p1(e.target.value)} placeholder="e.g. 1.12" /></div>
          <div><label>Time to peak (normalised)</label><input inputMode="decimal" value={ttp} onChange={(e) => setTtp(e.target.value)} placeholder="e.g. 0.22" /></div>
          <div><label>Recording (min)</label><input inputMode="decimal" value={durationMin} onChange={(e) => setDurationMin(e.target.value)} /></div>
        </div>
        <label>Notes</label><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="sensor position, artefacts, HR…" />
        {manual && <div style={{ marginTop: 8 }}><Badge tone={toneOf(manual[1])}>{manual[1]}</Badge> <span className="small">{manual[0]}</span></div>}
        <div className="row" style={{ marginTop: 8 }}><button onClick={() => void saveManual()} disabled={!patient || !manual}>Save ({position}, {phaseLabel(phase)})</button></div>
      </Card>

      <Card title="Import waveform">
        <p className="muted small">CSV/TXT exported from the brain4care platform (time, amplitude) or any single-column waveform with a known sample rate.</p>
        <div className="row">
          <label className="btn" style={{ margin: 0 }}>Choose CSV<input type="file" accept=".csv,.txt,text/csv" style={{ display: 'none' }} onChange={(e) => void importFile(e.target.files?.[0])} /></label>
          <input placeholder="sample rate Hz (single column)" inputMode="decimal" value={fsHint} onChange={(e) => setFsHint(e.target.value)} style={{ width: 220 }} />
          <button className="secondary" onClick={() => demo(0.75)}>Demo normal</button>
          <button className="secondary" onClick={() => demo(1.3)}>Demo reduced compliance</button>
        </div>
        {err && <Alert tone="bad">{err}</Alert>}
      </Card>

      <Card title="Import brain4care PDF report">
        <p className="muted small">Upload the PDF report exported by the brain4care platform. P2/P1, time to peak, heart rate and duration are extracted per position (server: LLM with regex fallback).</p>
        <div className="row">
          <label className="btn" style={{ margin: 0 }}>{pdfBusy ? 'Reading PDF…' : 'Choose PDF report'}<input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} onChange={(e) => void importPdf(e.target.files?.[0])} disabled={pdfBusy} /></label>
          {pdf && <button className="secondary" onClick={() => setPdf(null)}>Clear</button>}
        </div>
        {err && <Alert tone="bad">{err}</Alert>}
      </Card>

      {pdf && <Card title={`PDF report${pdf.filename ? ` · ${pdf.filename}` : ''}`}>
        <p className="muted small">Extraction method: {pdf.method === 'llm' ? 'LLM (gateway)' : pdf.method === 'regex' ? 'regex fallback (LLM unavailable)' : 'none'}. {pdf.summary}</p>
        {pdf.positions.length === 0 && <Alert>No position values found in the PDF. Check that the report contains the P2/P1 values (scanned images without a text layer are not readable).</Alert>}
        {pdf.positions.length > 0 && <table><thead><tr><th>Position</th><th>P2/P1</th><th>TTP</th><th>HR</th><th>Duration</th><th>Compliance</th><th></th></tr></thead><tbody>
          {pdf.positions.map((row) => <tr key={row.position}>
            <td><b>{row.position}</b></td>
            <td><Badge tone={toneOf(row.compliance_status ?? '')}>{fmt(row.p2p1, 2)}</Badge></td>
            <td>{fmt(row.ttp, 2)}</td>
            <td>{row.heart_rate !== null && row.heart_rate !== undefined ? `${row.heart_rate} bpm` : '—'}</td>
            <td>{row.duration_min !== null && row.duration_min !== undefined ? `${row.duration_min} min` : '—'}</td>
            <td><Badge tone={toneOf(row.compliance_status ?? '')}>{row.compliance_status ?? '—'}</Badge></td>
            <td><div className="row" style={{ gap: 6 }}><button className="secondary" onClick={() => applyPdfRow(row)} disabled={row.p2p1 === null || row.p2p1 === undefined}>Apply</button>{rowSaved(row) ? <Badge tone="good">saved</Badge> : <button onClick={() => void savePdfRow(row)} disabled={!patient || row.p2p1 === null || row.p2p1 === undefined || savingKey !== null}>{savingKey === pdfRowKey(row, pdf?.filename ?? '') ? 'Saving…' : 'Save'}</button>}</div></td>
          </tr>)}
        </tbody></table>}
        {pdf.positions.some((row) => row.interpretation) && <p className="muted small">{pdf.positions.filter((row) => row.interpretation).map((row) => `${row.position}: ${row.interpretation}`).join(' | ')}</p>}
      </Card>}

      {res && <Card title="Waveform analysis">
        {!res.ok && <Alert tone="bad">{res.interpretation}</Alert>}
        <div className="grid3">
          <Stat label="P2/P1 mean" value={fmt(res.p2p1Mean, 2)} tone={toneOf(res.complianceStatus)} />
          <Stat label="P2/P1 median" value={fmt(res.p2p1Median, 2)} />
          <Stat label="P2/P1 SD" value={fmt(res.p2p1Sd, 2)} />
          <Stat label="Time to peak" value={fmt(res.ttpMean, 2)} tone={res.ttpMean !== null && res.ttpMean >= 0.2 ? 'warn' : undefined} />
          <Stat label="Pulses" value={res.nPulses} />
          <Stat label="Heart rate" value={fmt(res.heartRateBpm, 0)} unit="bpm" />
        </div>
        <div style={{ margin: '8px 0' }}><Badge tone={toneOf(res.complianceStatus)}>{res.complianceStatus}</Badge> <span className="small">{res.interpretation}</span></div>
        <p className="muted small">Pulse classes: 1 (P1&gt;P2) {res.classDistribution['1']} · 2 (P1≈P2) {res.classDistribution['2']} · 3 (P2&gt;P1) {res.classDistribution['3']} · 4 (single/rounded) {res.classDistribution['4']}</p>
        {res.meanPulse.amp.length > 0 && <><h3>Mean pulse</h3><LineChart height={170} xLabel="s" series={[{ x: res.meanPulse.t, y: res.meanPulse.amp, color: '#38bdf8', width: 2 }]} points={pulseMarkers} /></>}
        {res.filtered.t.length > 0 && <><h3>Filtered signal (first seconds)</h3><LineChart height={120} xLabel="s" series={[{ x: res.filtered.t.slice(0, 1000), y: res.filtered.amp.slice(0, 1000), color: '#94a3b8', width: 1 }]} /></>}
        {res.flags.map((f) => <Alert key={f}>{f}</Alert>)}
        <div className="row" style={{ marginTop: 8 }}><button onClick={() => void saveWaveform()} disabled={!patient}>Save ({position}, {phaseLabel(phase)})</button><button className="secondary" onClick={() => setRes(null)}>Discard</button></div>
      </Card>}

      {patient && history.length > 0 && <Card title={`History · ${patient.code}`}>
        <table><thead><tr><th>Phase</th><th>Position</th><th>P2/P1</th><th>TTP</th><th></th></tr></thead><tbody>
          {history.map((h) => <tr key={h.id}>
            <td><b>{phaseLabel(h.phase)}</b><br /><span className="muted small">{dateStr(h.createdAt)} · {h.payload.source}</span></td>
            <td>{h.payload.position}</td>
            <td><Badge tone={toneOf(h.payload.status)}>{fmt(h.payload.p2p1, 2)}</Badge></td>
            <td>{fmt(h.payload.ttp, 2)}</td>
            <td><button className="secondary" onClick={() => { if (confirm('Delete record?')) void deleteRecord(h.id!).then(loadHistory) }}>✕</button></td>
          </tr>)}
        </tbody></table>
        {(() => {
          const b = history.find((h) => phaseMatches(h.phase, 'pre_tap_test') && h.payload.position === 'lying'), p = history.find((h) => h.phase === 'post_tap_test' && h.payload.position === 'lying')
          if (!b || !p || b.payload.p2p1 === null || p.payload.p2p1 === null) return null
          const d = p.payload.p2p1 - b.payload.p2p1
          return <Alert tone={d < -0.05 ? 'good' : 'info'}>Lying P2/P1 {b.payload.p2p1.toFixed(2)} → {p.payload.p2p1.toFixed(2)} after CSF removal ({d > 0 ? '+' : ''}{d.toFixed(2)}). A fall in P2/P1 after drainage indicates recovered compliance.</Alert>
        })()}
      </Card>}

      <Card title="Reference">
        <Ref>P2/P1 &gt; 1.0 = P2 dominant, reduced compliance. iNPH tap test study (Vilela et al. 2023, Neuropsychiatr Dis Treat, 28 patients, 5 min lying/sitting/standing before and after 50 mL LP): tap test positive group had median P2/P1 &gt; 1.0, with the clearest separation lying. Brasil et al. 2025 (Neurocrit Care, 124 patients): P2/P1 0.8 sensitivity 92%, 1.4 specificity 90%; TTP 0.3 specificity 92% for intracranial hypertension. Pulse morphology classes 1-4 follow Brasil/Frigieri. Sensor: brain4care (Frigieri 2018 patents; Brasil 2021 Neurocrit Care validation against invasive ICP). Compliance and retinal biomarkers in iNPH: 2025 reviews.</Ref>
      </Card>
    </>
  )
}
