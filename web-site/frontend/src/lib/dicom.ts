// Browser side DICOM decoding (uncompressed transfer syntaxes) with window/level to a canvas.
import dicomParser from 'dicom-parser'

export interface DecodedImage {
  width: number
  height: number
  pixels: Float32Array // modality LUT applied
  isDicom: boolean
  pixelSpacing: [number, number] | null
  modality: string
  sequenceHint: 'ct' | 't1' | 't2' | 'flair' | 'unknown'
  plane: 'axial' | 'coronal' | 'sagittal' | 'unknown'
  windowCenter: number
  windowWidth: number
  header: Record<string, string>
  frames: number
  compressed?: boolean
}

export function looksLikeDicom(bytes: Uint8Array, name: string): boolean {
  if (bytes.length > 132 && String.fromCharCode(bytes[128], bytes[129], bytes[130], bytes[131]) === 'DICM') return true
  return /\.(dcm|dicom|ima)$/i.test(name)
}

const UNCOMPRESSED = new Set(['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', '1.2.840.10008.1.2.2', '1.2.840.10008.1.2.1.99'])

export function decodeDicom(bytes: Uint8Array, frame = 0): DecodedImage {
  const ds = dicomParser.parseDicom(bytes)
  const str = (tag: string) => (ds.string(tag) ?? '').trim()
  const rows = ds.uint16('x00280010') ?? 0
  const cols = ds.uint16('x00280011') ?? 0
  const bits = ds.uint16('x00280100') ?? 16
  const signed = (ds.uint16('x00280103') ?? 0) === 1
  const spp = ds.uint16('x00280002') ?? 1
  const frames = parseInt(str('x00280008') || '1', 10) || 1
  const slope = parseFloat(str('x00281053') || '1') || 1
  const intercept = parseFloat(str('x00281052') || '0') || 0
  const photometric = str('x00280004')
  const ts = str('x00020010')
  const modality = str('x00080060') || 'OT'
  const header: Record<string, string> = {
    PatientID: str('x00100020'), StudyDate: str('x00080020'), Modality: modality, SeriesDescription: str('x0008103e'),
    SliceThickness: str('x00180050'), Manufacturer: str('x00080070'), TransferSyntax: ts, Rows: String(rows), Columns: String(cols),
  }
  const pixelEl = ds.elements.x7fe00010
  const compressed = !!ts && !UNCOMPRESSED.has(ts)
  const pixels = new Float32Array(rows * cols)
  if (pixelEl && !compressed && rows && cols) {
    const frameLen = rows * cols * spp * (bits / 8)
    const offset = pixelEl.dataOffset + Math.min(frame, frames - 1) * frameLen
    const buf = bytes.buffer.slice(bytes.byteOffset + offset, bytes.byteOffset + offset + frameLen)
    let src: ArrayLike<number>
    if (bits === 8) src = new Uint8Array(buf)
    else if (signed) src = new Int16Array(buf)
    else src = new Uint16Array(buf)
    if (spp === 1) for (let i = 0; i < rows * cols; i++) pixels[i] = src[i] * slope + intercept
    else for (let i = 0; i < rows * cols; i++) pixels[i] = ((src[i * spp] + src[i * spp + 1] + src[i * spp + 2]) / 3) * slope + intercept
    if (photometric === 'MONOCHROME1') { let mx = -Infinity; for (const v of pixels) mx = Math.max(mx, v); for (let i = 0; i < pixels.length; i++) pixels[i] = mx - pixels[i] }
  }
  const ps = str('x00280030').split('\\').map(parseFloat)
  const pixelSpacing: [number, number] | null = ps.length === 2 && ps.every((v) => !Number.isNaN(v)) ? [ps[0], ps[1]] : null
  const iop = str('x00200037').split('\\').map(parseFloat)
  let plane: DecodedImage['plane'] = 'unknown'
  if (iop.length === 6 && iop.every((v) => !Number.isNaN(v))) {
    const nx = iop[1] * iop[5] - iop[2] * iop[4], ny = iop[2] * iop[3] - iop[0] * iop[5], nz = iop[0] * iop[4] - iop[1] * iop[3]
    const ax = [Math.abs(nx), Math.abs(ny), Math.abs(nz)]
    const i = ax.indexOf(Math.max(...ax))
    plane = (['sagittal', 'coronal', 'axial'] as const)[i]
  }
  const desc = `${str('x0008103e')} ${str('x00181030')} ${str('x00180024')}`.toLowerCase()
  let sequenceHint: DecodedImage['sequenceHint'] = 'unknown'
  if (modality === 'CT') sequenceHint = 'ct'
  else if (desc.includes('flair')) sequenceHint = 'flair'
  else if (desc.includes('t2')) sequenceHint = 't2'
  else if (desc.includes('t1') || desc.includes('mprage')) sequenceHint = 't1'
  let wc = parseFloat(str('x00281050').split('\\')[0])
  let ww = parseFloat(str('x00281051').split('\\')[0])
  if (Number.isNaN(wc) || Number.isNaN(ww) || ww <= 0) {
    if (sequenceHint === 'ct') { wc = 40; ww = 80 } else { const r = robustRange(pixels); wc = (r[0] + r[1]) / 2; ww = Math.max(1, r[1] - r[0]) }
  }
  return { width: cols, height: rows, pixels, isDicom: true, pixelSpacing, modality, sequenceHint, plane, windowCenter: wc, windowWidth: ww, header, frames, compressed }
}

export function robustRange(p: Float32Array): [number, number] {
  const step = Math.max(1, Math.floor(p.length / 20000))
  const s: number[] = []
  for (let i = 0; i < p.length; i += step) s.push(p[i])
  s.sort((a, b) => a - b)
  return [s[Math.floor(s.length * 0.01)], s[Math.floor(s.length * 0.995)]]
}

export async function decodeRaster(file: File): Promise<DecodedImage> {
  const bmp = await createImageBitmap(file)
  const c = document.createElement('canvas')
  c.width = bmp.width; c.height = bmp.height
  const ctx = c.getContext('2d')!
  ctx.drawImage(bmp, 0, 0)
  const d = ctx.getImageData(0, 0, c.width, c.height).data
  const pixels = new Float32Array(c.width * c.height)
  for (let i = 0; i < pixels.length; i++) pixels[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3
  return { width: c.width, height: c.height, pixels, isDicom: false, pixelSpacing: null, modality: 'PHOTO', sequenceHint: 'unknown', plane: 'unknown', windowCenter: 128, windowWidth: 256, header: {}, frames: 1 }
}

export function renderToCanvas(img: DecodedImage, canvas: HTMLCanvasElement, wc = img.windowCenter, ww = img.windowWidth): void {
  canvas.width = img.width; canvas.height = img.height
  const ctx = canvas.getContext('2d')!
  const out = ctx.createImageData(img.width, img.height)
  const lo = wc - ww / 2
  for (let i = 0; i < img.pixels.length; i++) {
    const v = Math.max(0, Math.min(255, ((img.pixels[i] - lo) / ww) * 255))
    out.data[i * 4] = v; out.data[i * 4 + 1] = v; out.data[i * 4 + 2] = v; out.data[i * 4 + 3] = 255
  }
  ctx.putImageData(out, 0, 0)
}
