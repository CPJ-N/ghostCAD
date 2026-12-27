import {
  cast,
  getOC,
  sketchCircle,
  Sketcher,
  sketchRoundedRectangle,
  makeBox,
  makeSphere,
  makeCylinder,
  measureVolume,
  measureArea,
} from 'replicad'
import { validateRecipe } from './recipe.mjs'
import { explode } from './explode.mjs'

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
    case 'slot':
      return slot(size)
    case 'cylinder':
      return makeCylinder(radius, height, [0, 0, -height / 2])
    case 'sphere':
      return makeSphere(radius)
    case 'profile':
      return sketch(points)
        .extrude(height)
        .translateZ(-height / 2)
    case 'revolve':
      return sketch(points, 'XZ').revolve([0, 0, 1])
  }
}

const axes = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
// onJoin receives each added body and the solid it is about to be joined to.
export function buildPart(recipe, onJoin) {
  validateRecipe(recipe)
  let solid
  for (const [i, op] of recipe.entries()) {
    if (op.off) continue
    try {
      if (op.type === 'fillet' || op.type === 'chamfer') {
        solid = solid[op.type](op.radius, (edges) => {
          if (op.direction) edges.inDirection(op.direction)
          if (op.plane)
            edges.inPlane(
              op.plane,
              axes[op.plane === 'XY' ? 2 : op.plane === 'XZ' ? 1 : 0].map((v) => v * op.offset),
            )
          return edges
        })
        continue
      }
      let piece = primitive(op)
      if (op.bevel) piece = piece.chamfer(op.bevel)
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
          if (measureVolume(solid) >= before) throw new Error('The cut missed the part.')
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
          (error?.message === 'The cut missed the part.'
            ? error.message
            : 'Check the profile, overlaps and edge radii.'),
      )
    }
  }
  validateSolid(solid)
  return solid
}

function solidsOf(shape) {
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

const detail = { tolerance: 0.04, angularTolerance: 0.12 }
export function inspect(solid) {
  const volume = measureVolume(solid)
  if (!Number.isFinite(volume) || volume <= 0) throw new Error('The result has no solid volume.')
  const area = measureArea(solid)
  const [min, max] = bounds(solid)
  const dimensions = max.map((v, i) => v - min[i])
  const { vertices, normals, triangles } = solid.mesh(detail)
  if (!triangles.length || triangles.length > 3000000 || !vertices.every(Number.isFinite))
    throw new Error('Unable to preview this mesh.')
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    triangles: new Uint32Array(triangles),
    dimensions,
    area,
    volume,
    center: max.map((v, i) => (v + min[i]) / 2),
  }
}

export function exportPart(solid, format) {
  if (format === 'step') return solid.blobSTEP()
  if (format === 'stl') return solid.blobSTL({ ...detail, binary: true })
  throw new Error('Unknown export format.')
}
