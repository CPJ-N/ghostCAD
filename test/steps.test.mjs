// Editing the steps of a part by hand.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, inspect } from '../cad/engine.mjs'
import { starters } from '../cad/examples.mjs'
import { makePrompt, parseReply } from '../cad/conversation.mjs'
import { describeOperation, separable, stepName, validateRecipe } from '../cad/recipe.mjs'
import {
  describeEdits,
  editedOperation,
  editStep,
  identical,
  isEdited,
  moveStep,
  removeStep,
  startEdit,
  stepFields,
} from '../src/steps.mjs'
import { outline } from '../src/outline.mjs'
import { contextFor, finishRun, seed, unpackProject } from '../src/model.mjs'

before(initKernel)
const plate = { type: 'box', name: 'Plate', size: [50, 40, 10] }
const hole = { type: 'cylinder', name: 'Hole', radius: 4, height: 20, cut: true }
const recipe = [plate, hole, { ...hole, name: 'Second hole', at: [15, 0, 0] }]
const field = (op, label) =>
  stepFields(op)
    .flatMap((group) => group.fields)
    .find((f) => f.label === label)
const change = (items, i, label, value, together) =>
  editStep(items, i, field(items[i].op, label), value, together)
const ops = (items) => items.map((item) => item.op)

test('a step that is turned off is left out of the part and stays in the recipe', () => {
  const volume = (r) => inspect(buildPart(r)).volume
  const off = [plate, { ...hole, off: true }]
  assert.equal(volume(off), volume([plate]))
  assert.equal(parseReply(JSON.stringify({ title: 'A', summary: 'B', recipe: off })).recipe[1].off, true)
  // The first step that is on has to make the body.
  assert.equal(volume([{ ...plate, off: true }, plate]), volume([plate]))
  assert.throws(() => validateRecipe([{ ...plate, off: true }, hole]), /Operation 2: begin with a solid/)
  assert.throws(
    () =>
      validateRecipe([
        { ...plate, off: true },
        { type: 'fillet', radius: 1 },
      ]),
    /Operation 2: edge finish/,
  )
  assert.throws(() => validateRecipe([{ ...plate, off: true }]), /Turn on/)
  assert.throws(() => validateRecipe([{ ...plate, off: 1 }]), /Operation 1/)
  const two = [plate, { ...plate, at: [40, 0, 0] }]
  assert.equal(separable(two), true)
  assert.equal(separable([two[0], { ...two[1], off: true }]), false)
  const thread = { type: 'thread', radius: 3, pitch: 1, height: 9 }
  assert.equal(separable([...two, thread]), false)
  assert.equal(separable([...two, { ...thread, off: true }]), true)
  assert.equal(separable([plate, { type: 'shell', thickness: 2, plane: 'XY', offset: 5 }]), false)
})

test('every step has a readable name', () => {
  assert.equal(stepName(plate), 'Plate')
  assert.equal(stepName({ type: 'cylinder', radius: 4, height: 9, cut: true }), 'Hole')
  assert.equal(stepName({ type: 'cylinder', radius: 4, height: 9 }), 'Cylinder')
  assert.equal(describeOperation({ type: 'box', size: [1, 2, 3], cut: true }).title, 'Pocket')
  for (const { make } of starters) {
    const names = make().map((op) => op.name)
    assert(names.every(Boolean))
    assert.equal(new Set(names).size, names.length)
  }
})

test('the agent is asked for names and told about edits by hand', () => {
  const prompt = makePrompt({ prompt: 'Add ribs', recipe: [plate, { ...hole, off: true }] })
  assert.match(prompt, /"name"/)
  assert.match(prompt, /"off":true/)
  assert.match(prompt, /by hand/)
})

const elbow = [
  [0, 0, 0],
  [0, 0, 40],
  [30, 0, 40],
]

