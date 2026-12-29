// Changes that someone makes to the steps of a part by hand. Every function
// returns new steps, so the version they came from stays as it is.
//
// An edit is a list of { op, from }, where from is the place of the step in the
// original recipe. It survives moving and deleting others.
import { parameters, precise } from '../cad/parameters.mjs'
import { isFinish, stepName } from '../cad/recipe.mjs'

export const startEdit = (recipe) => recipe.map((op, from) => ({ op, from }))

const read = (op, path) => path.reduce((value, key) => value?.[key], op)
// path is where the value is in the step. A diameter is twice what is stored.
// empty is the value that means there is none.
const number = (label, path, more = {}) => ({ label, path, unit: ' mm', ...more })
const diameter = (label, path) => number(label, path, { factor: 2, min: 0.02 })
const length = (label, path) => number(label, path, { min: 0.01 })
const optional = (label, path) => number(label, path, { min: 0, empty: 0 })
const xyz = (label, path, more) =>
  ['X', 'Y', 'Z'].map((axis, i) => number(label + ' ' + axis, [...path, i], more))

const twisting = [
  { label: 'Twist', path: ['twist'], unit: '°', empty: 0, min: -720, max: 720 },
  { label: 'Top scale', path: ['taper'], unit: '×', empty: 1, min: 0.05, max: 20 },
]

function shapeFields(op) {
  switch (op.type) {
    case 'gear':
      return [
        number('Teeth', ['teeth'], { unit: '', whole: true, min: 18, max: 60 }),
        length('Module', ['module']),
        length('Height', ['height']),
        number('Bore', ['bore'], { min: 0 }),
      ]
    case 'hardware':
      return op.length ? [length('Length', ['length'])] : []
    case 'box':
    case 'slot':
      return [
        ...['Width', 'Depth', 'Height'].map((label, i) => length(label, ['size', i])),
        ...(op.type === 'box' ? [optional('Corner radius', ['corner'])] : []),
      ]
    case 'cylinder':
      return [diameter('Diameter', ['radius']), length('Height', ['height'])]
    case 'sphere':
      return [diameter('Diameter', ['radius'])]
    case 'profile':
      return [length('Thickness', ['height']), ...twisting]
    case 'polygon':
      return [
        { label: 'Sides', path: ['sides'], unit: '', min: 3, max: 64, whole: true },
        length('Across flats', ['width']),
        length('Height', ['height']),
        ...twisting,
      ]
    case 'revolve':
      return [{ label: 'Angle', path: ['angle'], unit: '°', empty: 360, min: 0.1, max: 360 }]
    case 'sweep':
      return [
        optional('Wall', ['wall']),
        ...(op.smooth ? [] : [optional('Bend radius', ['bend'])]),
      ]
    case 'helix':
      return [
        diameter('Coil diameter', ['radius']),
        length('Pitch', ['pitch']),
        number('Turns', ['turns'], { unit: '', min: 0.25, max: 24 }),
        diameter('Wire diameter', ['wireRadius']),
      ]
    case 'rib':
      return [length('Length', ['length']), length('Height', ['height']), length('Thickness', ['thickness'])]
    case 'boss':
      return [
        diameter('Outer diameter', ['radius']),
        length('Height', ['height']),
        optional('Bore diameter', ['bore']),
      ]
    case 'snap':
      return [
        length('Length', ['length']),
        length('Width', ['width']),
        length('Thickness', ['thickness']),
        length('Hook', ['hook']),
      ]
    case 'beam':
      return [
        length('Width', ['width']),
        length('Depth', ['depth']),
        length('Wall', ['thickness']),
        length('Length', ['length']),
      ]
    case 'thread':
      return [diameter('Diameter', ['radius']), length('Pitch', ['pitch']), length('Height', ['height'])]
    case 'tube':
      return [diameter('Diameter', ['radius']), optional('Wall', ['wall']), optional('Bend radius', ['bend'])]
    case 'sheet':
      return [
        length('Width', ['size', 0]),
        length('Depth', ['size', 1]),
        length('Thickness', ['thickness']),
        optional('Bend radius', ['bendRadius']),
      ]
    case 'shell':
      return [
        length('Wall', ['thickness']),
        ...(op.plane
          ? [
              {
                label: 'Open face',
                path: ['plane'],
                options: ['XY', 'XZ', 'YZ'].map((plane) => [plane, plane]),
              },
              number('Plane offset', ['offset']),
            ]
          : []),
      ]
    case 'mirror':
      return [
        {
          label: 'Mirror plane',
          path: ['plane'],
          options: ['XY', 'XZ', 'YZ'].map((plane) => [plane, plane]),
        },
        number('Plane offset', ['offset'], { empty: 0 }),
      ]
    case 'draft':
      return [
        { label: 'Draft angle', path: ['angle'], unit: '°', min: -44.9, max: 44.9 },
        {
          label: 'Neutral plane',
          path: ['plane'],
          options: ['XY', 'XZ', 'YZ'].map((plane) => [plane, plane]),
        },
        number('Plane offset', ['offset'], { empty: 0 }),
      ]
    case 'fillet':
    case 'chamfer':
      return [
        length(op.type === 'fillet' ? 'Radius' : 'Width', ['radius']),
        {
          label: 'Edges',
          path: ['direction'],
          empty: '',
          options: [['', 'All directions'], ...['X', 'Y', 'Z'].map((axis) => [axis, 'Along ' + axis])],
        },
        {
          label: 'In plane',
          path: ['plane'],
          empty: '',
          options: [['', 'Any'], ...['XY', 'XZ', 'YZ'].map((plane) => [plane, plane])],
        },
        ...(op.plane ? [number('Plane offset', ['offset'])] : []),
        {
          label: 'Curve',
          path: ['curve'],
          empty: '',
          options: [
            ['', 'Any'],
            ['line', 'Lines'],
            ['circle', 'Circles'],
            ['ellipse', 'Ellipses'],
            ['spline', 'Splines'],
          ],
        },
      ]
    default:
      return []
  }
}

