import React from 'react'

export function Card({ title, children, className = '' }: { title?: string; children: React.ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{title && <h2>{title}</h2>}{children}</section>
}

export function Stat({ label, value, unit, tone }: { label: string; value: string | number | null | undefined; unit?: string; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <div className="v">{value === null || value === undefined || value === '' ? '–' : value}{unit && value !== null && value !== undefined ? <span className="small muted"> {unit}</span> : null}</div>
      <div className="l">{label}</div>
    </div>
  )
}

export function Badge({ tone, children }: { tone?: 'good' | 'warn' | 'bad'; children: React.ReactNode }) {
  return <span className={`badge ${tone ?? ''}`}>{children}</span>
}

export function Alert({ tone = 'warn', children }: { tone?: 'warn' | 'bad' | 'good' | 'info'; children: React.ReactNode }) {
  return <div className={`alert ${tone}`}>{children}</div>
}

export function Ref({ children }: { children: React.ReactNode }) {
  return <p className="ref">{children}</p>
}

export function fmt(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '–'
  return v.toFixed(digits)
}

export function pct(v: number | null | undefined): string {
  if (v === null || v === undefined) return '–'
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`
}

export function dateStr(ts: number): string {
  return new Date(ts).toLocaleString()
}
