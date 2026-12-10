import { useEffect, useRef, useState } from 'react'
import { Alert, Badge, Card, Ref, Stat, dateStr, fmt, pct } from '../components/ui'
import { useApp } from '../lib/context'
import { addRecord, deleteRecord, listRecords } from '../lib/db'
import { miniCogDisplay, availableCognitionTests, compareSessions, scoreSession, type Ad8Raw, type CognitionSession, type DigitSpanRaw, type FluencyRaw, type MiniCogRaw, type OneBackRaw, type ReactionRaw, type ScalesRaw, type Scored, type StroopRaw, type TappingRaw, type TmtRaw } from '../lib/scoring'
import { median, std } from '../lib/signal'
import { phaseLabel, phaseMatches, type AssessmentRecord } from '../lib/types'
import { usesAnticholinergics, type UrinaryRecordPayload } from './Urinary'

export interface CognitionRecordPayload { raw: CognitionSession; scored: Scored }

type TestId = 'stroop' | 'tmt' | 'oneBack' | 'tapping' | 'reactionTime' | 'fluency' | 'digitSpan' | 'scales' | 'ad8' | 'miniCog'
// The four executive tests store the time of day they were run and whether the
// patient was rested, so pre/post comparisons are honest.
const NEEDS_CONDITIONS: TestId[] = ['stroop', 'tmt', 'oneBack', 'fluency']
const TESTS: { id: TestId; label: string; domain: string; minutes?: number }[] = [
  { id: 'stroop', label: 'Stroop colour-word', domain: 'inhibition / processing speed', minutes: 3 },
  { id: 'tmt', label: 'Trail Making A and B', domain: 'visual attention / set shifting', minutes: 4 },
  { id: 'oneBack', label: 'One-back', domain: 'working memory / attention', minutes: 2 },
  { id: 'reactionTime', label: 'Simple reaction time', domain: 'psychomotor speed', minutes: 1 },
  { id: 'tapping', label: 'Finger tapping', domain: 'motor speed (frontal)', minutes: 1 },
  { id: 'fluency', label: 'Verbal fluency', domain: 'executive / language', minutes: 2 },
  { id: 'digitSpan', label: 'Digit span', domain: 'attention / working memory', minutes: 3 },
  { id: 'scales', label: 'Clinical scales', domain: 'MMSE, MoCA, FAB, iNPHGS, mRS — score entry' },
  { id: 'ad8', label: 'Cognitive symptom checklist (adapted)', domain: 'screening for cognitive decline', minutes: 3 },
  { id: 'miniCog', label: 'Mini Cog (3-word recall + clock)', domain: 'screening: recall + executive', minutes: 5 },
]

const rnd = (n: number) => Math.floor(Math.random() * n)
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = rnd(i + 1); [b[i], b[j]] = [b[j], b[i]] } return b }

// ---------------- Stroop ----------------
const COLORS = [{ name: 'RED', css: '#ef4444' }, { name: 'GREEN', css: '#22c55e' }, { name: 'BLUE', css: '#3b82f6' }, { name: 'YELLOW', css: '#eab308' }]
function Stroop({ onDone }: { onDone: (r: StroopRaw) => void }) {
  const [block, setBlock] = useState<'intro' | 'congruent' | 'incongruent' | 'done'>('intro')
  const [trial, setTrial] = useState(0)
  const [stim, setStim] = useState<{ word: number; ink: number } | null>(null)
  const shown = useRef(0)
  const data = useRef<{ congruent: boolean; rt: number; correct: boolean }[]>([])
  const N_C = 12, N_I = 16
  const next = (b: 'congruent' | 'incongruent', t: number) => {
    const word = rnd(4)
    let ink = word
    if (b === 'incongruent') { do ink = rnd(4); while (ink === word) }
    setStim({ word, ink }); setTrial(t); shown.current = performance.now()
  }
  const answer = (i: number) => {
    if (!stim) return
    const rt = performance.now() - shown.current
    data.current.push({ congruent: block === 'congruent', rt, correct: i === stim.ink })
    const n = block === 'congruent' ? N_C : N_I
    if (trial + 1 < n) next(block as 'congruent' | 'incongruent', trial + 1)
    else if (block === 'congruent') { setBlock('incongruent'); setStim(null) }
    else {
      const c = data.current.filter((d) => d.congruent), inc = data.current.filter((d) => !d.congruent)
      onDone({ medianRtCongruentMs: Math.round(median(c.filter((d) => d.correct).map((d) => d.rt))), medianRtIncongruentMs: Math.round(median(inc.filter((d) => d.correct).map((d) => d.rt))), accuracyCongruent: c.filter((d) => d.correct).length / c.length, accuracyIncongruent: inc.filter((d) => d.correct).length / inc.length, errorsIncongruent: inc.filter((d) => !d.correct).length, trials: data.current.length })
      setBlock('done')
    }
  }
  return (
    <div className="test-area">
      {block === 'intro' && <><p className="center">Tap the button matching the <b>ink colour</b> of the word, as fast as you can. First block: colour and word agree.</p><button className="big" onClick={() => { setBlock('congruent'); next('congruent', 0) }}>Start</button></>}
      {block === 'incongruent' && !stim && <><p className="center">Second block: the word and the ink colour <b>differ</b>. Answer the ink colour, ignore the word.</p><button className="big" onClick={() => next('incongruent', 0)}>Continue</button></>}
      {stim && <>
        <div className="stroop-word" style={{ color: COLORS[stim.ink].css }}>{COLORS[stim.word].name}</div>
        <div className="stroop-buttons">{COLORS.map((c, i) => <button key={c.name} style={{ background: c.css, color: '#0f172a' }} onClick={() => answer(i)}>{c.name}</button>)}</div>
        <p className="muted small">{block} {trial + 1}/{block === 'congruent' ? N_C : N_I}</p>
      </>}
    </div>
  )
}

