import { useEffect, useState } from 'react'
import { apiHealth, getApiBase, getApiCredentials, setApiBase, setApiCredentials } from '../lib/api'
import { isNative, platformName } from '../lib/platform'
import { NativeMotion } from '../lib/motion'
import { Alert, Badge, Card } from '../components/ui'
import { useApp } from '../lib/context'
import { deletePatient, exportAll, importAll, savePatient, seedImport } from '../lib/db'
import { isSimulated } from '../lib/seed'
import { PHASES, type Phase } from '../lib/types'

export default function PatientsPage() {
  const { patients, patient, selectPatient, refreshPatients, phase, setPhase, apiOnline, apiInfo, checkApi } = useApp()
  const [code, setCode] = useState('')
  const [sex, setSex] = useState('')
  const [birthYear, setBirthYear] = useState('')
  const [notes, setNotes] = useState('')
  const [api, setApi] = useState('')
  const [apiUser, setApiUser] = useState('reviewer')
  const [apiPwd, setApiPwd] = useState('')
  const [apiMsg, setApiMsg] = useState('')
  const [nativeMotion, setNativeMotion] = useState('')
  const [msg, setMsg] = useState('')
  const [simMsg, setSimMsg] = useState('')

  useEffect(() => { setApi(getApiBase()); setApiUser(getApiCredentials().user) }, [apiOnline])
  useEffect(() => {
    if (!isNative()) return
    // Diagnostic for the native shell (also asserted by the iOS simulator smoke test).
    NativeMotion.isAvailable()
      .then((a) => setNativeMotion(`NativeMotion plugin: registered · device motion ${a.deviceMotion ? 'yes' : 'no (simulator?)'} · background recorder ${a.backgroundRecorder ? 'yes' : 'no'}`))
      .catch((e: Error) => setNativeMotion(`NativeMotion plugin: not registered (${e.message}) — gait recording falls back to browser sensors`))
  }, [])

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
    } catch (e) {
      setSimMsg(`Could not load simulated patients: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const add = async () => {
    const c = code.trim()
    if (!c) return
    await savePatient({ code: c, sex, birthYear: birthYear ? parseInt(birthYear, 10) : undefined, notes, createdAt: Date.now() })
    await selectPatient(c)
    setCode(''); setSex(''); setBirthYear(''); setNotes('')
  }

  const saveApi = async () => {
    await setApiBase(api.trim())
    await setApiCredentials(apiUser, apiPwd)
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
      <Card title="Patient">
        <label>Patient</label>
        <select value={patient?.code ?? ''} onChange={(e) => void selectPatient(e.target.value || null)}>
          <option value="">– select –</option>
          {patients.map((p) => <option key={p.code} value={p.code}>{p.code}{p.birthYear ? ` (${p.birthYear})` : ''}{isSimulated(p) ? ' · SIMULATED' : ''}</option>)}
        </select>
        {patient && <div className="row" style={{ marginTop: 10 }}>
          {isSimulated(patient) && <Badge tone="warn">SIMULATED</Badge>}
          <span className="muted small">{patient.sex || ''} {patient.birthYear ? `born ${patient.birthYear}` : ''} {patient.notes}</span>
          <button className="danger" onClick={() => { if (confirm(`Delete ${patient.code} and all records?`)) void deletePatient(patient.code).then(() => selectPatient(null)) }}>Delete</button>
        </div>}
        {!patient && <Alert tone="info">Select a patient (or add one below), then pick what this visit is about.</Alert>}
        <p className="muted small">Use a pseudonymous code. Nothing leaves the phone unless you configure an API server below.</p>
      </Card>

      {patient && (
        <Card title="This visit is about">
          <label>Visit moment</label>
          <select value={phase} onChange={(e) => setPhase(e.target.value as Phase)}>
            {PHASES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
          <p className="muted small">Every assessment you save now (gait, urinary, cognition, brain4care, imaging) is tagged with this moment. The tap test is <b>not mandatory</b> for a diagnosis — use the pre / post tap test moments only when one is done or ordered by the doctor.</p>
        </Card>
      )}

      <Card title="New patient">
        <label>Code *</label>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. NPH-014" />
        <div className="grid2">
          <div><label>Sex</label><select value={sex} onChange={(e) => setSex(e.target.value)}><option value="">–</option><option value="F">F</option><option value="M">M</option></select></div>
          <div><label>Birth year</label><input inputMode="numeric" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} /></div>
        </div>
        <label>Notes</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="suspected iNPH, Evans 0.34, ..." />
        <div style={{ marginTop: 10 }}><button onClick={() => void add()} disabled={!code.trim()}>Add and select</button></div>
      </Card>

      <Card title="Simulated patients">
        <p className="muted small">Four simulated patients (SIM-01 to SIM-04) with deliberate brain4care bands and symptom profiles, for testing the triage flow. They are tagged SIMULATED in the patient list and safe to delete.</p>
        <div style={{ marginTop: 10 }}><button className="secondary" onClick={() => void loadSim()}>Load simulated patients</button></div>
        {simMsg && <p className="muted small">{simMsg}</p>}
      </Card>

      <Card title="Analysis server (optional)">
        <p className="muted small">The gait, cognition and brain4care analytics run on the phone. Imaging machine learning (DICOM segmentation, Evans index, callosal angle, DESH, NPH likelihood) needs the Python API from <code>nph-app/backend</code>. Leave empty when the app is served by the same host as the API.</p>
        <input value={api} onChange={(e) => setApi(e.target.value)} placeholder="https://your-server.example.org" />
        <label>Server password (review / demo servers only)</label>
        <div className="row">
          <input value={apiUser} onChange={(e) => setApiUser(e.target.value)} placeholder="reviewer" style={{ flex: '0 0 110px' }} autoCapitalize="none" />
          <input type="password" value={apiPwd} onChange={(e) => setApiPwd(e.target.value)} placeholder={getApiCredentials().hasPassword ? '•••••••• (saved)' : 'leave empty if the server has none'} style={{ flex: 1 }} />
        </div>
        {isNative() && <p className="muted small">Running as the native {platformName()} app: web assets are bundled, so the analysis server URL above is required for imaging ML and PDF import.{nativeMotion ? <><br />{nativeMotion}</> : null}</p>}
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={() => void saveApi()}>Save and test</button>
          <span className="small" style={{ color: apiOnline ? 'var(--good)' : 'var(--muted)' }}>{apiMsg || (apiOnline ? 'online' : 'offline')}</span>
        </div>
        {apiInfo && <p className="muted small">U-Net weights: {String(apiInfo.unet_weights)} · learned classifier: {String(apiInfo.classifier_weights)}</p>}
      </Card>

      <Card title="Backup">
        <div className="row">
          <button className="secondary" onClick={() => void doExport()}>Export all data (JSON)</button>
          <label className="btn secondary" style={{ margin: 0 }}>Import JSON<input type="file" accept="application/json" style={{ display: 'none' }} onChange={(e) => void doImport(e.target.files?.[0])} /></label>
        </div>
        {msg && <p className="muted small">{msg}</p>}
      </Card>

      <Card title="About">
        <p className="muted small">NPH Companion tracks the triad of normal pressure hydrocephalus over the tap test and shunt pathway: gait (instrumented Timed Up and Go with the phone in the front trouser pocket), cognition (executive and psychomotor battery sensitive to CSF drainage), imaging (Evans index, callosal angle, DESH signs, machine learning likelihood) and intracranial compliance (brain4care P2/P1 and time to peak). It is a research and decision support tool, not a medical device.</p>
      </Card>
    </>
  )
}
