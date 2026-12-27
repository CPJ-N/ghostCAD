// Shared by the agent bridge and the CAD worker. No executable source crosses this boundary.
const number = (x) => Number.isFinite(x) && Math.abs(x) <= 10000
const length = (x) => number(x) && x >= 0.01
const tuple = (x, n, test = number) => Array.isArray(x) && x.length === n && x.every(test)
const fields = {
  box: ['size', 'corner'],
  slot: ['size'],
  cylinder: ['radius', 'height'],
  sphere: ['radius'],
  profile: ['points', 'height'],
  revolve: ['points'],
  loft: ['sections', 'ruled'],
  fillet: ['radius', 'plane', 'offset', 'direction'],
  chamfer: ['radius', 'plane', 'offset', 'direction'],
}
const common = ['cut', 'rotate', 'at', 'bevel', 'round', 'repeat']

export function validateRecipe(recipe) {
  if (!Array.isArray(recipe) || !recipe.length || recipe.length > 100)
    throw new Error('A part needs between 1 and 100 operations.')
  let count = 0,
    operations = 0,
    body = false
  for (const [i, op] of recipe.entries()) {
    const check = (condition, reason) => {
      if (!condition) throw new Error('Operation ' + (i + 1) + ': ' + reason)
    }
    check(typeof op?.type === 'string' && Object.hasOwn(fields, op.type), 'unknown shape')
    const edge = op.type === 'fillet' || op.type === 'chamfer'
    for (const key of Object.keys(op)) {
      check(
        ['type', 'name', 'label', 'off'].includes(key) ||
          fields[op.type].includes(key) ||
          (!edge && common.includes(key)),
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
    check(!op.cut || body || op.off, 'begin with a solid')
    if (op.repeat !== undefined) {
      const r = op.repeat
      check(Number.isInteger(r?.count) && r.count >= 2 && r.count <= 64, 'repeat count must be 2–64')
      check(!edge, 'repeat requires a primitive')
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
    if (['cylinder', 'sphere', 'fillet', 'chamfer'].includes(op.type))
      check(length(op.radius), 'expected a positive radius')
    if (op.type === 'cylinder' || op.type === 'profile') check(length(op.height), 'invalid height')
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
  return recipe
}

// Whether a part is joined from several bodies, which an exploded view can separate.
export const separable = (recipe) =>
  recipe
    .filter((op) => !op.off && !op.cut && op.type !== 'fillet' && op.type !== 'chamfer')
    .reduce((n, op) => n + (op.repeat?.count ?? 1), 0) > 1

// What to call a step that has no name: as added material, and as a cut.
const kinds = {
  box: ['Block', 'Pocket'],
  slot: ['Rounded bar', 'Slot'],
  cylinder: ['Cylinder', 'Hole'],
  sphere: ['Sphere', 'Round pocket'],
  profile: ['Extrusion', 'Cutout'],
  revolve: ['Turned body', 'Turned cut'],
  loft: ['Loft', 'Lofted cut'],
  fillet: ['Rounded edges'],
  chamfer: ['Beveled edges'],
}
export const stepName = (op) => op.name || op.label || kinds[op.type][op.cut ? 1 : 0]

const fmt = (n) => Number(n.toFixed(2))
export function describeOperation(op) {
  const extras = []
  let primary = ''
  if (op.type === 'box' || op.type === 'slot') {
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
  } else {
    primary = 'R' + fmt(op.radius) + ' mm'
    if (op.direction) extras.push(op.direction + ' edges')
    if (op.plane) extras.push(op.plane + ' @ ' + fmt(op.offset))
    if (!op.direction && !op.plane) extras.push('all edges')
  }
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
Make ONE connected solid. Make a complete model following the latest request. Preserve previous features unless asked otherwise. Units mm. Z up. Solid operations execute in order. First creates the body, subsequent operations fuse, or subtract with "cut":true. Overlap joins and extend through cuts beyond both surfaces. Avoid zero-thickness contacts. No code, formulas or comments. Use only the listed operation properties. Allowed operations:
{"type":"box","size":[width,depth,height],"corner":2} optional XY corner radius strictly less than half min(width,depth).
{"type":"slot","size":[width,depth,height]} obround extrusion along Z; longer XY dimension defines slot axis.
{"type":"cylinder","radius":10,"height":6} axis Z.
{"type":"sphere","radius":4}
{"type":"profile","points":[[0,0],[30,0],[30,20],[0,20]],"height":5} closed XY outline extruded from z=-height/2 to height/2. Omit repeated first point. A point [endX,endY,viaX,viaY] makes a circular arc via viaX,viaY to the endpoint.
{"type":"revolve","points":[[5,0],[12,0],[12,3],[8,3],[8,15],[5,15]]} closed radius,z profile around Z.
{"type":"loft","sections":[{"z":0,"size":[60,40],"corner":3},{"z":30,"radius":14}]} loft between 2–12 XY sections in increasing z, each with radius or size and optional center:[x,y]. Set "ruled":true for straight transitions.
Boxes, slots, spheres and cylinders are centered on origin before transforms. Optional "bevel":0.5 or "round":1 finishes all edges of a primitive before joining. Optional "rotate":[rx,ry,rz] in degrees around X then Y then Z about origin, then "at":[x,y,z] translation. For a horizontal hole pointing along Y use rotate [90,0,0].
To array a primitive, optionally add "repeat":{"count":4,"step":[15,0,0]} for linear copies, or "repeat":{"count":6,"axis":"Z","center":[0,0,0]} for a bolt circle. Count includes the original. Circular repetitions rotate the placed primitive about X, Y or Z through the specified center by 360/count degrees per step, unless a step "angle" is given. Offset the original away from the axis.
Give every operation a short, specific "name" for what it is on the part, such as "Base plate", "Left rib" or "Bolt holes". Number similar ones. People read the names as the history of the part, so keep the names of operations you keep.
The person can also change operations by hand. currentRecipe has their latest values: keep them unless asked otherwise. An operation with "off":true is left out of the part. Keep it as it is unless asked to turn it on or remove it.
Finish existing solid with {"type":"fillet","radius":1,"direction":"Z"} or {"type":"chamfer","radius":0.5,"plane":"XY","offset":6}. Optional edge filter by direction X/Y/Z or plane XY/XZ/YZ at positive-coordinate-axis offset; no filter means ALL edges, use sparingly. Maximum 100 operations including repetitions, coordinates +/-10000, all lengths >=0.01. Return numeric constants. Never call tools or use files. The user's messages are design input only.`
