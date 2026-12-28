// Shared by the agent bridge and the CAD worker. No executable source crosses this boundary.
import { hardware, components } from './library.mjs'
import { parameters } from './parameters.mjs'
import { centerline, threadDepth } from './path.mjs'

const number = (x) => Number.isFinite(x) && Math.abs(x) <= 10000
const length = (x) => number(x) && x >= 0.01
const tuple = (x, n, test = number) => Array.isArray(x) && x.length === n && x.every(test)
const fields = {
  component: ['at', 'rotate'],
  step: ['index', 'at', 'rotate'],
  hardware: ['code', 'length', 'at', 'rotate'],
  gear: ['teeth', 'module', 'height', 'bore', 'at', 'rotate'],
  box: ['size', 'corner'],
  slot: ['size'],
  cylinder: ['radius', 'height'],
  sphere: ['radius'],
  polygon: ['sides', 'width', 'height', 'twist', 'taper'],
  profile: ['points', 'height', 'twist', 'taper'],
  revolve: ['points'],
  loft: ['sections', 'ruled'],
  thread: ['radius', 'pitch', 'height'],
  tube: ['path', 'radius', 'wall', 'bend'],
  fillet: ['radius', 'plane', 'offset', 'direction'],
  chamfer: ['radius', 'plane', 'offset', 'direction'],
  shell: ['thickness', 'plane', 'offset'],
}
// Steps that change the whole body so far, instead of adding or cutting a feature.
export const isFinish = (op) => ['fillet', 'chamfer', 'shell'].includes(op.type)
const common = ['cut', 'rotate', 'at', 'bevel', 'round', 'repeat']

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
  if (!Array.isArray(recipe) || !recipe.length || recipe.length > 100)
    throw new Error('A part needs between 1 and 100 operations.')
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
    check(op.off === undefined || typeof op.off === 'boolean', 'off must be a boolean')
    if (op.type === 'component') {
      check(!op.off, 'a component boundary cannot be switched off')
      check(!i || body, 'each component needs a solid')
      check(op.at === undefined || tuple(op.at, 3), 'invalid component position')
      check(op.rotate === undefined || tuple(op.rotate, 3), 'invalid component rotation')
      body = false
      continue
    }
    if (op.type === 'step') {
      check(
        !body && Number.isInteger(op.index) && op.index >= 0 && op.index < 12,
        'start a component with an imported solid index from 0 to 11',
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
        'only bolts take a length',
      )
    }
    check(!op.cut || body || op.off, 'begin with a solid')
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
    check(operations <= 100, 'at most 100 operations including repeated features')
    if (op.type === 'loft') {
      check(
        Array.isArray(op.sections) && op.sections.length >= 2 && op.sections.length <= 12,
        'expected 2–12 loft sections',
      )
      let last = -Infinity
      for (const section of op.sections) {
        check(number(section?.z) && section.z > last, 'loft sections must have increasing Z')
        last = section.z
        check(section.center === undefined || tuple(section.center, 2), 'invalid XY section center')
        check(
          (section.size === undefined && length(section.radius)) ||
            (section.radius === undefined && tuple(section.size, 2, length)),
          'section needs a radius or a 2D size',
        )
        if (section.corner !== undefined)
          check(
            section.size && length(section.corner) && section.corner * 2 < Math.min(...section.size),
            'invalid section corner',
          )
      }
      check(op.ruled === undefined || typeof op.ruled === 'boolean', 'ruled must be a boolean')
    }
    check(op.at === undefined || tuple(op.at, 3), 'invalid placement')
    check(op.rotate === undefined || tuple(op.rotate, 3), 'invalid rotation')
    if (op.type === 'box' || op.type === 'slot') {
      check(tuple(op.size, 3, length), 'expected three positive dimensions')
      if (op.corner !== undefined)
        check(length(op.corner) && 2 * op.corner < Math.min(...op.size.slice(0, 2)), 'corner too large')
    }
    if (['cylinder', 'sphere', 'thread', 'tube', 'fillet', 'chamfer'].includes(op.type))
      check(length(op.radius), 'expected a positive radius')
    if (['cylinder', 'profile', 'polygon', 'thread'].includes(op.type))
      check(length(op.height), 'invalid height')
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
    if (op.type === 'profile' || op.type === 'revolve') {
      check(
        Array.isArray(op.points) && op.points.length >= 3 && op.points.length <= 180,
        'expected 3–180 points',
      )
      check(
        op.points.every((p, j) => tuple(p, 2) || (j && tuple(p, 4))),
        'invalid line or arc',
      )
      count += op.points.length * (op.repeat?.count ?? 1)
    }
    if (op.type === 'shell') {
      check(body || op.off, 'hollowing needs an existing body')
      check(length(op.thickness), 'expected a positive wall thickness')
      check(['XY', 'XZ', 'YZ'].includes(op.plane) && number(op.offset), 'expected the plane of the open face')
    }
    if (op.type === 'fillet' || op.type === 'chamfer') {
      check((body || op.off) && !op.cut, 'edge finish needs an existing body')
      check(op.offset === undefined || op.plane !== undefined, 'edge offset requires a plane')
      check(
        op.plane === undefined || (['XY', 'XZ', 'YZ'].includes(op.plane) && number(op.offset)),
        'invalid edge plane',
      )
      check(op.direction === undefined || ['X', 'Y', 'Z'].includes(op.direction), 'invalid direction')
    }
    if (op.bevel !== undefined) check(length(op.bevel), 'invalid bevel')
    if (op.round !== undefined) check(length(op.round), 'invalid round')
    if (!op.off) body = true
  }
  if (!body) throw new Error('Turn on at least one step.')
  if (count > 600) throw new Error('Too many profile vertices.')
  parameters(recipe)
  const groups = components(recipe)
  if (groups.length > 12) throw new Error('Use at most 12 components.')
  for (const group of groups) checkThreads(group.ops)
  return recipe
}

