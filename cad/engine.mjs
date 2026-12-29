import {
  assembleWire,
  cast,
  drawPointsInterpolation,
  EdgeFinder,
  FaceFinder,
  genericSweep,
  getOC,
  Plane,
  sketchCircle,
  Sketcher,
  sketchRoundedRectangle,
  makeBox,
  makeBSplineApproximation,
  makeCircle,
  makeHelix,
  makeLine,
  makePlane,
  makeThreePointArc,
  makeSolid,
  makeSphere,
  makeCylinder,
  makeVertex,
  measureDistanceBetween,
  measureVolume,
  measureArea,
} from 'replicad'
import { hardware, gearProfile } from './library.mjs'
import { validateRecipe } from './recipe.mjs'
import { explode } from './explode.mjs'
import { centerline, threadOutline } from './path.mjs'
import { buildSheet } from './sheetmetal.mjs'

function sketch(points, plane = 'XY', smooth = false) {
  if (smooth) return drawPointsInterpolation([...points, points[0]]).sketchOnPlane(plane)
  const pen = new Sketcher(plane).movePointerTo(points[0])
  for (const p of points.slice(1)) {
    if (p.length === 2) pen.lineTo(p)
    else if (p.length === 4) pen.threePointsArcTo([p[0], p[1]], [p[2], p[3]])
    else pen.cubicBezierCurveTo([p[0], p[1]], [p[2], p[3]], [p[4], p[5]])
  }
  return pen.close()
}

const vec = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2])
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]
  },
}

function rotateXYZ(v, [rx = 0, ry = 0, rz = 0] = []) {
  let [x, y, z] = v
  const [a, b, c] = [rx, ry, rz].map((d) => (d * Math.PI) / 180)
  if (a) [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)]
  if (b) [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)]
  if (c) [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)]
  return [x, y, z]
}

function sectionPlane(section) {
  if (section.at !== undefined || section.rotate !== undefined) {
    const origin = section.at ?? [0, 0, 0]
    const xDir = rotateXYZ([1, 0, 0], section.rotate)
    const zDir = rotateXYZ([0, 0, 1], section.rotate)
    return new Plane(origin, xDir, zDir)
  }
  return new Plane([...(section.center ?? [0, 0]), section.z], [1, 0, 0], [0, 0, 1])
}

function sectionSketch(section, plane) {
  if (section.radius !== undefined) return sketchCircle(section.radius, { plane })
  if (section.size !== undefined) return sketchRoundedRectangle(...section.size, section.corner ?? 0, { plane })
  return sketch(section.points, plane, !!section.smooth)
}

function slot([x, y, z]) {
  const r = Math.min(x, y) / 2
  const l = Math.max(x, y) / 2 - r
  if (l < 0.0001) return makeCylinder(r, z, [0, 0, -z / 2])
  const s = new Sketcher('XY', -z / 2)
    .movePointerTo([-l, -r])
    .lineTo([l, -r])
    .threePointsArcTo([l, r], [l + r, 0])
    .lineTo([-l, r])
    .threePointsArcTo([-l, -r], [-l - r, 0])
    .close()
    .extrude(z)
  return x < y ? s.rotate(90) : s
}

// Extrudes an outline up from the middle, turning or scaling it on the way.
const extrude = (outline, { height, twist, taper = 1 }) =>
  outline
    .extrude(height, {
      ...(twist ? { twistAngle: twist } : {}),
      ...(taper === 1 ? {} : { extrusionProfile: { profile: 'linear', endFactor: taper } }),
    })
    .translateZ(-height / 2)

function polygon({ sides, width }) {
  const r = width / 2 / Math.cos(Math.PI / sides)
  return Array.from({ length: sides }, (_, i) => {
    const a = (i * 2 * Math.PI) / sides
    return [r * Math.cos(a), r * Math.sin(a)]
  })
}

