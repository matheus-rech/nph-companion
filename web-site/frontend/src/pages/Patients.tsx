import { useEffect, useState } from 'react'
import { apiHealth, getApiBase, setApiBase } from '../lib/api'
import { Alert, Badge, Card } from '../components/ui'
import { useApp } from '../lib/context'
import { createPatient, deletePatient, exportAll, importAll, listRecords, seedImport } from '../lib/db'
import { isSimulated } from '../lib/seed'
import { PHASES, phaseLabel, type Phase } from '../lib/types'

import { getVisitSummary, validatePatientEntry, VISIT_AREAS } from '../lib/workspace'

type Destination = typeof VISIT_AREAS[number]['tab'] | 'report'

export default function PatientsPage({ onNavigate }: { onNavigate: (page: Destination) => void }) {
  const { patients, patient, selectPatient, refreshPatients, phase, setPhase, apiOnline, apiInfo, checkApi } = useApp()
  const [code, setCode] = useState('')
  const [sex, setSex] = useState('')
  const [birthYear, setBirthYear] = useState('')
  const [notes, setNotes] = useState('')
  const [api, setApi] = useState('')
  const [apiMsg, setApiMsg] = useState('')
  const [msg, setMsg] = useState('')
  const [simMsg, setSimMsg] = useState('')
  const [entryError, setEntryError] = useState('')
  const [entryBusy, setEntryBusy] = useState(false)
  const [summary, setSummary] = useState<{ code: string; phase: Phase; data: ReturnType<typeof getVisitSummary> } | null>(null)
  const [recordError, setRecordError] = useState('')
  const activeCode = patient?.code

  useEffect(() => {
    setRecordError('')
    if (!activeCode) return
    let active = true
    void listRecords(activeCode).then(rows => {
      if (active) setSummary({ code: activeCode, phase, data: getVisitSummary(rows, phase) })
    }).catch(() => {
      if (active) setRecordError('Could not load saved assessments. Reopen the case to try again.')
    })
    return () => { active = false }
  }, [activeCode, phase])
  const activeSummary = summary?.code === activeCode && summary?.phase === phase ? summary.data : null

  useEffect(() => { setApi(getApiBase()) }, [apiOnline])

  const loadSim = async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}simulated-patients.json`, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const plan = await seedImport(await res.json())
      const skipped = plan.skippedPatients + plan.skippedRecords
      const parts: string[] = []
      if (plan.addPatients.length || plan.addRecords.length) {
        parts.push(`Loaded ${plan.addPatients.length} patients and ${plan.addRecords.length} records.`)
      } else {
        parts.push('Already present.')
      }
      if (skipped) parts.push(`${skipped} items already present, skipped.`)
      setSimMsg(parts.join(' '))
      await refreshPatients()
      if (!patient) await selectPatient('SIM-01')
    } catch (e) {
      setSimMsg(`Could not load simulated patients: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const add = async () => {
    const problem = validatePatientEntry(code, birthYear, patients.map(p => p.code))
    if (problem) { setEntryError(problem); return }
    const c = code.trim().toUpperCase()
    setEntryError('')
    setEntryBusy(true)
    try {
      await createPatient({ code: c, sex, birthYear: birthYear.trim() ? Number(birthYear) : undefined, notes: notes.trim(), createdAt: Date.now() })
      await selectPatient(c)
      setCode(''); setSex(''); setBirthYear(''); setNotes('')
    } catch {
      setEntryError('Could not save this case. Check whether the code already exists.')
    } finally { setEntryBusy(false) }
  }

  const saveApi = async () => {
    await setApiBase(api.trim())
    const h = await apiHealth()
    setApiMsg(h.ok ? `Connected (v${(h.info as { version?: string })?.version ?? '?'})` : `Not reachable: ${h.error}`)
    await checkApi()
  }

  const doExport = async () => {
    const json = await exportAll()
    const blob = new Blob([json], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `nph-companion-export-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
  }

  const doImport = async (f: File | undefined) => {
    if (!f) return
    const r = await importAll(await f.text())
    setMsg(`Imported ${r.patients} patients and ${r.records} records`)
    await refreshPatients()
  }

  return (
    <>
      <Card title="Case workspace">
        <label htmlFor="current-case">Case</label>
        <select id="current-case" value={patient?.code ?? ''} onChange={(e) => void selectPatient(e.target.value || null)}>
          <option value="">– select –</option>
          {patients.map((p) => <option key={p.code} value={p.code}>{p.code}{p.birthYear ? ` (${p.birthYear})` : ''}{isSimulated(p) ? ' · SIMULATED' : ''}</option>)}
        </select>
        {patient && <div className="row" style={{ marginTop: 10 }}>
          {isSimulated(patient) && <Badge tone="warn">SIMULATED</Badge>}
          <span className="muted small">{patient.sex || ''} {patient.birthYear ? `born ${patient.birthYear}` : ''} {patient.notes}</span>
          <button className="danger" onClick={() => { if (confirm(`Delete ${patient.code} and all records?`)) void deletePatient(patient.code).then(() => selectPatient(null)) }}>Delete</button>
        </div>}
        {!patient && <Alert tone="info">Select a case or create one below to start a visit.</Alert>}
        <p className="muted small">Records are saved in this browser. Use a case code rather than a name.</p>
      </Card>

      {patient && (
        <Card title="This visit is about">
          <label>Visit moment</label>
          <select value={phase} onChange={(e) => setPhase(e.target.value as Phase)}>
            {PHASES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
          <p className="muted small">New entries are saved under this visit phase. Tap test records are optional.</p>
          <div className="workspace-heading"><h3>{phaseLabel(phase)} assessments</h3><button className="secondary" onClick={() => onNavigate('report')}>Open report</button></div>
          {recordError && <Alert tone="warn">{recordError}</Alert>}
          <div className="workspace-grid">
            {VISIT_AREAS.map(({ kind, tab, label }) => {
              const row = activeSummary?.[kind]
              return <button key={kind} className="workspace-tile secondary" onClick={() => onNavigate(tab)}>
                <span>{label}</span>
                <small>{row?.count ? `${row.count} saved · ${new Date(row.latestAt!).toLocaleDateString()}` : activeSummary ? 'No entries for this phase' : 'Open assessment'}</small>
              </button>
            })}
          </div>
        </Card>
      )}

      <Card title="New case">
        <form onSubmit={(e) => { e.preventDefault(); void add() }}>
        <label htmlFor="case-code">Code *</label>
        <input id="case-code" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. NPH-014" />
        <div className="grid2">
          <div><label>Sex</label><select value={sex} onChange={(e) => setSex(e.target.value)}><option value="">–</option><option value="F">F</option><option value="M">M</option></select></div>
          <div><label>Birth year</label><input inputMode="numeric" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} /></div>
        </div>
        <label>Notes</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="suspected iNPH, Evans 0.34, ..." />
        <div style={{ marginTop: 10 }}><button type="submit" disabled={!code.trim() || entryBusy}>{entryBusy ? 'Saving…' : 'Create case'}</button></div>
        {entryError && <p role="alert" className="small">{entryError}</p>}
        </form>
      </Card>

      <Card title="Sample cases">
        <p className="muted small">Explore four sample cases with saved assessments and reports.</p>
        <div style={{ marginTop: 10 }}><button className="secondary" onClick={() => void loadSim()}>Load sample cases</button></div>
        {simMsg && <p className="muted small">{simMsg}</p>}
      </Card>

      <Card title="Workspace settings">
        <details>
        <summary>Analysis server</summary>
        <p className="muted small">Gait, cognition, brain4care and manual imaging run in this browser. Connect an analysis server to enable automated imaging and model tools. Only connect a server you trust with the files you choose to send.</p>
        <input value={api} onChange={(e) => setApi(e.target.value)} placeholder="https://your-server.example.org" />
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={() => void saveApi()}>Save and test</button>
          <span className="small" style={{ color: apiOnline ? 'var(--good)' : 'var(--muted)' }}>{apiMsg || (apiOnline ? 'Connected' : 'Not connected')}</span>
        </div>
        {apiInfo && <p className="muted small">U-Net weights: {String(apiInfo.unet_weights)} · learned classifier: {String(apiInfo.classifier_weights)}</p>}
        </details>
      </Card>

      <Card title="Backup">
        <div className="row">
          <button className="secondary" onClick={() => void doExport()}>Export all data (JSON)</button>
          <label className="btn secondary" style={{ margin: 0 }}>Import JSON<input type="file" accept="application/json" style={{ display: 'none' }} onChange={(e) => void doImport(e.target.files?.[0])} /></label>
        </div>
        {msg && <p className="muted small">{msg}</p>}
      </Card>

    </>
  )
}
