// Minimal responsive SVG line chart with optional vertical markers and shaded spans.
export interface Series { x: number[]; y: number[]; color?: string; label?: string; width?: number }
export interface Marker { x: number; color?: string; label?: string }
export interface Span { from: number; to: number; color: string; label?: string }

export function LineChart({ series, markers = [], spans = [], height = 160, yLabel, xLabel, points = [] }: {
  series: Series[]; markers?: Marker[]; spans?: Span[]; height?: number; yLabel?: string; xLabel?: string; points?: { x: number; y: number; color?: string; label?: string }[]
}) {
  const w = 640, h = height, padL = 40, padR = 8, padT = 10, padB = 24
  const allX = series.flatMap((s) => s.x), allY = series.flatMap((s) => s.y).filter((v) => Number.isFinite(v))
  if (!allX.length || !allY.length) return <div className="muted small">no data</div>
  const xMin = Math.min(...allX), xMax = Math.max(...allX)
  let yMin = Math.min(...allY), yMax = Math.max(...allY)
  if (yMax === yMin) { yMax += 1; yMin -= 1 }
  const pad = (yMax - yMin) * 0.08
  yMin -= pad; yMax += pad
  const sx = (x: number) => padL + ((x - xMin) / (xMax - xMin || 1)) * (w - padL - padR)
  const sy = (y: number) => padT + (1 - (y - yMin) / (yMax - yMin)) * (h - padT - padB)
  const path = (s: Series) => s.x.map((x, i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(s.y[i]).toFixed(1)}`).join(' ')
  const ticksY = [yMin + pad, (yMin + yMax) / 2, yMax - pad]
  const ticksX = [xMin, (xMin + xMax) / 2, xMax]
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
      {spans.map((sp, i) => <rect key={i} x={sx(sp.from)} y={padT} width={Math.max(1, sx(sp.to) - sx(sp.from))} height={h - padT - padB} fill={sp.color} opacity={0.18} />)}
      {ticksY.map((t, i) => <g key={i}><line x1={padL} x2={w - padR} y1={sy(t)} y2={sy(t)} stroke="#334155" strokeWidth={0.5} /><text x={padL - 4} y={sy(t) + 3} fontSize={9} fill="#94a3b8" textAnchor="end">{t.toFixed(Math.abs(t) < 10 ? 2 : 0)}</text></g>)}
      {ticksX.map((t, i) => <text key={i} x={sx(t)} y={h - 8} fontSize={9} fill="#94a3b8" textAnchor="middle">{t.toFixed(1)}</text>)}
      {series.map((s, i) => <path key={i} d={path(s)} fill="none" stroke={s.color ?? '#38bdf8'} strokeWidth={s.width ?? 1.5} />)}
      {markers.map((m, i) => <g key={i}><line x1={sx(m.x)} x2={sx(m.x)} y1={padT} y2={h - padB} stroke={m.color ?? '#fbbf24'} strokeWidth={1} strokeDasharray="3 2" />{m.label && <text x={sx(m.x) + 2} y={padT + 9} fontSize={9} fill={m.color ?? '#fbbf24'}>{m.label}</text>}</g>)}
      {points.map((p, i) => <g key={i}><circle cx={sx(p.x)} cy={sy(p.y)} r={4} fill={p.color ?? '#a3e635'} />{p.label && <text x={sx(p.x) + 5} y={sy(p.y) - 5} fontSize={10} fill={p.color ?? '#a3e635'}>{p.label}</text>}</g>)}
      {yLabel && <text x={4} y={padT + 8} fontSize={9} fill="#94a3b8">{yLabel}</text>}
      {xLabel && <text x={w - padR} y={h - 8} fontSize={9} fill="#94a3b8" textAnchor="end">{xLabel}</text>}
    </svg>
  )
}
