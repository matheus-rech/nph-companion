import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { parseBrain4carePdfText } from './brain4carePdfText'

GlobalWorkerOptions.workerSrc = workerUrl

export async function readBrain4carePdf(file: File) {
  if (file.size > 12 * 1024 * 1024) throw new Error('Choose a PDF no larger than 12 MB.')
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), useWorkerFetch: false })
  try {
    const doc = await task.promise
    if (doc.numPages > 30) throw new Error('Choose a report of 30 pages or fewer.')
    const pages: string[] = []
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum)
      const { items } = await page.getTextContent()
      let pageText = ''
      let previousY: number | null = null
      for (const item of items) {
        if (!('str' in item)) continue
        const y = item.transform[5] as number
        if (previousY !== null && Math.abs(previousY - y) > 2 && !pageText.endsWith('\n')) pageText += '\n'
        pageText += item.str + (item.hasEOL ? '\n' : ' ')
        previousY = y
      }
      pages.push(pageText)
      page.cleanup()
    }
    const { positions, ambiguous } = parseBrain4carePdfText(pages)
    if (!positions.length) throw new Error(ambiguous.length
      ? 'This PDF contains conflicting values by position. Check the report and enter the values manually.'
      : 'No clearly labelled position and P2/P1 value found in the PDF text. Use manual entry for scanned or unsupported layouts.')
    return { positions, method: 'local', filename: file.name, summary: ambiguous.length
      ? 'Conflicting rows were skipped. Compare all values with the original report before saving.'
      : 'Read on this device. Compare the values with the original report before saving.' }
  } finally {
    await task.destroy()
  }
}