const pointFields = (op) =>
  (op.points ?? []).flatMap((point, i) =>
    point.map((_, k) =>
      number(
        'Point ' +
          (i + 1) +
          ' ' +
          (op.type === 'revolve' ? ['radius', 'Z', 'via radius', 'via Z'] : ['X', 'Y', 'via X', 'via Y'])[k],
        ['points', i, k],
      ),
    ),
  )

const pathFields = (op) => (op.path ?? []).flatMap((_, i) => xyz('Point ' + (i + 1), ['path', i]))

const sectionFields = (op) =>
  (op.sections ?? []).flatMap((section, i) => {
    const name = 'Section ' + (i + 1) + ' '
    const at = (...path) => ['sections', i, ...path]
    return [
      ...(section.z !== undefined ? [number(name + 'Z', at('z'))] : []),
      ...(section.at !== undefined ? xyz(name + 'pos', at('at')) : []),
      ...(section.size
        ? [
            length(name + 'width', at('size', 0)),
            length(name + 'depth', at('size', 1)),
            optional(name + 'corner', at('corner')),
          ]
        : section.radius !== undefined
          ? [diameter(name + 'diameter', at('radius'))]
          : []),
      ...(section.z !== undefined
        ? [
            number(name + 'center X', at('center', 0), { empty: 0 }),
            number(name + 'center Y', at('center', 1), { empty: 0 }),
          ]
        : []),
    ]
  })

function patternFields({ repeat }) {
  if (!repeat) return []
  const copies = { label: 'Copies', path: ['repeat', 'count'], unit: '', min: 1, max: 64, whole: true }
  if (repeat.step) return [copies, ...xyz('Step', ['repeat', 'step'])]
  return [
    copies,
    {
      label: 'Around',
      path: ['repeat', 'axis'],
      options: ['X', 'Y', 'Z'].map((axis) => [axis, axis + ' axis']),
    },
    // Without an angle, the copies share a full turn.
    { label: 'Angle between', path: ['repeat', 'angle'], unit: '°', standard: 360 / repeat.count },
    ...xyz('Center', ['repeat', 'center'], { empty: 0 }),
  ]
}