// Twisting the outline across the thread makes the whole screw in one piece. A
// ridge swept along a helix and joined to a rod can take minutes or fail.
function thread({ radius: nominal, pitch, height, bevel, cut }) {
  // A shank or bore of the same size must not share its surface with the crest,
  // so leave the clearance that real screws have too.
  const radius = nominal + (cut ? 0.015 : -0.015)
  // Long spiral faces are slow to cut and draw, so sew the rod from stretches of
  // two turns. The faces between them are left out.
  const stretch = 2 * pitch
  const count = Math.max(1, Math.ceil(height / stretch - 0.01))
  const sides = []
  for (let i = 0; i < count; i++) {
    const h = i === count - 1 ? height - i * stretch : stretch
    const part = sketch(threadOutline(radius, pitch))
      .extrude(h, { twistAngle: (360 * h) / pitch })
      .translateZ(i * stretch - height / 2)
    for (const face of part.faces) {
      const end = face.geomType === 'PLANE' && Math.sign(face.center.z - i * stretch - h / 2 + height / 2)
      if (!end || (end < 0 ? i === 0 : i === count - 1)) sides.push(face)
    }
  }
  const rod = makeSolid(sides)
  if (!bevel) return rod
  // The envelope is a little wider than the crest, so their surfaces cross cleanly.
  const [r, z] = [radius + bevel * 0.05, height / 2]
  const ends = sketch(
    [
      [0, -z],
      [radius - bevel, -z],
      [r, -z + bevel * 1.05],
      [r, z - bevel * 1.05],
      [radius - bevel, z],
      [0, z],
    ],
    'XZ',
  ).revolve([0, 0, 1])
  return rod.intersect(ends)
}

function spineEdges(path, smooth, bend) {
  if (smooth) return [makeBSplineApproximation(path)]
  const { start, runs } = centerline(path, bend)
  let from = start
  return runs.map(({ to, via }) => {
    const edge = via ? makeThreePointArc(from, via, to) : makeLine(from, to)
    from = to
    return edge
  })
}

function sampleSpine(edges, t) {
  const lengths = edges.map((e) => e.length)
  const total = lengths.reduce((a, b) => a + b, 0)
  const target = Math.max(0, Math.min(1, t)) * total
  let acc = 0
  for (let i = 0; i < edges.length; i++) {
    const len = lengths[i]
    if (i === edges.length - 1 || acc + len >= target - 1e-9) {
      const u = len > 1e-9 ? Math.max(0, Math.min(1, (target - acc) / len)) : 0
      const p = edges[i].pointAt(u)
      const tan = edges[i].tangentAt(u).normalized()
      const result = { point: p.toTuple(), tangent: tan.toTuple() }
      p.delete()
      tan.delete()
      return result
    }
    acc += len
  }
}

function shrinkSection(s, shrink) {
  if (!(shrink > 0)) return s
  if (s.radius !== undefined) return { ...s, radius: s.radius - shrink }
  return {
    ...s,
    size: [s.size[0] - shrink * 2, s.size[1] - shrink * 2],
    ...(s.corner !== undefined && s.corner > shrink ? { corner: s.corner - shrink } : { corner: undefined }),
  }
}

