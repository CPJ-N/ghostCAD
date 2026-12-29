// Shared by the agent bridge and the CAD worker. No executable source crosses this boundary.
import { hardware, components } from './library.mjs'
import { parameters } from './parameters.mjs'
import { centerline, threadDepth } from './path.mjs'

export const MAX_OPERATIONS = 500
export const MAX_COMPONENTS = 64
export const MAX_VERTICES = 2400

const number = (x) => Number.isFinite(x) && Math.abs(x) <= 10000
const length = (x) => number(x) && x >= 0.01
const tuple = (x, n, test = number) => Array.isArray(x) && x.length === n && x.every(test)
const box3 = (x) =>
  Array.isArray(x) &&
  x.length === 2 &&
  tuple(x[0], 3) &&
  tuple(x[1], 3) &&
  x[0].every((v, i) => v !== x[1][i])
const validLoop = (pts, smooth = false) =>
  Array.isArray(pts) &&
  pts.length >= 3 &&
  pts.length <= 240 &&
  pts.every((p, j) => (smooth ? tuple(p, 2) : tuple(p, 2) || (j && (tuple(p, 4) || tuple(p, 6)))))
const planes = ['XY', 'XZ', 'YZ']
const curveTypes = ['line', 'circle', 'ellipse', 'spline']

const materials = ['Blue', 'Silver', 'Graphite', 'Copper', 'Sage', 'Steel', 'Brass', 'Gold', 'Red', 'Clear', 'Smoke']
const validMaterial = (m) =>
  (typeof m === 'string' && materials.includes(m)) ||
  (m &&
    typeof m === 'object' &&
    !Array.isArray(m) &&
    typeof m.color === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(m.color) &&
    (m.opacity === undefined || (Number.isFinite(m.opacity) && m.opacity >= 0.05 && m.opacity <= 1)))

const beamProfiles = ['I', 'C', 'L', 'T', 'SHS', 'RHS']

const fields = {
  component: ['at', 'rotate', 'of', 'repeat', 'material', 'group'],
  step: ['index', 'at', 'rotate'],
  hardware: ['code', 'length', 'at', 'rotate'],
  gear: ['teeth', 'module', 'height', 'bore', 'at', 'rotate'],
  box: ['size', 'corner'],
  slot: ['size'],
  cylinder: ['radius', 'height'],
  sphere: ['radius'],
  polygon: ['sides', 'width', 'height', 'twist', 'taper'],
  profile: ['points', 'holes', 'smooth', 'height', 'twist', 'taper'],
  revolve: ['points', 'smooth', 'angle'],
  loft: ['sections', 'ruled'],
  sweep: ['path', 'smooth', 'bend', 'sections', 'wall', 'frenet'],
  helix: ['radius', 'pitch', 'turns', 'wireRadius', 'leftHand'],
  rib: ['length', 'height', 'thickness', 'chamfer'],
  boss: ['radius', 'height', 'bore', 'boreDepth', 'ribs', 'ribWidth', 'ribLength'],
  snap: ['length', 'width', 'thickness', 'hook', 'hookLength', 'taper'],
  beam: ['profile', 'width', 'depth', 'thickness', 'length', 'corner'],
  thread: ['radius', 'pitch', 'height'],
  tube: ['path', 'radius', 'wall', 'bend'],
  sheet: ['thickness', 'bendRadius', 'kFactor', 'size', 'flanges', 'louvers', 'cutouts'],
  fillet: ['radius', 'plane', 'offset', 'direction', 'box', 'near', 'within', 'curve'],
  chamfer: ['radius', 'plane', 'offset', 'direction', 'box', 'near', 'within', 'curve'],
  shell: ['thickness', 'plane', 'offset', 'near', 'open'],
  mirror: ['plane', 'offset', 'keep'],
  draft: ['angle', 'plane', 'offset', 'box'],
}
// Steps that change the whole body so far, instead of adding or cutting a feature.
export const isFinish = (op) => ['fillet', 'chamfer', 'shell', 'mirror', 'draft'].includes(op.type)
const common = ['cut', 'intersect', 'rotate', 'at', 'bevel', 'round', 'repeat']

// The direction of the Z axis of a feature once it is turned.
function axisOf({ rotate: [x, y, z] = [0, 0, 0] }) {
  const [a, b, c] = [x, y, z].map((v) => (v * Math.PI) / 180)
  const across = Math.cos(a) * Math.sin(b)
  return [
    across * Math.cos(c) + Math.sin(a) * Math.sin(c),
    across * Math.sin(c) - Math.sin(a) * Math.cos(c),
    Math.cos(a) * Math.cos(b),
  ]
}

// A cylinder whose surface runs along the flanks of a thread cuts them at a very
// flat angle. The kernel can take minutes over that, so it is caught beforehand.
function checkThreads(recipe) {
  const on = recipe.map((op, i) => ({ op, i })).filter(({ op }) => !op.off)
  for (const { op: thread, i } of on.filter(({ op }) => op.type === 'thread')) {
    const axis = axisOf(thread)
    const root = thread.radius - threadDepth(thread.pitch)
    for (const { op, i: other } of on.filter(({ op }) => op.type === 'cylinder')) {
      if (op.radius <= root || op.radius >= thread.radius - 1e-6) continue
      const turned = axisOf(op).reduce((sum, v, k) => sum + v * axis[k], 0)
      const apart = [0, 1, 2].map((k) => (op.at?.[k] ?? 0) - (thread.at?.[k] ?? 0))
      const along = apart.reduce((sum, v, k) => sum + v * axis[k], 0)
      const aside = Math.hypot(...apart.map((v, k) => v - along * axis[k]))
      const overlap = (op.height + thread.height) / 2 - Math.abs(along)
      if (Math.abs(turned) > 0.9999 && aside < 0.01 && overlap > thread.pitch)
        throw new Error(
          'Operation ' +
            (i + 1) +
            ': the thread already includes its core or hole. Remove the cylinder in operation ' +
            (other + 1) +
            ' where they overlap, or make its radius ' +
            (Math.floor(root * 100) / 100 - 0.05).toFixed(2) +
            ' or less',
        )
    }
  }
}

