import { gearProfile } from '../cad/library.mjs'
import { centerline, threadDepth } from '../cad/path.mjs'

// The edges of one step as lines in space, to show which one is selected. This
// needs no CAD kernel, so it follows every key press.
const turn = Math.PI * 2
const round = Array.from({ length: 49 }, (_, i) => (i / 48) * turn)
const circle = (r, z = 0, [x, y] = [0, 0]) => round.map((a) => [x + r * Math.cos(a), y + r * Math.sin(a), z])

// A rectangle with rounded corners, or an obround if the corners meet.
function rectangle(width, depth, corner = 0, z = 0, [x, y] = [0, 0]) {
  const points = []
  for (const [k, sx, sy] of [
    [0, 1, 1],
    [1, -1, 1],
    [2, -1, -1],
    [3, 1, -1],
  ])
    for (let i = 0; i <= (corner ? 8 : 0); i++) {
      const a = ((k + i / 8) * Math.PI) / 2
      points.push([
        x + sx * (width / 2 - corner) + corner * Math.cos(a),
        y + sy * (depth / 2 - corner) + corner * Math.sin(a),
        z,
      ])
    }
  return [...points, points[0]]
}

// Points along a closed outline of lines and arcs. An arc is [x, y, via x, via y].
function trace(points) {
  const result = [points[0].slice(0, 2)]
  for (const [x, y, a, b] of points.slice(1)) {
    const [px, py] = result.at(-1)
    const d = a === undefined ? 0 : 2 * (px * (b - y) + a * (y - py) + x * (py - b))
    if (Math.abs(d) > 1e-9) {
      const [p, v, e] = [px * px + py * py, a * a + b * b, x * x + y * y]
      const cx = (p * (b - y) + v * (y - py) + e * (py - b)) / d
      const cy = (p * (x - a) + v * (px - x) + e * (a - px)) / d
      const r = Math.hypot(px - cx, py - cy)
      const start = Math.atan2(py - cy, px - cx)
      const along = (u, w) => (Math.atan2(w - cy, u - cx) - start + 2 * turn) % turn
      const sweep = along(a, b) < along(x, y) ? along(x, y) : along(x, y) - turn
      for (let i = 1; i < 24; i++) {
        const angle = start + (sweep * i) / 24
        result.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)])
      }
    }
    result.push([x, y])
  }
  return [...result, result[0]]
}

// Two equal loops and the lines between them.
function extrude(loop, height, corners) {
  const at = (z) => (p) => [p[0], p[1], z]
  return [
    loop.map(at(-height / 2)),
    loop.map(at(height / 2)),
    ...corners.map((p) => [at(-height / 2)(p), at(height / 2)(p)]),
  ]
}

// The same between a loop and its turned and scaled copy, in slices along Z.
function twisted(loop, { height, twist = 0, taper = 1 }, corners) {
  if (!twist && taper === 1) return extrude(loop, height, corners)
  const steps = Math.max(1, Math.ceil(Math.abs(twist) / 7.5))
  const at = (t) => (p) => {
    const a = (twist * t * Math.PI) / 180
    const s = 1 + (taper - 1) * t
    return [
      s * (p[0] * Math.cos(a) - p[1] * Math.sin(a)),
      s * (p[0] * Math.sin(a) + p[1] * Math.cos(a)),
      (t - 0.5) * height,
    ]
  }
  return [
    loop.map(at(0)),
    loop.map(at(1)),
    ...corners.map((p) => Array.from({ length: steps + 1 }, (_, i) => at(i / steps)(p))),
  ]
}

// A circle around a direction in space.
function ring(center, radius, dir) {
  const least = dir.map(Math.abs).indexOf(Math.min(...dir.map(Math.abs)))
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const side = cross(
    dir,
    [0, 1, 2].map((k) => (k === least ? 1 : 0)),
  )
  const size = Math.hypot(...side)
  const u = side.map((v) => v / size)
  const v = cross(dir, u)
  return round.map((a) => center.map((c, k) => c + radius * (Math.cos(a) * u[k] + Math.sin(a) * v[k])))
}
const between = (a, b) => {
  const d = b.map((v, k) => v - a[k])
  const size = Math.hypot(...d)
  return d.map((v) => v / size)
}

const quarters = (loop) => [0, 12, 24, 36].map((i) => loop[i])

