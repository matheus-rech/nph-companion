import { useEffect, useState } from 'react'
import { Alert, Badge, Card, Stat, dateStr, fmt, pct } from '../components/ui'
import { useApp } from '../lib/context'
import { getSetting, listRecords, setSetting } from '../lib/db'
import { daysFromStart, journey } from '../lib/journey'
import { baselineRecord, callosalMetric, evansMetric, latestInPhase, metricDetail } from '../lib/report'
import { compareSessions } from '../lib/scoring'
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
  const [tap, setTap] = useState<AssessmentRecord<unknown>[]>([])
  const [fcAt, setFcAt] = useState<number | null>(null)
  const [fcDate, setFcDate] = useState('')

  useEffect(() => {
    if (!patient) return
    void Promise.all([listRecords<TugResult>(patient.code, 'gait'), listRecords<CognitionRecordPayload>(patient.code, 'cognition'), listRecords<ImagingRecordPayload>(patient.code, 'imaging'), listRecords<IcpRecordPayload>(patient.code, 'icp'), listRecords<UrinaryRecordPayload>(patient.code, 'urinary'), listRecords<unknown>(patient.code, 'taptest')]).then(([g, c, i, p, u, t]) => { setGait(g); setCog(c); setImg(i); setIcp(p); setUr(u); setTap(t) })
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

  const latest = <T,>(arr: AssessmentRecord<T>[], ph: Phase) => latestInPhase(arr, ph)
  // "First visit" / baseline = latest pre-tap-test record, falling back to the Screening record
  // (the tap test is optional, so a screening-only pathway must still populate these items).
  const gBase = baselineRecord(gait), gB = gBase?.record, gP = latest(gait, 'post_tap_test')
  const cBase = baselineRecord(cog), cB = cBase?.record, cP = latest(cog, 'post_tap_test')
  const gaitResp = gB && gP ? tapTestResponse(gB.payload, gP.payload) : null
  const cogResp = cB && cP ? compareSessions(cB.payload.scored, cP.payload.scored) : null
  const imgLatest = img[0]
  const imgProb = imgLatest ? (imgLatest.payload.server?.assessment.probability ?? imgLatest.payload.rule?.probability ?? null) : null
  const lying = (r: AssessmentRecord<IcpRecordPayload>) => r.payload.position === 'lying'
  const icpBase = baselineRecord(icp, lying), icpLyingB = icpBase?.record
  const icpLyingP = latestInPhase(icp, 'post_tap_test', lying)

  const urBase = baselineRecord(ur), urB = urBase?.record, urP = latest(ur, 'post_tap_test')
  const baseLabel = (b: { phase: Phase } | null | undefined) => (b ? ` (${phaseLabel(b.phase)})` : '')

  // Imaging metrics: the clinician's manual measurement stays primary, but the ML value is shown
  // alongside and flagged when the two disagree on the threshold (it used to be silently hidden).
  const evans = evansMetric(imgLatest?.payload.manual.evansIndex, imgLatest?.payload.server?.features.evans_index)
  const callosal = callosalMetric(imgLatest?.payload.manual.callosalAngleDeg, imgLatest?.payload.server?.features.callosal_angle_deg)
  const deshRatio = typeof imgLatest?.payload.server?.features.desh_ratio === 'number' ? (imgLatest.payload.server.features.desh_ratio as number) : null
  const urImproved = urB && urP ? (urP.payload.urgencyGrade ?? 0) < (urB.payload.urgencyGrade ?? 0) || (urP.payload.incontinenceFrequency ?? 0) < (urB.payload.incontinenceFrequency ?? 0) || (urP.payload.nocturiaPerNight ?? 0) < (urB.payload.nocturiaPerNight ?? 0) : null

  // Triage (not shunt candidacy): brain4care band x the three symptom axes at the earliest visit.
  // The band is the color — verde / amarelo / vermelho — never a raw P2/P1 cutoff.
  const icpBand: string | null = icp.length ? icp[0].payload.status : null
  const oldest = <T,>(arr: AssessmentRecord<T>[]): AssessmentRecord<T> | undefined => arr.length ? arr[arr.length - 1] : undefined
  const g0 = oldest(gait), c0 = oldest(cog), u0 = oldest(ur)
  // Journey timeline: first record of each step + the manual final-consultation timestamp
  const jg = journey(
    {
      screeningIcp: oldest(icp)?.createdAt,
      gait: oldest(gait)?.createdAt,
      cognition: oldest(cog)?.createdAt,
      urinary: oldest(ur)?.createdAt,
      imaging: oldest(img)?.createdAt,
      tapTest: oldest(tap)?.createdAt,
    },
    fcAt,
  )
  const gaitSym: boolean | null = g0 ? ((g0.payload.totalTimeS ?? 0) > 12 || g0.payload.turn1Steps >= 3 || (g0.payload.cadence !== null && g0.payload.cadence < 100)) : null
  const num = (x: number | boolean | null | undefined): number | null => (typeof x === 'number' ? x : null)
  const cogScales = c0?.payload.scored.scales ?? {}
  const cogSym: boolean | null = c0 ? ((num(cogScales.mmse) ?? 999) < 24 || (num(cogScales.moca) ?? 999) < 26 || (num(cogScales.inphgsTotal) ?? -1) >= 4) : null
  const urSym: boolean | null = u0 ? hasSymptoms(u0.payload) : null
  const anySym = [gaitSym, cogSym, urSym].some((x) => x === true)
  const bandInfo: { label: string; tone: 'good' | 'warn' | 'bad' } | null =
    icpBand === 'preserved' ? { label: 'green · preserved', tone: 'good' }
      : icpBand === 'borderline' ? { label: 'yellow · borderline', tone: 'warn' }
      : icpBand === 'reduced' ? { label: 'red · reduced', tone: 'bad' }
      : null
  const triage: { text: string; detail: string } =
    icpBand === 'reduced'
      ? { text: 'Refer for imaging', detail: 'Red band (P2/P1 above 1.5): refer for imaging regardless of symptoms.' }
      : icpBand === 'borderline'
        ? (anySym
          ? { text: 'Refer for imaging', detail: 'Yellow band (P2/P1 1.3–1.5) with symptoms on file: refer for imaging.' }
          : { text: 'Monitor — no imaging for now', detail: 'Yellow band (P2/P1 1.3–1.5) with no triad symptoms on file: re-assess symptoms, no imaging yet.' })
        : icpBand === 'preserved'
          ? { text: 'Follow up — no imaging for now', detail: 'Green band (P2/P1 up to 1.3): keep monitoring, no imaging yet.' }
          : { text: 'Triage pending', detail: 'No usable brain4care reading yet — take one to complete the triage.' }

  const criteria: { label: string; met: boolean | null; detail?: string; warn?: string }[] = [
    {
      label: 'Ventriculomegaly (Evans index > 0.30)',
      met: evans.value !== null ? evans.value > 0.3 : null,
      detail: metricDetail(evans),
      warn: evans.discordant ? `manual and ML disagree — ${evans.source === 'manual' ? 'manual' : 'ML'} value used` : undefined,
    },
    { label: `Clinical triad: urinary symptoms at the first visit${baseLabel(urBase)} (urgency / frequency / incontinence)`, met: urB ? hasSymptoms(urB.payload) : null },
    {
      label: 'Callosal angle < 90° / DESH pattern',
      met: callosal.value !== null || deshRatio !== null ? ((callosal.value ?? 999) < 90 || (deshRatio ?? 0) > 1.5) : null,
      detail: [metricDetail(callosal, 0, '°'), deshRatio !== null ? `DESH ratio ${deshRatio.toFixed(2)}` : ''].filter(Boolean).join(' · '),
      warn: callosal.discordant ? `manual and ML disagree — ${callosal.source === 'manual' ? 'manual' : 'ML'} value used` : undefined,
    },
    { label: `Gait: TUG slower than 12 s or iNPH pattern at the first visit${baseLabel(gBase)}`, met: gB ? ((gB.payload.totalTimeS ?? 0) > 12 || gB.payload.turn1Steps >= 3 || (gB.payload.cadence !== null && gB.payload.cadence < 100)) : null },
    { label: `Tap test gait responder (TUG ≥10% / ≥5 s faster or ≥20% fewer steps)${gaitResp ? ` — baseline${baseLabel(gBase)}` : ''}`, met: gaitResp ? gaitResp.responder : null },
    { label: `Tap test cognitive responder (executive/psychomotor ≥10%)${cogResp ? ` — baseline${baseLabel(cBase)}` : ''}`, met: cogResp ? cogResp.responderExecutive10pct : null },
    { label: `brain4care not green (yellow or red band, P2/P1 above 1.3) at the first visit${baseLabel(icpBase)}`, met: icpLyingB ? (icpLyingB.payload.status === 'borderline' || icpLyingB.payload.status === 'reduced') : null },
    { label: `P2/P1 decreased after CSF removal${icpLyingB && icpLyingP ? ` — baseline${baseLabel(icpBase)}` : ''}`, met: icpLyingB && icpLyingP && icpLyingB.payload.p2p1 !== null && icpLyingP.payload.p2p1 !== null ? icpLyingP.payload.p2p1 < icpLyingB.payload.p2p1 - 0.05 : null },
  ]
  const met = criteria.filter((c) => c.met === true).length, assessed = criteria.filter((c) => c.met !== null).length

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ patient, gait, cognition: cog, imaging: img, urinary: ur, icp, exportedAt: new Date().toISOString() }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `nph-report-${patient.code}.json`; a.click()
  }

  return (
    <>
      <Card title={`Triage · ${patient.code}`}>
        <p className="muted small">Triage: brain4care compliance band (green / yellow / red) × the three symptom axes at the first visit. Review the combined findings at the first visit; a tap test is not required for this screening step.</p>
        <div className="grid3">
          <Stat label="brain4care band" value={bandInfo?.label ?? 'no reading yet'} tone={bandInfo?.tone} />
          <Stat label="Gait (TUG)" value={gaitSym === null ? null : gaitSym ? 'symptoms' : 'no symptoms'} tone={gaitSym === null ? undefined : gaitSym ? 'bad' : 'good'} />
          <Stat label="Urinary (questionnaire)" value={urSym === null ? null : urSym ? 'symptoms' : 'no symptoms'} tone={urSym === null ? undefined : urSym ? 'bad' : 'good'} />
          <Stat label="Cognition" value={cogSym === null ? null : cogSym ? 'impaired' : 'intact'} tone={cogSym === null ? undefined : cogSym ? 'bad' : 'good'} />
        </div>
        <Alert tone={icpBand === 'reduced' || (icpBand === 'borderline' && anySym) ? 'bad' : icpBand === 'borderline' ? 'warn' : icpBand === 'preserved' ? 'good' : 'info'}>
          <b>{triage.text}</b> — {triage.detail}
        </Alert>
        <p className="muted small">Rule: red band → refer for imaging · yellow band with symptoms → refer for imaging · yellow band without symptoms → monitor · green band → follow up. The tap test is optional; if the doctor orders it, its result refines the shunt decision.</p>
      </Card>

      <Card title={`Journey timeline · ${patient.code}`}>
        <p className="muted small">When each step of the pathway happened and how many days it took. Dates come from the first record saved in the app for each step; the final consultation is the only manual timestamp.</p>
        <table><thead><tr><th>Milestone</th><th>Date</th><th>Days after screening</th><th></th></tr></thead><tbody>
          {jg.rows.map((r) => (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td>{r.at != null ? new Date(r.at).toLocaleDateString() : <span className="muted small">—</span>}</td>
              <td>{r.at != null ? (r.key === 'screening' ? '0' : `+${daysFromStart(r.at, jg.start)}`) : '–'}</td>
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
      </Card>

      <Card title={`Composite report · ${patient.code}`}>
        <p className="muted small">{patient.sex} {patient.birthYear ? `born ${patient.birthYear}` : ''} · generated {new Date().toLocaleString()}</p>
        <div className="grid3">
          <Stat label="Supporting findings" value={`${met}/${assessed}`} tone={assessed === 0 ? undefined : met / assessed >= 0.6 ? 'bad' : met / assessed >= 0.3 ? 'warn' : 'good'} />
          <Stat label="Imaging likelihood" value={imgProb === null ? null : `${(imgProb * 100).toFixed(0)}%`} tone={imgProb === null ? undefined : imgProb >= 0.7 ? 'bad' : imgProb >= 0.4 ? 'warn' : 'good'} />
          <Stat label={`Baseline TUG${baseLabel(gBase)}`} value={fmt(gB?.payload.totalTimeS, 1)} unit="s" />
        </div>
        <table style={{ marginTop: 8 }}><tbody>
          {criteria.map((c) => <tr key={c.label}>
            <td>
              {c.label}
              {c.detail && <><br /><span className="muted small">{c.detail}</span></>}
              {c.warn && <><br /><Badge tone="warn">{c.warn}</Badge></>}
            </td>
            <td style={{ width: 90 }}>{c.met === null ? <Badge>not assessed</Badge> : c.met ? <Badge tone="bad">present</Badge> : <Badge tone="good">absent</Badge>}</td>
          </tr>)}
        </tbody></table>
        <Alert tone="info">Decision support only. Shunt candidacy follows the international/Japanese iNPH guidelines: clinical triad, Evans &gt; 0.3 with DESH or callosal angle, positive tap test (or lumbar drainage / infusion test) and exclusion of mimics.</Alert>
        <div className="row no-print"><button onClick={() => window.print()}>Print / PDF</button><button className="secondary" onClick={exportJson}>Export JSON</button></div>
      </Card>

      <Card title="Gait (TUG)">
        <table><thead><tr><th>Phase</th><th>TUG</th><th>Steps</th><th>Cadence</th><th>Turn steps</th><th>Speed</th></tr></thead><tbody>
          {PH.map((ph) => latest(gait, ph)).filter(Boolean).map((r) => <tr key={r!.id}><td>{phaseLabel(r!.phase)}<br /><span className="muted small">{dateStr(r!.createdAt)}</span></td><td>{fmt(r!.payload.totalTimeS, 1)} s</td><td>{r!.payload.stepsTotal}</td><td>{fmt(r!.payload.cadence, 0)}</td><td>{r!.payload.turn1Steps}</td><td>{fmt(r!.payload.gaitSpeedMs, 2)}</td></tr>)}
        </tbody></table>
        {gaitResp && <Alert tone={gaitResp.responder ? 'good' : 'warn'}>Tap test: TUG {pct(gaitResp.metrics.totalTimeS?.changePct)}, steps {pct(gaitResp.metrics.stepsTotal?.changePct)}, cadence {pct(gaitResp.metrics.cadence?.changePct)} → <b>{gaitResp.responder ? 'responder' : 'non responder'}</b></Alert>}
        {!gait.length && <p className="muted small">No gait data.</p>}
      </Card>

      <Card title="Urinary symptoms">
        <table><thead><tr><th>Phase</th><th>Urgency</th><th>Voids / day</th><th>Nocturia</th><th>Incontinence</th><th>iNPHGS urinary</th></tr></thead><tbody>
          {PH.map((ph) => latest(ur, ph)).filter(Boolean).map((r) => <tr key={r!.id}><td>{phaseLabel(r!.phase)}<br /><span className="muted small">{dateStr(r!.createdAt)}</span></td><td>{r!.payload.urgencyGrade ?? '–'}</td><td>{r!.payload.daytimeVoidingPerDay ?? '–'}</td><td>{r!.payload.nocturiaPerNight ?? '–'}</td><td>{r!.payload.incontinenceType ?? 'none'}{r!.payload.incontinenceFrequency !== null ? ` (${INCONT_FREQ_LABEL[r!.payload.incontinenceFrequency]})` : ''}</td><td>{r!.payload.inphgsUrinarySuggested}/4</td></tr>)}
        </tbody></table>
        {urImproved !== null && <Alert tone={urImproved ? 'good' : 'warn'}>Tap test: urinary {urImproved ? 'improved' : 'no improvement'} (supporting sign only; urinary response usually lags gait)</Alert>}
        {!ur.length && <p className="muted small">No urinary data.</p>}
      </Card>

      <Card title="Cognition">
        <table><thead><tr><th>Phase</th><th>Stroop inc. RT</th><th>TMT-B</th><th>1-back d′</th><th>Fluency</th><th>MMSE / MoCA</th><th>iNPHGS</th></tr></thead><tbody>
          {PH.map((ph) => latest(cog, ph)).filter(Boolean).map((r) => { const s = r!.payload.scored; return <tr key={r!.id}><td>{phaseLabel(r!.phase)}</td><td>{fmt(s.stroop?.medianRtIncongruentMs as number, 0)}</td><td>{fmt(s.tmt?.tmtBS as number, 0)}</td><td>{fmt(s.oneBack?.dPrime as number, 2)}</td><td>{s.fluency?.phonemicWords ?? '–'}/{s.fluency?.semanticWords ?? '–'}</td><td>{s.scales?.mmse ?? '–'} / {s.scales?.moca ?? '–'}</td><td>{s.scales?.inphgsTotal ?? '–'}</td></tr> })}
        </tbody></table>
        {cogResp && <Alert tone={cogResp.responderExecutive10pct ? 'good' : 'warn'}>Tap test: executive/psychomotor improvement {pct(cogResp.executivePsychomotorImprovementPct)}, mean {pct(cogResp.meanImprovementPct)}</Alert>}
        {!cog.length && <p className="muted small">No cognition data.</p>}
      </Card>

      <Card title="Imaging">
        {img.map((r) => <p key={r.id} className="small"><b>{phaseLabel(r.phase)}</b> {dateStr(r.createdAt)} · {r.payload.fileName} · Evans {fmt(r.payload.manual.evansIndex ?? (r.payload.server?.features.evans_index as number | undefined), 3)} · callosal angle {fmt(r.payload.manual.callosalAngleDeg ?? (r.payload.server?.features.callosal_angle_deg as number | undefined), 0)}° · temporal horn {fmt(r.payload.manual.temporalHornMm, 1)} mm · DESH ratio {fmt(r.payload.server?.features.desh_ratio as number | undefined, 2)} · likelihood {r.payload.server ? (r.payload.server.assessment.probability * 100).toFixed(0) : r.payload.rule ? (r.payload.rule.probability * 100).toFixed(0) : '–'}% ({r.payload.server?.assessment.model ?? 'rule-based, manual'})</p>)}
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
