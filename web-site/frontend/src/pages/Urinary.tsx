import { useEffect, useState } from 'react'
import { Alert, Badge, Card, Ref, Stat, dateStr } from '../components/ui'
import { useApp } from '../lib/context'
import { addRecord, deleteRecord, listRecords } from '../lib/db'
import { phaseLabel, phaseMatches, type AssessmentRecord } from '../lib/types'

export interface UrinaryRecordPayload {
  urgencyGrade: number | null
  daytimeVoidingPerDay: number | null
  nocturiaPerNight: number | null
  incontinenceType: 'none' | 'urge' | 'stress' | 'mixed' | 'functional' | 'overflow' | null
  incontinenceFrequency: number | null
  hesitancy: number | null
  weakStream: boolean
  incompleteEmptying: boolean
  retentionOverflow: boolean
  postVoidResidualMl: number | null
  catheterUse: boolean
  recurrentUti: boolean
  medAnticholinergics: boolean
  medDiuretics: boolean
  medAlphaBlockers: boolean
  notes: string
  inphgsUrinarySuggested: number
}

const EMPTY: UrinaryRecordPayload = {
  urgencyGrade: null, daytimeVoidingPerDay: null, nocturiaPerNight: null,
  incontinenceType: null, incontinenceFrequency: null, hesitancy: null,
  weakStream: false, incompleteEmptying: false, retentionOverflow: false,
  postVoidResidualMl: null,
  catheterUse: false, recurrentUti: false,
  medAnticholinergics: false, medDiuretics: false, medAlphaBlockers: false,
  notes: '', inphgsUrinarySuggested: 0,
}

const URGENCY = ['none', 'mild (seldom)', 'moderate (often)', 'severe (most times)', 'very severe (constant)']
export const INCONT_FREQ_LABEL = ['none', '1 to 3 or more times a week, less than once a day', 'once a day or more', 'bladder control almost or completely lost']
const INCONT_TYPE = ['none', 'urge', 'stress', 'mixed', 'functional (cannot reach the toilet in time)', 'overflow']
const HESITANCY = ['none', 'mild', 'severe']

// iNPHGS urinary grade (Kubo 2008), driven by incontinence frequency:
// 0 normal; 1 frequency or urgency, no incontinence; 2 incontinence 1-3+ times a
// week but less than once a day; 3 incontinence once a day or more; 4 bladder
// control almost or completely lost. Urgency alone can never score above 1, and
// voiding symptoms (hesitancy, weak stream, incomplete emptying, retention) do not
// change the grade.
export function suggestInphgsUrinary(v: Partial<UrinaryRecordPayload>): number {
  const freq = v.incontinenceFrequency ?? 0
  if (freq >= 3) return 4
  if (freq === 2) return 3
  if (freq === 1) return 2
  if ((v.urgencyGrade ?? 0) >= 1 || (v.daytimeVoidingPerDay ?? 0) >= 8 || (v.nocturiaPerNight ?? 0) >= 2) return 1
  return 0
}

// Voiding-phase symptoms point to outlet obstruction, not to the NPH signature.
export function hasOutletObstruction(v: Partial<UrinaryRecordPayload>): boolean {
  return (v.hesitancy ?? 0) >= 1 || !!v.weakStream || !!v.incompleteEmptying || !!v.retentionOverflow
}

export function hasSymptoms(v: Partial<UrinaryRecordPayload>): boolean {
  return (v.urgencyGrade ?? 0) >= 1 || (v.daytimeVoidingPerDay ?? 0) >= 8 || (v.nocturiaPerNight ?? 0) >= 2 || (v.incontinenceFrequency ?? 0) >= 1
}

// True when the record reports anticholinergic use — the cognition module then
// warns that anticholinergic use may lower cognitive scores.
export function usesAnticholinergics(v: Partial<UrinaryRecordPayload>): boolean {
  return v.medAnticholinergics === true
}

export function hasUrinaryAnswers(v: Partial<UrinaryRecordPayload>): boolean {
  return Object.entries(v).some(([k, value]) => k !== 'inphgsUrinarySuggested' && value !== null && value !== undefined && value !== false && value !== '')
}
export function compareUrinary(b: Partial<UrinaryRecordPayload>, p: Partial<UrinaryRecordPayload>) {
  const diff = (before: number | null | undefined, after: number | null | undefined) => before == null || after == null ? null : after - before
  return { urg: diff(b.urgencyGrade,p.urgencyGrade), inct: diff(b.incontinenceFrequency,p.incontinenceFrequency), noct: diff(b.nocturiaPerNight,p.nocturiaPerNight) }
}
function changeLabel(value: number | null): string { return value == null ? 'not comparable (missing data)' : value < 0 ? `improved (${value})` : value > 0 ? `worse (+${value})` : 'unchanged (0)' }

