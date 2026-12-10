import { useCallback, useEffect, useState } from 'react'
import { Alert, Badge, Card, Ref, Stat } from '../components/ui'
import { useApp } from '../lib/context'
import { apiPost, getApiBase } from '../lib/api'
import { collectRecords, type ChoiceAnswer, type JevAnswers, type JevStatus, type ScoreAnswer } from '../lib/jev'

interface DecisionResult {
  patient_code: string | null
  model: string
  answers: JevAnswers
  usage: { input_tokens: number; output_tokens: number } | null
  state_used: {
    records?: Record<string, Record<string, { at: string }[]>>
    clinician_note?: string
  }
  generated_at: string
  disclaimer: string
}

const OVERALL_LABEL: Record<string, { text: string; tone: 'good' | 'warn' | 'bad' }> = {
  likely_responder: { text: 'Likely shunt responder', tone: 'good' },
  possible: { text: 'Possible — mixed evidence', tone: 'warn' },
  unlikely: { text: 'Unlikely — evidence against', tone: 'bad' },
  insufficient_data: { text: 'Insufficient data', tone: 'warn' },
}

const TAP_LABEL: Record<string, { text: string; tone: 'good' | 'warn' | 'bad' }> = {
  responder: { text: 'Tap test responder', tone: 'good' },
  non_responder: { text: 'Tap test non-responder', tone: 'bad' },
  no_data: { text: 'No tap test data stored', tone: 'warn' },
}

function pctBar(v: number | undefined): string { return v === undefined ? '–' : `${Math.round(v * 100)}%` }

function Probs({ answer }: { answer: ChoiceAnswer | ScoreAnswer }) {
  const entries = Object.entries(answer.probabilities ?? {})
  if (entries.length === 0) return null
  return (
    <details>
      <summary className="muted small">probability per option</summary>
      <table><tbody>{entries
        .sort((a, b) => b[1] - a[1])
        .map(([k, p]) => <tr key={k}><td className="small">{k.replace(/_/g, ' ')}</td><td className="small">{pctBar(p)}</td></tr>)}</tbody></table>
    </details>
  )
}