function sweepSolid({ path, smooth, bend, sections, frenet }, shrink = 0, capExtend = 0) {
  const oc = getOC()
  const edges = spineEdges(path, smooth, bend)
  const spineWire = assembleWire(edges)
  const pipe = new oc.BRepOffsetAPI_MakePipeShell(spineWire.wrapped)
  pipe.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RoundCorner)
  if (frenet) pipe.SetMode_1(true)
  const count = sections.length
  let prevU = null
  const created = []
  const stations = []
  try {
    for (let i = 0; i < count; i++) {
      const s = sections[i]
      const t = s.t !== undefined ? s.t : count === 1 ? 0 : i / (count - 1)
      const { point, tangent } = sampleSpine(edges, t)
      let uDir
      if (!prevU) {
        const ref = Math.abs(vec.dot(tangent, [0, 0, 1])) < 0.95 ? [0, 0, 1] : [0, 1, 0]
        uDir = vec.norm(vec.cross(tangent, ref))
      } else {
        // Parallel transport previous uDir onto plane perpendicular to new tangent.
        const proj = vec.sub(prevU, vec.scale(tangent, vec.dot(prevU, tangent)))
        uDir =
          Math.hypot(...proj) > 1e-6
            ? vec.norm(proj)
            : vec.norm(vec.cross(tangent, Math.abs(vec.dot(tangent, [0, 0, 1])) < 0.95 ? [0, 0, 1] : [0, 1, 0]))
      }
      prevU = uDir
      let vDir = vec.norm(vec.cross(uDir, tangent))
      if (s.rotate) {
        const a = (s.rotate * Math.PI) / 180
        const ca = Math.cos(a),
          sa = Math.sin(a)
        const nextU = vec.add(vec.scale(uDir, ca), vec.scale(vDir, sa))
        vDir = vec.sub(vec.scale(vDir, ca), vec.scale(uDir, sa))
        uDir = nextU
      }
      const origin = s.offset
        ? vec.add(point, vec.add(vec.scale(uDir, s.offset[0]), vec.scale(vDir, s.offset[1])))
        : point
      const adjusted = shrinkSection(s, shrink)
      const plane = new Plane(origin, uDir, tangent)
      const sk = sectionSketch(adjusted, plane)
      created.push(sk)
      stations.push({ origin, uDir, tangent, adjusted })
      pipe.Add_1(sk.wire.wrapped, false, false)
    }
    const progress = new oc.Message_ProgressRange_1()
    pipe.Build(progress)
    progress.delete()
    if (!pipe.MakeSolid()) throw new Reason('Could not form a closed solid along this sweep path.')
    let result = cast(pipe.Shape())
    if (capExtend > 0 && stations.length) {
      // Extend inner bore straight past both ends along the exact start/end tangents so
      // the hollow cut stays 100% concentric with the outer BSpline and pierces cleanly.
      const first = stations[0]
      const endInfo =
        stations.length > 1
          ? stations.at(-1)
          : (() => {
              const { point, tangent } = sampleSpine(edges, 1)
              const proj = vec.sub(prevU, vec.scale(tangent, vec.dot(prevU, tangent)))
              const uDir = Math.hypot(...proj) > 1e-6 ? vec.norm(proj) : first.uDir
              return { origin: point, uDir, tangent, adjusted: first.adjusted }
            })()
      const startCapOrigin = vec.add(first.origin, vec.scale(first.tangent, 0.2))
      const startCap = sectionSketch(
        first.adjusted,
        new Plane(startCapOrigin, first.uDir, vec.scale(first.tangent, -1)),
      ).extrude(capExtend + 0.2)
      const endCapOrigin = vec.sub(endInfo.origin, vec.scale(endInfo.tangent, 0.2))
      const endCap = sectionSketch(endInfo.adjusted, new Plane(endCapOrigin, endInfo.uDir, endInfo.tangent)).extrude(
        capExtend + 0.2,
      )
      result = result.fuse(startCap).fuse(endCap)
    }
    return result
  } finally {
    pipe.delete()
    spineWire.delete()
    for (const sk of created) sk.delete?.()
  }
}

function sweep(op) {
  const outer = sweepSolid(op, 0, 0)
  if (!op.wall) return outer
  const inner = sweepSolid(op, op.wall, 0.6)
  return outer.cut(inner)
}

function tube({ path, radius, wall, bend }) {
  const bar = (r) => {
    const { start, runs } = centerline(path, bend)
    let from = start
    const edges = runs.map(({ to, via }) => {
      const edge = via ? makeThreePointArc(from, via, to) : makeLine(from, to)
      from = to
      return edge
    })
    const heading = path[1].map((v, i) => v - path[0][i])
    return genericSweep(assembleWire([makeCircle(r, start, heading)]), assembleWire(edges), {
      transitionMode: 'round',
    })
  }
  return wall ? bar(radius).cut(bar(radius - wall)) : bar(radius)
}

