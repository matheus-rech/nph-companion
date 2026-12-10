import { useEffect, useState } from 'react'
import { Alert, Badge, Card, Stat, dateStr, fmt, pct } from '../components/ui'
import { useApp } from '../lib/context'
import { getSetting, listRecords, setSetting } from '../lib/db'
import { isSimulated } from '../lib/seed'
import { daysFromStart, journey } from '../lib/journey'
import { compareSessions } from '../lib/scoring'
import { screeningIcp, cognitionScreenRecords, urinaryChange, screeningAdvice, gaitScreen } from '../lib/reportScreening'
import type { TapTestRecordPayload } from './TapTest'
import { tapTestResponse, type TugResult } from '../lib/tug'
import { PHASES, phaseLabel, phaseMatches, type AssessmentRecord, type Phase } from '../lib/types'
import type { CognitionRecordPayload } from './Cognition'
import type { ImagingRecordPayload } from './Imaging'
import type { IcpRecordPayload } from './Brain4care'
import { INCONT_FREQ_LABEL, hasSymptoms, type UrinaryRecordPayload } from './Urinary'

const PH: Phase[] = PHASES.map((p) => p.value)

export default function ReportPage() {
  const { patient } = useApp()
  const [gait, setGait] = useState<AssessmentRecord<TugResult>[]>([])
  const [cog, setCog] = useState<AssessmentRecord<CognitionRecordPayload>[]>([])
  const [img, setImg] = useState<AssessmentRecord<ImagingRecordPayload>[]>([])
  const [icp, setIcp] = useState<AssessmentRecord<IcpRecordPayload>[]>([])
  const [ur, setUr] = useState<AssessmentRecord<UrinaryRecordPayload>[]>([])
  const [tap, setTap] = useState<AssessmentRecord<TapTestRecordPayload>[]>([])
  const [fcAt, setFcAt] = useState<number | null>(null)
  const [fcDate, setFcDate] = useState('')

  useEffect(() => {
    if (!patient) return
    void Promise.all([listRecords<TugResult>(patient.code, 'gait'), listRecords<CognitionRecordPayload>(patient.code, 'cognition'), listRecords<ImagingRecordPayload>(patient.code, 'imaging'), listRecords<IcpRecordPayload>(patient.code, 'icp'), listRecords<UrinaryRecordPayload>(patient.code, 'urinary'), listRecords<TapTestRecordPayload>(patient.code, 'taptest')]).then(([g, c, i, p, u, t]) => { setGait(g); setCog(c); setImg(i); setIcp(p); setUr(u); setTap(t) })
  }, [patient?.code])

  useEffect(() => {
    if (!patient) return
    void getSetting<number | null>(`final-consult:${patient.code}`, null).then((v) => {
      setFcAt(v)
      setFcDate(v ? new Date(v).toISOString().slice(0, 10) : '')
    })
  }, [patient?.code])

  const saveFc = async () => {
    if (!patient || !fcDate) return
    const t = new Date(`${fcDate}T12:00:00`).getTime()
    setFcAt(t)
    await setSetting(`final-consult:${patient.code}`, t)
  }

  const clearFc = async () => {
    if (!patient) return
    setFcAt(null)
    setFcDate('')
    await setSetting(`final-consult:${patient.code}`, null)
  }

  if (!patient) return <Card title="Report"><Alert>Select a patient first.</Alert></Card>

  const latest = <T,>(arr: AssessmentRecord<T>[], ph: Phase) => arr.find((r) => phaseMatches(r.phase, ph))
  const gB = latest(gait, 'pre_tap_test'), gP = latest(gait, 'post_tap_test')
  const cB = latest(cog, 'pre_tap_test'), cP = latest(cog, 'post_tap_test')
  const gaitResp = gB && gP ? tapTestResponse(gB.payload, gP.payload) : null
  const cogResp = cB && cP ? compareSessions(cB.payload.scored, cP.payload.scored) : null
  const imgLatest = img[0]
  const imgProb = imgLatest ? (imgLatest.payload.server?.assessment.probability ?? imgLatest.payload.rule?.probability ?? null) : null
  const icpLyingB = icp.find((r) => phaseMatches(r.phase, 'pre_tap_test') && r.payload.position === 'lying')
  const icpLyingP = icp.find((r) => phaseMatches(r.phase, 'post_tap_test') && r.payload.position === 'lying')

  const urB = latest(ur, 'pre_tap_test'), urP = latest(ur, 'post_tap_test')
  const urImproved = urB && urP ? urinaryChange(urB.payload, urP.payload) : null
  const screening = screeningIcp(icp)
  const icpBand = screening.band
  const oldest = <T,>(arr: AssessmentRecord<T>[]): AssessmentRecord<T> | undefined => arr.length ? arr[arr.length - 1] : undefined
  const g0 = oldest(gait.filter(r => r.phase === 'screening')), u0 = oldest(ur.filter(r => r.phase === 'screening'))
  // Journey timeline: first record of each step + the manual final-consultation timestamp
  const jg = journey(
    {
      screeningIcp: oldest(icp.filter(r => r.phase === 'screening'))?.createdAt,
      gait: oldest(gait)?.createdAt,
      cognition: oldest(cog)?.createdAt,
      urinary: oldest(ur)?.createdAt,
      imaging: oldest(img)?.createdAt,
      tapTest: oldest(tap)?.createdAt,
    },
    fcAt,
  )
  const gaitSym = gaitScreen(g0?.payload)
  const cogSym = cognitionScreenRecords(cog.filter(r => r.phase === 'screening').map(r => r.payload))
  const urinaryKnown = u0 && [u0.payload.urgencyGrade, u0.payload.daytimeVoidingPerDay, u0.payload.nocturiaPerNight, u0.payload.incontinenceFrequency].some(v => typeof v === 'number' && Number.isFinite(v))
  const urSym: boolean | null = urinaryKnown ? hasSymptoms(u0!.payload) : null
  const bandInfo: { label: string; tone: 'good' | 'warn' | 'bad' } | null =
    icpBand === 'green' ? { label: 'green · paper threshold', tone: 'good' }
      : icpBand === 'unclassified' ? { label: 'unclassified interval', tone: 'warn' }
      : icpBand === 'red' ? { label: 'red · further investigation', tone: 'bad' } : null
  const triage = screeningAdvice(icpBand, [gaitSym, cogSym, urSym])

  const angle = imgLatest?.payload.manual.callosalAngleDeg ?? imgLatest?.payload.server?.features.callosal_angle_deg
  const desh = imgLatest?.payload.server?.features.desh_ratio
  const angleRecorded = typeof angle === 'number' && Number.isFinite(angle)
  const deshRecorded = typeof desh === 'number' && Number.isFinite(desh)
  const criteria = [
    { label: 'Ventriculomegaly (Evans index > 0.30)', met: (imgLatest?.payload.manual.evansIndex ?? imgLatest?.payload.server?.features.evans_index) != null ? Number(imgLatest?.payload.manual.evansIndex ?? imgLatest?.payload.server?.features.evans_index) > 0.3 : null },
    { label: 'Clinical triad: urinary symptoms at the first visit (urgency / frequency / incontinence)', met: urSym },
    { label: 'Callosal angle < 90° / DESH pattern', met: angleRecorded || deshRecorded ? (angleRecorded && angle < 90) || (deshRecorded && desh > 1.5) : null },
    { label: 'Gait: recorded impairment (iNPHGS grade >0 or gait measures) at screening', met: gaitSym },
    { label: 'Tap test gait responder (TUG ≥10% / ≥5 s faster or ≥20% fewer steps)', met: gaitResp ? gaitResp.responder : null },
    { label: 'Tap test cognitive responder (executive/psychomotor ≥10%)', met: cogResp ? cogResp.responderExecutive10pct : null },
    { label: 'P2/P1 ≥1.4 at the pre-tap-test visit (paper investigation threshold)', met: icpLyingB?.payload.p2p1 != null ? icpLyingB.payload.p2p1 >= 1.4 : null },
    { label: 'P2/P1 decreased after CSF removal', met: icpLyingB && icpLyingP && icpLyingB.payload.p2p1 !== null && icpLyingP.payload.p2p1 !== null ? icpLyingP.payload.p2p1 < icpLyingB.payload.p2p1 - 0.05 : null },
  ]
  const met = criteria.filter((c) => c.met === true).length, assessed = criteria.filter((c) => c.met !== null).length

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ patient, gait, cognition: cog, imaging: img, urinary: ur, icp, tapTests: tap, finalConsultationAt: fcAt, exportedAt: new Date().toISOString() }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `nph-report-${patient.code}.json`; a.click()
  }

  return (
    <>
      <Card title={`Screening summary · ${patient.code}`}>
        <p className="muted small">Highest recorded screening P2/P1 and findings across the screening sessions.</p>
        <div className="grid3">
          <Stat label={`brain4care band · maximum screening P2/P1 ${screening.ratio ?? "–"}`} value={bandInfo?.label ?? 'no reading yet'} tone={bandInfo?.tone} />
          <Stat label="Gait (TUG)" value={gaitSym === null ? null : gaitSym ? 'symptoms' : 'no positive finding'} tone={gaitSym === null ? undefined : gaitSym ? 'bad' : 'good'} />
          <Stat label="Urinary (questionnaire)" value={urSym === null ? null : urSym ? 'symptoms' : 'no positive finding'} tone={urSym === null ? undefined : urSym ? 'bad' : 'good'} />
          <Stat label="Cognition" value={cogSym === null ? null : cogSym ? 'finding recorded' : 'no positive finding'} tone={cogSym === null ? undefined : cogSym ? 'bad' : 'good'} />
        </div>
        <Alert tone={icpBand === 'red' ? 'bad' : 'warn'}>
          <b>{triage.text}</b> — {triage.detail}
        </Alert>
        <p className="muted small">Paper thresholds: green ≤1.2; red ≥1.4; the interval between is not specified. These thresholds prompt investigation, not exclusion. Missing findings require assessment; symptoms warrant clinician review regardless of band.</p>
      </Card>

      <Card title={`Journey timeline · ${patient.code}`}>
        <p className="muted small">When each step of the pathway happened and how many days it took. Dates come from the first record saved in the app for each step; the final consultation is the only manual timestamp.</p>
        <table><thead><tr><th>Milestone</th><th>Date</th><th>Days after screening</th><th></th></tr></thead><tbody>
          {jg.rows.map((r) => (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td>{r.at != null ? new Date(r.at).toLocaleDateString() : <span className="muted small">—</span>}</td>
              <td>{r.at != null && jg.start != null ? (r.key === 'screening' ? '0' : `+${daysFromStart(r.at, jg.start)}`) : '–'}</td>
              <td style={{ width: 90 }}>{r.done ? <Badge tone="good">done</Badge> : <Badge>pending</Badge>}</td>
            </tr>
          ))}
        </tbody></table>
        <div className="row" style={{ marginTop: 10 }}>
          <label>Final consultation (verdict / procedure planning)</label>
          <input type="date" value={fcDate} onChange={(e) => setFcDate(e.target.value)} />
          <button onClick={() => void saveFc()} disabled={!fcDate}>Save date</button>
          {fcAt != null && <button className="secondary" onClick={() => void clearFc()}>Clear</button>}
        </div>
        <p className="muted small">
          {jg.start != null
            ? jg.totalDays != null
              ? `Journey: ${jg.totalDays} days from screening to final consultation.`
              : `Journey open — ${jg.openDays} day${jg.openDays === 1 ? '' : 's'} since screening.`
            : 'Take the first brain4care reading to start the journey clock.'}
        </p>
        {jg.start != null && <p className="small muted">
          28-day pathway target: {jg.totalDays != null
            ? (jg.totalDays <= 28 ? 'met in this recorded journey' : 'exceeded in this recorded journey')
            : ((jg.openDays ?? 0) > 28 ? 'exceeded; consultation date still pending' : 'consultation date still pending')}.
        </p>}
      </Card>

      <Card title={`Composite report · ${patient.code}`}>
        <p className="muted small">{isSimulated(patient) ? 'Sample case · ' : ''}{patient.sex} {patient.birthYear ? `born ${patient.birthYear}` : ''} · generated {new Date().toLocaleString()}</p>
        <div className="grid3">
          <Stat label="Supporting findings" value={`${met}/${assessed}`} tone={assessed === 0 ? undefined : met / assessed >= 0.6 ? 'bad' : met / assessed >= 0.3 ? 'warn' : 'good'} />
          <Stat label="Imaging feature score" value={imgProb === null ? null : `${(imgProb * 100).toFixed(0)}%`} tone={imgProb === null ? undefined : imgProb >= 0.7 ? 'bad' : imgProb >= 0.4 ? 'warn' : 'good'} />
          <Stat label="Baseline TUG" value={fmt(gB?.payload.totalTimeS, 1)} unit="s" />
        </div>
        <table style={{ marginTop: 8 }}><tbody>
          {criteria.map((c) => <tr key={c.label}><td>{c.label}</td><td style={{ width: 90 }}>{c.met === null ? <Badge>not assessed</Badge> : c.met ? <Badge tone="bad">present</Badge> : <Badge tone="good">absent</Badge>}</td></tr>)}
        </tbody></table>
        <details><summary>How to read these findings</summary><p className="small muted">The feature score is not a probability. Findings describe the recorded assessments and do not establish a diagnosis or a treatment decision.</p></details>
        <div className="row no-print"><button onClick={() => window.print()}>Print / PDF</button><button className="secondary" onClick={exportJson}>Export JSON</button></div>
      </Card>

      <Card title="Gait (TUG)">
        <table><thead><tr><th>Phase</th><th>TUG</th><th>iNPHGS gait</th><th>Steps</th><th>Cadence</th><th>Turn steps</th><th>Speed</th></tr></thead><tbody>
          {PH.map((ph) => latest(gait, ph)).filter(Boolean).map((r) => <tr key={r!.id}><td>{phaseLabel(r!.phase)}<br /><span className="muted small">{dateStr(r!.createdAt)}</span></td><td>{fmt(r!.payload.totalTimeS, 1)} s</td><td>{r!.payload.inphgsGait ?? "–"}/4</td><td>{r!.payload.source === "manual" ? "–" : r!.payload.stepsTotal}</td><td>{r!.payload.source === "manual" ? "–" : fmt(r!.payload.cadence, 0)}</td><td>{r!.payload.source === "manual" ? "–" : r!.payload.turn1Steps}</td><td>{r!.payload.source === "manual" ? "–" : fmt(r!.payload.gaitSpeedMs, 2)}</td></tr>)}
        </tbody></table>
        {gaitResp && <Alert tone={gaitResp.responder ? 'good' : 'warn'}>Tap test: TUG {pct(gaitResp.metrics.totalTimeS?.changePct)}, steps {pct(gaitResp.metrics.stepsTotal?.changePct)}, cadence {pct(gaitResp.metrics.cadence?.changePct)} → <b>{gaitResp.responder ? 'responder' : 'threshold not met; does not exclude iNPH'}</b></Alert>}
        {!gait.length && <p className="muted small">No gait data.</p>}
      </Card>

      <Card title="Urinary symptoms">
        <table><thead><tr><th>Phase</th><th>Urgency</th><th>Voids / day</th><th>Nocturia</th><th>Incontinence</th><th>iNPHGS urinary</th></tr></thead><tbody>
          {PH.map((ph) => latest(ur, ph)).filter(Boolean).map((r) => <tr key={r!.id}><td>{phaseLabel(r!.phase)}<br /><span className="muted small">{dateStr(r!.createdAt)}</span></td><td>{r!.payload.urgencyGrade ?? '–'}</td><td>{r!.payload.daytimeVoidingPerDay ?? '–'}</td><td>{r!.payload.nocturiaPerNight ?? '–'}</td><td>{r!.payload.incontinenceType ?? 'not recorded'}{r!.payload.incontinenceFrequency !== null ? ` (${INCONT_FREQ_LABEL[r!.payload.incontinenceFrequency]})` : ''}</td><td>{r!.payload.inphgsUrinarySuggested}/4</td></tr>)}
        </tbody></table>
        {urImproved !== null && <Alert tone={urImproved ? 'good' : 'warn'}>Tap test: urinary {urImproved ? 'improved' : 'no improvement'} (supporting sign only; urinary response usually lags gait)</Alert>}
        {!ur.length && <p className="muted small">No urinary data.</p>}
      </Card>

      <Card title="Cognition">
        <p className="muted small">Each saved session is shown separately; missing measures are not replaced by values from a different session.</p>
        <table><thead><tr><th>Phase</th><th>Stroop inc. RT</th><th>TMT-B</th><th>1-back d′</th><th>Fluency</th><th>MMSE / MoCA</th><th>iNPHGS cognition / total</th></tr></thead><tbody>
          {cog.map((r) => { const s = r!.payload.scored; return <tr key={r!.id}><td>{phaseLabel(r!.phase)}<br /><span className="small muted">{dateStr(r!.createdAt)}</span></td><td>{fmt(s.stroop?.medianRtIncongruentMs as number, 0)}</td><td>{fmt(s.tmt?.tmtBS as number, 0)}</td><td>{fmt(s.oneBack?.dPrime as number, 2)}</td><td>{s.fluency?.phonemicWords ?? '–'}/{s.fluency?.semanticWords ?? '–'}</td><td>{s.scales?.mmse ?? '–'} / {s.scales?.moca ?? '–'}</td><td>{s.scales?.inphgsCognition ?? '–'}/4 · total {s.scales?.inphgsTotal ?? '–'}/12</td></tr> })}
        </tbody></table>
        {cog.filter(r => r.phase === 'screening').map(r => <p key={`screen-${r.id}`} className="small">Screening {dateStr(r.createdAt)} · cognitive symptom checklist: {r.payload.raw.ad8?.score ?? '–'}/8 (adapted; not validated AD8) · Mini Cog recorded total: {r.payload.raw.miniCog?.total ?? '–'} {r.payload.raw.miniCog?.scoringVersion === 'standard-0-5' ? '/5 (standard score entry)' : '(legacy/unversioned: not interpreted)'} · iNPHGS cognition: {r.payload.scored.scales?.inphgsCognition ?? '–'}/4</p>)}
        {cogResp && <Alert tone={cogResp.responderExecutive10pct ? 'good' : 'warn'}>Tap test: executive/psychomotor improvement {pct(cogResp.executivePsychomotorImprovementPct)}, mean {pct(cogResp.meanImprovementPct)}</Alert>}
        {!cog.length && <p className="muted small">No cognition data.</p>}
      </Card>

      <Card title="Tap test records">
        {tap.map(r => <p key={r.id}><b>{phaseLabel(r.phase)}</b> · {r.payload.date} · procedure {r.payload.procedure} · volume {r.payload.volumeMl ?? '–'} mL · TUG pre / post / day 1 / day 3: {r.payload.preTugS ?? '–'} / {r.payload.postTugS ?? '–'} / {r.payload.retestDay1TugS ?? '–'} / {r.payload.retestDay3TugS ?? '–'} s · clinician judgment: {r.payload.judgment}. {r.payload.notes}</p>)}
        {!tap.length && <p className="muted small">No tap test record.</p>}
      </Card>

      <Card title="Imaging">
        {img.map((r) => <p key={r.id} className="small"><b>{phaseLabel(r.phase)}</b> {dateStr(r.createdAt)} · {r.payload.fileName} · Evans {fmt(r.payload.manual.evansIndex ?? (r.payload.server?.features.evans_index as number | undefined), 3)} · callosal angle {fmt(r.payload.manual.callosalAngleDeg ?? (r.payload.server?.features.callosal_angle_deg as number | undefined), 0)}° · temporal horn {fmt(r.payload.manual.temporalHornMm, 1)} mm · DESH ratio {fmt(r.payload.server?.features.desh_ratio as number | undefined, 2)} · feature score {r.payload.server ? (r.payload.server.assessment.probability * 100).toFixed(0) : r.payload.rule ? (r.payload.rule.probability * 100).toFixed(0) : '–'}% ({r.payload.server?.assessment.model ?? 'rule-based, manual'})</p>)}
        {!img.length && <p className="muted small">No imaging data.</p>}
      </Card>

      <Card title="brain4care intracranial compliance">
        <table><thead><tr><th>Phase</th><th>Position</th><th>P2/P1</th><th>TTP</th><th>Status</th></tr></thead><tbody>
          {icp.map((r) => <tr key={r.id}><td>{phaseLabel(r.phase)}</td><td>{r.payload.position}</td><td>{fmt(r.payload.p2p1, 2)}</td><td>{fmt(r.payload.ttp, 2)}</td><td><Badge tone={r.payload.status === 'preserved' ? 'good' : r.payload.status === 'borderline' ? 'warn' : 'bad'}>{r.payload.status}</Badge></td></tr>)}
        </tbody></table>
        {!icp.length && <p className="muted small">No brain4care data.</p>}
      </Card>
    </>
  )
}