// ---------------- Trail Making ----------------
function layoutCircles(n: number, w: number, h: number, r: number): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = []
  let guard = 0
  while (pts.length < n && guard++ < 5000) {
    const p = { x: r + Math.random() * (w - 2 * r), y: r + Math.random() * (h - 2 * r) }
    if (pts.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 2.6 * r)) pts.push(p)
  }
  return pts
}
function Trails({ onDone }: { onDone: (r: TmtRaw) => void }) {
  const [part, setPart] = useState<'A' | 'B'>('A')
  const [phase, setPhase] = useState<'intro' | 'run' | 'done'>('intro')
  const [items, setItems] = useState<{ label: string; x: number; y: number }[]>([])
  const [idx, setIdx] = useState(0)
  const [errors, setErrors] = useState(0)
  const [flash, setFlash] = useState<number | null>(null)
  const start = useRef(0)
  const res = useRef<TmtRaw>({ tmtAS: null, tmtBS: null, errorsA: 0, errorsB: 0 })
  const W = 300, H = 330, R = 17
  const begin = (p: 'A' | 'B') => {
    const labels = p === 'A' ? Array.from({ length: 15 }, (_, i) => String(i + 1)) : Array.from({ length: 15 }, (_, i) => (i % 2 === 0 ? String(i / 2 + 1) : String.fromCharCode(65 + (i - 1) / 2)))
    const pos = layoutCircles(labels.length, W, H, R)
    setItems(labels.map((l, i) => ({ label: l, ...pos[i] }))); setIdx(0); setErrors(0); setPhase('run'); start.current = 0
  }
  const tap = (i: number) => {
    if (phase !== 'run') return
    if (i === idx) {
      if (idx === 0) start.current = performance.now()
      if (idx + 1 === items.length) {
        const secs = Math.round(((performance.now() - start.current) / 1000) * 10) / 10
        if (part === 'A') { res.current.tmtAS = secs; res.current.errorsA = errors; setPart('B'); setPhase('intro') }
        else { res.current.tmtBS = secs; res.current.errorsB = errors; setPhase('done'); onDone({ ...res.current }) }
      } else setIdx(idx + 1)
    } else if (idx > 0 || i !== 0) { setErrors((e) => e + 1); setFlash(i); setTimeout(() => setFlash(null), 300) }
  }
  return (
    <div className="test-area">
      {phase === 'intro' && <><p className="center">{part === 'A' ? 'Tap the circles in numerical order: 1, 2, 3 … 15. Timing starts at the first tap.' : 'Now alternate numbers and letters: 1, A, 2, B, 3, C … as fast as you can.'}</p><button className="big" onClick={() => begin(part)}>Start part {part}</button></>}
      {phase === 'run' && <svg className="tmt-canvas" viewBox={`0 0 ${W} ${H}`}>
        {items.slice(0, idx).map((it, i) => i + 1 < items.length && i < idx ? <line key={i} x1={it.x} y1={it.y} x2={items[i + 1].x} y2={items[i + 1].y} stroke="#0f172a" strokeWidth={2} /> : null)}
        {items.map((it, i) => <g key={i} onPointerDown={() => tap(i)} style={{ cursor: 'pointer' }}>
          <circle cx={it.x} cy={it.y} r={R} fill={i < idx ? '#a3e635' : flash === i ? '#f87171' : '#fff'} stroke="#0f172a" strokeWidth={2} />
          <text x={it.x} y={it.y + 5} textAnchor="middle" fontSize={15} fontWeight={700} fill="#0f172a">{it.label}</text>
        </g>)}
      </svg>}
      {phase === 'run' && <p className="muted small">part {part} · next: {items[idx]?.label} · errors {errors}</p>}
    </div>
  )
}

// ---------------- One-back ----------------
function OneBack({ onDone }: { onDone: (r: OneBackRaw) => void }) {
  const [phase, setPhase] = useState<'intro' | 'run' | 'done'>('intro')
  const [letter, setLetter] = useState<string | null>(null)
  const seq = useRef<string[]>([])
  const i = useRef(0)
  const responded = useRef(false)
  const shown = useRef(0)
  const stats = useRef({ hits: 0, misses: 0, fa: 0, cr: 0, rts: [] as number[] })
  const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'.split('')
  const N = 30
  const build = () => {
    const s: string[] = [LETTERS[rnd(LETTERS.length)]]
    for (let k = 1; k < N; k++) s.push(Math.random() < 0.33 ? s[k - 1] : LETTERS.filter((l) => l !== s[k - 1])[rnd(LETTERS.length - 1)])
    return s
  }
  const step = () => {
    if (i.current > 0) {
      const target = seq.current[i.current] === seq.current[i.current - 1]
      if (target && !responded.current) stats.current.misses++
      if (!target && !responded.current) stats.current.cr++
    }
    i.current++
    if (i.current >= N) {
      const s = stats.current
      onDone({ hits: s.hits, misses: s.misses, falseAlarms: s.fa, correctRejections: s.cr, medianRtMs: s.rts.length ? Math.round(median(s.rts)) : null, accuracy: (s.hits + s.cr) / (N - 1) })
      setPhase('done'); setLetter(null); return
    }
    responded.current = false; setLetter(seq.current[i.current]); shown.current = performance.now()
    setTimeout(() => setLetter((l) => (l === seq.current[i.current] ? '' : l)), 1000)
    setTimeout(step, 1500)
  }
  const start = () => { seq.current = build(); i.current = -1; stats.current = { hits: 0, misses: 0, fa: 0, cr: 0, rts: [] }; setPhase('run'); step() }
  const respond = () => {
    if (phase !== 'run' || responded.current || i.current < 1) return
    responded.current = true
    const target = seq.current[i.current] === seq.current[i.current - 1]
    if (target) { stats.current.hits++; stats.current.rts.push(performance.now() - shown.current) } else stats.current.fa++
  }
  return (
    <div className="test-area" onPointerDown={respond}>
      {phase === 'intro' && <><p className="center">Letters appear one at a time. Tap the screen whenever the letter is the <b>same as the previous one</b>. Do nothing otherwise.</p><button className="big" onClick={(e) => { e.stopPropagation(); start() }}>Start</button></>}
      {phase === 'run' && <><div className="oneback-letter">{letter}</div><p className="muted small">tap when repeated · {Math.max(0, i.current)}/{N}</p></>}
    </div>
  )
}