// Something the person or the agent can act on, unlike what the kernel throws.
class Reason extends Error {}

const axisOf = (plane) => axes[plane === 'XY' ? 2 : plane === 'XZ' ? 1 : 0]

function matchFaces(solid, selectors) {
  const selected = new Set()
  const faces = solid.faces
  for (const sel of selectors) {
    if (sel.plane !== undefined) {
      const finder = new FaceFinder().inPlane(
        sel.plane,
        axisOf(sel.plane).map((v) => v * sel.offset),
      )
      for (const face of faces) if (finder.shouldKeep(face)) selected.add(face)
    } else if (sel.near !== undefined) {
      const target = makeVertex(sel.near)
      let best = Infinity
      const dists = faces.map((f) => {
        const d = measureDistanceBetween(f, target)
        if (d < best) best = d
        return [f, d]
      })
      target.delete()
      for (const [f, d] of dists) if (d <= best + 0.05) selected.add(f)
    }
  }
  return selected
}

function hollow(solid, op) {
  const selectors = op.open ?? [op.near ? { near: op.near } : { plane: op.plane, offset: op.offset }]
  const picked = [...matchFaces(solid, selectors)]
  if (!picked.length) throw new Reason('No flat face lies in the plane to open.')
  const open = (faces) => faces.inList(picked)
  const before = measureVolume(solid)
  let result
  try {
    result = solid.shell(op.thickness, open)
  } catch {}
  if (!result || !(measureVolume(result) < before))
    throw new Reason('Use thinner walls, or hollow the part before adding small features and rounded edges.')
  return result
}

const curveMap = { line: 'LINE', circle: 'CIRCLE', ellipse: 'ELLIPSE', spline: 'BSPLINE' }
function finishEdges(solid, op) {
  let nearPicked = null
  if (op.near !== undefined && op.within === undefined) {
    const base = new EdgeFinder()
    if (op.direction) base.inDirection(op.direction)
    if (op.plane) base.inPlane(op.plane, axisOf(op.plane).map((v) => v * op.offset))
    if (op.box) base.inBox(op.box[0], op.box[1])
    if (op.curve) base.ofCurveType(curveMap[op.curve])
    const candidates = base.find(solid)
    if (!candidates.length) throw new Reason('No edges matched the filter.')
    const target = makeVertex(op.near)
    let best = Infinity
    const dists = candidates.map((e) => {
      const d = measureDistanceBetween(e, target)
      if (d < best) best = d
      return [e, d]
    })
    target.delete()
    nearPicked = dists.filter(([, d]) => d <= best + 0.05).map(([e]) => e)
  }
  return solid[op.type](op.radius, (edges) => {
    if (op.direction) edges.inDirection(op.direction)
    if (op.plane)
      edges.inPlane(
        op.plane,
        axisOf(op.plane).map((v) => v * op.offset),
      )
    if (op.box) edges.inBox(op.box[0], op.box[1])
    if (op.curve) edges.ofCurveType(curveMap[op.curve])
    if (op.near !== undefined && op.within !== undefined) edges.withinDistance(op.within, op.near)
    if (nearPicked) edges.inList(nearPicked)
    return edges
  })
}

function helixSolid({ radius, pitch, turns, wireRadius, leftHand = false }) {
  const height = pitch * turns
  const curve = makeHelix(pitch, height, radius, [0, 0, -height / 2], [0, 0, 1], leftHand)
  const wire = assembleWire([curve])
  const p0 = curve.pointAt(0)
  const t0 = curve.tangentAt(0).normalized()
  const section = assembleWire([makeCircle(wireRadius, p0.toTuple(), t0.toTuple())])
  p0.delete()
  t0.delete()
  return genericSweep(section, wire, { frenet: true })
}