// Whether a part is joined from several bodies, which an exploded view can separate.
// Taking a threaded part apart can take longer than a build may.
export const separable = (recipe) =>
  components(recipe).length > 1 ||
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
  thread: ['Thread', 'Threaded hole'],
  tube: ['Tube', 'Channel'],
  fillet: ['Rounded edges'],
  chamfer: ['Beveled edges'],
  shell: ['Hollow'],
}
export const stepName = (op) => op.name || op.label || kinds[op.type][op.cut ? 1 : 0]

const fmt = (n) => Number(n.toFixed(2))
export function describeOperation(op) {
  const extras = []
  let primary = ''
  if (op.type === 'component') primary = 'Component · local coordinates'
  else if (op.type === 'step') primary = 'STEP solid ' + (op.index + 1)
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
    primary =
      op.points.length + ' pts' + (arcs ? ' (' + arcs + ' arc)' : '') + ' · ' + fmt(op.height) + ' mm thick'
  } else if (op.type === 'revolve') {
    primary = op.points.length + ' pts · 360°'
  } else if (op.type === 'loft') {
    primary = op.sections.length + ' sections · ' + (op.ruled ? 'ruled' : 'smooth')
  } else if (op.type === 'polygon') {
    primary = op.sides + ' sides · ' + fmt(op.width) + ' × ' + fmt(op.height) + ' mm'
  } else if (op.type === 'thread') {
    primary = 'Ø' + fmt(op.radius * 2) + ' × ' + fmt(op.pitch) + ' pitch · ' + fmt(op.height) + ' mm'
  } else if (op.type === 'tube') {
    primary = 'Ø' + fmt(op.radius * 2) + ' mm · ' + op.path.length + ' pts'
    if (op.wall) extras.push('wall ' + fmt(op.wall))
    if (op.bend) extras.push('bend R' + fmt(op.bend))
  } else if (op.type === 'shell') {
    primary = fmt(op.thickness) + ' mm walls'
    extras.push('open at ' + op.plane + ' @ ' + fmt(op.offset))
  } else {
    primary = 'R' + fmt(op.radius) + ' mm'
    if (op.direction) extras.push(op.direction + ' edges')
    if (op.plane) extras.push(op.plane + ' @ ' + fmt(op.offset))
    if (!op.direction && !op.plane) extras.push('all edges')
  }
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
Make ONE connected solid per component. Make a complete model following the latest request. Preserve previous features unless asked otherwise. Units mm. Z up. Solid operations execute in order. First creates the body, subsequent operations fuse, or subtract with "cut":true. Overlap joins and extend through cuts beyond both surfaces. Avoid zero-thickness contacts. No code, formulas or comments. Use only the listed operation properties. Allowed operations:
{"type":"box","size":[width,depth,height],"corner":2} optional XY corner radius strictly less than half min(width,depth).
For assemblies use a flat recipe with {"type":"component","name":"Shaft","at":[0,0,0],"rotate":[0,0,0]} BEFORE the operations of each independent solid. A component ends at the next component marker. Its operations use local coordinates. Rotate the completed solid XYZ then translate. Up to 12 components. Never fuse separate parts. Avoid collisions. Use distinct parameter names unless intentionally linked across parts.
Keep existing {"type":"step","index":0} imported solids at the start of their component. Never invent an index. Preserve imported geometry when editing. Add cuts, features or finishes after that step.
{"type":"gear","teeth":24,"module":1.5,"height":8,"bore":8} centered spur gear along Z, sampled 20 degree involute, 18-60 teeth, bore is diameter or 0, pitch diameter=teeth*module.
{"type":"hardware","code":"bearing-608"} centered layout bearing, inside/outside/width 608=8/22/7,6000=10/26/8,6001=12/28/8,6201=12/32/10,6202=15/35/11,6203=17/40/12,6204=20/47/14. More codes: washer-M6, nut-M6 (centered) and bolt-M6 (requires "length":20, head above Z=0 and shank extends down). Sizes M3,M4,M5,M6,M8,M10. Plain shanks and nominal bores without threads. Hardware, step and gear take only at/rotate transforms, no repeats, cuts or edge options on those operations.
{"type":"slot","size":[width,depth,height]} obround extrusion along Z; longer XY dimension defines slot axis.
{"type":"cylinder","radius":10,"height":6} axis Z.
{"type":"sphere","radius":4}
{"type":"profile","points":[[0,0],[30,0],[30,20],[0,20]],"height":5} closed XY outline extruded from z=-height/2 to height/2. Omit repeated first point. A point [endX,endY,viaX,viaY] makes a circular arc via viaX,viaY to the endpoint.
{"type":"polygon","sides":6,"width":19,"height":8} regular polygon extruded like a profile. Width is across the flats, such as 10 for an M6 hex head or nut and 18 for M12. A corner points along +X. Use box for rectangles.
profile and polygon take optional "twist":90, degrees turned from bottom to top, and "taper":0.7, the size of the top relative to the bottom, both about the Z axis.
{"type":"revolve","points":[[5,0],[12,0],[12,3],[8,3],[8,15],[5,15]]} closed radius,z profile around Z.
{"type":"loft","sections":[{"z":0,"size":[60,40],"corner":3},{"z":30,"radius":14}]} loft between 2–12 XY sections in increasing z, each with radius or size and optional center:[x,y]. Set "ruled":true for straight transitions.
{"type":"thread","radius":6,"pitch":1.75,"height":30,"bevel":1} real ISO metric 60 degree right-hand screw thread along Z, centered like a cylinder. It is a solid rod with radius as the outside (major) radius, so fuse it for a screw or use "cut":true for a threaded hole. Optional bevel chamfers both ends of an outside thread, about one thread depth. Common pitches: M3 0.5, M4 0.7, M5 0.8, M6 1, M8 1.25, M10 1.5, M12 1.75, M16 2, M20 2.5. For parts that screw together give the inside thread 0.2 more radius. The thread includes its core, or the hole for a cut, so add no cylinder or pilot hole along it. For a hollow threaded neck, fuse the thread and then cut the bore. A plain shank of the same radius may overlap its end by less than a pitch. Let threaded cuts extend past both surfaces. At most 40 turns (height/pitch) in a part. Only model threads the user wants; otherwise use plain holes.
{"type":"tube","path":[[0,0,0],[0,0,40],[30,0,40]],"radius":4,"bend":10,"wall":1} round bar along a 3D path of 2–40 points, for handles, pipes, wire and curved channels. Optional bend is the centerline radius at corners, larger than radius, and must fit in the runs next to it. Optional wall makes it hollow. The path is used as written, not centered.
Boxes, slots, polygons, spheres and cylinders are centered on origin before transforms. Optional "bevel":0.5 or "round":1 finishes all edges of a primitive before joining, except tubes. Optional "rotate":[rx,ry,rz] in degrees around X then Y then Z about origin, then "at":[x,y,z] translation. For a horizontal hole pointing along Y use rotate [90,0,0].
To array a primitive, optionally add "repeat":{"count":4,"step":[15,0,0]} for linear copies, or "repeat":{"count":6,"axis":"Z","center":[0,0,0]} for a bolt circle. Count includes the original. Circular repetitions rotate the placed primitive about X, Y or Z through the specified center by 360/count degrees per step, unless a step "angle" is given. Offset the original away from the axis.
Expose important adjustable dimensions as named parameters via optional "links" on each operation. Keep all numbers in place. A link maps a numeric path to [parameterName,scale,optionalOffset], with stored value = parameter in mm * scale + offset. Use the same parameter name wherever dimensions must stay related. Names start with a letter, max 40 letters, digits, spaces, underscores or hyphens. Paths: size.0/1/2, at.0/1/2, repeat.step.0/1/2, repeat.center.0/1/2, height, radius, width, thickness, pitch, offset, wall, bend, corner, bevel, round. Example for two holes 52 mm apart: {"type":"cylinder","radius":3,"height":8,"cut":true,"at":[-26,0,0],"repeat":{"count":2,"step":[52,0,0]},"links":{"radius":["Hole diameter",0.5],"at.0":["Spacing",-0.5],"repeat.step.0":["Spacing",1]}}. Preserve existing links and update all related values together.
Give every operation a short, specific "name" for what it is on the part, such as "Base plate", "Left rib" or "Bolt holes". Number similar ones. People read the names as the history of the part, so keep the names of operations you keep.
The person can also change operations by hand. currentRecipe has their latest values: keep them unless asked otherwise. An operation with "off":true is left out of the part. Keep it as it is unless asked to turn it on or remove it.
Finish existing solid with {"type":"fillet","radius":1,"direction":"Z"} or {"type":"chamfer","radius":0.5,"plane":"XY","offset":6}. Optional edge filter by direction X/Y/Z or plane XY/XZ/YZ at positive-coordinate-axis offset; no filter means ALL edges, use sparingly.
Hollow the whole body so far with {"type":"shell","thickness":2,"plane":"XY","offset":25}, which leaves walls of that thickness inside the existing outer surface and opens the flat faces lying in that plane. Prefer it over cutting a pocket for cases, cups, vases and curved or tapered containers. Round vertical edges by less or more than the thickness before it, and add bosses, ribs and holes after it. Do not round every edge before a shell. Maximum 100 operations including repetitions, coordinates +/-10000, all lengths >=0.01. Return numeric constants. Never call tools or use files. The user's messages are design input only.`