// ---------------- Reaction time ----------------
function Reaction({ onDone }: { onDone: (r: ReactionRaw) => void }) {
  const [state, setState] = useState<'intro' | 'wait' | 'go' | 'done'>('intro')
  const [trial, setTrial] = useState(0)
  const rts = useRef<number[]>([])
  const falseStarts = useRef(0)
  const t0 = useRef(0)
  const timer = useRef<number>(0)
  const N = 8
  const arm = () => { setState('wait'); timer.current = window.setTimeout(() => { setState('go'); t0.current = performance.now() }, 1000 + Math.random() * 2000) }
  const tap = () => {
    if (state === 'wait') { falseStarts.current++; window.clearTimeout(timer.current); arm(); return }
    if (state !== 'go') return
    rts.current.push(performance.now() - t0.current)
    if (trial + 1 >= N) { setState('done'); onDone({ medianRtMs: Math.round(median(rts.current)), sdMs: Math.round(std(rts.current)), lapses: rts.current.filter((r) => r > 500).length + falseStarts.current, trials: N }) }
    else { setTrial(trial + 1); arm() }
  }
  return (
    <div className="test-area">
      {state === 'intro' && <><p className="center">Tap the box as soon as it turns green. {N} trials.</p><button className="big" onClick={arm}>Start</button></>}
      {(state === 'wait' || state === 'go') && <div className={`rt-box ${state === 'go' ? 'go' : ''}`} onPointerDown={tap}>{state === 'go' ? 'TAP!' : 'wait…'}</div>}
      {state !== 'intro' && <p className="muted small">trial {Math.min(trial + 1, N)}/{N}</p>}
    </div>
  )
}

// ---------------- Finger tapping ----------------
function Tapping({ onDone }: { onDone: (r: TappingRaw) => void }) {
  const [mode, setMode] = useState<'intro' | 'single' | 'alt' | 'done'>('intro')
  const [left, setLeft] = useState(10)
  const [count, setCount] = useState(0)
  const times = useRef<number[]>([])
  const single = useRef<{ taps: number; cv: number | null } | null>(null)
  const nextTarget = useRef(0)
  const begin = (m: 'single' | 'alt') => {
    setMode(m); setCount(0); times.current = []; nextTarget.current = 0
    let l = 10; setLeft(l)
    const iv = window.setInterval(() => {
      l -= 1; setLeft(l)
      if (l <= 0) {
        window.clearInterval(iv)
        const t = times.current
        const iti = t.slice(1).map((v, i) => v - t[i])
        const cv = iti.length > 2 ? Math.round((std(iti) / (iti.reduce((a, b) => a + b, 0) / iti.length)) * 1000) / 10 : null
        if (m === 'single') { single.current = { taps: t.length, cv }; setMode('intro') }
        else { setMode('done'); onDone({ taps: single.current?.taps ?? 0, itiCvPct: single.current?.cv ?? null, alternatingTaps: t.length }) }
      }
    }, 1000)
  }
  const tap = (which: number) => {
    if (mode === 'single') { times.current.push(performance.now()); setCount((c) => c + 1) }
    if (mode === 'alt' && which === nextTarget.current) { times.current.push(performance.now()); setCount((c) => c + 1); nextTarget.current = 1 - which }
  }
  return (
    <div className="test-area">
      {mode === 'intro' && !single.current && <><p className="center">Tap the circle with the index finger of the dominant hand as fast as possible for 10 s.</p><button className="big" onClick={() => begin('single')}>Start single tapping</button></>}
      {mode === 'intro' && single.current && <><p className="center">Single: {single.current.taps} taps. Now alternate between the two circles as fast as possible for 10 s.</p><button className="big" onClick={() => begin('alt')}>Start alternating</button></>}
      {mode === 'single' && <><div className="tap-target" onPointerDown={() => tap(0)}>{count}</div><p className="muted">{left} s</p></>}
      {mode === 'alt' && <><div className="row" style={{ justifyContent: 'space-around', width: '100%' }}><div className="tap-target" onPointerDown={() => tap(0)}>A</div><div className="tap-target alt" onPointerDown={() => tap(1)}>B</div></div><p className="muted">{count} · {left} s</p></>}
    </div>
  )
}

