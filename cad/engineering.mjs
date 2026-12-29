import {
  cast,
  getOC,
  makeBox,
  makeProjectedEdges,
  makeVertex,
  measureArea,
  measureDistanceBetween,
  measureVolume,
  ProjectionCamera,
} from 'replicad'
import { envelope, measureBores } from './engine.mjs'

export function centerOfMass(shape) {
  const oc = getOC()
  const g = new oc.GProp_GProps_1()
  let cm
  try {
    oc.BRepGProp.VolumeProperties_1(shape.wrapped, g, true, false, false)
    cm = g.CentreOfMass()
    return [Number(cm.X().toFixed(4)) || 0, Number(cm.Y().toFixed(4)) || 0, Number(cm.Z().toFixed(4)) || 0]
  } finally {
    cm?.delete()
    g.delete()
  }
}

export function partData({ name, shape, material }) {
  const box = envelope(shape)
  return {
    name,
    ...box,
    ...(material ? { material } : {}),
    volume: measureVolume(shape),
    area: measureArea(shape),
    centerOfMass: centerOfMass(shape),
    bores: measureBores(shape, box),
  }
}

// Measure the analytic area (mm²) of the face closest to a 3D point.
export function faceAreaNear(shape, point) {
  const target = makeVertex(point)
  let best = null,
    bestDist = Infinity
  for (const face of shape.faces) {
    const d = measureDistanceBetween(face, target)
    if (d < bestDist) {
      bestDist = d
      best = face
    }
  }
  target.delete()
  return best ? { area: measureArea(best), distance: bestDist } : null
}

// Generate 45° cross-hatch segments inside closed 2D section loops using even-odd parity.
function hatchLoops(segments, spacing) {
  const pts = segments.flat()
  if (!pts.length) return []
  // Rotate all segments by -45° so hatch lines become horizontal y' = const.
  const k = Math.SQRT1_2
  const rot = ([u, v]) => [(u + v) * k, (-u + v) * k]
  const inv = ([x, y]) => [(x - y) * k, (x + y) * k]
  const edges = []
  let yMin = Infinity,
    yMax = -Infinity
  for (const poly of segments) {
    for (let i = 0; i < poly.length - 1; i++) {
      const a = rot(poly[i]),
        b = rot(poly[i + 1])
      if (Math.abs(a[1] - b[1]) < 1e-6) continue
      yMin = Math.min(yMin, a[1], b[1])
      yMax = Math.max(yMax, a[1], b[1])
      edges.push([a, b])
    }
  }
  if (!edges.length || !Number.isFinite(yMin)) return []
  const lines = []
  for (let y = yMin + spacing * 0.5; y < yMax; y += spacing) {
    const xs = []
    for (const [a, b] of edges) {
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
        const t = (y - a[1]) / (b[1] - a[1])
        xs.push(a[0] + t * (b[0] - a[0]))
      }
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (xs[i + 1] - xs[i] > 0.05) lines.push([inv([xs[i], y]), inv([xs[i + 1], y])])
    }
  }
  return lines
}

// Slice the solid with an axis-aligned plane, returning cut contours, 45° hatching,
// and visible background edges behind the cutting plane.
export function sectionView(shape, { axis = 'Y', at, label = 'SECTION A-A' } = {}) {
  const box = envelope(shape)
  const k = 'XYZ'.indexOf(axis)
  if (k < 0) throw new Error('Invalid section axis.')
  const pos = Number.isFinite(at) ? at : box.center[k]
  // Section viewing basis: normal points out of section toward viewer, right is local +u, up is local +v.
  const specs = {
    X: { normal: [1, 0, 0], right: [0, 1, 0], u: 1, v: 2 },
    Y: { normal: [0, -1, 0], right: [1, 0, 0], u: 0, v: 2 },
    Z: { normal: [0, 0, 1], right: [1, 0, 0], u: 0, v: 1 },
  }[axis]
  const oc = getOC()
  const pt = [0, 0, 0]
  pt[k] = pos
  const gpPnt = new oc.gp_Pnt_3(pt[0], pt[1], pt[2])
  const gpDir = new oc.gp_Dir_4(specs.normal[0], specs.normal[1], specs.normal[2])
  const pln = new oc.gp_Pln_3(gpPnt, gpDir)
  let sec
  try {
    sec = new oc.BRepAlgoAPI_Section_5(shape.wrapped, pln, true)
    const cutShape = cast(sec.Shape())
    const cut = cutShape.edges.map((edge) => {
      const curve = edge.curve
      const samples = curve.curveType === 'LINE' ? 1 : 48
      const pts = Array.from({ length: samples + 1 }, (_, i) => {
        const p = curve.pointAt(i / samples)
        const tup = p.toTuple()
        p.delete()
        return [tup[specs.u], tup[specs.v]]
      })
      curve.delete()
      return pts
    })
    const span = Math.max(box.dimensions[specs.u], box.dimensions[specs.v])
    const spacing = Math.max(1.2, span / 28)
    const hatch = hatchLoops(cut, spacing)

    // Clip away the half-space in front of the cutting plane to project visible interior behind it.
    const pad = Math.max(...box.dimensions) * 2 + 100
    const min = box.center.map((c) => c - pad)
    const max = box.center.map((c) => c + pad)
    if (specs.normal[k] > 0) min[k] = pos
    else max[k] = pos
    let background = []
    try {
      const clipped = shape.clone().cut(makeBox(min, max))
      const { visible } = makeProjectedEdges(clipped, new ProjectionCamera([0, 0, 0], specs.normal, specs.right))
      background = visible.map((edge) => {
        const curve = edge.curve
        const samples = curve.curveType === 'LINE' ? 1 : 48
        const pts = Array.from({ length: samples + 1 }, (_, i) => {
          const p = curve.pointAt(i / samples)
          const xy = p.toTuple().slice(0, 2)
          p.delete()
          return xy
        })
        curve.delete()
        return pts
      })
    } catch {}
    return {
      axis,
      at: pos,
      label,
      u: specs.u,
      v: specs.v,
      cut,
      hatch,
      background,
    }
  } finally {
    sec?.delete()
    pln.delete()
    gpDir.delete()
    gpPnt.delete()
  }
}

// Third-angle views. The local Y basis is the viewing normal crossed with X.
// Use the kernel's hidden-line algorithm before sampling projected curves.
export function projections(shape, section = null) {
  const box = envelope(shape)
  let count = 0
  function trace(edge) {
    const curve = edge.curve
    const samples = curve.curveType === 'LINE' ? 1 : 96
    count += samples + 1
    if (count > 800000) throw new Error('Drawing too complex.')
    const points = Array.from({ length: samples + 1 }, (_, i) => {
      const p = curve.pointAt(i / samples)
      const xy = p.toTuple().slice(0, 2)
      p.delete()
      if (!xy.every(Number.isFinite)) throw new Error('Invalid projection.')
      return xy
    })
    curve.delete()
    return points
  }
  const views = [
    [
      [0, 0, 1],
      [1, 0, 0],
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
    ],
    [
      [1, 0, 0],
      [0, 1, 0],
    ],
  ].map(([normal, right]) => {
    const { visible, hidden } = makeProjectedEdges(shape, new ProjectionCamera([0, 0, 0], normal, right))
    if (!visible.length) throw new Error('Empty projection.')
    return { visible: visible.map(trace), hidden: hidden.map(trace) }
  })
  return {
    ...box,
    views,
    ...(section ? { section: sectionView(shape, section) } : {}),
  }
}
