import { useEffect, useRef, useState } from 'react'
import { Alert, Badge, Card, Ref, Stat, dateStr } from '../components/ui'
import { useApp } from '../lib/context'
import { apiPostForm, getApiBase } from '../lib/api'
import { addRecord, deleteFile, deleteRecord, getFile, listRecords, putFile, updateRecord } from '../lib/db'
import { tapTugVerdict, tugImprovementPct } from '../lib/tug'
import { phaseLabel, type AssessmentRecord } from '../lib/types'

export interface TapTestRecordPayload {
  date: string
  procedure: 'lp_large_volume' | 'evd' | 'other'
  volumeMl: number | null
  preTugS: number | null
  postTugS: number | null
  retestDay1TugS: number | null
  retestDay3TugS: number | null
  improvements: { gait: boolean; balance: boolean; continence: boolean; cognition: boolean }
  judgment: 'responder' | 'non_responder' | 'inconclusive' | 'pending'
  report: { name: string; size: number; fileId?: string; serverUrl?: string } | null
  notes: string
}

const EMPTY: TapTestRecordPayload = {
  date: new Date().toISOString().slice(0, 10),
  procedure: 'lp_large_volume',
  volumeMl: null,
  preTugS: null,
  postTugS: null,
  retestDay1TugS: null,
  retestDay3TugS: null,
  improvements: { gait: false, balance: false, continence: false, cognition: false },
  judgment: 'pending',
  report: null,
  notes: '',
}

const PROCEDURE = {
  lp_large_volume: 'Large-volume LP (20–50 mL removed)',
  evd: 'External ventricular drain (ELD)',
  other: 'Other / not specified',
}

const JUDGMENT: Record<TapTestRecordPayload['judgment'], { text: string; tone: 'good' | 'warn' | 'bad' }> = {
  responder: { text: 'Responder', tone: 'good' },
  non_responder: { text: 'Non-responder', tone: 'bad' },
  inconclusive: { text: 'Inconclusive', tone: 'warn' },
  pending: { text: 'Pending assessment', tone: 'warn' },
}

const fmtPct = (p: number | null) => p === null ? null : `${p > 0 ? '+' : ''}${p}%`

function ReportChip({ report, onRemove }: { report: TapTestRecordPayload['report']; onRemove?: () => void }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let objectUrl = ''
    if (report?.fileId) {
      void getFile(report.fileId).then((f) => {
        if (f) { objectUrl = URL.createObjectURL(f.blob); setUrl(objectUrl) }
      })
    }
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [report?.fileId])
  const download = url || report?.serverUrl
  if (!report) return null
  return (
    <span className="chip" title="PDF report attached to this tap test">
      📄 {report.name} · {(report.size / 1024).toFixed(0)} KB
      {download && <a href={download} download={report.name} style={{ marginLeft: 6 }}>⬇</a>}
      {onRemove && <span style={{ cursor: 'pointer', marginLeft: 6 }} onClick={onRemove}>✕</span>}
    </span>
  )
}