test('each value of each kind of step can be changed', () => {
  const kinds = [
    { ...plate, corner: 2, at: [1, 2, 3], rotate: [0, 90, 0], bevel: 0.5 },
    { type: 'slot', size: [10, 20, 5] },
    { ...hole, repeat: { count: 3, step: [10, 0, 0] } },
    { ...hole, repeat: { count: 6, axis: 'Z', center: [1, 0, 0], angle: 30 } },
    { type: 'sphere', radius: 4 },
    {
      type: 'profile',
      points: [
        [0, 0],
        [30, 0],
        [30, 20, 34, 10],
        [0, 20],
      ],
      height: 5,
    },
    {
      type: 'revolve',
      points: [
        [5, 0],
        [12, 0],
        [12, 3],
      ],
    },
    {
      type: 'loft',
      sections: [
        { z: 0, size: [60, 40], corner: 3 },
        { z: 30, radius: 14, center: [1, 1] },
      ],
    },
    { type: 'fillet', radius: 1, direction: 'Z' },
    { type: 'chamfer', radius: 0.5, plane: 'XY', offset: 6 },
    { type: 'polygon', sides: 6, width: 18, height: 8, twist: 30, taper: 0.8 },
    { type: 'thread', radius: 6, pitch: 1.75, height: 30, bevel: 1 },
    { type: 'tube', path: elbow, radius: 4, bend: 10, wall: 1 },
    { type: 'shell', thickness: 2, plane: 'XY', offset: 5 },
  ]
  for (const op of kinds) {
    const fields = stepFields(op).flatMap((group) => group.fields)
    assert.equal(new Set(fields.map((f) => f.label)).size, fields.length, op.type)
    for (const f of fields.filter((f) => !f.options)) {
      const [{ op: next }] = editStep(startEdit([op]), 0, f, f.value + 1)
      const again = stepFields(next)
        .flatMap((group) => group.fields)
        .find((g) => g.label === f.label)
      assert.equal(again.value, f.value + 1, op.type + ' ' + f.label)
    }
    assert.deepEqual(op, structuredClone(op))
  }
  // An extrusion can point anywhere, so its length is not a height.
  assert.equal(field(kinds[5], 'Thickness').value, 5)
  // What people read on a drawing is the diameter.
  assert.equal(field(hole, 'Diameter').value, 8)
  assert.equal(change(startEdit([hole]), 0, 'Diameter', 9)[0].op.radius, 4.5)
})

test('a value that is not needed leaves the step as it was', () => {
  const items = startEdit([plate])
  const moved = change(items, 0, 'Position X', 5)
  assert.deepEqual(moved[0].op.at, [5, 0, 0])
  assert.deepEqual(ops(change(moved, 0, 'Position X', 0)), [plate])
  assert.deepEqual(ops(change(change(items, 0, 'Corner radius', 3), 0, 'Corner radius', 0)), [plate])
  // A step has a bevel or a round, not both.
  const round = change(change(items, 0, 'Bevel', 1), 0, 'Round', 2)
  assert.deepEqual([round[0].op.bevel, round[0].op.round], [undefined, 2])
  const edges = startEdit([plate, { type: 'fillet', radius: 1 }])
  const inPlane = change(edges, 1, 'In plane', 'XY')
  assert.deepEqual([inPlane[1].op.plane, inPlane[1].op.offset], ['XY', 0])
  assert.deepEqual(ops(change(inPlane, 1, 'In plane', '')), ops(edges))
  assert.equal(change(items, 0, 'Material', 'cut')[0].op.cut, true)
  assert.equal(isEdited([plate], moved), true)
  assert.equal(isEdited([plate], change(moved, 0, 'Position X', 0)), false)
})

test('a leading 1 preserves pattern settings until a single copy is committed', () => {
  for (const pattern of [{ step: [10, 0, 0] }, { axis: 'Z', center: [10, 1, 0], angle: 15 }]) {
    const original = [plate, { ...hole, repeat: { count: 3, ...pattern } }]
    const one = change(startEdit(original), 1, 'Copies', 1)
    assert.deepEqual(validateRecipe(one.map(editedOperation)), [plate, hole])
    assert.deepEqual(describeEdits(original, one), ['Hole: no longer repeated'])
    const twelve = change(one, 1, 'Copies', 12)
    assert.deepEqual(editedOperation(twelve[1]).repeat, { count: 12, ...pattern })
    assert.equal(original[1].repeat.count, 3)
  }
})

test('one change can go to every identical step', () => {
  const items = startEdit([...recipe, { ...hole, name: 'Small hole', radius: 2 }])
  assert.deepEqual(identical(items, 1), [2])
  assert.deepEqual(identical(items, 0), [])
  const wider = change(items, 1, 'Diameter', 10, true)
  assert.deepEqual(
    wider.map(({ op }) => op.radius),
    [undefined, 5, 5, 2],
  )
  // They stay together for the next change, except for where they are and their names.
  assert.deepEqual(identical(wider, 1), [2])
  assert.deepEqual(change(wider, 1, 'Position Y', 3, true)[2].op.at, [15, 0, 0])
  assert.equal(editStep(wider, 1, { path: ['name'] }, 'Bolt hole', true)[2].op.name, 'Second hole')
  assert.equal(change(items, 1, 'Diameter', 10)[2].op.radius, 4)
})

