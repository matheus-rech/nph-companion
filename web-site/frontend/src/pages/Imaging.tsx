import { useEffect, useRef, useState } from 'react'
import { Alert, Badge, Card, Ref, Stat, dateStr, fmt } from '../components/ui'
import { apiPostForm } from '../lib/api'
import { useApp } from '../lib/context'
import { addRecord, deleteRecord, listRecords } from '../lib/db'
import { decodeDicom, decodeRaster, looksLikeDicom, renderToCanvas, type DecodedImage } from '../lib/dicom'
import { ruleBasedAssessment, type RuleAssessment } from '../lib/rules'
import { phaseLabel, type AssessmentRecord } from '../lib/types'
import { parseImagingEntry } from '../lib/workspace'

type Tool = 'none' | 'evans' | 'callosal' | 'temporal' | 'calibrate'
interface Pt { x: number; y: number }
interface Measurements { evansIndex?: number; frontalHornPx?: number; innerSkullPx?: number; callosalAngleDeg?: number; temporalHornMm?: number; mmPerPx?: number }

interface ServerAssessment {
  image: { modality: string; sequence: string; plane: string; pixel_spacing_mm: [number, number] | null; header: Record<string, unknown> }
  segmentation_engine: string
  features: Record<string, number | null | string | unknown[]>
  assessment: { probability: number; category: string; model: string; contributions: { feature: string; value: number; points: number; rule: string }[]; caveats: string[]; score_points: number; max_points: number }
  overlay_png: string
}

export interface ImagingRecordPayload { manual: Measurements; rule: RuleAssessment | null; server: Omit<ServerAssessment, 'overlay_png'> | null; fileName: string; plane: string; sequence: string }

const TOOL_HELP: Record<Tool, string> = {
  none: 'Pick a measurement tool, then tap the points on the image. Pinch/scroll to zoom the page if needed.',
  evans: 'Axial slice at the level of the frontal horns. Tap: 1) left frontal horn tip, 2) right frontal horn tip (maximal width), 3) left inner skull table, 4) right inner skull table on the same slice.',
  callosal: 'Coronal slice through the posterior commissure, perpendicular to the AC-PC line. Tap: 1) the apex where the ventricle roofs meet (under the corpus callosum), 2) a point along the left ventricle roof, 3) a point along the right roof.',
  temporal: 'Axial slice showing the temporal horns. Tap the two ends of the widest temporal horn diameter. Needs mm calibration (DICOM spacing is used automatically).',
  calibrate: 'Tap two points that are a known distance apart (for example a 10 cm scale bar or the inner skull width measured on the report), then enter the distance in mm.',
}