function ribSolid({ length, height, thickness, chamfer = 0 }) {
  const pts =
    chamfer > 0
      ? [
          [0, 0],
          [length, 0],
          [length, chamfer],
          [chamfer, height],
          [0, height],
        ]
      : [
          [0, 0],
          [length, 0],
          [0, height],
        ]
  return sketch(pts, 'XZ').extrude(thickness).translateY(thickness / 2)
}

function bossSolid({ radius, height, bore = 0, boreDepth, ribs = 0, ribWidth = 2, ribLength = 4 }) {
  let s = makeCylinder(radius, height, [0, 0, 0])
  if (ribs > 0) {
    const rH = height * 0.8
    const baseRib = ribSolid({ length: ribLength + radius * 0.5, height: rH, thickness: ribWidth }).translate([
      radius * 0.5,
      0,
      0,
    ])
    for (let k = 0; k < ribs; k++) {
      s = s.fuse(k ? baseRib.clone().rotate((360 * k) / ribs, [0, 0, 0], [0, 0, 1]) : baseRib)
    }
  }
  if (bore > 0) {
    const d = boreDepth ?? height + 2
    s = s.cut(makeCylinder(bore / 2, d + 1, [0, 0, height - d]))
  }
  return s
}

function snapSolid({ length, width, thickness, hook, hookLength = 3.5, taper = 0.65 }) {
  const tipT = Math.max(0.3, thickness * taper)
  const leadH = hookLength * 0.65
  const neckZ = Math.max(0.5, length - hookLength)
  const pts = [
    [-thickness / 2, 0],
    [thickness / 2, 0],
    [tipT / 2, neckZ],
    [tipT / 2 + hook, neckZ],
    [tipT / 2 + hook, length - leadH],
    [tipT / 2, length],
    [-tipT / 2, length],
  ]
  return sketch(pts, 'XZ').extrude(width).translateY(width / 2)
}

function beamSolid({ profile, width: w, depth: d, thickness: t, length, corner = 0 }) {
  const hw = w / 2,
    hd = d / 2,
    ht = t / 2
  if (profile === 'SHS' || profile === 'RHS') {
    const outer = corner
      ? sketchRoundedRectangle(w, d, corner).extrude(length).translateZ(-length / 2)
      : makeBox([-hw, -hd, -length / 2], [hw, hd, length / 2])
    const innerCorner = Math.max(0, corner - t)
    const inner = innerCorner
      ? sketchRoundedRectangle(w - 2 * t, d - 2 * t, innerCorner).extrude(length + 2).translateZ(-length / 2 - 1)
      : makeBox([-(hw - t), -(hd - t), -length / 2 - 1], [hw - t, hd - t, length / 2 + 1])
    return outer.cut(inner)
  }
  let pts
  if (profile === 'I') {
    pts = [
      [-hw, -hd],
      [hw, -hd],
      [hw, -hd + t],
      [ht, -hd + t],
      [ht, hd - t],
      [hw, hd - t],
      [hw, hd],
      [-hw, hd],
      [-hw, hd - t],
      [-ht, hd - t],
      [-ht, -hd + t],
      [-hw, -hd + t],
    ]
  } else if (profile === 'C') {
    pts = [
      [-hw, -hd],
      [hw, -hd],
      [hw, -hd + t],
      [-hw + t, -hd + t],
      [-hw + t, hd - t],
      [hw, hd - t],
      [hw, hd],
      [-hw, hd],
    ]
  } else if (profile === 'L') {
    pts = [
      [-hw, -hd],
      [hw, -hd],
      [hw, -hd + t],
      [-hw + t, -hd + t],
      [-hw + t, hd],
      [-hw, hd],
    ]
  } else {
    // T-bar
    pts = [
      [-ht, -hd],
      [ht, -hd],
      [ht, hd - t],
      [hw, hd - t],
      [hw, hd],
      [-hw, hd],
      [-hw, hd - t],
      [-ht, hd - t],
    ]
  }
  return sketch(pts, 'XY').extrude(length).translateZ(-length / 2)
}