export function validateRecipe(recipe) {
  if (!Array.isArray(recipe) || !recipe.length || recipe.length > MAX_OPERATIONS)
    throw new Error('A part needs between 1 and ' + MAX_OPERATIONS + ' operations.')
  let count = 0,
    operations = 0,
    turns = 0,
    body = false
  for (const [i, op] of recipe.entries()) {
    const check = (condition, reason) => {
      if (!condition) throw new Error('Operation ' + (i + 1) + ': ' + reason)
    }
    check(typeof op?.type === 'string' && Object.hasOwn(fields, op.type), 'unknown shape')
    const finish = isFinish(op) || ['component', 'step', 'hardware', 'gear'].includes(op.type)
    for (const key of Object.keys(op)) {
      check(
        ['type', 'name', 'label', 'off', 'links'].includes(key) ||
          fields[op.type].includes(key) ||
          (!finish && common.includes(key)),
        'unsupported field ' + key.slice(0, 40) + ' on ' + op.type,
      )
    }
    if (op.name !== undefined || op.label !== undefined)
      check(
        [op.name, op.label].every((v) => v === undefined || (typeof v === 'string' && v.length <= 100)),
        'invalid feature name',
      )
    check(!op.bevel || !op.round, 'choose a bevel or round on this feature')
    check(op.cut === undefined || typeof op.cut === 'boolean', 'cut must be a boolean')
    check(op.intersect === undefined || typeof op.intersect === 'boolean', 'intersect must be a boolean')
    check(!(op.cut && op.intersect), 'choose cut or intersect, not both')
    check(op.off === undefined || typeof op.off === 'boolean', 'off must be a boolean')
    if (op.type === 'component') {
      check(!op.off, 'a component boundary cannot be switched off')
      check(!i || body, 'each component needs a solid')
      check(op.at === undefined || tuple(op.at, 3), 'invalid component position')
      check(op.rotate === undefined || tuple(op.rotate, 3), 'invalid component rotation')
      check(op.material === undefined || validMaterial(op.material), 'invalid component material')
      check(
        op.group === undefined || (typeof op.group === 'string' && op.group.length > 0 && op.group.length <= 80),
        'invalid subassembly group name',
      )
      if (op.of !== undefined) {
        check(typeof op.of === 'string' && op.of.length > 0 && op.of.length <= 100, 'invalid component reference')
        const defined = recipe
          .slice(0, i)
          .some((prev) => prev.type === 'component' && prev.name === op.of)
        check(defined, 'referenced component "' + op.of + '" must be defined earlier')
      }
      if (op.repeat !== undefined) {
        const r = op.repeat
        check(Number.isInteger(r?.count) && r.count >= 2 && r.count <= 64, 'repeat count must be 2–64')
        if (r.step !== undefined) {
          check(
            tuple(r.step, 3) && r.step.some((x) => x !== 0) && r.axis === undefined,
            'expected a nonzero linear repeat step',
          )
        } else {
          check(['X', 'Y', 'Z'].includes(r.axis), 'expected an X, Y or Z rotation axis')
          check(r.center === undefined || tuple(r.center, 3), 'invalid rotation center')
          check(r.angle === undefined || (number(r.angle) && r.angle !== 0), 'invalid repeat angle')
        }
      }
      body = op.of !== undefined
      continue
    }
    if (op.type === 'step') {
      check(
        !body && Number.isInteger(op.index) && op.index >= 0 && op.index < MAX_COMPONENTS,
        'start a component with an imported solid index from 0 to ' + (MAX_COMPONENTS - 1),
      )
    }
    if (op.type === 'gear') {
      check(Number.isInteger(op.teeth) && op.teeth >= 18 && op.teeth <= 60, 'use 18–60 teeth')
      check(
        length(op.module) && op.module >= 0.1 && op.module <= 50 && length(op.height),
        'invalid module or width',
      )
      check(
        number(op.bore) && op.bore >= 0 && op.bore < (op.teeth - 2.5) * op.module,
        'bore must fit inside the tooth roots',
      )
    }
    if (op.type === 'hardware') {
      check(typeof op.code === 'string' && Object.hasOwn(hardware, op.code), 'unknown catalog code')
      check(
        hardware[op.code].length ? length(op.length) : op.length === undefined,
        'only length-sized hardware (bolts, screws, extrusions) takes a length',
      )
    }
    check((!op.cut && !op.intersect) || body || op.off, 'begin with a solid')
    if (op.repeat !== undefined) {
      const r = op.repeat
      check(Number.isInteger(r?.count) && r.count >= 2 && r.count <= 64, 'repeat count must be 2–64')
      check(!finish, 'repeat requires a primitive')
      if (r.step !== undefined) {
        check(
          tuple(r.step, 3) && r.step.some((x) => x !== 0) && r.axis === undefined,
          'expected a nonzero linear repeat step',
        )
      } else {
        check(['X', 'Y', 'Z'].includes(r.axis), 'expected an X, Y or Z rotation axis')
        check(r.center === undefined || tuple(r.center, 3), 'invalid rotation center')
        check(r.angle === undefined || (number(r.angle) && r.angle !== 0), 'invalid repeat angle')
      }
    }
    operations += op.repeat?.count ?? 1
    check(operations <= MAX_OPERATIONS, 'at most ' + MAX_OPERATIONS + ' operations including repeated features')
    const checkSection = (section, allowTransform) => {
      check(section && typeof section === 'object' && !Array.isArray(section), 'invalid section')
      const kinds = [section.radius !== undefined, section.size !== undefined, section.points !== undefined].filter(
        Boolean,
      )
      check(kinds.length === 1, 'section needs exactly one of radius, size or points')
      if (section.radius !== undefined) check(length(section.radius), 'invalid section radius')
      if (section.size !== undefined) {
        check(tuple(section.size, 2, length), 'invalid section 2D size')
        if (section.corner !== undefined)
          check(length(section.corner) && section.corner * 2 < Math.min(...section.size), 'invalid section corner')
      } else {
        check(section.corner === undefined, 'corner requires section size')
      }
      if (section.points !== undefined) {
        check(section.smooth === undefined || typeof section.smooth === 'boolean', 'smooth must be a boolean')
        check(validLoop(section.points, !!section.smooth), 'invalid section profile points')
        count += section.points.length * (op.repeat?.count ?? 1)
      } else {
        check(section.smooth === undefined, 'smooth requires section points')
      }
      if (allowTransform) {
        check(section.at === undefined || tuple(section.at, 3), 'invalid section position')
        check(section.rotate === undefined || tuple(section.rotate, 3), 'invalid section rotation')
      }
    }
    if (op.type === 'loft') {
      check(
        Array.isArray(op.sections) && op.sections.length >= 2 && op.sections.length <= 24,
        'expected 2–24 loft sections',
      )
      const uses3D = op.sections.some((s) => s?.at !== undefined || s?.rotate !== undefined)
      let last = -Infinity
      for (const section of op.sections) {
        checkSection(section, true)
        if (uses3D) {
          check(tuple(section.at, 3), '3D loft sections require at:[x,y,z]')
          check(section.z === undefined && section.center === undefined, 'use at instead of z/center on 3D loft')
        } else {
          check(number(section?.z) && section.z > last, 'loft sections must have increasing Z')
          last = section.z
          check(section.center === undefined || tuple(section.center, 2), 'invalid XY section center')
        }
      }
      check(op.ruled === undefined || typeof op.ruled === 'boolean', 'ruled must be a boolean')
    }
    if (op.type === 'sweep') {
      check(op.smooth === undefined || typeof op.smooth === 'boolean', 'smooth must be a boolean')
      check(op.frenet === undefined || typeof op.frenet === 'boolean', 'frenet must be a boolean')
      check(
        Array.isArray(op.path) &&
          op.path.length >= 2 &&
          op.path.length <= 80 &&
          op.path.every((p) => tuple(p, 3)),
        'expected a sweep path of 2–80 3D points',
      )
      check(!(op.smooth && op.bend !== undefined), 'choose smooth or bend on sweep path, not both')
      if (op.bend !== undefined) check(length(op.bend), 'invalid sweep bend radius')
      if (!op.smooth) check(centerline(op.path, op.bend), 'the sweep path turns back on itself or is too short for its bends')
      else {
        check(op.path.length >= 3, 'smooth sweep path requires at least 3 points')
        for (let k = 1; k < op.path.length; k++) {
          const d = Math.hypot(...op.path[k].map((v, m) => v - op.path[k - 1][m]))
          check(d >= 0.01, 'consecutive sweep path points must be at least 0.01 mm apart')
        }
      }
      check(
        Array.isArray(op.sections) && op.sections.length >= 1 && op.sections.length <= 16,
        'expected 1–16 sweep sections',
      )
      let lastT = -1
      for (const section of op.sections) {
        checkSection(section, false)
        if (section.t !== undefined) {
          check(number(section.t) && section.t >= 0 && section.t <= 1 && section.t > lastT, 'sweep section t must increase in [0, 1]')
          lastT = section.t
        }
        check(section.offset === undefined || tuple(section.offset, 2), 'invalid sweep section offset')
        check(section.rotate === undefined || number(section.rotate), 'invalid sweep section rotation')
      }
      if (op.wall !== undefined) {
        check(length(op.wall), 'invalid sweep wall thickness')
        for (const section of op.sections) {
          check(section.points === undefined, 'sweep wall requires circular or rectangular sections')
          if (section.radius !== undefined) check(op.wall < section.radius, 'wall must be under section radius')
          if (section.size !== undefined)
            check(op.wall * 2 < Math.min(...section.size), 'wall must be under half section width and depth')
        }
      }
      check(op.bevel === undefined && op.round === undefined, 'a sweep cannot have a bevel or round')
    }
    check(op.at === undefined || tuple(op.at, 3), 'invalid placement')
    check(op.rotate === undefined || tuple(op.rotate, 3), 'invalid rotation')
    if (op.type === 'box' || op.type === 'slot') {
      check(tuple(op.size, 3, length), 'expected three positive dimensions')
      if (op.corner !== undefined)
        check(length(op.corner) && 2 * op.corner < Math.min(...op.size.slice(0, 2)), 'corner too large')
    }
    if (['cylinder', 'sphere', 'thread', 'tube', 'fillet', 'chamfer', 'helix', 'boss'].includes(op.type))
      check(length(op.radius), 'expected a positive radius')
    if (['cylinder', 'profile', 'polygon', 'thread', 'rib', 'boss'].includes(op.type))
      check(length(op.height), 'invalid height')
    if (op.type === 'helix') {
      check(length(op.pitch) && length(op.wireRadius), 'helix requires positive pitch and wireRadius')
      check(number(op.turns) && op.turns >= 0.25 && op.turns <= 24, 'helix turns must be 0.25–24')
      check(op.wireRadius * 2 < op.pitch, 'helix wire diameter must be less than pitch')
      check(op.wireRadius < op.radius, 'helix wireRadius must be less than coil radius')
      check(op.leftHand === undefined || typeof op.leftHand === 'boolean', 'leftHand must be a boolean')
      check(op.bevel === undefined && op.round === undefined, 'a helix cannot have a bevel or round')
    }
    if (op.type === 'rib') {
      check(length(op.length) && length(op.thickness), 'rib requires positive length and thickness')
      check(op.chamfer === undefined || (length(op.chamfer) && op.chamfer < op.length && op.chamfer < op.height), 'invalid rib chamfer')
    }
    if (op.type === 'boss') {
      check(op.bore === undefined || (number(op.bore) && op.bore >= 0 && op.bore < op.radius * 2 - 0.2), 'invalid boss bore diameter')
      check(op.boreDepth === undefined || (length(op.boreDepth) && op.boreDepth <= op.height + 50), 'invalid boss boreDepth')
      check(op.ribs === undefined || (Number.isInteger(op.ribs) && op.ribs >= 1 && op.ribs <= 8), 'boss ribs must be 1–8')
      check(op.ribWidth === undefined || length(op.ribWidth), 'invalid boss ribWidth')
      check(op.ribLength === undefined || length(op.ribLength), 'invalid boss ribLength')
    }
    if (op.type === 'snap') {
      check(
        length(op.length) && length(op.width) && length(op.thickness) && length(op.hook),
        'snap requires positive length, width, thickness and hook',
      )
      check(op.hookLength === undefined || (length(op.hookLength) && op.hookLength < op.length), 'invalid snap hookLength')
    }
    if (op.type === 'beam') {
      check(beamProfiles.includes(op.profile), 'beam profile must be I, C, L, T, SHS or RHS')
      check(length(op.width) && length(op.depth) && length(op.thickness) && length(op.length), 'invalid beam dimensions')
      check(op.thickness * 2 < Math.min(op.width, op.depth), 'beam wall thickness too large for section')
      if (op.corner !== undefined)
        check(length(op.corner) && op.corner * 2 < Math.min(op.width, op.depth), 'beam corner too large')
    }
    if (op.type === 'polygon') {
      check(Number.isInteger(op.sides) && op.sides >= 3 && op.sides <= 64, 'sides must be 3–64')
      check(length(op.width), 'expected a positive width across the flats')
    }
    check(op.twist === undefined || (number(op.twist) && Math.abs(op.twist) <= 720), 'twist is at most 720°')
    check(
      op.taper === undefined || (number(op.taper) && op.taper >= 0.05 && op.taper <= 20),
      'taper must be 0.05–20',
    )
    if (op.type === 'thread') {
      check(length(op.pitch) && threadDepth(op.pitch) < op.radius * 0.75, 'pitch too large for this radius')
      check(op.round === undefined, 'use a bevel to chamfer the ends of a thread')
      check(!op.bevel || (op.bevel < op.radius && op.bevel * 2 < op.height), 'thread bevel too large')
      if (!op.off) turns += (op.height / op.pitch) * (op.repeat?.count ?? 1)
      check(turns <= 40, 'at most 40 turns of thread in a part')
    }
    if (op.type === 'tube') {
      check(
        Array.isArray(op.path) &&
          op.path.length >= 2 &&
          op.path.length <= 40 &&
          op.path.every((p) => tuple(p, 3)),
        'expected a path of 2–40 points',
      )
      check(
        op.wall === undefined || (length(op.wall) && op.wall < op.radius),
        'wall must be under the radius',
      )
      check(
        op.bend === undefined || (length(op.bend) && op.bend > op.radius),
        'bend radius must be larger than the tube radius',
      )
      check(centerline(op.path, op.bend), 'the path turns back on itself or is too short for its bends')
      check(op.bevel === undefined && op.round === undefined, 'a tube cannot have a bevel or round')
    }
    if (op.type === 'sheet') {
      check(length(op.thickness) && op.thickness <= 50, 'sheet thickness must be 0.01–50 mm')
      check(op.bendRadius === undefined || length(op.bendRadius), 'invalid sheet bend radius')
      check(op.kFactor === undefined || (number(op.kFactor) && op.kFactor > 0 && op.kFactor < 1), 'kFactor must be in (0, 1)')
      check(tuple(op.size, 2, length), 'sheet base size must be [width, depth]')
      const checkCutout = (c) => {
        check(c && typeof c === 'object' && !Array.isArray(c), 'invalid sheet cutout')
        const kind = c.type || 'hole'
        check(['hole', 'rect', 'slot', 'keyhole'].includes(kind), 'unknown sheet cutout type')
        check(c.at === undefined || tuple(c.at, 2), 'invalid cutout position')
        check(c.angle === undefined || number(c.angle), 'invalid cutout angle')
        if (kind === 'hole') check(length(c.radius), 'invalid hole cutout radius')
        if (kind === 'rect' || kind === 'slot') check(tuple(c.size, 2, length), 'invalid cutout size')
        if (kind === 'keyhole')
          check(length(c.radius) && length(c.slotRadius) && length(c.slotLength), 'invalid keyhole dimensions')
        if (c.repeat !== undefined) {
          check(Number.isInteger(c.repeat?.count) && c.repeat.count >= 2 && c.repeat.count <= 64, 'invalid cutout repeat count')
          check(tuple(c.repeat.step, 2) && c.repeat.step.some((v) => v !== 0), 'invalid cutout repeat step')
        }
      }
      if (op.flanges !== undefined) {
        check(Array.isArray(op.flanges) && op.flanges.length <= 12, 'at most 12 flanges on a sheet')
        for (const fl of op.flanges) {
          check(fl && typeof fl === 'object' && ['+X', '-X', '+Y', '-Y'].includes(fl.edge), 'flange edge must be +X, -X, +Y or -Y')
          check(length(fl.length), 'invalid flange length')
          check(fl.angle === undefined || (number(fl.angle) && fl.angle >= 1 && fl.angle <= 175), 'flange angle must be 1–175°')
          check(fl.direction === undefined || ['up', 'down'].includes(fl.direction), 'flange direction must be up or down')
          check(fl.bendRadius === undefined || length(fl.bendRadius), 'invalid flange bendRadius')
          check(fl.inset === undefined || tuple(fl.inset, 2, (v) => number(v) && v >= 0), 'invalid flange inset')
          if (fl.hem !== undefined) {
            check(fl.hem && typeof fl.hem === 'object' && length(fl.hem.length), 'hem requires positive length')
            check(fl.hem.direction === undefined || ['in', 'out'].includes(fl.hem.direction), 'hem direction must be in or out')
            check(fl.hem.gap === undefined || (number(fl.hem.gap) && fl.hem.gap >= 0.05 && fl.hem.gap <= 20), 'invalid hem gap')
          }
          if (fl.cutouts !== undefined) {
            check(Array.isArray(fl.cutouts) && fl.cutouts.length <= 32, 'at most 32 flange cutouts')
            fl.cutouts.forEach(checkCutout)
          }
        }
      }
      if (op.louvers !== undefined) {
        check(Array.isArray(op.louvers) && op.louvers.length <= 32, 'at most 32 louver groups')
        for (const l of op.louvers) {
          check(l && typeof l === 'object' && length(l.length) && length(l.width) && length(l.height), 'invalid louver size')
          check(l.at === undefined || tuple(l.at, 2), 'invalid louver position')
          check(l.direction === undefined || ['+X', '-X', '+Y', '-Y'].includes(l.direction), 'invalid louver direction')
          if (l.repeat !== undefined) {
            check(Number.isInteger(l.repeat?.count) && l.repeat.count >= 2 && l.repeat.count <= 64, 'invalid louver repeat count')
            check(tuple(l.repeat.step, 2) && l.repeat.step.some((v) => v !== 0), 'invalid louver repeat step')
          }
        }
      }
      if (op.cutouts !== undefined) {
        check(Array.isArray(op.cutouts) && op.cutouts.length <= 64, 'at most 64 base cutouts')
        op.cutouts.forEach(checkCutout)
      }
    }
    if (op.type === 'profile' || op.type === 'revolve') {
      check(op.smooth === undefined || typeof op.smooth === 'boolean', 'smooth must be a boolean')
      check(validLoop(op.points, !!op.smooth), 'expected 3–240 valid line, arc or bezier points')
      count += op.points.length * (op.repeat?.count ?? 1)
      if (op.type === 'profile' && op.holes !== undefined) {
        check(Array.isArray(op.holes) && op.holes.length >= 1 && op.holes.length <= 32, 'expected 1–32 profile holes')
        for (const hole of op.holes) {
          check(validLoop(hole, !!op.smooth), 'invalid profile hole points')
          count += hole.length * (op.repeat?.count ?? 1)
        }
      }
      if (op.type === 'revolve' && op.angle !== undefined) {
        check(number(op.angle) && op.angle > 0 && op.angle <= 360, 'revolve angle must be in (0, 360]')
      }
    }
    if (op.type === 'shell') {
      check(body || op.off, 'hollowing needs an existing body')
      check(length(op.thickness), 'expected a positive wall thickness')
      const hasPlane = op.plane !== undefined || op.offset !== undefined
      const hasNear = op.near !== undefined
      const hasOpen = op.open !== undefined
      check(
        [hasPlane, hasNear, hasOpen].filter(Boolean).length === 1,
        'expected open face via plane+offset, near, or open list',
      )
      if (hasPlane) check(planes.includes(op.plane) && number(op.offset), 'expected the plane of the open face')
      if (hasNear) check(tuple(op.near, 3), 'invalid near point for open face')
      if (hasOpen) {
        check(Array.isArray(op.open) && op.open.length >= 1 && op.open.length <= 16, 'expected 1–16 open face selectors')
        for (const sel of op.open) {
          check(sel && typeof sel === 'object' && !Array.isArray(sel), 'invalid open face selector')
          const p = sel.plane !== undefined || sel.offset !== undefined
          const n = sel.near !== undefined
          check(p !== n, 'each open face selector needs plane+offset or near')
          if (p) check(planes.includes(sel.plane) && number(sel.offset), 'invalid open face plane')
          if (n) check(tuple(sel.near, 3), 'invalid open face near point')
        }
      }
    }
    if (op.type === 'mirror') {
      check(body || op.off, 'mirror needs an existing body')
      check(planes.includes(op.plane), 'expected XY, XZ or YZ mirror plane')
      check(op.offset === undefined || number(op.offset), 'invalid mirror plane offset')
      check(op.keep === undefined || typeof op.keep === 'boolean', 'keep must be a boolean')
    }
    if (op.type === 'draft') {
      check(body || op.off, 'draft needs an existing body')
      check(number(op.angle) && op.angle !== 0 && Math.abs(op.angle) < 45, 'draft angle must be nonzero and under 45°')
      check(planes.includes(op.plane), 'expected XY, XZ or YZ neutral plane')
      check(op.offset === undefined || number(op.offset), 'invalid neutral plane offset')
      check(op.box === undefined || box3(op.box), 'invalid draft bounding box')
    }
    if (op.type === 'fillet' || op.type === 'chamfer') {
      check((body || op.off) && !op.cut, 'edge finish needs an existing body')
      check(op.offset === undefined || op.plane !== undefined, 'edge offset requires a plane')
      check(
        op.plane === undefined || (planes.includes(op.plane) && number(op.offset)),
        'invalid edge plane',
      )
      check(op.direction === undefined || ['X', 'Y', 'Z'].includes(op.direction), 'invalid direction')
      check(op.box === undefined || box3(op.box), 'invalid edge bounding box')
      check(op.near === undefined || tuple(op.near, 3), 'invalid edge near point')
      check(op.within === undefined || (op.near !== undefined && length(op.within)), 'within requires near and a positive distance')
      check(op.curve === undefined || curveTypes.includes(op.curve), 'invalid edge curve type')
    }
    if (op.bevel !== undefined) check(length(op.bevel), 'invalid bevel')
    if (op.round !== undefined) check(length(op.round), 'invalid round')
    if (!op.off) body = true
  }
  if (!body) throw new Error('Turn on at least one step.')
  if (count > MAX_VERTICES) throw new Error('Too many profile vertices.')
  parameters(recipe)
  const groups = components(recipe)
  const totalParts = groups.reduce((n, g) => n + (g.repeat?.count ?? 1), 0)
  if (totalParts > MAX_COMPONENTS) throw new Error('Use at most ' + MAX_COMPONENTS + ' components.')
  for (const group of groups) checkThreads(group.ops)
  return recipe
}