function shape(op) {
  const { type, size, radius, height, corner, points, sections } = op
  switch (type) {
    case 'gear': {
      const pts = gearProfile(op)
      return extrude(
        [...pts, pts[0]],
        height,
        pts.filter((_, i) => i % 16 === 0),
      )
    }
    case 'box': {
      const loop = rectangle(size[0], size[1], corner)
      return extrude(loop, size[2], corner ? [0, 9, 18, 27].map((i) => loop[i + 4]) : loop.slice(0, 4))
    }
    case 'slot': {
      const loop = rectangle(size[0], size[1], Math.min(size[0], size[1]) / 2)
      return extrude(
        loop,
        size[2],
        [0, 9, 18, 27].map((i) => loop[i]),
      )
    }
    case 'cylinder': {
      const loop = circle(radius)
      return extrude(loop, height, quarters(loop))
    }
    case 'sphere': {
      const loop = circle(radius)
      return [loop, loop.map(([x, y]) => [x, 0, y]), loop.map(([x, y]) => [0, x, y])]
    }
    case 'profile':
      return twisted(trace(points), op, points)
    case 'polygon': {
      const r = op.width / 2 / Math.cos(Math.PI / op.sides)
      const loop = Array.from({ length: op.sides }, (_, i) => {
        const a = (i / op.sides) * turn
        return [r * Math.cos(a), r * Math.sin(a)]
      })
      return twisted([...loop, loop[0]], op, loop)
    }
    case 'thread': {
      const turns = height / op.pitch
      const steps = Math.ceil(turns * 24)
      const crest = Array.from({ length: steps + 1 }, (_, i) => {
        const a = (i / steps) * turns * turn
        return [radius * Math.cos(a), radius * Math.sin(a), (i / steps - 0.5) * height]
      })
      const root = radius - threadDepth(op.pitch)
      return [circle(root, -height / 2), circle(root, height / 2), crest]
    }
    case 'tube': {
      const { path } = op
      const line = centerline(path, op.bend)
      if (!line) return [path]
      const middle = [line.start]
      const rings = [ring(path[0], radius, between(path[0], path[1]))]
      for (const { to, via } of line.runs) {
        const from = middle.at(-1)
        if (via) middle.push(via)
        else rings.push(...[from, to].map((p) => ring(p, radius, between(from, to))))
        middle.push(to)
      }
      return [middle, ...rings, ring(path.at(-1), radius, between(path.at(-2), path.at(-1)))]
    }
    case 'revolve': {
      const loop = trace(points)
      return [
        ...points.map(([r, z]) => circle(r, z)),
        ...[0, 1, 2, 3].map((k) =>
          loop.map(([r, z]) => [r * Math.cos((k * turn) / 4), r * Math.sin((k * turn) / 4), z]),
        ),
      ]
    }
    case 'loft': {
      const loops = sections.map((s) =>
        s.size ? rectangle(...s.size, s.corner, s.z, s.center) : circle(s.radius, s.z, s.center),
      )
      const sides = [0, 1, 2, 3].map((k) =>
        sections.map(({ size, corner = 0, radius, z, center: [x, y] = [0, 0] }) => {
          const a = ((k + 0.5) * turn) / 4
          const reach = (side) => (size ? size[side] / 2 - corner : 0)
          const r = size ? corner : radius
          return [
            x + Math.sign(Math.cos(a)) * reach(0) + r * Math.cos(a),
            y + Math.sign(Math.sin(a)) * reach(1) + r * Math.sin(a),
            z,
          ]
        }),
      )
      return [...loops, ...sides]
    }
    default:
      return []
  }
}

function rotate(point, axis, degrees, center = [0, 0, 0]) {
  const a = (degrees * Math.PI) / 180
  const [i, j] = [
    [1, 2],
    [2, 0],
    [0, 1],
  ][axis]
  const p = point.map((v, k) => v - center[k])
  const result = [...p]
  result[i] = p[i] * Math.cos(a) - p[j] * Math.sin(a)
  result[j] = p[i] * Math.sin(a) + p[j] * Math.cos(a)
  return result.map((v, k) => v + center[k])
}

export function inComponent(lines, header) {
  if (!header) return lines
  return lines.map((line) =>
    line.map((point) =>
      (header.rotate ?? [])
        .reduce((p, degrees, axis) => rotate(p, axis, degrees), point)
        .map((v, k) => v + (header.at?.[k] ?? 0)),
    ),
  )
}

export function outline(op) {
  const { rotate: turns = [], at = [0, 0, 0], repeat } = op
  const place = (point) =>
    turns.reduce((p, degrees, axis) => rotate(p, axis, degrees), point).map((v, k) => v + at[k])
  const lines = shape(op).map((line) => line.map(place))
  if (!repeat) return lines
  const { count, step, axis, angle = 360 / count, center } = repeat
  return Array.from({ length: count }, (_, n) =>
    lines.map((line) =>
      line.map((p) =>
        step ? p.map((v, k) => v + step[k] * n) : rotate(p, 'XYZ'.indexOf(axis), angle * n, center),
      ),
    ),
  ).flat()
}