function numField(label: string, max: number, hint: string, value: number | null, set: (v: number | null) => void) {
  return (
    <div>
      <label>{label}</label>
      <input inputMode="numeric" type="number" min={0} max={max} value={value ?? ''} onChange={(e) => set(e.target.value === '' ? null : Math.min(max, Math.max(0, parseInt(e.target.value, 10))))} />
      <span className="muted small">{hint}</span>
    </div>
  )
}

function toggle(label: string, value: boolean, set: (v: boolean) => void) {
  return (
    <label className="check"><input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />{label}</label>
  )
}

export default function UrinaryPage() {
  const { patient, phase } = useApp()
  const [v, setV] = useState<UrinaryRecordPayload>(EMPTY)
  const [history, setHistory] = useState<AssessmentRecord<UrinaryRecordPayload>[]>([])
  const loadHistory = async () => { if (patient) setHistory(await listRecords<UrinaryRecordPayload>(patient.code, 'urinary')) }
  useEffect(() => { void loadHistory() }, [patient?.code])

  const suggested = suggestInphgsUrinary(v)
  const obstruction = hasOutletObstruction(v)
  const anyAnswered = hasUrinaryAnswers(v)

  const save = async () => {
    if (!patient) return
    await addRecord<UrinaryRecordPayload>({ patientCode: patient.code, kind: 'urinary', phase, createdAt: Date.now(), payload: { ...v, inphgsUrinarySuggested: suggested } })
    await loadHistory(); setV(EMPTY)
  }

  const b = history.find((h) => phaseMatches(h.phase, 'pre_tap_test'))
  const p = history.find((h) => h.phase === 'post_tap_test')
  const cmp = b && p ? compareUrinary(b.payload, p.payload) : null
  const improved = cmp ? Object.values(cmp).some(v => v != null && v < 0) : false
  const comparable = cmp ? Object.values(cmp).some(v => v != null) : false


  return (
    <>
      <Card title="Urinary symptoms">
        <p className="muted small">Gait responds most consistently to shunting; urinary and cognitive symptoms improve in roughly 60 to 66% of patients. Ask the patient (or carer) in a relaxed setting; document the answers per phase. Store answers exactly as reported.</p>
        <h3>Symptoms</h3>
        <div className="grid3">
          <div><label>Urgency</label><select value={v.urgencyGrade ?? ''} onChange={(e) => setV({ ...v, urgencyGrade: e.target.value === '' ? null : parseInt(e.target.value, 10) })}>
            <option value="">–</option>{URGENCY.map((l, i) => <option key={l} value={i}>{i} {l}</option>)}
          </select></div>
          {numField('Daytime voids / day', 30, 'normal ≈ 6–8', v.daytimeVoidingPerDay, (x) => setV({ ...v, daytimeVoidingPerDay: x }))}
          {numField('Nocturia / night', 10, 'normal ≤ 1', v.nocturiaPerNight, (x) => setV({ ...v, nocturiaPerNight: x }))}
          <div><label>Incontinence type</label><select value={v.incontinenceType ?? ''} onChange={(e) => setV({ ...v, incontinenceType: (e.target.value === '' ? null : e.target.value) as UrinaryRecordPayload['incontinenceType'] })}>
            <option value="">–</option>{INCONT_TYPE.map((l) => <option key={l} value={l.split(' (')[0]}>{l}</option>)}
          </select></div>
          <div><label>Incontinence frequency</label><select value={v.incontinenceFrequency ?? ''} onChange={(e) => setV({ ...v, incontinenceFrequency: e.target.value === '' ? null : parseInt(e.target.value, 10) })}>
            <option value="">–</option>{INCONT_FREQ_LABEL.map((l, i) => <option key={l} value={i}>{i} {l}</option>)}
          </select></div>
          <div><label>Hesitancy</label><select value={v.hesitancy ?? ''} onChange={(e) => setV({ ...v, hesitancy: e.target.value === '' ? null : parseInt(e.target.value, 10) })}>
            <option value="">–</option>{HESITANCY.map((l, i) => <option key={l} value={i}>{i} {l}</option>)}
          </select></div>
          {numField('Post void residual (mL)', 2000, 'if bladder scanner available', v.postVoidResidualMl, (x) => setV({ ...v, postVoidResidualMl: x }))}
        </div>
        <h3>Associated findings</h3>
        <div className="grid3">
          {toggle('weak stream', v.weakStream, (x) => setV({ ...v, weakStream: x }))}
          {toggle('incomplete emptying', v.incompleteEmptying, (x) => setV({ ...v, incompleteEmptying: x }))}
          {toggle('retention / overflow', v.retentionOverflow, (x) => setV({ ...v, retentionOverflow: x }))}
          {toggle('catheter in use', v.catheterUse, (x) => setV({ ...v, catheterUse: x }))}
          {toggle('recurrent UTI (≥2 in 12 months)', v.recurrentUti, (x) => setV({ ...v, recurrentUti: x }))}
        </div>
        <h3>Medications</h3>
        <div className="grid3">
          {toggle('anticholinergics', v.medAnticholinergics, (x) => setV({ ...v, medAnticholinergics: x }))}
          {toggle('diuretics', v.medDiuretics, (x) => setV({ ...v, medDiuretics: x }))}
          {toggle('alpha blockers', v.medAlphaBlockers, (x) => setV({ ...v, medAlphaBlockers: x }))}
        </div>
        <div><label>Notes</label><textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} rows={2} placeholder="e.g. pads once a week, worse on the right side, started after fall" /></div>
        {anyAnswered && (
          <div className="grid3" style={{ marginTop: 8 }}>
            <Stat label="iNPHGS (Kubo 2008) urinary (suggested)" value={String(suggested)} unit="/4" tone={suggested >= 3 ? 'bad' : suggested === 2 ? 'warn' : suggested === 1 ? undefined : 'good'} />
            <Stat label="Urgency grade" value={v.urgencyGrade === null ? null : String(v.urgencyGrade)} unit="/4" />
            <Stat label="Symptom screen" value={hasSymptoms(v) ? 'positive' : 'negative'} tone={hasSymptoms(v) ? 'warn' : 'good'} />
          </div>
        )}
        {obstruction && <Alert tone="warn">Possible outlet obstruction (prostate or bladder outlet). Consider urology before attributing to NPH. These voiding symptoms do not change the iNPHGS urinary grade.</Alert>}
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={() => void save()} disabled={!patient || !anyAnswered}>Save as {phaseLabel(phase)}</button>
          {anyAnswered && <button className="secondary" onClick={() => setV(EMPTY)}>Discard</button>}
        </div>
        {!patient && <Alert>Select a patient first.</Alert>}
      </Card>

      {patient && history.length > 0 && (
        <Card title={`History · ${patient.code}`}>
          <table><tbody>{history.map((h) => <tr key={h.id}>
            <td><b>{phaseLabel(h.phase)}</b><br /><span className="muted small">{dateStr(h.createdAt)}</span></td>
            <td className="small">urgency {h.payload.urgencyGrade ?? '–'} · voids {h.payload.daytimeVoidingPerDay ?? '–'}/d · nocturia {h.payload.nocturiaPerNight ?? '–'}/n</td>
            <td className="small">incontinence {h.payload.incontinenceType ?? 'none'} {h.payload.incontinenceFrequency !== null ? `(${INCONT_FREQ_LABEL[h.payload.incontinenceFrequency]})` : ''}<br /><span className="muted">iNPHGS (Kubo 2008) {h.payload.inphgsUrinarySuggested}/4{h.payload.weakStream ? ' · weak stream' : ''}{h.payload.retentionOverflow ? ' · retention' : ''}{h.payload.postVoidResidualMl !== null && h.payload.postVoidResidualMl !== undefined ? ` · PVR ${h.payload.postVoidResidualMl} mL` : ''}{h.payload.catheterUse ? ' · catheter' : ''}</span></td>
            <td><button className="secondary" onClick={() => { if (confirm('Delete record?')) void deleteRecord(h.id!).then(loadHistory) }}>✕</button></td>
          </tr>)}</tbody></table>
          {cmp && (
            <>
              <Alert tone={improved ? 'good' : 'warn'}>Tap test: urgency {changeLabel(cmp.urg)} · incontinence {changeLabel(cmp.inct)} · nocturia {changeLabel(cmp.noct)} → <b>{!comparable ? 'insufficient paired data' : improved ? 'improved on observed measures' : 'no improvement on observed measures'}</b></Alert>
              <p className="muted small">Urinary improvement after CSF removal is a supporting, not decisive, sign: most series report it lags behind gait and cognition, and a negative tap test on the urinary axis does not exclude shunt benefit.</p>
            </>
          )}
        </Card>
      )}

      <Card title="Reference">
        <Ref>iNPHGS (Kubo 2008) urinary axis: 0 normal; 1 frequency or urgency, no incontinence; 2 incontinence 1 to 3 or more times a week, but less than once a day; 3 incontinence once a day or more; 4 bladder control almost or completely lost. The grade comes from incontinence frequency; urgency alone can never score above 1, and voiding symptoms (hesitancy, weak stream, incomplete emptying, retention/overflow) do not change the grade but point to outlet obstruction. Pure voiding-phase symptoms should trigger the differential rather than the NPH diagnosis. References: Kubo et al., Dement Geriatr Cogn Disord 2008; Sakakibara et al., Neurourol Urodyn 2008; Relkin et al., Neurosurgery 2005; Halperin et al., AAN practice guideline, Neurology 2015 (reaffirmed 2024).</Ref>
      </Card>
    </>
  )
}