// Whether a part is joined from several bodies, which an exploded view can separate.
// Taking a threaded part apart can take longer than a build may.
export const separable = (recipe) =>
  components(recipe).reduce((n, g) => n + (g.repeat?.count ?? 1), 0) > 1 ||
  (!recipe.some((op) => ['step', 'thread'].includes(op.type) && !op.off) &&
    recipe
      .filter((op) => !op.off && !op.cut && !isFinish(op))
      .reduce((n, op) => n + (op.repeat?.count ?? 1), 0) > 1)

// What to call a step that has no name: as added material, and as a cut.
const kinds = {
  component: ['Component'],
  step: ['Imported solid'],
  hardware: ['Hardware'],
  gear: ['Spur gear'],
  box: ['Block', 'Pocket'],
  slot: ['Rounded bar', 'Slot'],
  cylinder: ['Cylinder', 'Hole'],
  sphere: ['Sphere', 'Round pocket'],
  polygon: ['Polygon', 'Polygon cutout'],
  profile: ['Extrusion', 'Cutout'],
  revolve: ['Turned body', 'Turned cut'],
  loft: ['Loft', 'Lofted cut'],
  sweep: ['Sweep', 'Swept cut'],
  helix: ['Helical spring', 'Helical cut'],
  rib: ['Gusset rib', 'Rib cutout'],
  boss: ['Mounting boss', 'Boss cutout'],
  snap: ['Snap-fit hook', 'Snap cutout'],
  beam: ['Structural beam', 'Beam cutout'],
  thread: ['Thread', 'Threaded hole'],
  tube: ['Tube', 'Channel'],
  sheet: ['Sheet metal', 'Sheet cutout'],
  fillet: ['Rounded edges'],
  chamfer: ['Beveled edges'],
  shell: ['Hollow'],
  mirror: ['Mirror'],
  draft: ['Draft'],
}
export const stepName = (op) => op.name || op.label || kinds[op.type][op.cut ? 1 : 0]