export default function ImagingPage() {
  const { patient, phase, apiOnline } = useApp()
  const [img, setImg] = useState<DecodedImage | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [wc, setWc] = useState(40); const [ww, setWw] = useState(80)
  const [frame, setFrame] = useState(0)
  const [tool, setTool] = useState<Tool>('none')
  const [pts, setPts] = useState<Pt[]>([])
  const [meas, setMeas] = useState<Measurements>({})
  const [plane, setPlane] = useState('auto'); const [sequence, setSequence] = useState('auto')
  const [server, setServer] = useState<ServerAssessment | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [calibMm, setCalibMm] = useState('')
  const [history, setHistory] = useState<AssessmentRecord<ImagingRecordPayload>[]>([])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const rawBytes = useRef<Uint8Array | null>(null)
  const emptyEntry = { evansIndex: '', callosalAngleDeg: '', temporalHornMm: '' }
  const [entry, setEntry] = useState(emptyEntry)
  const [entryStatus, setEntryStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [entryBusy, setEntryBusy] = useState(false)

  const loadHistory = async () => { if (patient) setHistory(await listRecords<ImagingRecordPayload>(patient.code, 'imaging')) }
  useEffect(() => { void loadHistory() }, [patient?.code])

  const open = async (f: File | undefined) => {
    if (!f) return
    setErr(''); setServer(null); setImg(null); setPts([]); setMeas({}); setFile(f); setPlane('auto'); setSequence('auto'); setFrame(0)
    const bytes = new Uint8Array(await f.arrayBuffer())
    rawBytes.current = bytes
    try {
      let d: DecodedImage
      if (looksLikeDicom(bytes, f.name)) {
        d = decodeDicom(bytes, 0)
        if (d.compressed) {
          if (!apiOnline) throw new Error('Compressed DICOM (JPEG/JPEG2000) needs the analysis server for decoding.')
          const fd = new FormData(); fd.append('file', f)
          const r = await apiPostForm<{ png: string; pixel_spacing_mm: [number, number] | null; sequence: DecodedImage['sequenceHint']; plane: DecodedImage['plane']; header: Record<string, string> }>('/api/imaging/preview', fd)
          const blob = await (await fetch(r.png)).blob()
          const rd = await decodeRaster(new File([blob], 'preview.png', { type: 'image/png' }))
          d = { ...rd, isDicom: true, pixelSpacing: r.pixel_spacing_mm, sequenceHint: r.sequence, plane: r.plane, header: r.header }
        }
      } else d = await decodeRaster(f)
      setImg(d); setWc(d.windowCenter); setWw(d.windowWidth); setFrame(0)
      if (d.plane !== 'unknown') setPlane(d.plane)
      if (d.sequenceHint !== 'unknown') setSequence(d.sequenceHint)
      if (d.pixelSpacing) setMeas({ mmPerPx: d.pixelSpacing[1] })
    } catch (e) { setErr(`Could not open file: ${(e as Error).message}`) }
  }

  useEffect(() => { if (img && canvasRef.current) renderToCanvas(img, canvasRef.current, wc, ww) }, [img, wc, ww])
  useEffect(() => {
    if (!img || !rawBytes.current || !img.isDicom || img.frames <= 1 || img.compressed) return
    try { const d = decodeDicom(rawBytes.current, frame); setImg({ ...d, windowCenter: wc, windowWidth: ww }) } catch { /* ignore */ }
  }, [frame])

  // draw measurement overlay
  useEffect(() => {
    const c = overlayRef.current; if (!c || !img) return
    c.width = img.width; c.height = img.height
    const ctx = c.getContext('2d')!; ctx.clearRect(0, 0, c.width, c.height)
    ctx.lineWidth = Math.max(1.5, img.width / 300); ctx.font = `${Math.max(10, img.width / 40)}px sans-serif`
    const dot = (p: Pt, col: string) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x, p.y, ctx.lineWidth * 2, 0, Math.PI * 2); ctx.fill() }
    const line = (a: Pt, b: Pt, col: string, label?: string) => { ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); if (label) { ctx.fillStyle = col; ctx.fillText(label, (a.x + b.x) / 2 + 4, (a.y + b.y) / 2 - 4) } }
    pts.forEach((p) => dot(p, '#fbbf24'))
    if (tool === 'evans') { if (pts.length >= 2) line(pts[0], pts[1], '#fb923c', 'frontal horns'); if (pts.length >= 4) line(pts[2], pts[3], '#f87171', 'inner skull') }
    if (tool === 'callosal' && pts.length >= 3) { line(pts[0], pts[1], '#f472b6'); line(pts[0], pts[2], '#f472b6', meas.callosalAngleDeg ? `${meas.callosalAngleDeg.toFixed(0)}°` : '') }
    if ((tool === 'temporal' || tool === 'calibrate') && pts.length >= 2) line(pts[0], pts[1], '#a3e635')
  }, [pts, img, tool, meas])

  const onTap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!img || tool === 'none') return
    const rect = e.currentTarget.getBoundingClientRect()
    const p = { x: ((e.clientX - rect.left) / rect.width) * img.width, y: ((e.clientY - rect.top) / rect.height) * img.height }
    const need = tool === 'evans' ? 4 : tool === 'callosal' ? 3 : 2
    const next = pts.length >= need ? [p] : [...pts, p]
    setPts(next)
    if (next.length === need) finishTool(next)
  }

  const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

  const finishTool = (p: Pt[]) => {
    if (tool === 'evans') {
      const fh = dist(p[0], p[1]), sk = dist(p[2], p[3])
      setMeas((m) => ({ ...m, frontalHornPx: fh, innerSkullPx: sk, evansIndex: sk > 0 ? Math.round((fh / sk) * 1000) / 1000 : undefined }))
    } else if (tool === 'callosal') {
      const v1 = { x: p[1].x - p[0].x, y: p[1].y - p[0].y }, v2 = { x: p[2].x - p[0].x, y: p[2].y - p[0].y }
      const cos = (v1.x * v2.x + v1.y * v2.y) / ((Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y)) || 1)
      setMeas((m) => ({ ...m, callosalAngleDeg: Math.round((Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI * 10) / 10 }))
    } else if (tool === 'temporal') {
      setMeas((m) => ({ ...m, temporalHornMm: m.mmPerPx ? Math.round(dist(p[0], p[1]) * m.mmPerPx * 10) / 10 : undefined }))
    }
  }

  const applyCalibration = () => {
    const mm = parseFloat(calibMm)
    if (pts.length >= 2 && mm > 0) setMeas((m) => ({ ...m, mmPerPx: mm / dist(pts[0], pts[1]) }))
  }

  const rule = meas.evansIndex != null || meas.callosalAngleDeg != null || meas.temporalHornMm != null
    ? ruleBasedAssessment({ evansIndex: meas.evansIndex, callosalAngleDeg: meas.callosalAngleDeg, temporalHornMm: meas.temporalHornMm, deshRatio: server?.features.desh_ratio as number | null | undefined, ventricleBrainRatio: server?.features.ventricle_brain_ratio as number | null | undefined })
    : null

  const assessOnServer = async () => {
    if (!file) return
    setBusy(true); setErr('')
    try {
      const fd = new FormData()
      fd.append('file', file); fd.append('plane', plane); fd.append('sequence', sequence); fd.append('engine', 'auto')
      if (img && img.frames > 1) fd.append('frame', String(frame))
      if (meas.temporalHornMm) fd.append('temporal_horn_mm', String(meas.temporalHornMm))
      if (patient?.birthYear) fd.append('age', String(new Date().getFullYear() - patient.birthYear))
      setServer(await apiPostForm<ServerAssessment>('/api/imaging/assess', fd))
    } catch (e) { setErr(`Server assessment failed: ${(e as Error).message}`) } finally { setBusy(false) }
  }

  const save = async () => {
    if (!patient) return
    const { overlay_png: _o, ...rest } = server ?? ({} as ServerAssessment)
    await addRecord<ImagingRecordPayload>({ patientCode: patient.code, kind: 'imaging', phase, createdAt: Date.now(), payload: { manual: meas, rule, server: server ? (rest as Omit<ServerAssessment, 'overlay_png'>) : null, fileName: file?.name ?? '', plane, sequence } })
    await loadHistory()
  }

  const saveEntry = async () => {
    if (!patient || entryBusy) return
    const input = parseImagingEntry(entry)
    if ('error' in input) { setEntryStatus({ ok: false, text: input.error }); return }
    setEntryBusy(true)
    try {
      await addRecord<ImagingRecordPayload>({ patientCode: patient.code, kind: 'imaging', phase, createdAt: Date.now(), payload: {
        manual: input.values, rule: null, server: null, fileName: '', plane: 'external', sequence: 'external',
      } })
      setEntry(emptyEntry)
      setEntryStatus({ ok: true, text: `Measurements saved · ${phaseLabel(phase)}` })
      await loadHistory()
    } catch {
      setEntryStatus({ ok: false, text: 'Could not save these measurements. Please try again.' })
    } finally { setEntryBusy(false) }
  }

  const prob = server?.assessment.probability ?? rule?.probability ?? null
  const tone = prob === null ? undefined : prob >= 0.7 ? 'bad' : prob >= 0.4 ? 'warn' : 'good'

  return (
    <>
      <Card title="Imaging measurements">
        <p className="muted small">Record measurements you already have, or load a slice to measure it here.</p>
        <form onSubmit={(e) => { e.preventDefault(); void saveEntry() }}>
          <div className="grid3">
            {([['evansIndex', 'Evans index', '0.34'], ['callosalAngleDeg', 'Callosal angle (°)', '85'], ['temporalHornMm', 'Temporal horn (mm)', '7']] as const).map(([key, label, example]) =>
              <div key={key}><label htmlFor={key}>{label}</label><input id={key} inputMode="decimal" placeholder={example} value={entry[key]} onChange={e => { setEntry({ ...entry, [key]: e.target.value }); setEntryStatus(null) }} /></div>
            )}
          </div>
          <div className="row" style={{ marginTop: 10 }}><button type="submit" disabled={!patient || entryBusy || !Object.values(entry).some(v => v.trim())}>Save measurements</button></div>
          {entryStatus && <div role={entryStatus.ok ? 'status' : 'alert'}><Alert tone={entryStatus.ok ? 'good' : 'bad'}>{entryStatus.text}</Alert></div>}
        </form>
      </Card>
      <Card title="Load a CT or MRI slice">
        <p className="muted small">Accepts a DICOM file (.dcm, uncompressed decoded on the phone; compressed via the server) or a photo/screenshot (PNG/JPEG) of the slice. For the Evans index use an axial slice through the frontal horns; for the callosal angle and DESH signs a coronal slice at the posterior commissure.</p>
        <label className="btn" style={{ display: 'inline-block' }}>Choose file<input type="file" accept=".dcm,.dicom,.ima,image/*,application/dicom" style={{ display: 'none' }} onChange={(e) => void open(e.target.files?.[0])} /></label>
        {img && <div className="grid2" style={{ marginTop: 8 }}>
          <div><label>Plane</label><select value={plane} onChange={(e) => setPlane(e.target.value)}><option value="auto">auto ({img.plane})</option><option value="axial">axial</option><option value="coronal">coronal</option></select></div>
          <div><label>Sequence</label><select value={sequence} onChange={(e) => setSequence(e.target.value)}><option value="auto">auto ({img.sequenceHint})</option><option value="ct">CT</option><option value="t1">T1</option><option value="t2">T2</option><option value="flair">FLAIR</option></select></div>
        </div>}
        {err && <Alert tone="bad">{err}</Alert>}
      </Card>

      {img && <Card title="Viewer and manual measurements">
        <div style={{ position: 'relative' }}>
          <canvas ref={canvasRef} className="viewer" />
          <canvas ref={overlayRef} className="viewer" style={{ position: 'absolute', inset: 0, background: 'transparent' }} onPointerDown={onTap} />
        </div>
        {img.isDicom && <div className="grid2">
          <div><label>Window center {wc.toFixed(0)}</label><input type="range" min={img.sequenceHint === 'ct' ? -100 : Math.min(0, wc - ww)} max={img.sequenceHint === 'ct' ? 200 : wc + ww} value={wc} onChange={(e) => setWc(parseFloat(e.target.value))} /></div>
          <div><label>Window width {ww.toFixed(0)}</label><input type="range" min={1} max={img.sequenceHint === 'ct' ? 400 : ww * 3} value={ww} onChange={(e) => setWw(parseFloat(e.target.value))} /></div>
          {img.frames > 1 && <div><label>Frame {frame + 1}/{img.frames}</label><input type="range" min={0} max={img.frames - 1} value={frame} onChange={(e) => setFrame(parseInt(e.target.value, 10))} /></div>}
        </div>}
        <div className="row" style={{ marginTop: 8 }}>
          {(['evans', 'callosal', 'temporal', 'calibrate'] as Tool[]).map((t) => <button key={t} className={`chip ${tool === t ? 'on' : ''}`} onClick={() => { setTool(t); setPts([]) }}>{t === 'evans' ? 'Evans index' : t === 'callosal' ? 'Callosal angle' : t === 'temporal' ? 'Temporal horn' : 'Calibrate mm'}</button>)}
          <button className="chip" onClick={() => setPts([])}>clear points</button>
        </div>
        <p className="muted small">{TOOL_HELP[tool]}</p>
        {tool === 'calibrate' && <div className="row"><input placeholder="known distance (mm)" inputMode="decimal" value={calibMm} onChange={(e) => setCalibMm(e.target.value)} style={{ width: 160 }} /><button className="secondary" onClick={applyCalibration}>Apply</button></div>}
        <div className="grid3">
          <Stat label="Evans index" value={meas.evansIndex != null ? meas.evansIndex.toFixed(3) : null} tone={meas.evansIndex != null ? (meas.evansIndex > 0.3 ? 'warn' : 'good') : undefined} />
          <Stat label="Callosal angle" value={meas.callosalAngleDeg != null ? meas.callosalAngleDeg.toFixed(0) : null} unit="°" tone={meas.callosalAngleDeg != null ? (meas.callosalAngleDeg < 90 ? 'warn' : 'good') : undefined} />
          <Stat label="Temporal horn" value={meas.temporalHornMm != null ? meas.temporalHornMm.toFixed(1) : null} unit="mm" tone={meas.temporalHornMm != null ? (meas.temporalHornMm >= 7 ? 'warn' : 'good') : undefined} />
        </div>
        <p className="muted small">Pixel size: {meas.mmPerPx ? `${meas.mmPerPx.toFixed(3)} mm/px` : 'unknown (Evans index and callosal angle are ratios/angles and do not need it)'}</p>
        <div className="row" style={{ marginTop: 8 }}>
          {apiOnline && <button onClick={() => void assessOnServer()} disabled={busy}>{busy ? 'Analyzing…' : 'Analyze with server'}</button>}
        </div>
      </Card>}

      {server && <Card title="Server imaging measurements">
        <img src={server.overlay_png} alt="segmentation overlay" style={{ width: '100%', borderRadius: 12 }} />
        <p className="muted small">Segmentation engine: {server.segmentation_engine} · model: {server.assessment.model} · plane {server.image.plane} · sequence {server.image.sequence}</p>
        <div className="grid3">
          <Stat label="Imaging feature score" value={`${(server.assessment.probability * 100).toFixed(0)}%`} tone={tone} />
          <Stat label="Evans index (auto)" value={server.features.evans_index != null ? Number(server.features.evans_index).toFixed(3) : null} />
          <Stat label="Ventricle/brain" value={server.features.ventricle_brain_ratio != null ? Number(server.features.ventricle_brain_ratio).toFixed(3) : null} />
          <Stat label="Callosal angle (auto)" value={server.features.callosal_angle_deg != null ? Number(server.features.callosal_angle_deg).toFixed(0) : null} unit="°" />
          <Stat label="DESH ratio" value={server.features.desh_ratio != null ? Number(server.features.desh_ratio).toFixed(2) : null} />
          <Stat label="Score" value={`${server.assessment.score_points}/${server.assessment.max_points}`} />
        </div>
        <Badge tone={tone}>{server.assessment.category}</Badge>
        <table style={{ marginTop: 8 }}><thead><tr><th>Feature</th><th>Value</th><th>Points</th></tr></thead><tbody>
          {server.assessment.contributions.map((c) => <tr key={c.feature}><td>{c.feature}<br /><span className="muted small">{c.rule}</span></td><td>{typeof c.value === 'number' ? c.value.toFixed(2) : String(c.value)}</td><td>{c.points}</td></tr>)}
        </tbody></table>
        <details><summary>Scoring notes</summary>{server.assessment.caveats.map(c => <p key={c} className="small">{c}</p>)}</details>
        {(server.features.notes as string[] | undefined)?.map((n) => <p key={n} className="muted small">• {n}</p>)}
      </Card>}

      {rule && !server && <Card title="Score from slice measurements">
        <div className="grid2"><Stat label="Imaging feature score" value={`${(rule.probability * 100).toFixed(0)}%`} tone={tone} /><Stat label="Score" value={`${rule.points}/${rule.maxPoints}`} /></div>
        <Badge tone={tone}>{rule.category}</Badge>
        <details><summary>Scoring notes</summary>{rule.caveats.map(c => <p key={c} className="small">{c}</p>)}</details>
      </Card>}

      {(rule || server) && <div className="row"><button onClick={() => void save()} disabled={!patient}>Save imaging assessment ({phaseLabel(phase)})</button></div>}

      <Card title="Reference">
        <Ref>Evans index &gt; 0.30 (ventriculomegaly; age adjusted cut-offs ~0.33-0.36, Brix 2017); callosal angle &lt; 90° supports iNPH, ≤ 71° 95% specific; temporal horns ≥ 7 mm 95% specific; DESH = ventriculomegaly + enlarged Sylvian fissures + tight high convexity (Hashimoto 2010, SINPHONI). iNPH Radscale (Kockum 2018) combines these with periventricular changes and focal sulcal dilation. Automated pipelines: UCSB NPH_Prediction (CT U-Net volumetrics), hydroDetector (MRI), callosal angle deep learning (2025). These are experimental heuristic scores, not calibrated diagnostic probabilities. No trained model weights are included. Specialist review is required.</Ref>
      </Card>

      {patient && history.length > 0 && <Card title={`History · ${patient.code}`}>
        <table><tbody>{history.map((h) => <tr key={h.id}>
          <td><b>{h.phase.replace(/_/g, ' ')}</b><br /><span className="muted small">{dateStr(h.createdAt)} · {h.payload.fileName}</span></td>
          <td>EI {fmt(h.payload.manual.evansIndex ?? (h.payload.server?.features.evans_index as number | undefined), 3)} · CA {fmt(h.payload.manual.callosalAngleDeg ?? (h.payload.server?.features.callosal_angle_deg as number | undefined), 0)}°<br /><span className="muted small">feature score {h.payload.server ? (h.payload.server.assessment.probability * 100).toFixed(0) : h.payload.rule ? (h.payload.rule.probability * 100).toFixed(0) : '–'}%</span></td>
          <td><button className="secondary" onClick={() => { if (confirm('Delete record?')) void deleteRecord(h.id!).then(loadHistory) }}>✕</button></td>
        </tr>)}</tbody></table>
      </Card>}
    </>
  )
}
