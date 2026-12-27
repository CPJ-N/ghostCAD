// Works out how the bodies of a part come apart, from their meshes alone.
const cells = 128
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const minus = (a, b) => a.map((v, i) => v - b[i])
const axes = [
  [0, 0, 1],
  [0, 0, -1],
  [0, -1, 0],
  [0, 1, 0],
  [1, 0, 0],
  [-1, 0, 0],
]

// Look along a direction and note where each body starts and ends in every cell.
function scan({ vertices: p, triangles: t }, d, middle, reach) {
  const u = Math.abs(d[2]) < 0.9 ? [-d[1], d[0], 0] : [d[2], 0, -d[0]]
  const size = Math.hypot(...u)
  u.forEach((v, i) => (u[i] = v / size))
  const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]
  const near = new Float32Array(cells * cells).fill(Infinity)
  const far = new Float32Array(cells * cells).fill(-Infinity)
  const corner = (k) => {
    const q = [p[k * 3] - middle[0], p[k * 3 + 1] - middle[1], p[k * 3 + 2] - middle[2]]
    return [(dot(q, u) / reach + 0.5) * cells, (dot(q, v) / reach + 0.5) * cells, dot(q, d)]
  }
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [corner(t[i]), corner(t[i + 1]), corner(t[i + 2])]
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (Math.abs(area) < 1e-9) continue
    const x1 = Math.floor(Math.max(a[0], b[0], c[0])),
      y1 = Math.floor(Math.max(a[1], b[1], c[1]))
    for (let y = Math.ceil(Math.min(a[1], b[1], c[1])); y <= y1; y++)
      for (let x = Math.ceil(Math.min(a[0], b[0], c[0])); x <= x1; x++) {
        const f = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area
        const g = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area
        if (f < 0 || g < 0 || f + g > 1) continue
        const depth = a[2] + f * (b[2] - a[2]) + g * (c[2] - a[2])
        const j = y * cells + x
        if (depth < near[j]) near[j] = depth
        if (depth > far[j]) far[j] = depth
      }
  }
  let count = 0,
    start = Infinity,
    end = -Infinity
  for (let j = 0; j < near.length; j++) {
    if (near[j] === Infinity) continue
    count++
    start = Math.min(start, near[j])
    end = Math.max(end, far[j])
  }
  return { near, far, count, start, end }
}

// Gives every body the offset that takes it off the body it is attached to:
// straight off the face it sits on, if nothing built before it is in the way.
// Bodies marked small are remnants and stay with what they touch.
export function explode(pieces) {
  if (pieces.length < 2) return pieces.map((p) => ({ ...p, whole: p.dimensions, offset: [0, 0, 0] }))
  const low = [0, 1, 2].map((i) => Math.min(...pieces.map((p) => p.center[i] - p.dimensions[i] / 2)))
  const high = [0, 1, 2].map((i) => Math.max(...pieces.map((p) => p.center[i] + p.dimensions[i] / 2)))
  const middle = low.map((v, i) => (v + high[i]) / 2)
  const reach = Math.hypot(...minus(high, low)) * 1.02
  const gap = Math.max(...minus(high, low)) * 0.22
  const slack = 0.1 + reach * 0.002
  const scans = new Map()
  const look = (i, d) => {
    const key = i + ' ' + d
    if (!scans.has(key)) scans.set(key, scan(pieces[i], d, middle, reach))
    return scans.get(key)
  }
  // How much of body i rests on body k, seen along d.
  const contact = (i, k, d) => {
    const own = look(i, d),
      other = look(k, d)
    let n = 0
    for (let j = 0; j < own.near.length; j++) if (Math.abs(own.near[j] - other.far[j]) < slack) n++
    return n
  }
  const blocked = (i, d) => {
    const own = look(i, d)
    let n = 0
    for (let j = 0; j < own.near.length; j++) {
      if (own.near[j] === Infinity) continue
      for (let k = 0; k < i; k++)
        if (look(k, d).far[j] > own.near[j] + slack) {
          n++
          break
        }
    }
    return n > own.count * 0.05
  }
  const placed = [{ offset: [0, 0, 0], level: 0 }]
  for (let i = 1; i < pieces.length; i++) {
    const { center, small } = pieces[i]
    const grips = Array.from({ length: i }, (_, k) => axes.map((d) => contact(i, k, d)))
    const touching = grips
      .map((grip, k) => ({ k, grip: grip.reduce((a, b) => a + b, 0) }))
      .filter(({ grip }) => grip > 3)
      .sort((a, b) => placed[b.k].level - placed[a.k].level || b.grip - a.grip)
    const k = touching[0]?.k ?? 0
    const parent = placed[k]
    if (small) {
      placed.push(parent)
      continue
    }
    const away = minus(center, pieces[k].center)
    const lean = (d) => dot(away, d) / (Math.hypot(...away) || 1)
    const rate = (d, grip) => ({
      d,
      free: !blocked(i, d),
      score: grip / (look(i, d).count || 1) + 0.1 * lean(d),
    })
    const options = axes.map((d, a) => rate(d, grips[k][a]))
    const best = () =>
      options.reduce((a, b) => ((b.free - a.free || b.score - a.score || lean(b.d) - lean(a.d)) > 0 ? b : a))
    // Something on the side of a shaft leaves at an angle.
    if (best().score < 0.9 && pieces.length <= 40)
      for (const skip of [2, 1, 0]) {
        const d = away.map((v, a) => (a === skip ? 0 : v))
        const size = Math.hypot(...d)
        if (size < slack || Math.max(...d.map(Math.abs)) > size * 0.985) continue
        d.forEach((v, a) => (d[a] = v / size))
        options.push(rate(d, contact(i, k, d)))
      }
    const { d } = best()
    const travel = Math.max(0, look(k, d).end - look(i, d).start) + gap
    placed.push({ offset: parent.offset.map((v, a) => v + d[a] * travel), level: parent.level + 1 })
  }
  const whole = minus(high, low)
  return pieces.map((p, i) => ({ ...p, whole, offset: placed[i].offset }))
}

const joined = new WeakMap()
// One mesh of all pieces, moved apart by an amount from 0 to 1.
export function spread(pieces, amount) {
  if (!joined.has(pieces)) {
    const total = (key) => pieces.reduce((n, p) => n + p[key].length, 0)
    const normals = new Float32Array(total('normals')),
      triangles = new Uint32Array(total('triangles'))
    let n = 0,
      t = 0
    for (const p of pieces) {
      normals.set(p.normals, n)
      for (const index of p.triangles) triangles[t++] = index + n / 3
      n += p.normals.length
    }
    joined.set(pieces, { normals, triangles })
  }
  const { normals, triangles } = joined.get(pieces)
  const vertices = new Float32Array(normals.length)
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  let n = 0
  for (const { vertices: v, offset, center, dimensions } of pieces) {
    for (let i = 0; i < v.length; i++) vertices[n++] = v[i] + offset[i % 3] * amount
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(low[i], center[i] - dimensions[i] / 2 + offset[i] * amount)
      high[i] = Math.max(high[i], center[i] + dimensions[i] / 2 + offset[i] * amount)
    }
  }
  return {
    vertices,
    normals,
    triangles,
    dimensions: minus(high, low),
    center: low.map((v, i) => (v + high[i]) / 2),
    pieces,
    amount,
  }
}