export default function DecisionPage() {
  const { patient, apiOnline } = useApp()
  const [status, setStatus] = useState<JevStatus | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<DecisionResult | null>(null)
  const [error, setError] = useState('')
  // Jev settings (key + on/off) live on the analysis server; this is their control panel
  const [keyInput, setKeyInput] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [keyBusy, setKeyBusy] = useState(false)
  const [keyMsg, setKeyMsg] = useState<{ tone: 'good' | 'bad' | 'info'; text: string } | null>(null)

  const refreshStatus = useCallback(async () => {
    try {
      const r = await fetch(`${getApiBase()}/api/decision/status`, { signal: AbortSignal.timeout(6000) })
      if (r.ok) setStatus(await r.json() as JevStatus)
    } catch { /* offline */ }
  }, [])

  useEffect(() => {
    if (apiOnline) void refreshStatus()
  }, [apiOnline, refreshStatus])

  const postCfg = async (body: { enabled?: boolean; api_key?: string }) => {
    const r = await apiPost<JevStatus>('/api/decision/config', body)
    setStatus(r)
    return r
  }

  const saveKey = async () => {
    const k = keyInput.trim()
    if (!k) return
    setKeyBusy(true); setKeyMsg(null)
    try {
      await postCfg({ api_key: k })
      setKeyInput('')
      setKeyMsg({ tone: 'good', text: 'Key saved on the analysis server (it overrides the server env key).' })
    } catch (e) {
      setKeyMsg({ tone: 'bad', text: (e as Error).message })
    } finally {
      setKeyBusy(false)
    }
  }

  const removeKey = async () => {
    setKeyBusy(true); setKeyMsg(null)
    try {
      await postCfg({ api_key: '' })
      setKeyInput('')
      setKeyMsg({ tone: 'info', text: 'Saved key removed; the server env key is used again.' })
    } catch (e) {
      setKeyMsg({ tone: 'bad', text: (e as Error).message })
    } finally {
      setKeyBusy(false)
    }
  }

  const testKey = async () => {
    setKeyBusy(true); setKeyMsg(null)
    try {
      const r = await apiPost<{ ok: boolean; model?: string; error?: string }>('/api/decision/test', { api_key: keyInput.trim() })
      setKeyMsg(r.ok
        ? { tone: 'good', text: `Key OK — model ${r.model}.` }
        : { tone: 'bad', text: r.error ?? 'key rejected' })
    } catch (e) {
      setKeyMsg({ tone: 'bad', text: (e as Error).message })
    } finally {
      setKeyBusy(false)
    }
  }

  const run = async () => {
    if (!patient) return
    setBusy(true); setError(''); setResult(null)
    try {
      const records = await collectRecords(patient)
      const body = {
        patient: { code: patient.code, sex: patient.sex ?? null, birth_year: patient.birthYear ?? null, notes: patient.notes ?? null },
        records,
        note,
      }
      setResult(await apiPost<DecisionResult>('/api/decision', body))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const a = result?.answers
  const overall = a?.overall ? OVERALL_LABEL[a.overall.choice] : null
  const tap = a?.tap_test ? TAP_LABEL[a.tap_test.choice] : null
  const urgent = a?.urgent_review?.noul
  const imp = a?.impairment
  // score is a probability-weighted 0..n-1 position over the level list; show the nearest level name
  const impNearest = imp ? Object.keys(imp.legend).reduce((best, k, i) =>
    Math.abs(imp.score - i) < Math.abs(imp.score - Number(best)) ? k : best, Object.keys(imp.legend)[0]) : null

  const nRecords = result?.state_used?.records
    ? Object.values(result.state_used.records).reduce((n, phases) => n + Object.values(phases).reduce((m, rs) => m + rs.length, 0), 0)
    : 0

  const enabled = status?.enabled !== false
  const configured = status?.configured === true
  const keyLabel = !status ? '…'
    : status.key_source === 'app' ? `app-saved key ${status.key_tail || ''}`
    : status.key_source === 'env' ? 'server key'
    : 'no key'

  return (
    <>
      <Card title="Clinical decision (Jev)">
        <p className="muted small">
          Combines this patient's stored assessments (gait TUG, urinary, cognition, imaging, ICP) with the note below
          and asks the Jev model for typed judgments with probabilities. Decision support only — it never
          replaces the clinician.
        </p>
        {!apiOnline && <Alert>API offline — Jev runs on the analysis server. Connect it in the Patients tab.</Alert>}
        {apiOnline && status && !configured && (
          <Alert tone="bad">Jev has no API key — save one below.</Alert>
        )}
        {apiOnline && status && !enabled && (
          <Alert>Jev is turned off. Switch it on below to use it.</Alert>
        )}
        {patient ? (
          <>
            <div>
              <label>Clinician note (optional)</label>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3}
                placeholder="e.g. much more confident walking after the tap, wife says balance is clearly better" />
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button onClick={() => void run()} disabled={busy || !apiOnline || !configured || !enabled}>
                {busy ? 'Asking Jev…' : `Ask Jev for ${patient.code}`}
              </button>
              {result && !busy && <button className="secondary" onClick={() => setResult(null)}>Dismiss</button>}
            </div>
          </>
        ) : (
          <Alert>Select a patient first.</Alert>
        )}
        {error && <Alert tone="bad">{error}</Alert>}
      </Card>

      <Card title="Jev — settings">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <label className="check"><input type="checkbox" checked={enabled} disabled={!apiOnline}
            onChange={(e) => {
              const on = e.target.checked
              void postCfg({ enabled: on }).then((s) => setStatus(s)).catch((err) => setError((err as Error).message))
            }} />
            Jev enabled
          </label>
          <span className={`chip ${configured && enabled ? 'on' : ''}`}>{keyLabel}</span>
        </div>
        <div>
          <label>API key (TypeSafe)</label>
          <div className="row">
            <input type={showKey ? 'text' : 'password'} value={keyInput} onChange={(e) => setKeyInput(e.target.value)}
              placeholder={status?.key_source === 'app' ? `saved on server ${status.key_tail || ''} — paste a new one to replace` : 'paste a key to save it on the server'}
              style={{ flex: 1, minWidth: 160 }} autoComplete="off" />
            <button className="secondary" onClick={() => setShowKey(!showKey)}>{showKey ? 'hide' : 'show'}</button>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button onClick={() => void saveKey()} disabled={keyBusy || !keyInput.trim() || !apiOnline}>Save key</button>
            <button className="secondary" onClick={() => void testKey()} disabled={keyBusy || !apiOnline}>
              {keyBusy ? 'Working…' : keyInput.trim() ? 'Test this key' : 'Test current key'}
            </button>
            {status?.key_source === 'app' && <button className="secondary" onClick={() => void removeKey()} disabled={keyBusy || !apiOnline}>Remove</button>}
          </div>
          <p className="muted small">
            The key is stored only on the analysis server (file <code>jev_settings.json</code>, 0600) and never on this
            device; a key saved here overrides the server env key.
          </p>
        </div>
        {keyMsg && <Alert tone={keyMsg.tone}>{keyMsg.text}</Alert>}
      </Card>

      {result && a && (
        <Card title={`Judgment · ${result.patient_code ?? 'free note'} · ${result.model ?? ''}`}>
          <div className="grid3">
            {overall && <div><Badge tone={overall.tone}>{overall.text}</Badge>
              <div className="muted small" style={{ marginTop: 6 }}>p = {pctBar(a.overall!.probabilities[a.overall!.choice])} · confidence {pctBar(a.overall!.confidence)}</div></div>}
            {tap && <div><Badge tone={tap.tone}>{tap.text}</Badge>
              <div className="muted small" style={{ marginTop: 6 }}>p = {pctBar(a.tap_test!.probabilities[a.tap_test!.choice])}</div></div>}
            {urgent !== undefined && (
              <Stat label="Urgent review (p(yes))" value={pctBar(urgent)} tone={urgent >= 0.6 ? 'bad' : urgent >= 0.3 ? 'warn' : 'good'} />
            )}
            {imp && (
              <Stat label="Functional impairment" value={String(impNearest)} tone={impNearest === 'severe' ? 'bad' : impNearest === 'moderate' ? 'warn' : undefined} />
            )}
          </div>

          {a.overall && <Probs answer={a.overall} />}
          {a.tap_test && a.tap_test.choice !== 'no_data' && <Probs answer={a.tap_test} />}
          {imp && <Probs answer={imp} />}

          <Alert tone={urgent !== undefined && urgent >= 0.6 ? 'bad' : 'info'}>
            {urgent !== undefined && urgent >= 0.6
              ? 'Jev flagged this record for urgent clinical review — check the underlying data yourself before acting.'
              : `Judged from ${nRecords} stored record${nRecords === 1 ? '' : 's'}${result.state_used.clinician_note ? ' + clinician note' : ''}. ${result.disclaimer}`}
          </Alert>
          <div className="muted small" style={{ marginTop: 6 }}>
            {result.generated_at}{result.usage ? ` · ${result.usage.input_tokens} in / ${result.usage.output_tokens} out tokens` : ''}
          </div>
        </Card>
      )}

      <Card title="How to read this">
        <Ref>
          Jev is TypeSafe's System One model: it returns a typed answer plus a probability distribution,
          not a free-text opinion. "Likely shunt responder" means the stored evidence converges the way it
          does in classic NPH (gait + urinary + cognitive improvement after CSF removal, supportive imaging) —
          it is a triage signal to order or confirm the next step, not a shunt prescription. Probabilities near
          0.5 mean the model genuinely cannot tell from the data provided; add records or a note and ask again.
        </Ref>
      </Card>
    </>
  )
}