// A thread can only have its ends beveled, and tubes/sweeps have no edges to finish.
const edgeFields = ({ type }) =>
  type === 'tube' || type === 'sweep' || type === 'helix'
    ? []
    : [optional('Bevel', ['bevel']), ...(type === 'thread' ? [] : [optional('Round', ['round'])])]

// The values of a step that people can change, in groups with a heading.
export function stepFields(op) {
  const groups = [
    ['Size', shapeFields(op)],
    ['Points', [...pointFields(op), ...pathFields(op)]],
    ['Sections', sectionFields(op)],
    ...(isFinish(op)
      ? []
      : [
          ['Position', xyz('Position', ['at'], { empty: 0 })],
          ['Rotation', xyz('Rotation', ['rotate'], { empty: 0, unit: '°' })],
          ...(['component', 'step', 'gear', 'hardware'].includes(op.type)
            ? []
            : [
                ['Pattern', patternFields(op)],
                ['Edges', edgeFields(op)],
                [
                  'Material',
                  [
                    {
                      label: 'Material',
                      path: ['cut'],
                      options: [
                        ['add', 'Adds material'],
                        ['cut', 'Removes material'],
                        ['intersect', 'Keeps overlap'],
                      ],
                    },
                  ],
                ],
              ]),
        ]),
  ]
  return groups
    .filter(([, fields]) => fields.length)
    .map(([label, fields]) => ({ label, fields: fields.map((f) => ({ ...f, value: valueOf(op, f) })) }))
}

function valueOf(op, { path, factor = 1, empty, standard }) {
  const value = read(op, path)
  if (path[0] === 'cut') return op.intersect ? 'intersect' : value ? 'cut' : 'add'
  if (value === undefined) return empty ?? standard
  // 2 × 0.1 must not show as 0.30000000000000004.
  return typeof value === 'number' ? Number((value * factor).toPrecision(12)) : value
}

function change(op, { path, factor = 1, empty }, value) {
  const next = structuredClone(op)
  const [key] = path
  if (key === 'name') {
    delete next.label
    if (value.trim()) next.name = value.trim().slice(0, 100)
    else delete next.name
    return next
  }
  if (key === 'off') {
    if (value === true) next.off = true
    else delete next.off
    return next
  }
  if (key === 'cut') {
    delete next.cut
    delete next.intersect
    if (value === true || value === 'cut') next.cut = true
    else if (value === 'intersect') next.intersect = true
    return next
  }
  // The place, the turn and the centers can be left out while they are zero.
  let target = next
  for (const [i, part] of path.slice(0, -1).entries()) {
    const blank = part === 'center' && path[0] === 'sections' ? [0, 0] : [0, 0, 0]
    target[part] ??= typeof path[i + 1] === 'number' ? blank : {}
    target = target[part]
  }
  target[path.at(-1)] = typeof value === 'number' ? value / factor : value
  if (empty !== undefined) {
    const list = Array.isArray(target)
    if (list ? target.every((v) => v === empty) : value === empty) {
      const place = list ? path.slice(0, -1) : path
      delete read(next, place.slice(0, -1))[place.at(-1)]
    }
  }
  if (key === 'bevel' && value) delete next.round
  if (key === 'round' && value) delete next.bevel
  if (key === 'plane') {
    if (value) next.offset ??= 0
    else delete next.offset
  }
  if (next.links)
    for (const path of Object.keys(next.links)) {
      if (read(next, path.split('.')) === undefined) delete next.links[path]
    }
  return next
}

// Steps that only differ in where they are and what they are called, such as
// the holes of a bolt circle.
const own = new Set(['name', 'label', 'at', 'off'])
const shape = (op) =>
  JSON.stringify(
    Object.entries(op)
      .filter(([key]) => !own.has(key))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  )