function primitive(op) {
  const { type, size, radius, height, corner, points } = op
  switch (type) {
    case 'box': {
      const [x, y, z] = size
      return corner
        ? sketchRoundedRectangle(x, y, corner)
            .extrude(z)
            .translateZ(-z / 2)
        : makeBox([-x / 2, -y / 2, -z / 2], [x / 2, y / 2, z / 2])
    }
    case 'loft': {
      const [start, ...rest] = op.sections.map((section) => sectionSketch(section, sectionPlane(section)))
      return start.loftWith(rest, { ruled: op.ruled ?? false })
    }
    case 'sweep':
      return sweep(op)
    case 'helix':
      return helixSolid(op)
    case 'rib':
      return ribSolid(op)
    case 'boss':
      return bossSolid(op)
    case 'snap':
      return snapSolid(op)
    case 'beam':
      return beamSolid(op)
    case 'hardware':
      return buildPart(hardware[op.code].make(op.length))
    case 'gear': {
      const gear = sketch(gearProfile(op))
        .extrude(op.height)
        .translateZ(-op.height / 2)
      return op.bore ? gear.cut(makeCylinder(op.bore / 2, op.height + 2, [0, 0, -op.height / 2 - 1])) : gear
    }
    case 'slot':
      return slot(size)
    case 'cylinder':
      return makeCylinder(radius, height, [0, 0, -height / 2])
    case 'sphere':
      return makeSphere(radius)
    case 'profile': {
      let body = extrude(sketch(points, 'XY', !!op.smooth), op)
      if (op.holes) {
        const taper = op.taper ?? 1
        const pad = op.twist || taper !== 1 ? 0.2 : 2
        const holeOp =
          op.twist || taper !== 1
            ? {
                height: op.height + pad,
                twist: op.twist ? (op.twist * (op.height + pad)) / op.height : undefined,
                taper: taper !== 1 ? Math.max(0.05, 1 + ((taper - 1) * (op.height + pad)) / op.height) : 1,
              }
            : { height: op.height + pad }
        for (const hole of op.holes) body = body.cut(extrude(sketch(hole, 'XY', !!op.smooth), holeOp))
      }
      return body
    }
    case 'polygon':
      return extrude(sketch(polygon(op)), op)
    case 'thread':
      return thread(op)
    case 'tube':
      return tube(op)
    case 'sheet':
      return buildSheet(op)
    case 'revolve':
      return sketch(points, 'XZ', !!op.smooth).revolve(
        [0, 0, 1],
        op.angle && op.angle < 360 ? { angle: op.angle } : {},
      )
  }
}

