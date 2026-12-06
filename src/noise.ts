// ---------- colors ----------
export type RGB = [number, number, number]

export type ColorStop = {
  color: string
  pos: number
}

export type NoiseParams = {
  res: number
  seed: number
  scale: number
  octaves: number
  offsetX: number
  offsetY: number
  contrast: number
  steps: number
  persistence: number
  lacunarity: number
}

export type Corners = {
  topLeft?: number
  topRight?: number
  bottomRight?: number
  bottomLeft?: number
}

export type BezierHandle = {
  x: number
  y: number
}

export type CutCorner = 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft'

export type CornerCut = {
  corner: CutCorner | null
  handle1: BezierHandle
  handle2: BezierHandle
}

let ctx: CanvasRenderingContext2D | null

export function parseColor(str: string): RGB | null {
  if (!str) return null
  ctx = ctx || document.createElement('canvas').getContext('2d')
  if (!ctx) return null
  let s = str.trim()
  if (/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) s = '#' + s
  ctx.fillStyle = '#010203'
  ctx.fillStyle = s
  if (ctx.fillStyle === '#010203') {
    ctx.fillStyle = '#040506'
    ctx.fillStyle = s
    if (ctx.fillStyle === '#040506') return null
  }
  const c = ctx.fillStyle
  if (c[0] === '#') {
    return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as RGB
  }
  const channels = c.match(/[\d.]+/g)
  return channels
    ? (channels.slice(0, 3).map((n) => Math.round(Number(n))) as RGB)
    : null
}

export const toHex = (rgb: readonly number[]) =>
  '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('')

// Splits "red, #00f  rgb(1, 2, 3)" into separate color strings
export function splitColors(text: string): string[] {
  return text.split(/[;\n]+|,(?![^(]*\))|\s+(?![^(]*\))/).map((t) => t.trim()).filter(Boolean)
}

function buildLut(stops: readonly ColorStop[]): Uint8ClampedArray {
  const s = stops
    .map((x) => ({ p: x.pos, c: parseColor(x.color) || [0, 0, 0] }))
    .sort((a, b) => a.p - b.p)
  const lut = new Uint8ClampedArray(256 * 3)
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * 100
    let a = s[0], b = s[s.length - 1]
    if (t <= s[0].p) b = a
    else if (t >= b.p) a = b
    else for (let k = 0; k < s.length - 1; k++) if (t >= s[k].p && t <= s[k + 1].p) { a = s[k]; b = s[k + 1]; break }
    const f = b.p === a.p ? 0 : (t - a.p) / (b.p - a.p)
    for (let k = 0; k < 3; k++) lut[i * 3 + k] = a.c[k] + (b.c[k] - a.c[k]) * f
  }
  return lut
}

// ---------- noise ----------
function mulberry32(a: number): () => number {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makePerm(seed: number): Uint8Array {
  const r = mulberry32(seed)
  const p = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]]
  }
  const perm = new Uint8Array(512)
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255]
  return perm
}

const G: readonly (readonly [number, number])[] = [
  [1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1],
]
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)
const lerp = (a: number, b: number, t: number): number => a + t * (b - a)

function perlin(perm: Uint8Array, x: number, y: number): number {
  const X = Math.floor(x), Y = Math.floor(y)
  x -= X; y -= Y
  const xi = X & 255, yi = Y & 255
  const g00 = G[perm[perm[xi] + yi] & 7]
  const g10 = G[perm[perm[xi + 1] + yi] & 7]
  const g01 = G[perm[perm[xi] + yi + 1] & 7]
  const g11 = G[perm[perm[xi + 1] + yi + 1] & 7]
  const n00 = g00[0] * x + g00[1] * y
  const n10 = g10[0] * (x - 1) + g10[1] * y
  const n01 = g01[0] * x + g01[1] * (y - 1)
  const n11 = g11[0] * (x - 1) + g11[1] * (y - 1)
  const u = fade(x), v = fade(y)
  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v)
}

export function renderNoise(
  canvas: HTMLCanvasElement,
  p: NoiseParams,
  stops: readonly ColorStop[],
  corners: Corners = {},
  cut: CornerCut = { corner: null, handle1: { x: 0.33, y: 0.33 }, handle2: { x: 0.66, y: 0.66 } },
): void {
  const n = p.res
  if (canvas.width !== n) { canvas.width = n; canvas.height = n }
  const c = canvas.getContext('2d')
  if (!c) throw new Error('Could not get a 2D canvas context')
  const img = c.createImageData(n, n)
  const d = img.data
  const perm = makePerm(p.seed)
  const lut = buildLut(stops)
  let i = 0
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let sum = 0, max = 0, amp = 1, f = p.scale / n
      for (let o = 0; o < p.octaves; o++) {
        sum += amp * perlin(perm, (x + 0.5) * f + p.offsetX, (y + 0.5) * f + p.offsetY)
        max += amp; amp *= p.persistence; f *= p.lacunarity
      }
      let v = (sum / max) * 1.41 * 0.5 * p.contrast + 0.5
      v = v < 0 ? 0 : v > 1 ? 1 : v
      if (p.steps > 1) v = Math.min(p.steps - 1, Math.floor(v * p.steps)) / (p.steps - 1)
      const k = Math.round(v * 255) * 3
      d[i++] = lut[k]; d[i++] = lut[k + 1]; d[i++] = lut[k + 2]; d[i++] = 255
    }
  }
  const [tl, tr, br, bl] = [
    corners.topLeft || 0,
    corners.topRight || 0,
    corners.bottomRight || 0,
    corners.bottomLeft || 0,
  ].map((radius) => n * radius / 100)

  if (!(tl || tr || br || bl) && !cut.corner) {
    c.putImageData(img, 0, 0)
    return
  }

  const image = document.createElement('canvas')
  image.width = n
  image.height = n
  const imageContext = image.getContext('2d')
  if (!imageContext) throw new Error('Could not get a 2D canvas context')
  imageContext.putImageData(img, 0, 0)

  c.clearRect(0, 0, n, n)
  c.save()
  c.beginPath()

  if (cut.corner) {
    const h1 = { x: cut.handle1.x * n, y: cut.handle1.y * n }
    const h2 = { x: cut.handle2.x * n, y: cut.handle2.y * n }
    if (cut.corner === 'topLeft') {
      c.moveTo(n, 0)
      c.bezierCurveTo(h1.x, h1.y, h2.x, h2.y, 0, n)
      c.lineTo(n, n)
    } else if (cut.corner === 'topRight') {
      c.moveTo(0, 0)
      c.bezierCurveTo(h1.x, h1.y, h2.x, h2.y, n, n)
      c.lineTo(0, n)
    } else if (cut.corner === 'bottomRight') {
      c.moveTo(0, 0)
      c.lineTo(n, 0)
      c.bezierCurveTo(h1.x, h1.y, h2.x, h2.y, 0, n)
    } else {
      c.moveTo(n, 0)
      c.lineTo(n, n)
      c.bezierCurveTo(h1.x, h1.y, h2.x, h2.y, 0, 0)
    }
    c.closePath()
  } else {
  c.moveTo(tl, 0)
  c.lineTo(n - tr, 0)
  c.quadraticCurveTo(n, 0, n, tr)
  c.lineTo(n, n - br)
  c.quadraticCurveTo(n, n, n - br, n)
  c.lineTo(bl, n)
  c.quadraticCurveTo(0, n, 0, n - bl)
  c.lineTo(0, tl)
  c.quadraticCurveTo(0, 0, tl, 0)
  c.closePath()
  }
  c.clip()
  c.drawImage(image, 0, 0)
  c.restore()
}
