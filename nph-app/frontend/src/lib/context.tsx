import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { apiHealth, loadApiBase } from './api'
import { getSetting, listPatients, setSetting } from './db'
import { normalizePhase, type Patient, type Phase } from './types'

interface AppState {
  patients: Patient[]
  patient: Patient | null
  selectPatient: (code: string | null) => Promise<void>
  refreshPatients: () => Promise<void>
  phase: Phase
  setPhase: (p: Phase) => void
  apiOnline: boolean
  apiInfo: Record<string, unknown> | null
  checkApi: () => Promise<void>
}

const Ctx = createContext<AppState | null>(null)

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [patients, setPatients] = useState<Patient[]>([])
  const [patient, setPatient] = useState<Patient | null>(null)
  const [phase, setPhaseState] = useState<Phase>('screening')
  const [apiOnline, setApiOnline] = useState(false)
  const [apiInfo, setApiInfo] = useState<Record<string, unknown> | null>(null)

  const refreshPatients = useCallback(async () => {
    const list = await listPatients()
    setPatients(list)
    const code = await getSetting<string | null>('currentPatient', null)
    setPatient(list.find((p) => p.code === code) ?? null)
  }, [])

  const selectPatient = useCallback(async (code: string | null) => {
    await setSetting('currentPatient', code)
    await refreshPatients()
  }, [refreshPatients])

  const checkApi = useCallback(async () => {
    await loadApiBase()
    const h = await apiHealth()
    setApiOnline(h.ok)
    setApiInfo(h.info ?? null)
  }, [])

  useEffect(() => {
    void refreshPatients()
    void getSetting<Phase>('phase', 'screening').then((v) => setPhaseState(normalizePhase(v)))
    void checkApi()
  }, [refreshPatients, checkApi])

  const setPhase = (p: Phase) => { setPhaseState(p); void setSetting('phase', p) }

  return <Ctx.Provider value={{ patients, patient, selectPatient, refreshPatients, phase, setPhase, apiOnline, apiInfo, checkApi }}>{children}</Ctx.Provider>
}

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('AppProvider missing')
  return v
}