export function identical(items, index) {
  const wanted = shape(items[index].op)
  return items.flatMap(({ op }, i) => (i !== index && shape(op) === wanted ? [i] : []))
}

export function adjustParameter(items, group, value) {
  const next = [...items]
  for (const { index, keys, scale, offset } of group.targets) {
    const op = structuredClone(next[index].op)
    read(op, keys.slice(0, -1))[keys.at(-1)] = precise(value * scale + offset)
    next[index] = { ...next[index], op }
  }
  return next
}

export function editStep(items, index, field, value, together = false) {
  const link = items[index].op.links?.[field.path.join('.')]
  if (link) {
    const [name, scale, offset = 0] = link
    const group = parameters(items.map((item) => item.op)).find((p) => p.name === name)
    return adjustParameter(items, group, (value / (field.factor ?? 1) - offset) / scale)
  }
  const others = together && !own.has(field.path[0]) ? identical(items, index) : []
  return items.map((item, i) =>
    i === index || others.includes(i) ? { ...item, op: change(item.op, field, value) } : item,
  )
}

// Keep the pattern in the form while typing 10–19. A final count of one
// represents a single feature, which has no repeat in the CAD contract.
export function editedOperation({ op }) {
  if (op.repeat?.count !== 1) return op
  const { repeat, ...single } = op
  if (op.links)
    single.links = Object.fromEntries(Object.entries(op.links).filter(([key]) => !key.startsWith('repeat.')))
  return single
}

export const removeStep = (items, index) => items.filter((_, i) => i !== index)

export function moveStep(items, index, by) {
  const to = index + by
  if (to < 0 || to >= items.length) return items
  const next = items.filter((_, i) => i !== index)
  next.splice(to, 0, items[index])
  return next
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export const stepChanged = (recipe, { op, from }) => !same(recipe[from], op)
export const isEdited = (recipe, items) =>
  items.length !== recipe.length || items.some((item, i) => item.from !== i || stepChanged(recipe, item))

const list = (names) =>
  names.length < 3 ? names.join(' and ') : names[0] + ', ' + names[1] + ' and ' + (names.length - 2) + ' more'

// What was changed, in words. This is the message of the new version, which
// people see in the chat and agents get as part of the history.
export function describeEdits(recipe, items) {
  const changes = new Map()
  const note = (text, name) => changes.set(text, [...(changes.get(text) ?? []), name])
  const lines = []
  for (const item of items) {
    const op = editedOperation(item)
    const before = recipe[item.from]
    const name = stepName(before)
    if (!!op.off !== !!before.off) note(op.off ? 'Turned off' : 'Turned on', name)
    if (stepName(op) !== name && op.cut === before.cut) lines.push('Renamed ' + name + ' to ' + stepName(op))
    const all = (step) => stepFields(step).flatMap((group) => group.fields)
    const old = new Map(all(before).map((f) => [f.label, f]))
    const say = (f, value) =>
      f?.options
        ? (f.options.find(([id]) => id === value)?.[1] ?? value).toLowerCase()
        : value === 0 && f?.min === 0
          ? 'none'
          : String(Number(value.toFixed(3)))
    for (const f of all(op)) {
      const was = old.get(f.label)
      if (!was || was.value === f.value || same(read(before, f.path), read(op, f.path))) continue
      const unit = f.options || say(f, f.value) === 'none' ? '' : f.unit
      const label = f.label.charAt(0).toLowerCase() + f.label.slice(1)
      note(': ' + label + ' ' + say(was, was.value) + ' → ' + say(f, f.value) + unit, stepName(op))
    }
    if (before.repeat && !op.repeat) note(': no longer repeated', stepName(op))
  }
  const kept = new Set(items.map((item) => item.from))
  recipe.forEach((op, i) => kept.has(i) || note('Deleted', stepName(op)))
  for (const [text, names] of changes) {
    lines.push(text.startsWith(':') ? list(names) + text : text + ' ' + list(names))
  }
  if (items.some((item, i) => i && item.from < items[i - 1].from))
    lines.push('Changed the order of the steps')
  return lines
}