const axes = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const threaded = new WeakSet()
// onJoin receives each added body and the solid it is about to be joined to.
export function buildPart(recipe, onJoin, imports = []) {
  validateRecipe(recipe)
  let solid
  for (const [i, op] of recipe.entries()) {
    if (op.off) continue
    try {
      if (op.type === 'shell') {
        solid = hollow(solid, op)
        continue
      }
      if (op.type === 'mirror') {
        const origin = axisOf(op.plane).map((v) => v * (op.offset ?? 0))
        const mirrored = solid.clone().mirror(op.plane, origin)
        solid = op.keep === false ? mirrored : solid.fuse(mirrored)
        continue
      }
      if (op.type === 'draft') {
        const neutral = makePlane(op.plane, op.offset ?? 0)
        solid = solid.draft(
          op.angle,
          (faces) => {
            faces.not((f) => f.parallelTo(op.plane))
            if (op.box) faces.inBox(op.box[0], op.box[1])
            return faces
          },
          neutral,
        )
        continue
      }
      if (op.type === 'fillet' || op.type === 'chamfer') {
        solid = finishEdges(solid, op)
        continue
      }
      if (op.type === 'step' && !imports[op.index])
        throw new Reason('Missing STEP source. Import the original project or STEP file.')
      let piece = op.type === 'step' ? imports[op.index].clone() : primitive(op)
      // A thread has made its own bevel.
      if (op.bevel && op.type !== 'thread') piece = piece.chamfer(op.bevel)
      if (op.round) piece = piece.fillet(op.round)
      op.rotate?.forEach((angle, k) => {
        if (angle) piece = piece.rotate(angle, [0, 0, 0], axes[k])
      })
      if (op.at) piece = piece.translate(op.at)
      const r = op.repeat
      for (let k = 0; k < (r?.count ?? 1); k++) {
        let feature = piece
        if (k) {
          feature = r.step
            ? piece.clone().translate(r.step.map((v) => v * k))
            : piece
                .clone()
                .rotate(k * (r.angle ?? 360 / r.count), r.center ?? [0, 0, 0], axes['XYZ'.indexOf(r.axis)])
        }
        if (op.cut) {
          const before = measureVolume(solid)
          solid = solid.cut(feature)
          if (measureVolume(solid) >= before) throw new Reason('The cut missed the part.')
        } else if (op.intersect) {
          solid = solid.intersect(feature)
          if (!solidsOf(solid).length || measureVolume(solid) <= 0)
            throw new Reason('The intersection produced no solid.')
        } else {
          if (solid) onJoin?.(feature, solid)
          solid = solid ? solid.fuse(feature) : feature
        }
      }
    } catch (error) {
      throw new Error(
        'Operation ' +
          (i + 1) +
          ' (' +
          op.type +
          ') failed. ' +
          (error instanceof Reason ? error.message : 'Check the profile, overlaps and edge radii.'),
      )
    }
  }
  validateSolid(solid)
  if (recipe.some((op) => op.type === 'thread' && !op.off)) threaded.add(solid)
  return solid
}

export function solidsOf(shape) {
  const oc = getOC()
  const { TopAbs_SOLID, TopAbs_SHAPE } = oc.TopAbs_ShapeEnum
  const found = new oc.TopExp_Explorer_2(shape.wrapped, TopAbs_SOLID, TopAbs_SHAPE)
  const result = []
  for (; found.More(); found.Next()) result.push(cast(found.Current()))
  found.delete()
  return result
}

// Splits the finished part into the bodies it was joined from. Material belongs
// to the last feature that filled that space, so the pieces never overlap and
// add up to the part, with every later cut and edge finish in place.
export function buildPieces(recipe) {
  const added = []
  let rest = buildPart(recipe, (feature, before) => added.push(feature.cut(before)))
  const total = measureVolume(rest)
  const pieces = []
  const add = (shape, whole) => {
    const own = measureVolume(shape)
    if (own < total * 1e-7) return false
    pieces.unshift({ ...inspect(shape), small: own < whole * 0.02 })
    return true
  }
  for (const body of added.reverse()) {
    if (!solidsOf(body).length) continue
    const whole = measureVolume(body)
    for (const shape of solidsOf(rest.intersect(body))) if (add(shape, whole)) rest = rest.cut(shape)
  }
  solidsOf(rest)
    .sort((a, b) => measureVolume(a) - measureVolume(b))
    .forEach((shape) => add(shape, total * 0.05))
  return explode([...pieces.filter((p) => !p.small), ...pieces.filter((p) => p.small)])
}

// Check the B-rep before allowing a version to enter history or leave as STEP.
function validateSolid(solid) {
  const oc = getOC()
  const analyzer = new oc.BRepCheck_Analyzer(solid.wrapped, true, false)
  const shape = oc.TopAbs_ShapeEnum
  const solids = new oc.TopExp_Explorer_2(solid.wrapped, shape.TopAbs_SOLID, shape.TopAbs_SHAPE)
  try {
    if (!analyzer.IsValid_2())
      throw new Error('Invalid solid. Check for intersecting profiles or zero-thickness joints.')
    if (!solids.More()) throw new Error('The result has no solid volume.')
    solids.Next()
    if (solids.More())
      throw new Error(
        'Disconnected solids. Make sure the features overlap and the cuts do not split the part.',
      )
    const volume = measureVolume(solid)
    if (!Number.isFinite(volume) || volume <= 0) throw new Error('The result has no solid volume.')
  } finally {
    solids.delete()
    analyzer.delete()
  }
}

