// The centerline of a tube: straight runs, with an arc at each corner that has a
// bend radius. Returns { start, runs }, where a run is { to } or { to, via }, or
// null when the path cannot be made.
const less = (a, b) => a.map((v, i) => v - b[i])
const along = (p, d, by) => p.map((v, i) => v + d[i] * by)

export function centerline(path, bend = 0) {
  const spans = path.slice(1).map((p, i) => {
    const d = less(p, path[i])
    const size = Math.hypot(...d)
    return { size, dir: d.map((v) => v / size) }
  })
  if (spans.some(({ size }) => size < 0.01)) return null
  const runs = []
  let used = 0
  for (const [i, { size, dir }] of spans.entries()) {
    const next = spans[i + 1]
    const corner = path[i + 1]
    const cos = next ? dir.reduce((sum, v, k) => sum + v * next.dir[k], 0) : 1
    // The path turns back on itself.
    if (cos < -0.985) return null
    // Where the arc touches both runs, measured from the corner.
    const half = Math.acos(Math.min(1, cos)) / 2
    const trim = half > 1e-4 ? bend * Math.tan(half) : 0
    if (used + trim > size + 1e-9) return null
    // A run that is all bend has no straight part.
    if (size - used - trim > 1e-6) runs.push({ to: along(corner, dir, -trim) })
    if (trim) {
      const inward = less(next.dir, dir)
      const reach = Math.hypot(...inward)
      runs.push({
        via: along(corner, inward, (bend / Math.cos(half) - bend) / reach),
        to: along(corner, next.dir, trim),
      })
    }
    used = trim
  }
  return { start: path[0], runs }
}

// The outline across a screw thread with 60° flanks, as points like those of a
// profile. Turned once per pitch along Z, it gives the ISO metric shape: a crest
// of 1/8 pitch and a root of 1/4 pitch.
export const threadDepth = (pitch) => 0.6134 * pitch
export function threadOutline(radius, pitch) {
  const root = radius - threadDepth(pitch)
  const at = (r, turn) => [r * Math.cos(turn * 2 * Math.PI), r * Math.sin(turn * 2 * Math.PI)]
  const points = [at(root, 0)]
  const arc = (from, to, start, end) =>
    points.push([...at(to, end), ...at((from + to) / 2, (start + end) / 2)])
  const flank = (from, to, start) => {
    for (let i = 0; i < 3; i++) {
      const r = (k) => from + ((to - from) * k) / 3
      arc(r(i), r(i + 1), start + (i * 5) / 48, start + ((i + 1) * 5) / 48)
    }
  }
  arc(root, root, 0, 1 / 4)
  flank(root, radius, 1 / 4)
  arc(radius, radius, 9 / 16, 11 / 16)
  flank(radius, root, 11 / 16)
  // Ends exactly where it started.
  points.at(-1).splice(0, 2, ...points[0])
  return points
}
