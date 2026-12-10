import { interpret } from './icp'

type Position = 'lying' | 'sitting' | 'standing'

export type Brain4carePdfRow = {
  position: Position
  p2p1: number
  ttp: number | null
  heart_rate: number | null
  duration_min: number | null
  compliance_status: string
  interpretation: string
}

const heading = /^\s*(?:(?:position|posicao)\s*[:=-]?\s*)?(lying(?:\s+down)?|supine|deitad[oa]|decubito(?:\s+dorsal)?|sitting|seated|sentad[oa]|standing|upright|em\s+pe)(?=$|[\s:–-])/i
const fields = {
  ratio: /\bp\s*2\s*(?:\/|:|\b(?:over|sobre)\b|\s)\s*p\s*1\b\s*(?:ratio\b)?\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,5})?)(?![.,\d])/gi,
  ttp: /\b(?:ttp|time\s+to\s+peak|tempo\s+(?:ate|para)\s+(?:o\s+)?pico)\b\s*(?:\(s\))?\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,5})?)(?![.,\d])/gi,
  heart: /\b(?:hr|heart\s+rate|frequencia\s+cardiaca|fc)\b\s*(?:\(bpm\))?\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,5})?)(?![.,\d])/gi,
  duration: /\b(?:duration|duracao|recording\s+time)\b\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,5})?)\s*(?:min(?:utos?|utes?)?\b|(?=$))/gi,
}

function values(section: string, expr: RegExp): number[] {
  return [...new Set(Array.from(section.matchAll(expr), (match) => Number(match[1].replace(',', '.'))).filter(Number.isFinite))]
}

function normalPosition(label: string): Position {
  if (/^(lying|supine|deitad|decubito)/i.test(label)) return 'lying'
  return /^(sitting|seated|sentad)/i.test(label) ? 'sitting' : 'standing'
}

/** Extract only explicitly labelled values in positional blocks. Never guess table columns. */
export function parseBrain4carePdfText(pages: readonly string[]) {
  const rows: Brain4carePdfRow[] = []
  const conflicting = new Set<Position>()
  for (const page of pages) {
    let position: Position | null = null
    let lines: string[] = []
    const finish = () => {
      if (!position) return
      const section = lines.join('\n')
      const ratio = values(section, fields.ratio)
      if (!ratio.length) return
      const [ttpList, heartList, durationList] = [fields.ttp, fields.heart, fields.duration].map((field) => values(section, field))
      if (ratio.length !== 1 || ttpList.length > 1 || heartList.length > 1 || durationList.length > 1) {
        conflicting.add(position)
        return
      }
      const p2p1 = ratio[0]
      if (p2p1 <= 0) return
      const ttp = ttpList[0] ?? null
      const [interpretation, compliance_status] = interpret(p2p1, ttp)
      rows.push({ position, p2p1, ttp, heart_rate: heartList[0] ?? null, duration_min: durationList[0] ?? null, compliance_status, interpretation })
    }

    for (const raw of page.normalize('NFD').replace(/\p{Diacritic}/gu, '').split(/\r?\n/)) {
      const match = raw.match(heading)
      if (match) {
        finish()
        position = normalPosition(match[1])
        lines = [raw.slice(match[0].length)]
      } else if (!raw.trim() || /^\s*(summary|resumo|conclusion|conclusao|overall|total|signature|assinatura)\b/i.test(raw)) {
        finish()
        position = null
        lines = []
      } else if (position && lines.length < 6) lines.push(raw)
    }
    finish()
  }

  const positions = rows.filter((row, i) => {
    const same = rows.filter((r) => r.position === row.position)
    if (same.some((r) => JSON.stringify(r) !== JSON.stringify(row))) conflicting.add(row.position)
    return !conflicting.has(row.position) && rows.findIndex((r) => r.position === row.position) === i
  })
  return { positions, ambiguous: [...conflicting] }
}