// The default bounding box encloses spline control points, so rounded parts
// measure too large. Measure the surface itself, without the shape tolerance.
function bounds(solid) {
  const oc = getOC()
  const box = new oc.Bnd_Box_1()
  try {
    oc.BRepBndLib.AddOptimal(solid.wrapped, box, false, false)
    const [min, max] = [box.CornerMin(), box.CornerMax()]
    const result = [min, max].map((p) => [p.X(), p.Y(), p.Z()])
    min.delete()
    max.delete()
    return result
  } finally {
    box.delete()
  }
}

// The curved flanks of a thread need far more triangles than other faces. This
// keeps a long screw at a size that can be drawn and exported in time.
const detail = (solid) =>
  threaded.has(solid)
    ? { tolerance: 0.08, angularTolerance: 0.2 }
    : { tolerance: 0.04, angularTolerance: 0.12 }
export function envelope(solid) {
  const [min, max] = bounds(solid)
  return { dimensions: max.map((v, i) => v - min[i]), center: max.map((v, i) => (v + min[i]) / 2) }
}
export function inspect(solid) {
  const volume = measureVolume(solid)
  if (!Number.isFinite(volume) || volume <= 0) throw new Error('The result has no solid volume.')
  const area = measureArea(solid)
  const { dimensions, center } = envelope(solid)
  const { vertices, normals, triangles } = solid.mesh(detail(solid))
  if (!triangles.length || triangles.length > 3000000 || !vertices.every(Number.isFinite))
    throw new Error('Unable to preview this mesh.')
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    triangles: new Uint32Array(triangles),
    dimensions,
    area,
    volume,
    center,
  }
}

export function exportPart(solid, format) {
  if (format === 'step') return solid.blobSTEP()
  if (format === 'stl') return solid.blobSTL({ ...detail(solid), binary: true })
  throw new Error('Unknown export format.')
}

// Inspect the *finished* B-rep. Partial arcs on slots, bosses and interrupted
// surfaces are not evidence of a complete round bore. One worker per build.
export function measureBores(solid, { dimensions, center }) {
  const bores = []
  for (const face of solid.faces) {
    if (face.orientation !== 'backward' || face.geomType !== 'CYLINDRE') continue
    const { uMin, uMax, vMin, vMax } = face.UVBounds
    if (Math.abs(uMax - uMin - 2 * Math.PI) > 1e-6) continue
    const surface = face.surface
    const cylinder = surface.wrapped.Cylinder()
    const axis = cylinder.Axis()
    const direction = axis.Direction()
    const origin = cylinder.Location()
    try {
      const xyz = (p) => [p.X(), p.Y(), p.Z()]
      const dir = xyz(direction)
      const k = dir.findIndex((v) => Math.abs(v) > 1 - 1e-10)
      const diameter = cylinder.Radius() * 2
      const depth = vMax - vMin
      if (k === -1 || Math.abs(measureArea(face) - Math.PI * diameter * depth) > 1e-5) continue
      const at = xyz(origin)
      const through =
        Math.abs(depth - dimensions[k]) < 1e-5 &&
        Math.abs(at[k] + (dir[k] * (vMin + vMax)) / 2 - center[k]) < 1e-5
      const round = (n) => Number(n.toFixed(6)) || 0
      bores.push({
        axis: 'XYZ'[k],
        diameter: round(diameter),
        center: at.filter((_, i) => i !== k).map(round),
        depth: round(depth),
        through,
      })
    } finally {
      for (const obj of [origin, direction, axis, cylinder, surface]) obj.delete()
    }
  }
  return bores
}
