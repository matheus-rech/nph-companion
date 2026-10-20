import { useEffect, useState } from 'react'
import { Alert, Badge, Card, Stat } from '../components/ui'
import { getSetting, listPatients, listRecords } from '../lib/db'
import { journey } from '../lib/journey'
import { isSimulated } from '../lib/seed'
import { clinicStats, firstsFromRecords, fmtDays, type ClinicStats } from '../lib/stats'
import type { AssessmentRecord } from '../lib/types'

export default function StatsPage() {
  const [stats, setStats] = useState<ClinicStats | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const patients = await listPatients()
      const list = []
      for (const p of patients) {
        const records = await listRecords<AssessmentRecord>(p.code)
        const finalAt = await getSetting<number | null>(`final-consult:${p.code}`, null)
        list.push({ code: p.code, simulated: isSimulated(p), journey: journey(firstsFromRecords(records), finalAt) })
      }
      if (alive) setStats(clinicStats(list))
    })()
    return () => { alive = false }
  }, [])

  if (!stats) return <Card title="Journey statistics"><p className="muted small">Loading…</p></Card>

  const bar = (n: number) => (
    <div style={{ background: 'rgba(148,163,184,.25)', height: 6, borderRadius: 3, overflow: 'hidden', minWidth: 120 }}>
      <div style={{ width: `${stats.nPatients ? (n / stats.nPatients) * 100 : 0}%`, height: '100%', background: 'var(--good)', borderRadius: 3 }} />
    </div>
  )

  return (
    <>
      <Card title="Journey statistics">
        <p className="muted small">Aggregated across every patient stored on this device: how many reached each step of the pathway and how many days each step took from screening. The journey clock starts at the first brain4care reading and closes at the final consultation — the only manual timestamp.</p>
        <div className="grid3">
          <Stat label="Patients" value={stats.nPatients} />
          <Stat label="Journeys started" value={stats.started} />
          <Stat label="Completed journeys" value={stats.completed} />
          <Stat label="Median journey" value={fmtDays(stats.totals.median)} unit={stats.totals.median != null ? 'days' : undefined} tone={stats.totals.median != null ? 'good' : undefined} />
        </div>
        {stats.nPatients === 0 && <Alert>No patients yet — add a patient to start.</Alert>}
      </Card>

      <Card title="Pathway funnel · days after screening">
        <table>
          <thead><tr><th>Milestone</th><th>Reached</th><th></th><th>Median</th><th>Mean</th><th>Range</th></tr></thead>
          <tbody>
            {stats.milestones.map((m) => (
              <tr key={m.key}>
                <td>{m.label}</td>
                <td>{m.reached}/{stats.nPatients}</td>
                <td>{bar(m.reached)}</td>
                <td>{m.reached ? fmtDays(m.medianDays) : '–'}</td>
                <td>{m.reached ? fmtDays(m.meanDays) : '–'}</td>
                <td>{m.reached ? `${fmtDays(m.minDays)}–${fmtDays(m.maxDays)}` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Median / mean / range are the days between screening and the first record of each step, over the patients that reached it.</p>
      </Card>

      <Card title="Completed journeys · screening → final consultation">
        {stats.totals.values.length ? (
          <>
            <table>
              <thead><tr><th>Patient</th><th>Days</th></tr></thead>
              <tbody>
                {stats.totals.values.map((v) => (
                  <tr key={v.code}><td>{v.code}{v.simulated ? <Badge tone="warn"> SIMULATED</Badge> : null}</td><td>{v.days}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">median {fmtDays(stats.totals.median)} days · mean {fmtDays(stats.totals.mean)} · min {fmtDays(stats.totals.min)} · max {fmtDays(stats.totals.max)}</p>
          </>
        ) : (
          <p className="muted small">No completed journeys yet — set the final consultation date in the Report tab to close a journey.</p>
        )}
      </Card>
    </>
  )
}