// ---------------- Verbal fluency (examiner scored) ----------------
function Fluency({ onDone }: { onDone: (r: FluencyRaw) => void }) {
  const [task, setTask] = useState<'phonemic' | 'semantic'>('phonemic')
  const [letter, setLetter] = useState('F')
  const [category, setCategory] = useState('animals')
  const [left, setLeft] = useState(60)
  const [running, setRunning] = useState(false)
  const [words, setWords] = useState(0)
  const res = useRef<FluencyRaw>({ phonemicWords: null, semanticWords: null })
  const start = () => {
    setRunning(true); setWords(0); let l = 60; setLeft(l)
    const iv = window.setInterval(() => { l -= 1; setLeft(l); if (l <= 0) { window.clearInterval(iv); setRunning(false) } }, 1000)
  }
  const commit = () => {
    if (task === 'phonemic') { res.current.phonemicWords = words; res.current.letter = letter; setTask('semantic'); setLeft(60); setWords(0) }
    else { res.current.semanticWords = words; res.current.category = category; onDone({ ...res.current }) }
  }
  return (
    <div className="test-area">
      <p className="center">{task === 'phonemic' ? <>Say as many words as possible starting with the letter <b>{letter}</b> in 60 s (no proper names, no derivatives).</> : <>Name as many <b>{category}</b> as possible in 60 s.</>} The examiner taps + for each correct word.</p>
      {!running && left === 60 && <div className="row">{task === 'phonemic' ? <select value={letter} onChange={(e) => setLetter(e.target.value)} style={{ width: 90 }}>{['F', 'A', 'S', 'P', 'M', 'R'].map((l) => <option key={l}>{l}</option>)}</select> : <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ width: 140 }}>{['animals', 'fruits', 'supermarket items'].map((l) => <option key={l}>{l}</option>)}</select>}<button className="big" onClick={start}>Start 60 s</button></div>}
      {(running || left < 60) && <>
        <div className="big-timer">{left}</div>
        <div className="row" style={{ justifyContent: 'center' }}><button className="big" style={{ width: 120 }} onPointerDown={() => running && setWords((w) => w + 1)}>+ word</button><button className="secondary" onPointerDown={() => setWords((w) => Math.max(0, w - 1))}>−</button></div>
        <div className="stat"><div className="v">{words}</div><div className="l">correct words</div></div>
        {!running && left === 0 && <button onClick={commit}>{task === 'phonemic' ? 'Save and continue to semantic' : 'Finish'}</button>}
      </>}
    </div>
  )
}

// ---------------- Digit span ----------------
function DigitSpan({ onDone }: { onDone: (r: DigitSpanRaw) => void }) {
  const [dir, setDir] = useState<'forward' | 'backward'>('forward')
  const [len, setLen] = useState(3)
  const [fails, setFails] = useState(0)
  const [showing, setShowing] = useState<string | null>(null)
  const [seq, setSeq] = useState<string>('')
  const [answer, setAnswer] = useState('')
  const [best, setBest] = useState<DigitSpanRaw>({ forward: null, backward: null })
  const [phase, setPhase] = useState<'intro' | 'show' | 'answer'>('intro')
  const present = () => {
    let s = ''
    for (let k = 0; k < len; k++) { let d: string; do d = String(rnd(9) + 1); while (s.endsWith(d)); s += d }
    setSeq(s); setPhase('show'); setAnswer('')
    s.split('').forEach((d, k) => { setTimeout(() => setShowing(d), k * 1100); setTimeout(() => setShowing(''), k * 1100 + 900) })
    setTimeout(() => { setShowing(null); setPhase('answer') }, len * 1100 + 100)
  }
  const check = () => {
    const target = dir === 'forward' ? seq : seq.split('').reverse().join('')
    const ok = answer.trim() === target
    if (ok) { setBest((b) => ({ ...b, [dir]: Math.max(b[dir] ?? 0, len) })); setFails(0); if (len < 9) setLen(len + 1); else finishDir() }
    else if (fails + 1 >= 2) finishDir()
    else setFails(fails + 1)
    setPhase('intro')
  }
  const finishDir = () => {
    if (dir === 'forward') { setDir('backward'); setLen(2); setFails(0) }
    else onDone(best)
  }
  useEffect(() => { if (dir === 'backward' && best.backward !== null && len === 2 && fails === 0 && phase === 'intro') { /* no-op */ } }, [dir, best, len, fails, phase])
  return (
    <div className="test-area">
      {phase === 'intro' && <><p className="center">{dir === 'forward' ? 'Digits appear one by one. Then type them in the same order.' : 'Now type the digits in REVERSE order.'} Length {len} · best forward {best.forward ?? '–'} · backward {best.backward ?? '–'}</p><button className="big" onClick={present}>Show {len} digits</button><button className="secondary" onClick={() => onDone(best)}>Stop and save</button></>}
      {phase === 'show' && <div className="oneback-letter">{showing}</div>}
      {phase === 'answer' && <><input inputMode="numeric" autoFocus value={answer} onChange={(e) => setAnswer(e.target.value.replace(/\D/g, ''))} placeholder={dir === 'forward' ? 'digits in order' : 'digits reversed'} /><button className="big" onClick={check}>Check</button></>}
    </div>
  )
}

