import { getSetting, setSetting } from './db'
import { defaultApiBase, isNative } from './platform'

let baseUrl = ''
let apiUser = 'reviewer'
let apiPassword = ''

export async function loadApiBase(): Promise<string> {
  baseUrl = await getSetting<string>('apiBase', '') || defaultApiBase()
  apiUser = await getSetting<string>('apiUser', 'reviewer')
  apiPassword = await getSetting<string>('apiPassword', '')
  return baseUrl
}

export function getApiBase(): string { return baseUrl }

export async function setApiBase(url: string): Promise<void> {
  baseUrl = url.replace(/\/$/, '')
  await setSetting('apiBase', baseUrl)
}

/** Shared password for review/demo servers started with NPH_REVIEW_PASSWORD (HTTP Basic). Empty = none. */
export async function setApiCredentials(user: string, password: string): Promise<void> {
  apiUser = user.trim() || 'reviewer'
  apiPassword = password
  await setSetting('apiUser', apiUser)
  await setSetting('apiPassword', apiPassword)
}

export function getApiCredentials(): { user: string; hasPassword: boolean } {
  return { user: apiUser, hasPassword: apiPassword.length > 0 }
}

/** Build the auth header for the configured credentials (pure; used by apiFetch and tests). */
export function authHeaders(user: string, password: string): Record<string, string> {
  if (!password) return {}
  const raw = `${user}:${password}`
  const b64 = typeof btoa === 'function'
    ? btoa(unescape(encodeURIComponent(raw)))
    : Buffer.from(raw, 'utf8').toString('base64')
  return { Authorization: `Basic ${b64}` }
}

/**
 * Single entry point for every API request: prefixes the configured server base (so the native
 * shell talks to the remote server) and attaches the review password when one is set.
 */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers ?? {})
  for (const [k, v] of Object.entries(authHeaders(apiUser, apiPassword))) headers.set(k, v)
  return fetch(`${baseUrl}${path}`, { ...init, headers })
}

export async function apiHealth(): Promise<{ ok: boolean; info?: Record<string, unknown>; error?: string }> {
  // Inside the native shell there is no same-origin API: without a configured server there is nothing to probe.
  if (isNative() && !baseUrl) return { ok: false, error: 'no analysis server configured (Patients → Analysis server)' }
  try {
    const r = await apiFetch('/api/health', { signal: AbortSignal.timeout(5000) })
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` }
    const info = await r.json() as Record<string, unknown>
    // /api/health is deliberately open; probe a gated route so a wrong/missing password shows up here.
    if (info.review_gate) {
      const g = await apiFetch('/api/patients', { signal: AbortSignal.timeout(5000) })
      if (g.status === 401) return { ok: false, info, error: 'server password required (HTTP 401)' }
    }
    return { ok: true, info }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const r = await apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`)
  return r.json() as Promise<T>
}

export async function apiPostForm<T>(path: string, form: FormData): Promise<T> {
  const r = await apiFetch(path, { method: 'POST', body: form })
  if (!r.ok) {
    let msg = `HTTP ${r.status}`
    try { msg = (await r.json()).detail ?? msg } catch { /* ignore */ }
    throw new Error(msg)
  }
  return r.json() as Promise<T>
}
