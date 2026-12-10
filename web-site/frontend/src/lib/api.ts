import { getSetting, setSetting } from './db'

let baseUrl = ''

export async function loadApiBase(): Promise<string> {
  baseUrl = await getSetting<string>('apiBase', '')
  return baseUrl
}

export function getApiBase(): string { return baseUrl }

export async function setApiBase(url: string): Promise<void> {
  baseUrl = url.replace(/\/$/, '')
  await setSetting('apiBase', baseUrl)
}

export async function apiHealth(): Promise<{ ok: boolean; info?: Record<string, unknown>; error?: string }> {
  try {
    const r = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(5000) })
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` }
    return { ok: true, info: await r.json() }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`)
  return r.json() as Promise<T>
}

export async function apiPostForm<T>(path: string, form: FormData): Promise<T> {
  const r = await fetch(`${baseUrl}${path}`, { method: 'POST', body: form })
  if (!r.ok) {
    let msg = `HTTP ${r.status}`
    try { msg = (await r.json()).detail ?? msg } catch { /* ignore */ }
    throw new Error(msg)
  }
  return r.json() as Promise<T>
}
