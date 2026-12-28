import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, inspect, measureBores } from '../cad/engine.mjs'
import { measure, validateChecks } from '../cad/checks.mjs'
import { validateRecipe } from '../cad/recipe.mjs'
import { motorMount, plate } from '../cad/examples.mjs'
import { parameters } from '../cad/parameters.mjs'
import { adjustParameter, startEdit, editStep } from '../src/steps.mjs'
import { inspectDesign } from '../src/review.mjs'
import { generate } from '../server/providers.mjs'

before(initKernel)
const checks = [
  { axis: 'X', size: 76 },
  { axis: 'Z', diameter: 6.5, count: 2, through: true, spacing: 52 },
]
const draft = (spacing) => ({
  title: 'Plate',
  summary: 'Mount',
  checks,
  recipe: [
    { type: 'box', size: [76, 38, 5] },
    {
      type: 'cylinder',
      cut: true,
      radius: 3.25,
      height: 7,
      at: [-spacing / 2, 0, 0],
      repeat: { count: 2, step: [spacing, 0, 0] },
    },
  ],
})
const build = (recipe) => {
  const solid = buildPart(recipe)
  const part = inspect(solid)
  return { ...part, bores: measureBores(solid, part) }
}
const prompt = 'Plate with two 6.5 mm through holes 52 mm apart'

test('spacing is measured from the solid even if the agent omits or misreads the requirement', () => {
  const good = build(draft(52).recipe),
    bad = build(draft(50).recipe)
  assert.deepEqual(good.dimensions, bad.dimensions)
  assert(Math.abs(good.volume - bad.volume) < 1e-6)
  assert.deepEqual(measure(good, checks, prompt).failures, [])
  for (const targets of [checks, [], [{ ...checks[1], spacing: 50 }]])
    assert.match(measure(bad, targets, prompt).failures.join(), /50 mm, expected 52 mm/)
  const shifted = draft(52).recipe
  shifted[1].at[1] = 1
  const targets = validateChecks([
    {
      ...checks[1],
      centers: [
        [-26, 0],
        [26, 0],
      ],
    },
  ])
  assert.equal(measure(build(shifted), targets, prompt).failures.length, 2)
  assert.throws(() => validateChecks([{ axis: 'Z', count: 4, diameter: 5, spacing: 52 }]))
  assert.throws(() => validateChecks([{ axis: 'Z', count: 2, diameter: 5, centers: [] }]))
})

test('a blind bore, slot and outside cylinder cannot pass through-hole checks', () => {
  const recipe = draft(52).recipe
  recipe[1].height = 4
  recipe[1].at[2] = 2
  const part = build(recipe)
  assert.equal(part.bores.length, 2)
  assert(part.bores.every((b) => !b.through))
  assert(measure(part, checks, prompt).failures.length)
  assert.equal(build([recipe[0], { type: 'slot', size: [10, 6, 8], cut: true }]).bores.length, 0)
  assert.equal(build([{ type: 'cylinder', radius: 6, height: 7 }]).bores.length, 0)
  assert.deepEqual(
    build([recipe[0], { type: 'cylinder', radius: 1, height: 50, cut: true, rotate: [90, 0, 0] }]).bores,
    [{ axis: 'Y', center: [0, 0], diameter: 2, depth: 38, through: true }],
  )
})

const run = (ask, signal = new AbortController().signal) =>
  inspectDesign({ prompt }, signal, () => {}, { ask, build, render: () => '/9j/AA==' })
test('the agent cannot waive a failed measurement or replace locked targets', async () => {
  await assert.rejects(
    run(async (data) => (data.review ? { accept: true } : draft(50))),
    /expected 52/,
  )
  let calls = 0
  await assert.rejects(
    run(async () => {
      calls++
      const candidate = draft(52)
      candidate.recipe[0].size[0] = 74
      if (calls > 1) candidate.checks = []
      return candidate
    }),
    /expected 76/,
  )
  assert.equal(calls, 3)
})

test('a failed build gets diagnostics, a repaired solid gets images, and stop prevents another call', async () => {
  let calls = 0
  const { result, mesh } = await run(async (data) => {
    calls++
    if (!data.review)
      return { ...draft(52), recipe: [...draft(52).recipe, { type: 'sphere', radius: 3, at: [100, 0, 0] }] }
    if (calls === 2) {
      assert.match(data.review.report.failures[0], /Disconnected/)
      assert.equal(data.review.jpeg, undefined)
      return draft(52)
    }
    assert(data.review.jpeg)
    return { accept: true }
  })
  assert.match(result.inspection, /1 visual review/)
  assert.equal(mesh.bores.length, 2)
  const stop = new AbortController()
  await assert.rejects(
    run(async () => {
      stop.abort()
      return draft(52)
    }, stop.signal),
    { name: 'AbortError' },
  )
})

test('linked fields can be driven from either direction without mutating previous versions', () => {
  const mount = motorMount()
  const updates = editStep(startEdit(mount), 4, { path: ['radius'], factor: 2 }, 49)
  assert.equal(updates[3].op.radius, 22)
  assert.equal(mount[3].radius, 20)
  const original = plate()
  const group = parameters(original).find((p) => p.name === 'Thickness')
  const recipe = adjustParameter(startEdit(original), group, 12).map((t) => t.op)
  assert.equal(recipe[0].size[2], 12)
  assert(recipe.slice(1).every((op) => op.height === 16 && op.at[2] === 6))
  validateRecipe(recipe)
  recipe[1].height = 19
  assert.throws(() => validateRecipe(recipe), /inconsistent/)
  for (const links of [{ '__proto__.value': ['Bad', 1] }, { height: ['Bad', 0] }, { height: ['Bad', '0.5'] }])
    assert.throws(() => validateRecipe([{ type: 'cylinder', radius: 3, height: 5, links }]), /invalid link/)
})

test('review transports use isolated Codex files and Claude image input, never shell tools', async () => {
  const jpeg = '/9j/AA=='
  for (const provider of ['claude', 'codex']) {
    let dir
    const run = async (cmd, args, { input, cwd, onLine }) => {
      if (!input)
        return provider === 'claude'
          ? { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' }
          : { code: 0, stdout: 'Logged in using ChatGPT' }
      dir = cwd
      if (provider === 'codex') {
        assert(args.includes('features.shell_tool=false'))
        assert.equal((await readFile(args[args.indexOf('--image') + 1])).toString('base64'), jpeg)
        await writeFile(args[args.indexOf('-o') + 1], '{"accept":true}')
      } else {
        assert.equal(args[args.indexOf('--tools') + 1], '')
        assert.equal(JSON.parse(input).message.content[0].source.data, jpeg)
        onLine(JSON.stringify({ type: 'result', subtype: 'success', result: '{"accept":true}' }))
      }
      return { code: 0 }
    }
    const review = { recipe: draft(52).recipe, checks, report: { failures: [] }, jpeg }
    assert.deepEqual(await generate({ prompt, provider, review }, { run }), { accept: true })
    await assert.rejects(stat(dir), { code: 'ENOENT' })
    await assert.rejects(
      generate({ prompt, provider, review: { ...review, jpeg: 'not an image' } }, { run }),
      /Invalid inspection image/,
    )
  }
})
