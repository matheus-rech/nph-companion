import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { AssessmentRecord, Patient, RecordKind } from './types'
import { planSeed, type SeedData, type SeedPlan } from './seed'

export interface StoredFile {
  id: string
  name: string
  size: number
  type: string
  blob: Blob
  createdAt: number
}

interface NphDB extends DBSchema {
  patients: { key: string; value: Patient }
  records: {
    key: number
    value: AssessmentRecord
    indexes: { byPatient: string; byPatientKind: [string, string] }
  }
  settings: { key: string; value: { key: string; value: unknown } }
  files: { key: string; value: StoredFile }
}

let dbPromise: Promise<IDBPDatabase<NphDB>> | null = null

export function db(): Promise<IDBPDatabase<NphDB>> {
  if (!dbPromise) {
    dbPromise = openDB<NphDB>('nph-companion', 2, {
      upgrade(d, old) {
        if (old < 1) {
          d.createObjectStore('patients', { keyPath: 'code' })
          const r = d.createObjectStore('records', { keyPath: 'id', autoIncrement: true })
          r.createIndex('byPatient', 'patientCode')
          r.createIndex('byPatientKind', ['patientCode', 'kind'])
          d.createObjectStore('settings', { keyPath: 'key' })
        }
        if (old < 2) d.createObjectStore('files', { keyPath: 'id' })
      },
    })
  }
  return dbPromise
}

export async function listPatients(): Promise<Patient[]> {
  const all = await (await db()).getAll('patients')
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export async function savePatient(p: Patient): Promise<void> {
  await (await db()).put('patients', p)
}

export async function createPatient(p: Patient): Promise<void> {
  await (await db()).add('patients', p)
}

export async function deletePatient(code: string): Promise<void> {
  const d = await db()
  const tx = d.transaction(['patients', 'records'], 'readwrite')
  await tx.objectStore('patients').delete(code)
  const idx = tx.objectStore('records').index('byPatient')
  for (const key of await idx.getAllKeys(code)) await tx.objectStore('records').delete(key)
  await tx.done
}

export async function addRecord<T>(rec: Omit<AssessmentRecord<T>, 'id'>): Promise<number> {
  return (await db()).add('records', rec as AssessmentRecord) as Promise<number>
}

export async function listRecords<T = unknown>(patientCode: string, kind?: RecordKind): Promise<AssessmentRecord<T>[]> {
  const d = await db()
  const rows = kind
    ? await d.getAllFromIndex('records', 'byPatientKind', [patientCode, kind])
    : await d.getAllFromIndex('records', 'byPatient', patientCode)
  return (rows as AssessmentRecord<T>[]).sort((a, b) => b.createdAt - a.createdAt)
}

export async function deleteRecord(id: number): Promise<void> {
  await (await db()).delete('records', id)
}

// Patch an existing record (e.g. filling in the day 1 / day 3 TUG retests of a tap test)
export async function updateRecord<T>(id: number, patch: Partial<AssessmentRecord<T>>): Promise<void> {
  const d = await db()
  const rec = await d.get('records', id)
  if (!rec) return
  await d.put('records', { ...rec, ...patch } as AssessmentRecord)
}

export async function putFile(f: Omit<StoredFile, 'id'> & { id?: string }): Promise<StoredFile> {
  const rec: StoredFile = { ...f, id: f.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }
  await (await db()).put('files', rec)
  return rec
}

export async function getFile(id: string): Promise<StoredFile | undefined> {
  return (await db()).get('files', id)
}

export async function deleteFile(id: string): Promise<void> {
  await (await db()).delete('files', id)
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await (await db()).get('settings', key)
  return (row?.value as T) ?? fallback
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await (await db()).put('settings', { key, value })
}

// Idempotent import of the simulated-patients seed: skips what already exists
// (patients by code, records by patient+kind+phase+createdAt) instead of duplicating.
export async function seedImport(seed: SeedData): Promise<SeedPlan> {
  const d = await db()
  const tx = d.transaction(['patients', 'records'], 'readwrite')
  const [patients, records] = await Promise.all([
    tx.objectStore('patients').getAll(),
    tx.objectStore('records').getAll(),
  ])
  const plan = planSeed({ patients, records }, seed)
  for (const pt of plan.addPatients) await tx.objectStore('patients').put(pt)
  for (const rec of plan.addRecords) await tx.objectStore('records').add(rec as AssessmentRecord)
  await tx.done
  return plan
}

export async function exportAll(): Promise<string> {
  const d = await db()
  return JSON.stringify({ patients: await d.getAll('patients'), records: await d.getAll('records'), exportedAt: new Date().toISOString() }, null, 2)
}

export async function importAll(json: string): Promise<{ patients: number; records: number }> {
  const data = JSON.parse(json) as { patients?: Patient[]; records?: AssessmentRecord[] }
  const d = await db()
  const tx = d.transaction(['patients', 'records'], 'readwrite')
  let p = 0, r = 0
  for (const pt of data.patients ?? []) { await tx.objectStore('patients').put(pt); p++ }
  for (const rec of data.records ?? []) { const { id: _id, ...rest } = rec; await tx.objectStore('records').add(rest as AssessmentRecord); r++ }
  await tx.done
  return { patients: p, records: r }
}