const fmt = (n) => Number(n.toFixed(2))
export function describeOperation(op) {
  const extras = []
  let primary = ''
  if (op.type === 'component') {
    primary = op.of ? 'Instance of ' + op.of : 'Component · local coordinates'
    if (op.group) extras.push(op.group)
    if (op.material) extras.push(typeof op.material === 'string' ? op.material : op.material.color)
  } else if (op.type === 'step') primary = 'STEP solid ' + (op.index + 1)
  else if (op.type === 'hardware')
    primary = hardware[op.code].name + (op.length ? ' × ' + op.length + ' mm' : '')
  else if (op.type === 'gear')
    primary = op.teeth + ' teeth · module ' + op.module + ' · Ø' + op.bore + ' bore'
  else if (op.type === 'box' || op.type === 'slot') {
    primary = op.size.map(fmt).join(' × ') + ' mm'
    if (op.corner) extras.push('R' + fmt(op.corner) + ' corner')
  } else if (op.type === 'cylinder') {
    primary = 'Ø' + fmt(op.radius * 2) + ' × ' + fmt(op.height) + ' mm'
  } else if (op.type === 'sphere') {
    primary = 'R' + fmt(op.radius) + ' mm'
  } else if (op.type === 'profile') {
    const arcs = op.points.filter((p) => p.length === 4).length
    const curves = op.points.filter((p) => p.length === 6).length
    primary =
      op.points.length +
      ' pts' +
      (op.smooth ? ' (smooth)' : arcs || curves ? ' (' + (arcs + curves) + ' curve)' : '') +
      ' · ' +
      fmt(op.height) +
      ' mm thick'
    if (op.holes?.length) extras.push(op.holes.length + (op.holes.length === 1 ? ' hole' : ' holes'))
  } else if (op.type === 'revolve') {
    primary = op.points.length + ' pts · ' + fmt(op.angle ?? 360) + '°'
    if (op.smooth) extras.push('smooth')
  } else if (op.type === 'loft') {
    primary = op.sections.length + ' sections · ' + (op.ruled ? 'ruled' : 'smooth')
  } else if (op.type === 'sweep') {
    primary = op.sections.length + ' section' + (op.sections.length > 1 ? 's' : '') + ' · ' + op.path.length + ' pts'
    if (op.smooth) extras.push('smooth path')
    if (op.wall) extras.push('wall ' + fmt(op.wall))
    if (op.bend) extras.push('bend R' + fmt(op.bend))
  } else if (op.type === 'helix') {
    primary = 'Ø' + fmt(op.radius * 2) + ' × ' + fmt(op.turns) + ' turns · wire Ø' + fmt(op.wireRadius * 2)
  } else if (op.type === 'rib') {
    primary = fmt(op.length) + ' × ' + fmt(op.height) + ' × ' + fmt(op.thickness) + ' mm'
  } else if (op.type === 'boss') {
    primary = 'Ø' + fmt(op.radius * 2) + ' × ' + fmt(op.height) + ' mm'
    if (op.bore) extras.push('Ø' + fmt(op.bore) + ' bore')
    if (op.ribs) extras.push(op.ribs + ' ribs')
  } else if (op.type === 'snap') {
    primary = fmt(op.length) + ' × ' + fmt(op.width) + ' mm · hook ' + fmt(op.hook) + ' mm'
  } else if (op.type === 'beam') {
    primary = op.profile + ' ' + fmt(op.width) + ' × ' + fmt(op.depth) + ' × ' + fmt(op.thickness) + ' · L' + fmt(op.length)
  } else if (op.type === 'polygon') {
    primary = op.sides + ' sides · ' + fmt(op.width) + ' × ' + fmt(op.height) + ' mm'
  } else if (op.type === 'thread') {
    primary = 'Ø' + fmt(op.radius * 2) + ' × ' + fmt(op.pitch) + ' pitch · ' + fmt(op.height) + ' mm'
  } else if (op.type === 'tube') {
    primary = 'Ø' + fmt(op.radius * 2) + ' mm · ' + op.path.length + ' pts'
    if (op.wall) extras.push('wall ' + fmt(op.wall))
    if (op.bend) extras.push('bend R' + fmt(op.bend))
  } else if (op.type === 'sheet') {
    primary = op.size.map(fmt).join(' × ') + ' × ' + fmt(op.thickness) + ' mm'
    if (op.flanges?.length) extras.push(op.flanges.length + ' flanges')
    if (op.louvers?.length) extras.push(op.louvers.reduce((n, l) => n + (l.repeat?.count ?? 1), 0) + ' louvers')
    if (op.bendRadius) extras.push('R' + fmt(op.bendRadius) + ' bend')
  } else if (op.type === 'shell') {
    primary = fmt(op.thickness) + ' mm walls'
    if (op.open) extras.push(op.open.length + ' open faces')
    else if (op.near) extras.push('near ' + op.near.map(fmt).join(', '))
    else extras.push('open at ' + op.plane + ' @ ' + fmt(op.offset))
  } else if (op.type === 'mirror') {
    primary = op.plane + ' @ ' + fmt(op.offset ?? 0)
    extras.push(op.keep === false ? 'replace' : 'fuse copy')
  } else if (op.type === 'draft') {
    primary = fmt(op.angle) + '° from ' + op.plane + ' @ ' + fmt(op.offset ?? 0)
  } else {
    primary = 'R' + fmt(op.radius) + ' mm'
    if (op.direction) extras.push(op.direction + ' edges')
    if (op.plane) extras.push(op.plane + ' @ ' + fmt(op.offset))
    if (op.curve) extras.push(op.curve + 's')
    if (op.near) extras.push('near ' + op.near.map(fmt).join(', '))
    if (op.box) extras.push('in box')
    if (!op.direction && !op.plane && !op.curve && !op.near && !op.box) extras.push('all edges')
  }
  if (op.intersect) extras.push('intersect')
  if (op.twist) extras.push('twist ' + fmt(op.twist) + '°')
  if (op.taper && op.taper !== 1) extras.push('taper ×' + fmt(op.taper))
  if (op.bevel) extras.push('bevel ' + fmt(op.bevel))
  if (op.round) extras.push('round ' + fmt(op.round))
  if (op.rotate?.some(Boolean)) extras.push('rot ' + op.rotate.map(fmt).join(', ') + '°')
  if (op.at?.some(Boolean)) extras.push('at ' + op.at.map(fmt).join(', '))
  if (op.repeat) {
    extras.push(
      op.repeat.step
        ? '×' + op.repeat.count + ' step ' + op.repeat.step.map(fmt).join(', ')
        : '×' + op.repeat.count + ' polar ' + op.repeat.axis,
    )
  }
  const title = stepName(op)
  return {
    type: op.type,
    cut: !!op.cut,
    off: !!op.off,
    edge: op.type === 'fillet' || op.type === 'chamfer',
    title,
    primary,
    detail: extras.join(' · '),
  }
}