// ---------------- Scales (score entry only — never administered by the app) ----------------
function Scales({ initial, onDone, screening }: { initial?: ScalesRaw; onDone: (r: ScalesRaw) => void; screening?: boolean }) {
  const [v, setV] = useState<ScalesRaw>(initial ?? {})
  const limits: Partial<Record<keyof ScalesRaw, number>> = { mmse:30, moca:30, fab:18, inphgsGait:4, inphgsCognition:4, inphgsUrinary:4, mrs:6 }
  const invalid = Object.entries(limits).some(([k,max]) => { const n = v[k as keyof ScalesRaw]; return n != null && (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > max!) })
  const num = (k: keyof ScalesRaw, max: number, label: string) => (
    <div><label htmlFor={`scale-${k}`}>{label}</label><input id={`scale-${k}`} inputMode="numeric" type="number" min={0} max={max} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value === '' ? null : Number(e.target.value) })} /></div>
  )
  if (screening) {
    return (
      <div>
        {num('inphgsCognition', 4, 'iNPHGS cognition (clinician rated)')}
        <p className="muted small">0 normal; 1 no obvious impairment but apathy; 2 social/occupational impairment; 3 needs some assistance in daily life; 4 unable to converse.</p>
        {invalid && <Alert tone="bad">Enter a whole-number score within the stated range. No score has been changed or saved.</Alert>}
        <button disabled={invalid || v.inphgsCognition == null} onClick={() => { if (!invalid) onDone(v) }}>Save iNPHGS cognition</button>
      </div>
    )
  }
  return (
    <div>
      <div className="grid3">{num('mmse', 30, 'MMSE /30')}{num('moca', 30, 'MoCA /30')}{num('fab', 18, 'FAB /18')}</div>
      <div><label htmlFor="scale-moca-form">MoCA form version (paper test)</label><input id="scale-moca-form" value={v.mocaFormVersion ?? ''} onChange={(e) => setV({ ...v, mocaFormVersion: e.target.value })} placeholder="e.g. MoCA 7.0 / MoCA-B" /></div>
      <p className="muted small">MMSE and MoCA are copyrighted: the app never administers them. Enter the score of a paper test performed on the patient (commercial use needs a license).</p>
      <h3>iNPH grading scale (Kubo 2008), 0 none – 4 severe</h3>
      <div className="grid3">{num('inphgsGait', 4, 'Gait')}{num('inphgsCognition', 4, 'Cognition')}{num('inphgsUrinary', 4, 'Urinary')}</div>
      <div className="grid3">{num('mrs', 6, 'modified Rankin')}</div>
      <p className="muted small">iNPHGS gait: 0 normal; 1 complaints of instability; 2 walks without supportive devices; 3 walks with supportive devices; 4 unable to walk. Cognition: 0 normal; 1 no obvious impairment but apathy; 2 social/occupational impairment; 3 needs some assistance in daily life; 4 unable to converse. Urinary: 0 none; 1 pollakiuria/urgency; 2 incontinence less than once a day; 3 incontinence once a day or more; 4 bladder control almost or completely lost.</p>
      {invalid && <Alert tone="bad">Enter whole-number scores within the stated ranges. No score has been changed or saved.</Alert>}
      <button disabled={invalid} onClick={() => { if (!invalid) onDone(v) }}>Save scales</button>
    </div>
  )
}

// ---------------- AD8 (carer questions, examiner recorded) ----------------
const AD8_QUESTIONS = [
  'In your opinion, is the person’s memory a problem?',
  'Is the person less able than before to handle everyday tasks?',
  'Has the person stopped doing some of the hobbies or social activities they used to enjoy?',
  'Has the person been repeating the same questions, statements or stories?',
  'Has the person put things in unusual places?',
  'Has the person had difficulty paying bills or remembering to take medication?',
  'Has the person’s ability to make decisions changed?',
  'Overall, has the person’s memory been getting worse?',
]
function Ad8({ initial, onDone }: { initial?: Ad8Raw; onDone: (r: Ad8Raw) => void }) {
  const [answers, setAnswers] = useState<(boolean | null)[]>(initial?.answers ?? Array(8).fill(null))
  const answered = answers.filter((a) => a !== null).length
  const score = answers.filter(Boolean).length
  const set = (i: number, val: boolean) => setAnswers((a) => a.map((x, q) => (q === i ? val : x)))
  return (
    <div>
      <p className="muted small">Ask the carer or family member (not the patient). These adapted questions are not the validated AD8 instrument. Record concerns for clinician review; do not use this checklist as a diagnostic score.</p>
      {AD8_QUESTIONS.map((q, i) => (
        <div key={i} className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="small">{i + 1}. {q}</span>
          <span className="row">
            <button className={answers[i] === true ? '' : 'secondary'} onClick={() => set(i, true)}>Yes</button>
            <button className={answers[i] === false ? '' : 'secondary'} onClick={() => set(i, false)}>No</button>
          </span>
        </div>
      ))}
      <div className="row" style={{ marginTop: 8 }}>
        <Stat label="Reported concerns" value={String(score)} unit="/8 · adapted, not validated" />
        <button onClick={() => onDone({ answers: answers.map(Boolean), score, positive: score >= 2 })} disabled={answered < 8}>Save symptom checklist</button>
      </div>
    </div>
  )
}