export default function TapTestPage() {
  const { patient, phase, apiOnline } = useApp()
  const [v, setV] = useState<TapTestRecordPayload>(EMPTY)
  const [history, setHistory] = useState<AssessmentRecord<TapTestRecordPayload>[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadErr, setUploadErr] = useState('')
  const [editRetest, setEditRetest] = useState<{ id: number; day1: string; day3: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const loadHistory = async () => { if (patient) setHistory(await listRecords<TapTestRecordPayload>(patient.code, 'taptest')) }
  useEffect(() => { void loadHistory() }, [patient?.code])

  const verdict = tapTugVerdict(v.preTugS, v.postTugS, v.retestDay1TugS, v.retestDay3TugS)
  const day1Pct = tugImprovementPct(v.preTugS, v.retestDay1TugS)
  const day3Pct = tugImprovementPct(v.preTugS, v.retestDay3TugS)
  const retestPending = v.postTugS !== null && v.retestDay1TugS === null && v.retestDay3TugS === null
  const answered = v.volumeMl !== null || v.preTugS !== null || v.postTugS !== null || v.retestDay1TugS !== null || v.retestDay3TugS !== null || v.improvements.gait || v.improvements.balance || v.improvements.continence || v.improvements.cognition || v.judgment !== 'pending' || v.notes !== '' || v.report !== null

  const attachPdf = async (f: File | undefined) => {
    if (!f) return
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) { setUploadErr('Only PDF files are supported.'); return }
    if (f.size > 15 * 1024 * 1024) { setUploadErr('PDF too large (max 15 MB).'); return }
    setUploadErr(''); setUploading(true)
    try {
      const stored = await putFile({ name: f.name, size: f.size, type: f.type, blob: f, createdAt: Date.now() })
      let serverUrl: string | undefined
      if (apiOnline && patient) {
        const form = new FormData()
        form.append('patient_code', patient.code)
        form.append('file', f)
        const r = await apiPostForm<{ url: string }>('/api/taptest/report', form)
        serverUrl = `${getApiBase()}${r.url}`
      }
      setV((p) => ({ ...p, report: { name: f.name, size: f.size, fileId: stored.id, serverUrl } }))
    } catch (e) {
      setUploadErr(`Local copy kept, but server upload failed: ${(e as Error).message}`)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removePdf = () => {
    if (v.report?.fileId) void deleteFile(v.report.fileId)
    setV((p) => ({ ...p, report: null }))
  }

  const save = async () => {
    if (!patient || !answered) return
    await addRecord<TapTestRecordPayload>({ patientCode: patient.code, kind: 'taptest', phase, createdAt: Date.now(), payload: v })
    await loadHistory()
    setV(EMPTY)
  }

  const saveRetests = async (id: number, day1: string, day3: string) => {
    if (!patient) return
    const row = history.find((h) => h.id === id)
    if (!row) return
    const next: TapTestRecordPayload = {
      ...row.payload,
      retestDay1TugS: day1 === '' ? null : parseFloat(day1),
      retestDay3TugS: day3 === '' ? null : parseFloat(day3),
    }
    await updateRecord<TapTestRecordPayload>(id, { payload: next })
    setEditRetest(null)
    await loadHistory()
  }

  const anyImprovement = v.improvements.gait || v.improvements.balance || v.improvements.continence || v.improvements.cognition

  return (
    <>
      <Card title="Tap test (CSF removal)">
        <p className="muted small">
          Document the tap test when the patient had one: a large-volume lumbar puncture (20–50 mL) or an
          external drain, and how the patient walked, balanced and thought afterwards (ideally 24–48 h).
          This is the single strongest predictor of shunt benefit — a positive tap test raises pre-test
          shunt success from ~50% to ~85%. Attach the hospital PDF report when available.
        </p>
        {!patient && <Alert>Select a patient first.</Alert>}
        {patient && (
          <>
            <div className="grid3">
              <div><label>Date</label><input type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></div>
              <div><label>Procedure</label><select value={v.procedure} onChange={(e) => setV({ ...v, procedure: e.target.value as TapTestRecordPayload['procedure'] })}>
                {Object.entries(PROCEDURE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select></div>
              <div><label>Volume removed (mL)</label><input inputMode="numeric" type="number" min={0} max={100} value={v.volumeMl ?? ''} onChange={(e) => setV({ ...v, volumeMl: e.target.value === '' ? null : Math.min(100, Math.max(0, parseInt(e.target.value, 10))) })} /></div>
              <div><label>Baseline TUG (s)</label><input inputMode="decimal" type="number" min={0} value={v.preTugS ?? ''} onChange={(e) => setV({ ...v, preTugS: e.target.value === '' ? null : parseFloat(e.target.value) })} placeholder="from Gait TUG, before" /></div>
              <div><label>TUG after tap (s)</label><input inputMode="decimal" type="number" min={0} value={v.postTugS ?? ''} onChange={(e) => setV({ ...v, postTugS: e.target.value === '' ? null : parseFloat(e.target.value) })} placeholder="24–48 h after" /></div>
              <Stat label="TUG change (initial)" value={fmtPct(tugImprovementPct(v.preTugS, v.postTugS))} tone={tugImprovementPct(v.preTugS, v.postTugS) !== null && verdict.basedOn === 'initial' && verdict.responder ? 'good' : tugImprovementPct(v.preTugS, v.postTugS) !== null && tugImprovementPct(v.preTugS, v.postTugS)! < 0 ? 'bad' : undefined} />
              <div><label>TUG day 1 retest (s)</label><input inputMode="decimal" type="number" min={0} value={v.retestDay1TugS ?? ''} onChange={(e) => setV({ ...v, retestDay1TugS: e.target.value === '' ? null : parseFloat(e.target.value) })} placeholder="optional" /></div>
              <div><label>TUG day 3 retest (s)</label><input inputMode="decimal" type="number" min={0} value={v.retestDay3TugS ?? ''} onChange={(e) => setV({ ...v, retestDay3TugS: e.target.value === '' ? null : parseFloat(e.target.value) })} placeholder="optional" /></div>
              <Stat label="TUG change (day 1 / day 3)" value={day1Pct !== null || day3Pct !== null ? `${day1Pct !== null ? `d1 ${fmtPct(day1Pct)}` : 'd1 –'} · ${day3Pct !== null ? `d3 ${fmtPct(day3Pct)}` : 'd3 –'}` : null} />
            </div>
            {verdict.improvementPct !== null && (
              <div className="row" style={{ marginTop: 6 }}>
                <Badge tone={verdict.responder ? 'good' : 'warn'}>
                  {verdict.responder ? 'Responder (TUG ≥10%)' : `Below responder threshold (${fmtPct(verdict.improvementPct)})`}
                  {verdict.basedOn && verdict.basedOn !== 'initial' ? ` · based on day ${verdict.basedOn === 'day1' ? 1 : 3}` : verdict.basedOn === 'initial' ? '' : ''}
                </Badge>
              </div>
            )}
            {retestPending && <Alert tone="warn">Retest the TUG on day 1 and day 3 after the tap test; store both — the larger improvement counts.</Alert>}
            <h3>Observed improvement (checklist)</h3>
            <div className="grid2">
              <label className="check"><input type="checkbox" checked={v.improvements.gait} onChange={(e) => setV({ ...v, improvements: { ...v.improvements, gait: e.target.checked } })} />Gait / walking clearly better</label>
              <label className="check"><input type="checkbox" checked={v.improvements.balance} onChange={(e) => setV({ ...v, improvements: { ...v.improvements, balance: e.target.checked } })} />Balance / fewer near-falls</label>
              <label className="check"><input type="checkbox" checked={v.improvements.continence} onChange={(e) => setV({ ...v, improvements: { ...v.improvements, continence: e.target.checked } })} />Continence better</label>
              <label className="check"><input type="checkbox" checked={v.improvements.cognition} onChange={(e) => setV({ ...v, improvements: { ...v.improvements, cognition: e.target.checked } })} />Cognition / alertness better</label>
            </div>
            <div className="grid2">
              <div><label>Clinician judgment</label><select value={v.judgment} onChange={(e) => setV({ ...v, judgment: e.target.value as TapTestRecordPayload['judgment'] })}>
                {Object.entries(JUDGMENT).map(([k, l]) => <option key={k} value={k}>{l.text}</option>)}
              </select></div>
              <div><label>Notes</label><input value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} placeholder="e.g. walked unassisted for the first time in months" /></div>
            </div>
            <h3>Report (PDF)</h3>
            <div className="row">
              <input ref={fileRef} type="file" accept="application/pdf" style={{ display: 'none' }} onChange={(e) => void attachPdf(e.target.files?.[0])} />
              <button className="secondary" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? 'Attaching…' : v.report ? 'Replace PDF' : 'Attach PDF report'}</button>
              {v.report && <ReportChip report={v.report} onRemove={removePdf} />}
              {apiOnline ? <span className="muted small">also uploaded to the server</span> : <span className="muted small">saved on this device only (API offline)</span>}
            </div>
            {uploadErr && <Alert tone="bad">{uploadErr}</Alert>}
            <div className="row" style={{ marginTop: 8 }}>
              <button onClick={() => void save()} disabled={!patient || !answered}>{uploading ? 'Wait for upload…' : `Save tap test as ${phaseLabel(phase)}`}</button>
              {answered && <button className="secondary" onClick={() => { if (v.report?.fileId) void deleteFile(v.report.fileId); setV(EMPTY) }}>Discard</button>}
            </div>
            {anyImprovement && verdict.responder && (
              <Alert tone="good">Objective TUG improvement ≥10% plus reported symptoms — this looks like a positive tap test.</Alert>
            )}
          </>
        )}
      </Card>

      {patient && history.length > 0 && (
        <Card title={`Tap test history · ${patient.code}`}>
          <table><tbody>{history.map((h) => {
            const hv = tapTugVerdict(h.payload.preTugS, h.payload.postTugS, h.payload.retestDay1TugS ?? null, h.payload.retestDay3TugS ?? null)
            const hD1 = tugImprovementPct(h.payload.preTugS, h.payload.retestDay1TugS ?? null)
            const hD3 = tugImprovementPct(h.payload.preTugS, h.payload.retestDay3TugS ?? null)
            const editing = editRetest?.id === h.id
            return (
            <>
            <tr key={h.id}>
              <td><b>{h.payload.date}</b><br /><span className="muted small">{dateStr(h.createdAt)} · {PROCEDURE[h.payload.procedure]}</span></td>
              <td className="small">{h.payload.volumeMl ?? '–'} mL · TUG {h.payload.preTugS ?? '–'} → {h.payload.postTugS ?? '–'} s{fmtPct(tugImprovementPct(h.payload.preTugS, h.payload.postTugS)) !== null ? ` (${fmtPct(tugImprovementPct(h.payload.preTugS, h.payload.postTugS))!})` : ''}{hD1 !== null ? ` · day 1 ${fmtPct(hD1)}` : ''}{hD3 !== null ? ` · day 3 ${fmtPct(hD3)}` : ''}</td>
              <td className="small">
                {hv.improvementPct !== null && <Badge tone={hv.responder ? 'good' : 'warn'}>{hv.responder ? `Responder (${fmtPct(hv.improvementPct)})` : `Below 10% (${fmtPct(hv.improvementPct)})`}{hv.basedOn && hv.basedOn !== 'initial' ? ` · day ${hv.basedOn === 'day1' ? 1 : 3}` : ''}</Badge>}
                <br />{[h.payload.improvements.gait && 'gait', h.payload.improvements.balance && 'balance', h.payload.improvements.continence && 'continence', h.payload.improvements.cognition && 'cognition'].filter(Boolean).join(', ') || 'no symptoms marked'}
                <br /><Badge tone={JUDGMENT[h.payload.judgment].tone}>{JUDGMENT[h.payload.judgment].text}</Badge>
                {h.payload.report && <div style={{ marginTop: 4 }}><ReportChip report={h.payload.report} /></div>}
              </td>
              <td><div className="row"><button className="secondary" onClick={() => setEditRetest({ id: h.id!, day1: h.payload.retestDay1TugS !== null ? String(h.payload.retestDay1TugS) : '', day3: h.payload.retestDay3TugS !== null ? String(h.payload.retestDay3TugS) : '' })}>Retests</button><button className="secondary" onClick={() => { if (confirm('Delete tap test record?')) void deleteRecord(h.id!).then(loadHistory) }}>✕</button></div></td>
            </tr>
            {editing && (
            <tr key={`${h.id}-edit`}>
              <td colSpan={4} className="small">
                <div className="row">
                  <input inputMode="decimal" type="number" min={0} placeholder="day 1 TUG (s)" value={editRetest!.day1} onChange={(e) => setEditRetest({ ...editRetest!, day1: e.target.value })} />
                  <input inputMode="decimal" type="number" min={0} placeholder="day 3 TUG (s)" value={editRetest!.day3} onChange={(e) => setEditRetest({ ...editRetest!, day3: e.target.value })} />
                  <button className="secondary" onClick={() => void saveRetests(h.id!, editRetest!.day1, editRetest!.day3)}>Save retests</button>
                  <button className="secondary" onClick={() => setEditRetest(null)}>Cancel</button>
                </div>
              </td>
            </tr>
            )}
            </>
          )})}</tbody></table>
        </Card>
      )}

      <Card title="Reference">
        <Ref>
          Tap test (large-volume LP or ELD) remains the best non-invasive predictor of shunt outcome:
          meta-analyses give ~85% shunt success after a positive test vs ~50% after a negative one.
          The responder threshold used here is a ≥10% TUG improvement: (pre − post) / pre × 100, with
          retests on day 1 and day 3 — both stored, the larger improvement counts. A negative tap test
          does not exclude shunt benefit (sensitivity is imperfect); a positive one substantially narrows
          the differential. iNPHG and AAN guidance: document volume removed, timing of reassessment and
          which domains improved.
        </Ref>
      </Card>
    </>
  )
}
