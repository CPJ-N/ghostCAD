import {
  assembleWire,
  cast,
  FaceFinder,
  genericSweep,
  getOC,
  sketchCircle,
  Sketcher,
  sketchRoundedRectangle,
  makeBox,
  makeCircle,
  makeLine,
  makeThreePointArc,
  makeSolid,
  makeSphere,
  makeCylinder,
  measureVolume,
  measureArea,
} from 'replicad'
import { hardware, gearProfile } from './library.mjs'
import { validateRecipe } from './recipe.mjs'
import { explode } from './explode.mjs'
import { centerline, threadOutline } from './path.mjs'

function sketch(points, plane = 'XY') {
  const pen = new Sketcher(plane).movePointerTo(points[0])
  for (const [x, y, a, b] of points.slice(1)) {
    if (a === undefined) pen.lineTo([x, y])
    else pen.threePointsArcTo([x, y], [a, b])
  }
  return pen.close()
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

function hollow(solid, { thickness, plane, offset }) {
  const open = (faces) =>
    faces.inPlane(
      plane,
      axisOf(plane).map((v) => v * offset),
    )
  if (!solid.faces.some((face) => open(new FaceFinder()).shouldKeep(face)))
    throw new Reason('No flat face lies in the plane to open.')
  const before = measureVolume(solid)
  let result
  try {
    result = solid.shell(thickness, open)
  } catch {}
  if (!result || !(measureVolume(result) < before))
    throw new Reason('Use thinner walls, or hollow the part before adding small features and rounded edges.')
  return result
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
      const [start, ...rest] = op.sections.map((section) => {
        const plane = { origin: [...(section.center ?? [0, 0]), section.z] }
        return section.radius
          ? sketchCircle(section.radius, plane)
          : sketchRoundedRectangle(...section.size, section.corner ?? 0, plane)
      })
      return start.loftWith(rest, { ruled: op.ruled ?? false })
    }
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
    case 'profile':
      return extrude(sketch(points), op)
    case 'polygon':
      return extrude(sketch(polygon(op)), op)
    case 'thread':
      return thread(op)
    case 'tube':
      return tube(op)
    case 'revolve':
      return sketch(points, 'XZ').revolve([0, 0, 1])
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
      if (op.type === 'fillet' || op.type === 'chamfer') {
        solid = solid[op.type](op.radius, (edges) => {
          if (op.direction) edges.inDirection(op.direction)
          if (op.plane)
            edges.inPlane(
              op.plane,
              axisOf(op.plane).map((v) => v * op.offset),
            )
          return edges
        })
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