// ---------------- Mini Cog (3-word recall + clock, examiner scored) ----------------
function MiniCog({ initial, defaultWordList, onDone }: { initial?: MiniCogRaw; defaultWordList: 'A' | 'B'; onDone: (r: MiniCogRaw) => void }) {
  const [v, setV] = useState<MiniCogRaw>(initial ?? { wordList: defaultWordList, recalledWords: 0, clockScore: 0, total: 0 })
  const [entered, setEntered] = useState({ recalledWords: false, clockScore: false })
  const stepper = (label: string, k: 'recalledWords' | 'clockScore') => (
    <div>
      <label>{label}</label>
      <div className="row">
        {(k === 'clockScore' ? [0, 2] : [0, 1, 2, 3]).map(i => (
          <button key={i} className={entered[k] && v[k] === i ? '' : 'secondary'} onClick={() => { setV({ ...v, [k]: i }); setEntered(e => ({...e, [k]: true})) }}>{i}</button>
        ))}
      </div>
    </div>
  )
  const total = v.recalledWords + v.clockScore
  return (
    <div>
      <p className="muted small">Score entry only: administer the official Mini-Cog separately using its standardized instructions. Recall is 0–3 and the clock is 0 (abnormal) or 2 (normal), total 0–5. Select both scores explicitly. This app does not validate the administration.</p>
      <div>
        <label htmlFor="minicog-list">Word list version</label>
        <select id="minicog-list" value={v.wordList} onChange={(e) => setV({ ...v, wordList: e.target.value as 'A' | 'B' })}>
          <option value="A">Form A (record exact official form in clinical notes)</option>
          <option value="B">Form B (record exact official form in clinical notes)</option>
        </select>
      </div>
      {stepper('Delayed recall score from administered test (0–3)', 'recalledWords')}
      {stepper('Clock drawing (0 abnormal / 2 normal)', 'clockScore')}
      <div className="row" style={{ marginTop: 8 }}>
        <Stat label="Mini Cog total" value={entered.recalledWords && entered.clockScore ? String(total) : "–"} unit="/5" tone={total <= 2 ? 'bad' : total === 3 ? 'warn' : undefined} />
        <button disabled={!entered.recalledWords || !entered.clockScore} onClick={() => onDone({ ...v, total, scoringVersion: 'standard-0-5' })}>Save Mini Cog</button>
      </div>
    </div>
  )
}