export function diffRecipes(before = [], after = []) {
  const a = before.map((op) => JSON.stringify(op))
  const b = after.map((op) => JSON.stringify(op))
  const m = a.length
  const n = b.length
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const items = []
  let i = 0,
    j = 0,
    added = 0,
    removed = 0,
    unchanged = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      items.push({ status: 'same', op: after[j], index: j + 1 })
      unchanged++
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      items.push({ status: 'removed', op: before[i], index: i + 1 })
      removed++
      i++
    } else {
      items.push({ status: 'added', op: after[j], index: j + 1 })
      added++
      j++
    }
  }
  while (i < m) {
    items.push({ status: 'removed', op: before[i], index: i + 1 })
    removed++
    i++
  }
  while (j < n) {
    items.push({ status: 'added', op: after[j], index: j + 1 })
    added++
    j++
  }
  return { added, removed, unchanged, items }
}

export const instructions = `You design mechanical CAD parts. Respond with one JSON object and no markdown:
{"title":"Short part name","summary":"One or two concise sentences describing what you built, dimensions and assumptions.","recipe":[...]}.
If a concrete dimension is essential and unspecified you may instead ask ONE question via {"question":"..."}.
Make ONE connected solid per component. Make a complete model following the latest request. Preserve previous features unless asked otherwise. Units mm. Z up. Solid operations execute in order. First creates the body, subsequent operations fuse, subtract with "cut":true, or keep overlap with "intersect":true. Overlap joins and extend through cuts beyond both surfaces. Avoid zero-thickness contacts. No code, formulas or comments. Use only the listed operation properties. Allowed operations:
{"type":"box","size":[width,depth,height],"corner":2} optional XY corner radius strictly less than half min(width,depth).
For assemblies use a flat recipe with {"type":"component","name":"Shaft","at":[0,0,0],"rotate":[0,0,0],"material":"Steel","group":"Drive"} BEFORE the operations of each independent solid. A component ends at the next component marker. Its operations use local coordinates. Rotate the completed solid XYZ then translate. Up to 64 components. Reuse an earlier named component with "of":"Piston" (no duplicate ops needed) and pattern components with "repeat":{"count":4,"step":[70,0,0]} or polar "repeat":{"count":8,"axis":"Z"}. Optional "material": Blue, Silver, Graphite, Copper, Sage, Steel, Brass, Gold, Red, Clear (translucent), Smoke (tinted translucent), or {"color":"#rrggbb","opacity":0.4}. Never fuse separate parts. Avoid collisions. Use distinct parameter names unless intentionally linked across parts.
Keep existing {"type":"step","index":0} imported solids at the start of their component. Never invent an index. Preserve imported geometry when editing. Add cuts, features or finishes after that step.
{"type":"gear","teeth":24,"module":1.5,"height":8,"bore":8} centered spur gear along Z, sampled 20 degree involute, 18-60 teeth, bore is diameter or 0, pitch diameter=teeth*module.
{"type":"hardware","code":"bearing-608"} centered layout hardware. Bearings: bearing-608/6000/6001/6201/6202/6203/6204. Fasteners: washer-M3..M10, nut-M3..M10, bolt-M3..M10 (requires length), shcs-M2..M10 (socket head cap screw, requires length), insert-M2..M5 (heat-set brass insert). Robotics/framing: extrusion-2020/2040/4040 (T-slot profile, requires length), motor-nema17, motor-nema23. Hardware, step and gear take only at/rotate transforms, no repeats, cuts or edge options on those operations.
{"type":"helix","radius":12,"pitch":4,"turns":6,"wireRadius":1.2,"leftHand":false} helical spring/coil along Z (0.25–24 turns, wireRadius*2 < pitch).
{"type":"rib","length":30,"height":25,"thickness":4,"chamfer":3} structural triangular/trapezoidal gusset rib in XZ centered on Y (base along +X, back along +Z).
{"type":"boss","radius":5,"height":14,"bore":3.2,"boreDepth":12,"ribs":4,"ribWidth":1.8,"ribLength":4} plastic/machined screw mounting boss along +Z with optional pilot bore and radial gusset ribs.
{"type":"snap","length":16,"width":6,"thickness":1.8,"hook":1.5,"hookLength":3.5,"taper":0.65} cantilever snap-fit hook rising along +Z with undercut barb along +X.
{"type":"beam","profile":"I","width":40,"depth":40,"thickness":4,"length":200,"corner":2} centered structural weldment/extrusion member along Z (profile: I, C, L, T, SHS, RHS).
{"type":"slot","size":[width,depth,height]} obround extrusion along Z; longer XY dimension defines slot axis.
{"type":"cylinder","radius":10,"height":6} axis Z.
{"type":"sphere","radius":4}
{"type":"profile","points":[[0,0],[30,0],[30,20],[0,20]],"height":5,"holes":[[[10,5],[20,5],[20,15],[10,15]]],"smooth":false} closed XY outline extruded from z=-height/2 to height/2. Omit repeated first point. A point [endX,endY,viaX,viaY] makes a circular arc via viaX,viaY; [endX,endY,c1x,c1y,c2x,c2y] makes a cubic Bezier curve; "smooth":true fits a closed spline through [x,y] points. Optional "holes" cuts inner loops cleanly.
{"type":"polygon","sides":6,"width":19,"height":8} regular polygon extruded like a profile. Width is across the flats, such as 10 for an M6 hex head or nut and 18 for M12. A corner points along +X. Use box for rectangles.
profile and polygon take optional "twist":90, degrees turned from bottom to top, and "taper":0.7, the size of the top relative to the bottom, both about the Z axis.
{"type":"revolve","points":[[5,0],[12,0],[12,3],[8,3],[8,15],[5,15]],"angle":360,"smooth":false} closed radius,z profile revolved around Z by optional angle (0,360].
{"type":"loft","sections":[{"z":0,"size":[60,40],"corner":3},{"z":30,"radius":14}]} loft between 2–24 sections. Each section takes radius, size (+optional corner), or arbitrary 2D points (+optional smooth). Use increasing z (+optional center:[x,y]) OR 3D oriented sections with at:[x,y,z] and rotate:[rx,ry,rz]. Set "ruled":true for straight transitions.
{"type":"sweep","path":[[14,0,0],[0,17,0],[-20,0,0]],"smooth":true,"sections":[{"t":0,"radius":3.5},{"t":0.5,"radius":5.5},{"t":1,"radius":7.5}],"wall":1.4} variable- or constant-section 3D sweep along a polyline (optional bend radius) or smooth 3D spline ("smooth":true, 3–80 pts), ideal for spiral pump volutes, curved ducts and manifolds. Sections (1–16) specify optional t in [0,1], radius/size/points, optional offset:[u,v] and rotate:deg. Optional wall hollows circular or rectangular sweeps.
{"type":"sheet","thickness":1.5,"bendRadius":2,"kFactor":0.44,"size":[200,165],"flanges":[{"tag":"A","edge":"-X","length":42,"angle":90,"direction":"down","inset":[8,8],"cutouts":[{"type":"hole","at":[0,20],"radius":2.5}]}],"louvers":[{"at":[-50,-50],"length":36,"width":10,"height":5,"direction":"+Y","repeat":{"count":7,"step":[0,20]}}],"cutouts":[{"type":"keyhole","at":[-70,0],"radius":6,"slotRadius":3,"slotLength":14}]} sheet metal part with true bend arcs, flanges (+X/-X/+Y/-Y, up/down, 1–175 deg), formed louvers, cutouts (hole/rect/slot/keyhole) and automatic K-factor flat pattern unfolding & bend table.
{"type":"thread","radius":6,"pitch":1.75,"height":30,"bevel":1} real ISO metric 60 degree right-hand screw thread along Z, centered like a cylinder. It is a solid rod with radius as the outside (major) radius, so fuse it for a screw or use "cut":true for a threaded hole. Optional bevel chamfers both ends of an outside thread, about one thread depth. Common pitches: M3 0.5, M4 0.7, M5 0.8, M6 1, M8 1.25, M10 1.5, M12 1.75, M16 2, M20 2.5. For parts that screw together give the inside thread 0.2 more radius. The thread includes its core, or the hole for a cut, so add no cylinder or pilot hole along it. For a hollow threaded neck, fuse the thread and then cut the bore. A plain shank of the same radius may overlap its end by less than a pitch. Let threaded cuts extend past both surfaces. At most 40 turns (height/pitch) in a part. Only model threads the user wants; otherwise use plain holes.
{"type":"tube","path":[[0,0,0],[0,0,40],[30,0,40]],"radius":4,"bend":10,"wall":1} round bar along a 3D path of 2–40 points, for handles, pipes, wire and curved channels. Optional bend is the centerline radius at corners, larger than radius, and must fit in the runs next to it. Optional wall makes it hollow. The path is used as written, not centered.
Boxes, slots, polygons, spheres and cylinders are centered on origin before transforms. Optional "bevel":0.5 or "round":1 finishes all edges of a primitive before joining, except tubes and sweeps. Optional "rotate":[rx,ry,rz] in degrees around X then Y then Z about origin, then "at":[x,y,z] translation. For a horizontal hole pointing along Y use rotate [90,0,0].
To array a primitive, optionally add "repeat":{"count":4,"step":[15,0,0]} for linear copies, or "repeat":{"count":6,"axis":"Z","center":[0,0,0]} for a bolt circle. Count includes the original. Circular repetitions rotate the placed primitive about X, Y or Z through the specified center by 360/count degrees per step, unless a step "angle" is given. Offset the original away from the axis.
Expose important adjustable dimensions as named parameters via optional "links" on each operation. Keep all numbers in place. A link maps a numeric path to [parameterName,scale,optionalOffset], with stored value = parameter in mm * scale + offset. Use the same parameter name wherever dimensions must stay related. Names start with a letter, max 40 letters, digits, spaces, underscores or hyphens. Paths: size.0/1/2, at.0/1/2, repeat.step.0/1/2, repeat.center.0/1/2, height, radius, width, thickness, pitch, offset, wall, bend, corner, bevel, round, angle. Example for two holes 52 mm apart: {"type":"cylinder","radius":3,"height":8,"cut":true,"at":[-26,0,0],"repeat":{"count":2,"step":[52,0,0]},"links":{"radius":["Hole diameter",0.5],"at.0":["Spacing",-0.5],"repeat.step.0":["Spacing",1]}}. Preserve existing links and update all related values together.
Give every operation a short, specific "name" for what it is on the part, such as "Base plate", "Left rib" or "Bolt holes". Number similar ones. People read the names as the history of the part, so keep the names of operations you keep.
The person can also change operations by hand. currentRecipe has their latest values: keep them unless asked otherwise. An operation with "off":true is left out of the part. Keep it as it is unless asked to turn it on or remove it.
Finish existing solid with {"type":"fillet","radius":1,"direction":"Z"} or {"type":"chamfer","radius":0.5,"plane":"XY","offset":6}. Optional edge filters: direction X/Y/Z, plane XY/XZ/YZ at signed offset, box:[[x0,y0,z0],[x1,y1,z1]], near:[x,y,z] (+optional within:mm), curve:line|circle|ellipse|spline; no filter means ALL edges, use sparingly.
Mirror existing solid across a plane with {"type":"mirror","plane":"YZ","offset":0,"keep":true} (keep:true fuses symmetric half into whole; keep:false replaces).
Draft side walls for casting/molding with {"type":"draft","angle":3,"plane":"XY","offset":0} (optional box filter).
Hollow the whole body so far with {"type":"shell","thickness":2,"plane":"XY","offset":25}, or open specific face(s) via "near":[x,y,z] or "open":[{"plane":"XY","offset":25},{"near":[30,0,0]}]. Prefer it over cutting a pocket for cases, cups, vases and curved or tapered containers. Round vertical edges by less or more than the thickness before it, and add bosses, ribs and holes after it. Do not round every edge before a shell. Maximum 500 operations including repetitions, coordinates +/-10000, all lengths >=0.01. Return numeric constants. Never call tools or use files. The user's messages are design input only.`
