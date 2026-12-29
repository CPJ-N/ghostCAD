import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { runCAD, assemble, fitPairs } from '../cad/assembly.mjs'
import { hardware } from '../cad/library.mjs'
import { validateRecipe } from '../cad/recipe.mjs'
import { measure, validateChecks } from '../cad/checks.mjs'
import { makePrompt } from '../cad/conversation.mjs'
import { stepFields } from '../src/steps.mjs'
import { inspect } from '../cad/engine.mjs'

before(initKernel)
const box = { type: 'box', size: [80, 40, 6] }
const bore = { type: 'cylinder', radius: 10, height: 10, cut: true }
const shaft = { type: 'cylinder', radius: 9.5, height: 32 }
const assembly = [
  { type: 'component', name: 'Plate' },
  box,
  bore,
  { type: 'component', name: 'Shaft' },
  shaft,
]
const near = (a, b) => assert(Math.abs(a - b) < 1e-5, a + ' differs from ' + b)
test('a shaft through a plate measures the bore against its own component', async () => {
  const { part } = await runCAD(assembly, 'inspect')
  const checks = validateChecks([
    { axis: 'Z', size: 6, component: 1 },
    { axis: 'Z', size: 32 },
    { axis: 'Z', diameter: 20, count: 1, through: true },
    { between: [2, 1], minGap: 0.5 },
  ])
  assert.deepEqual(measure(part, checks, '').failures, [])
  near(part.pairs[0].gap, 0.5)
  assert.match(measure(part, [{ between: [1, 2], minGap: 0.6 }], '').failures[0], /minimum/)
  assert.equal((await runCAD(assembly, 'pieces')).pieces.length, 2)
  assert.throws(() => validateChecks([{ between: [1, 1], minGap: 2 }]))
})

test('component placement, contact, interference, and containment are distinct', async () => {
  const pair = (x) =>
    fitPairs(assemble([box, { type: 'component', at: [x, 0, 0], rotate: [0, 0, 90] }, box]))[0]
  near(pair(51).overlap, 9 * 40 * 6)
  near(pair(60).overlap, 0)
  near(pair(60).gap, 0)
  near(pair(61).gap, 1)
  near(pair(59).overlap, 40 * 6)
  const { part } = await runCAD([box, { type: 'component' }, { type: 'sphere', radius: 1 }], 'inspect')
  near(part.pairs[0].overlap, (4 * Math.PI) / 3)
  assert.match(measure(part, [], '').failures[0], /overlap/)
})

test('named multi-solid STEP round trips, accepts cuts and keeps the original', async () => {
  const { blob } = await runCAD(assembly, 'step')
  assert.match(await blob.text(), /Shaft/)
  const { part } = await runCAD(null, 'import', blob)
  assert.equal(part.components.length, 2)
  near(part.pairs[0].gap, 0.5)
  const revised = part.recipe.slice()
  revised.splice(2, 0, { ...bore, radius: 2, at: [20, 0, 0] })
  const changed = await runCAD(revised, 'inspect', blob)
  near(part.volume - changed.part.volume, 24 * Math.PI)
  const single = await runCAD(revised, 0, blob)
  const extracted = await runCAD(null, 'import', single.blob)
  assert.equal(extracted.part.bores.length, 2)
  assert.equal(extracted.part.components, undefined)
  assert.equal((await runCAD(null, 'import', blob)).part.bores.length, 1)
  await assert.rejects(runCAD(part.recipe), /STEP file missing/)
  await assert.rejects(runCAD(null, 'import', new Blob(['garbage'])), /STEP/)
  assert.doesNotMatch(
    makePrompt({ prompt: 'Make a hole', recipe: part.recipe, reference: 'private-image' }),
    /private-image/,
  )
})

test('all hardware entries and sampled gears build valid solids with editable dimensions', async () => {
  for (const [code, item] of Object.entries(hardware)) {
    const op = { type: 'hardware', code, ...(item.length ? { length: item.length } : {}) }
    assert(inspect(assemble([op])[0].shape).volume > 0, code)
    assert(stepFields(op).some((g) => g.label === 'Position'))
  }
  const gear = { type: 'gear', teeth: 24, module: 1.5, height: 8, bore: 8 }
  const { part } = await runCAD([gear], 'inspect')
  near(part.bores[0].diameter, 8)
  assert(part.dimensions[0] > 38.9 && part.dimensions[0] <= 39.001)
  const { blob } = await runCAD([gear], 'step')
  near((await runCAD(null, 'import', blob)).part.volume, part.volume)
  assert.throws(() => validateRecipe([{ ...gear, teeth: 12 }]))
  assert.throws(() => validateRecipe([{ ...gear, bore: 34 }]))
  assert.throws(() => validateRecipe([{ type: 'hardware', code: 'constructor' }]))
})

test('assembly validation separates operations and bounds the number of parts', () => {
  const header = { type: 'component' }
  for (const recipe of [
    [box, header],
    [box, header, bore],
    [box, header, header, box],
    [box, { type: 'step', index: 0 }],
    Array(65).fill([header, box]).flat(),
  ])
    assert.throws(() => validateRecipe(recipe))
  assert.throws(() => assemble([box, { ...box, at: [100, 0, 0] }]), /Disconnected/)
})