const timeOfDay = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export default function CognitionPage() {
  const { patient, phase } = useApp()
  const [session, setSession] = useState<CognitionSession>({})
  const [active, setActive] = useState<TestId | null>(null)
  const [pending, setPending] = useState<TestId | null>(null)
  const [rested, setRested] = useState(false)
  const [startedAt, setStartedAt] = useState(0)
  const [history, setHistory] = useState<AssessmentRecord<CognitionRecordPayload>[]>([])
  const [urinaryLatest, setUrinaryLatest] = useState<UrinaryRecordPayload | null>(null)
  const loadHistory = async () => { if (patient) setHistory(await listRecords<CognitionRecordPayload>(patient.code, 'cognition')) }
  useEffect(() => { void loadHistory() }, [patient?.code])
  useEffect(() => {
    if (!patient) { setUrinaryLatest(null); return }
    void listRecords<UrinaryRecordPayload>(patient.code, 'urinary').then((rows) => setUrinaryLatest(rows[0]?.payload ?? null))
  }, [patient?.code])

  const done = <K extends TestId>(k: K, v: CognitionSession[K]) => {
    const out = NEEDS_CONDITIONS.includes(k) ? { ...v, ranAtMs: startedAt, patientRested: rested } as CognitionSession[K] : v
    setSession((s) => ({ ...s, [k]: out })); setActive(null)
  }
  const startTest = (id: TestId) => {
    if (NEEDS_CONDITIONS.includes(id)) { setRested(false); setPending(id) }
    else { setStartedAt(Date.now()); setActive(id) }
  }
  const beginRun = (id: TestId) => { setStartedAt(Date.now()); setActive(id); setPending(null) }
  const scored = scoreSession(session)
  const hasAny = Object.keys(session).length > 0
  const visible = TESTS.filter((t) => availableCognitionTests(phase).includes(t.id))
  const lastMiniCog = history.map((h) => h.payload.raw.miniCog).find((m) => m !== undefined)
  const defaultWordList: 'A' | 'B' = lastMiniCog ? (lastMiniCog.wordList === 'A' ? 'B' : 'A') : 'A'
  const anticholinergic = urinaryLatest !== null && usesAnticholinergics(urinaryLatest)
  const baseline = history.find((h) => phaseMatches(h.phase, 'pre_tap_test'))
  const comparison = hasAny && baseline && !phaseMatches(phase, 'pre_tap_test') ? compareSessions(baseline.payload.scored, scored) : null

  const runConditions = NEEDS_CONDITIONS.flatMap((id) => {
    const r = session[id] as (StroopRaw | TmtRaw | OneBackRaw | FluencyRaw) | undefined
    return r?.ranAtMs != null ? [`${TESTS.find((t) => t.id === id)!.label} at ${timeOfDay(r.ranAtMs)} · ${r.patientRested ? 'rested' : 'not rested'}`] : []
  })

  const save = async () => {
    if (!patient) return
    await addRecord<CognitionRecordPayload>({ patientCode: patient.code, kind: 'cognition', phase, createdAt: Date.now(), payload: { raw: session, scored } })
    await loadHistory(); setSession({})
  }

  return (
    <>
      {pending && <Card title={`${TESTS.find((t) => t.id === pending)!.label} — run conditions`}>
        <p className="muted small">Run the same tests before and after the tap test (or lumbar drainage) with the patient rested, same time of day. The time of day and the rested state are stored with this run.</p>
        <div className="grid3">
          <Stat label="Time of day (stored with the run)" value={timeOfDay(Date.now())} />
        </div>
        <div><label className="check"><input type="checkbox" checked={rested} onChange={(e) => setRested(e.target.checked)} />Patient rested</label></div>
        <div className="row" style={{ marginTop: 10 }}><button className="big" onClick={() => beginRun(pending)}>Start test</button><button className="secondary" onClick={() => setPending(null)}>Cancel</button></div>
      </Card>}

      {active && <Card title={TESTS.find((t) => t.id === active)!.label}>
        {active === 'stroop' && <Stroop onDone={(r) => done('stroop', r)} />}
        {active === 'tmt' && <Trails onDone={(r) => done('tmt', r)} />}
        {active === 'oneBack' && <OneBack onDone={(r) => done('oneBack', r)} />}
        {active === 'reactionTime' && <Reaction onDone={(r) => done('reactionTime', r)} />}
        {active === 'tapping' && <Tapping onDone={(r) => done('tapping', r)} />}
        {active === 'fluency' && <Fluency onDone={(r) => done('fluency', r)} />}
        {active === 'digitSpan' && <DigitSpan onDone={(r) => done('digitSpan', r)} />}
        {active === 'scales' && <Scales initial={session.scales} screening={phase === 'screening'} onDone={(r) => done('scales', r)} />}
        {active === 'ad8' && <Ad8 initial={session.ad8} onDone={(r) => done('ad8', r)} />}
        {active === 'miniCog' && <MiniCog initial={session.miniCog} defaultWordList={defaultWordList} onDone={(r) => done('miniCog', r)} />}
        <div className="row" style={{ marginTop: 10 }}><button className="secondary" onClick={() => setActive(null)}>Cancel test</button></div>
      </Card>}

      {!active && !pending && <Card title="Cognitive battery">
        <p className="muted small">The iNPH profile is frontal-subcortical: psychomotor slowing, attention and executive dysfunction with relatively spared recognition memory. Executive and speed measures (Stroop, trails, one-back, fluency, tapping) are the ones that improve after CSF removal and predict shunt response; memory does not. Run the same tests before and after the tap test (or lumbar drainage) with the patient rested, same time of day.</p>
        {phase === 'screening' && <p className="muted small">Screening phase: only the clinician-rated iNPHGS cognition item, an adapted symptom checklist and Mini Cog score entry are available here. The executive tests (Stroop, one-back, Trail Making A/B, verbal fluency) unlock in the pre and post tap test phases.</p>}
        {anticholinergic && <Alert tone="warn">Anticholinergic use may lower cognitive scores.</Alert>}
        <table><tbody>
          {visible.map((t) => <tr key={t.id}>
            <td><b>{t.id === 'scales' && phase === 'screening' ? 'iNPHGS cognition (clinician rated)' : t.label}</b><br /><span className="muted small">{t.domain}{t.minutes !== undefined ? ` · ~${t.minutes} min` : ''}</span></td>
            <td>{session[t.id] ? <Badge tone="good">done</Badge> : <span className="muted small">–</span>}</td>
            <td><button className="secondary" onClick={() => startTest(t.id)} disabled={!patient}>{session[t.id] ? 'Redo' : 'Run'}</button></td>
          </tr>)}
        </tbody></table>
        {!patient && <Alert>Select a patient first.</Alert>}
      </Card>}

      {hasAny && !active && <Card title="Session results">
        <div className="grid3">
          {scored.stroop && <><Stat label="Stroop incongruent RT" value={fmt(scored.stroop.medianRtIncongruentMs as number, 0)} unit="ms" /><Stat label="Stroop interference" value={fmt(scored.stroop.interferenceMs as number, 0)} unit="ms" /><Stat label="Stroop errors" value={String(scored.stroop.errorsIncongruent)} /></>}
          {scored.tmt && <><Stat label="TMT-A" value={fmt(scored.tmt.tmtAS as number, 1)} unit="s" tone={scored.tmt.tmtAOver150sImpaired ? 'bad' : undefined} /><Stat label="TMT-B" value={fmt(scored.tmt.tmtBS as number, 1)} unit="s" tone={scored.tmt.tmtBOver300sImpaired ? 'bad' : undefined} /><Stat label="B − A" value={fmt(scored.tmt.bMinusAS as number, 1)} unit="s" /></>}
          {scored.oneBack && <><Stat label="One-back d′" value={fmt(scored.oneBack.dPrime as number, 2)} /><Stat label="One-back RT" value={fmt(scored.oneBack.medianRtMs as number, 0)} unit="ms" /><Stat label="One-back accuracy" value={`${((scored.oneBack.accuracy as number) * 100).toFixed(0)}%`} /></>}
          {scored.reactionTime && <><Stat label="Reaction time" value={fmt(scored.reactionTime.medianRtMs as number, 0)} unit="ms" /><Stat label="RT lapses" value={String(scored.reactionTime.lapses)} /></>}
          {scored.tapping && <><Stat label="Taps / 10 s" value={String(scored.tapping.taps10s)} /><Stat label="Alternating / 10 s" value={String(scored.tapping.alternatingTaps10s ?? '–')} /><Stat label="Tap interval CV" value={fmt(scored.tapping.itiCvPct as number, 1)} unit="%" /></>}
          {scored.fluency && <><Stat label="Phonemic fluency" value={String(scored.fluency.phonemicWords ?? '–')} /><Stat label="Semantic fluency" value={String(scored.fluency.semanticWords ?? '–')} tone={scored.fluency.semanticUnder15Impaired ? 'warn' : undefined} /></>}
          {scored.digitSpan && <><Stat label="Digit span fwd" value={String(scored.digitSpan.forward ?? '–')} /><Stat label="Digit span bwd" value={String(scored.digitSpan.backward ?? '–')} /></>}
          {scored.scales && <>{scored.scales.mmse != null && <Stat label="MMSE" value={String(scored.scales.mmse)} tone={scored.scales.mmseUnder24 ? 'warn' : undefined} />}{scored.scales.moca != null && <Stat label="MoCA" value={String(scored.scales.moca)} tone={scored.scales.mocaUnder26 ? 'warn' : undefined} />}{scored.scales.fab != null && <Stat label="FAB" value={String(scored.scales.fab)} />}{scored.scales.inphgsCognition != null && <Stat label="iNPHGS cognition" value={String(scored.scales.inphgsCognition)} unit="/4" />}{scored.scales.inphgsTotal != null && <Stat label="iNPHGS total" value={String(scored.scales.inphgsTotal)} unit="/12" />}</>}
          {session.ad8 && <Stat label="Adapted symptom checklist" value={String(session.ad8.score)} unit="/8 · not validated AD8" />}
          {session.miniCog && <Stat label="Mini Cog" value={miniCogDisplay(session.miniCog)} />}
        </div>
        {runConditions.length > 0 && <p className="muted small">Run conditions — {runConditions.join(' · ')}</p>}
        {comparison && <Alert tone={comparison.responderExecutive10pct ? 'good' : 'warn'}>Versus baseline: mean improvement {pct(comparison.meanImprovementPct)}, executive/psychomotor index {pct(comparison.executivePsychomotorImprovementPct)} ({comparison.responderExecutive10pct ? 'meets' : 'below'} the 10% improvement criterion).</Alert>}
        <div className="row" style={{ marginTop: 8 }}><button onClick={() => void save()}>Save session as {phaseLabel(phase)}</button><button className="secondary" onClick={() => setSession({})}>Discard</button></div>
      </Card>}

      {patient && history.length > 0 && !active && !pending && <Card title={`History · ${patient.code}`}>
        <table><tbody>{history.map((h) => {
          const conditions = NEEDS_CONDITIONS.flatMap((k) => {
            const r = h.payload.raw[k] as (StroopRaw | TmtRaw | OneBackRaw | FluencyRaw) | undefined
            return r?.ranAtMs != null ? [`${k} ${timeOfDay(r.ranAtMs)}${r.patientRested ? ' (rested)' : ''}`] : []
          })
          return (
          <tr key={h.id}>
            <td><b>{phaseLabel(h.phase)}</b><br /><span className="muted small">{dateStr(h.createdAt)}</span></td>
            <td className="small">{Object.keys(h.payload.raw).join(', ')}<br /><span className="muted">Stroop {fmt(h.payload.scored.stroop?.medianRtIncongruentMs as number, 0)} ms · TMT-B {fmt(h.payload.scored.tmt?.tmtBS as number, 0)} s · 1-back d′ {fmt(h.payload.scored.oneBack?.dPrime as number, 2)}{h.payload.raw.ad8 ? ` · Adapted checklist ${h.payload.raw.ad8.score}/8 (not validated AD8)` : ''}{h.payload.raw.miniCog ? ` · Mini Cog ${miniCogDisplay(h.payload.raw.miniCog)}` : ''}{conditions.length ? <><br />{conditions.join(' · ')}</> : ''}</span></td>
            <td><button className="secondary" onClick={() => { if (confirm('Delete record?')) void deleteRecord(h.id!).then(loadHistory) }}>✕</button></td>
          </tr>
        )})}</tbody></table>
        {(() => {
          const b = history.find((h) => phaseMatches(h.phase, 'pre_tap_test')), p = history.find((h) => h.phase === 'post_tap_test')
          if (!b || !p) return null
          const c = compareSessions(b.payload.scored, p.payload.scored)
          return <>
            <Alert tone={c.responderExecutive10pct ? 'good' : 'warn'}>Tap test cognition: executive/psychomotor improvement {pct(c.executivePsychomotorImprovementPct)} · mean improvement {pct(c.meanImprovementPct)}</Alert>
            <table><thead><tr><th>Metric</th><th>Pre</th><th>Post</th><th>Improvement</th></tr></thead><tbody>
              {Object.entries(c.changes).map(([k, v]) => <tr key={k}><td>{k}</td><td>{v.pre}</td><td>{v.post}</td><td style={{ color: v.improvementPct > 0 ? 'var(--good)' : 'var(--bad)' }}>{pct(v.improvementPct)}</td></tr>)}
            </tbody></table>
          </>
        })()}
      </Card>}

      {!active && !pending && <Card title="Reference">
        <Ref>Battery modelled on CoGNIT (Behrens 2014, computerised iNPH battery: memory, executive, attention, dexterity, speed) and the digital battery of Cai et al. 2025 (J Med Internet Res 27:e78399): one-back and Stroop performance improved after external lumbar drainage and predicted shunt outcome — the combined digital cognition + gait improvement separated shunt responders with AUC 0.92 vs 0.55 for traditional tests (DeLong P = .015), and higher combined improvement was associated with lower risk of an unfavorable outcome (adjusted OR 0.98, P = .03). Executive sub-functions (phonemic fluency, colour trails) improve after the tap test and separate iNPH from mimics (Laidet 2015). Serial tap test cognition (Kanemoto 2021). App-based TMT and Stroop correlate 0.77–0.89 with researcher-administered paper versions (Zhou et al., Behav Res 2025, Labs without Walls project). Trails here use 15 items; times are shorter than the 25-item paper test, so compare within patient.</Ref>
      </Card>}
    </>
  )
}
