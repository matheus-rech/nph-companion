// Client side of the Jev (TypeSafe) decision flow.
//
// The API itself is only ever reached by the analysis server — TypeSafe does
// not allow cross-origin browser calls, and the key must not live in the
// browser either. This module only gathers the local patient state (IndexedDB)
// and carries the shared answer types.

import { listRecords } from './db'
import type { Patient } from './types'

export interface ChoiceAnswer { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number }
export interface NoulAnswer { type: 'noul'; noul: number }
export interface ScoreAnswer { type: 'score'; score: number; legend: Record<string, string>; probabilities: Record<string, number>; confidence: number }

export interface JevAnswers {
  overall?: ChoiceAnswer
  tap_test?: ChoiceAnswer
  urgent_review?: NoulAnswer
  impairment?: ScoreAnswer
}

export interface JevStatus {
  configured: boolean
  enabled: boolean
  key_source: 'app' | 'env' | 'none'
  key_tail: string
  model: string
  disclaimer: string
}

export interface JevRecord { kind: string; phase: string; at: string; data: Record<string, unknown> }

const MAX_PER_SLOT = 3

export async function collectRecords(patient: Patient): Promise<JevRecord[]> {
  // newest first, capped per (kind, phase) — mirrors the server's own cap
  const rows = await listRecords<Record<string, unknown>>(patient.code)
  const seen: Record<string, number> = {}
  const out: JevRecord[] = []
  for (const r of rows) {
    const slot = `${r.kind}|${r.phase}`
    const n = seen[slot] ?? 0
    if (n >= MAX_PER_SLOT) continue
    seen[slot] = n + 1
    out.push({ kind: r.kind, phase: r.phase, at: new Date(r.createdAt).toISOString().slice(0, 19), data: r.payload })
  }
  return out
}