test('edits are described in words that the agent can read later', () => {
  const items = startEdit(recipe)
  const say = (next) => describeEdits(recipe, next)
  assert.deepEqual(say(items), [])
  assert.deepEqual(say(change(items, 0, 'Height', 12)), ['Plate: height 10 → 12 mm'])
  assert.deepEqual(say(change(items, 1, 'Diameter', 9, true)), ['Hole and Second hole: diameter 8 → 9 mm'])
  assert.deepEqual(say(change(items, 1, 'Rotation X', 90)), ['Hole: rotation X 0 → 90°'])
  assert.deepEqual(say(change(items, 0, 'Corner radius', 3)), ['Plate: corner radius none → 3 mm'])
  assert.deepEqual(say(removeStep(items, 1)), ['Deleted Hole'])
  assert.deepEqual(say(moveStep(items, 1, 1)), ['Changed the order of the steps'])
  assert.deepEqual(say(moveStep(items, 0, -1)), [])
  // The angle follows from the number of copies, so only one of them is news.
  const ring = [plate, { ...hole, repeat: { count: 6, axis: 'Z' } }]
  assert.deepEqual(describeEdits(ring, change(startEdit(ring), 1, 'Copies', 8)), ['Hole: copies 6 → 8'])
  assert.deepEqual(say(editStep(items, 1, { path: ['off'] }, true)), ['Turned off Hole'])
  assert.deepEqual(say(editStep(items, 1, { path: ['name'] }, 'Bore')), ['Renamed Hole to Bore'])
  const many = startEdit([
    plate,
    ...Array.from({ length: 6 }, (_, i) => ({ ...hole, name: 'Hole ' + (i + 1) })),
  ])
  const wide = change(many, 1, 'Diameter', 9, true)
  assert.deepEqual(describeEdits(ops(many), wide), ['Hole 1, Hole 2 and 4 more: diameter 8 → 9 mm'])
})

test('an edit is a version of its own, and the agent sees it with the next request', () => {
  const p = seed()
  const base = p.turns[1].recipe
  const items = change(startEdit(base), 0, 'Height', 14)
  const query = describeEdits(base, items).join('\n')
  const run = { project: p.id, id: 'edit-1', base: 2, query, provider: 'manual', meta: {} }
  const result = { recipe: ops(items), summary: 'Edited by hand.' }
  const [next] = finishRun({ projects: [p] }, run, result).projects
  assert.deepEqual([next.active, next.turns[2].parent, next.turns[1].recipe], [3, 2, base])
  const { recipe, history } = contextFor(next, 'Add feet')
  assert.equal(recipe[0].size[2], 14)
  assert.match(history.at(-1).request, /height 12 → 14 mm/)
  assert.equal(unpackProject(JSON.parse(JSON.stringify(next))).turns[2].provider, 'manual')
})

test('the outline of a step is where the solid is', () => {
  const steps = [
    { type: 'box', size: [30, 20, 10], corner: 4 },
    { type: 'slot', size: [10, 24, 6], at: [5, 6, 7] },
    { type: 'cylinder', radius: 6, height: 20, rotate: [90, 0, 0], at: [3, 0, 9] },
    { type: 'sphere', radius: 5, at: [1, 2, 3] },
    {
      type: 'profile',
      points: [
        [0, 0],
        [30, 0],
        [30, 20, 40, 10],
        [0, 20],
      ],
      height: 5,
      rotate: [90, 0, 90],
    },
    {
      type: 'revolve',
      points: [
        [5, 0],
        [12, 0],
        [12, 3],
        [8, 3],
        [8, 15],
        [5, 15],
      ],
      at: [0, 9, 0],
    },
    {
      type: 'loft',
      ruled: true,
      sections: [
        { z: 0, size: [60, 40], corner: 3 },
        { z: 30, radius: 14, center: [4, 2] },
      ],
    },
    { type: 'polygon', sides: 6, width: 18, height: 8, at: [1, 2, 3] },
    { type: 'polygon', sides: 5, width: 30, height: 40, twist: 60, taper: 0.7 },
    { type: 'thread', radius: 6, pitch: 1.75, height: 14, rotate: [0, 90, 0] },
    { type: 'tube', path: elbow, radius: 4, at: [2, 0, 0] },
    { type: 'tube', path: elbow.slice(0, 2), radius: 4, wall: 1, rotate: [0, 45, 0] },
    { type: 'box', size: [30, 20, 10], rotate: [20, 30, 40], at: [9, 8, 7] },
    { type: 'box', size: [8, 8, 8], repeat: { count: 3, step: [7, 1, 0] } },
    { type: 'box', size: [16, 8, 4], at: [6, 0, 0], repeat: { count: 5, axis: 'Z', center: [1, 1, 0] } },
    { type: 'box', size: [16, 8, 4], at: [6, 0, 0], repeat: { count: 3, axis: 'X', angle: 25 } },
  ]
  for (const op of steps) {
    const { center, dimensions } = inspect(buildPart([op]))
    const points = outline(op).flat()
    for (let k = 0; k < 3; k++) {
      const values = points.map((p) => p[k])
      const [min, max] = [Math.min(...values), Math.max(...values)]
      assert(Math.abs(max - min - dimensions[k]) < 0.15, op.type + ' size ' + 'XYZ'[k])
      assert(Math.abs((max + min) / 2 - center[k]) < 0.1, op.type + ' center ' + 'XYZ'[k])
    }
  }
  assert.deepEqual(outline({ type: 'fillet', radius: 1 }), [])
})
