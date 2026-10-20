import { useState } from 'react'
import { AppProvider, useApp } from './lib/context'
import { phaseLabel } from './lib/types'
import PatientsPage from './pages/Patients'
import GaitPage from './pages/Gait'
import ImagingPage from './pages/Imaging'
import UrinaryPage from './pages/Urinary'
import CognitionPage from './pages/Cognition'
import TapTestPage from './pages/TapTest'
import DecisionPage from './pages/Decision'
import Brain4carePage from './pages/Brain4care'
import ReportPage from './pages/Report'
import StatsPage from './pages/Stats'

type Tab = 'patients' | 'gait' | 'imaging' | 'urinary' | 'cognition' | 'taptest' | 'decision' | 'b4c' | 'report' | 'stats'

// Journey order: brain4care right after Patients (the first thing done at screening),
// Decision only after brain4care (the verdict needs the compliance reading).
const TABS: { id: Tab; label: string; ico: string }[] = [
  { id: 'patients', label: 'Patients', ico: '👤' },
  { id: 'b4c', label: 'brain4care', ico: '📈' },
  { id: 'gait', label: 'Gait TUG', ico: '🚶' },
  { id: 'imaging', label: 'Imaging', ico: '🧠' },
  { id: 'urinary', label: 'Urinary', ico: '🚻' },
  { id: 'cognition', label: 'Cognition', ico: '🧩' },
  { id: 'taptest', label: 'Tap Test', ico: '⚗️' },
  { id: 'decision', label: 'Decision', ico: '⚖️' },
  { id: 'report', label: 'Report', ico: '📋' },
  { id: 'stats', label: 'Stats', ico: '📊' },
]

function Shell() {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem('tab') as Tab) || 'patients')
  const { patient, phase, apiOnline } = useApp()
  const go = (t: Tab) => { setTab(t); localStorage.setItem('tab', t) }
  return (
    <>
      <header className="top">
        <h1>NPH Companion</h1>
        <div className="patient">
          {patient ? <><b>{patient.code}</b> · visit: {phaseLabel(phase)}</> : 'no patient selected'} · <span style={{ color: apiOnline ? 'var(--good)' : 'var(--muted)' }}>{apiOnline ? 'API online' : 'offline mode'}</span>
        </div>
      </header>
      {tab === 'patients' && <PatientsPage />}
      {tab === 'gait' && <GaitPage />}
      {tab === 'imaging' && <ImagingPage />}
      {tab === 'urinary' && <UrinaryPage />}
      {tab === 'cognition' && <CognitionPage />}
      {tab === 'taptest' && <TapTestPage />}
      {tab === 'decision' && <DecisionPage />}
      {tab === 'b4c' && <Brain4carePage />}
      {tab === 'report' && <ReportPage />}
      {tab === 'stats' && <StatsPage />}
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => go(t.id)}>
            <span className="ico">{t.ico}</span>{t.label}
          </button>
        ))}
      </nav>
    </>
  )
}

export default function App() {
  return <AppProvider><Shell /></AppProvider>
}
