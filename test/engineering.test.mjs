import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { runCAD } from '../cad/assembly.mjs'
import { drawing, dxf } from '../src/drawing.mjs'
import { bill, bomCSV, limits, schedule, screen } from '../src/engineering.mjs'
import { simulate } from '../server/engineering.mjs'
import { createPage } from '../desktop/page.mjs'

before(initKernel)
const box = { type: 'box', size: [50, 10, 10] }
const recipe = [
  { type: 'component', name: 'Plate', at: [10, 0, 0] },
  box,
  { type: 'cylinder', radius: 1, height: 12, cut: true, at: [0, 3.5, 0] },
  { type: 'cylinder', radius: 1, height: 12, cut: true, at: [2.5, 3.5, 0] },
  { type: 'component', name: 'End', at: [60.25, 0, 0] },
  box,
]
test('drawing projects finished geometry and exports unscaled coordinates with hidden lines', async () => {
  const { report } = await runCAD(recipe, { view: 0 })
  assert.deepEqual(report.dimensions.map(Math.round), box.size)
  assert.equal(report.views.length, 3)
  assert(report.views[1].hidden.length > 0)
  const xs = report.views[0].visible.flat().map(([x]) => x)
  assert(Math.abs(Math.max(...xs) - 35) < 1e-5)
  const { parts } = (await runCAD(recipe, 'engineering')).report
  const bores = schedule(parts, 0)
  assert.equal(bores.length, 2)
  assert.deepEqual(bores[0].center, [10, 3.5])
  const svg = drawing(report, bores, '<&>', 'Plate', 3)
  assert.match(svg, /&lt;&amp;&gt;/)
  assert.match(svg, /REV   3/)
  assert.match(svg, /THRU/)
  const lines = dxf(report.views[0])
  assert.match(lines, /VISIBLE\r\n/)
  assert.match(lines, /HIDDEN\r\n/)
  assert.match(lines, /10\r\n35\r\n/)
  const step = (await runCAD(recipe, 'step')).blob
  const { part } = await runCAD(null, 'import', step)
  const imported = (await runCAD(part.recipe, { view: 'all' }, step)).report
  assert(Math.abs(imported.dimensions[0] - 100.25) < 1e-4)
})
test('process limits flag narrow webs, edge margins, deep small holes and tight pairs', async () => {
  const { report } = await runCAD(recipe, 'engineering')
  const findings = screen(report, { ...limits, drill: 3, aspect: 4, gap: 0.3 })
  assert.equal(findings.length, 8)
  assert.match(JSON.stringify(findings), /0.5 mm to B1/)
  assert.match(JSON.stringify(findings), /0.25 mm clearance/)
  assert.equal(screen(report, { ...limits, web: 0.5 }).length, 0)
  const pairs = [
    { i: 0, j: 1, unknown: true },
    { i: 0, j: 2, overlap: 10 },
  ]
  assert.equal(screen({ parts: [], pairs }, limits).length, 2)
})
test('BOM groups occurrences and catalog sizes, keeps distinct imported indices, and escapes CSV', async () => {
  const ops = [
    { type: 'component', name: '=1+2' },
    box,
    { type: 'component', at: [80, 0, 0] },
    box,
    { type: 'component' },
    { type: 'hardware', code: 'bolt-M6', length: 20 },
    { type: 'component' },
    { type: 'hardware', code: 'bolt-M6', length: 20, at: [12, 0, 0] },
    { type: 'component' },
    { type: 'hardware', code: 'bolt-M6', length: 25 },
    { type: 'component' },
    { type: 'step', index: 0 },
    { type: 'component' },
    { type: 'step', index: 1 },
  ]
  const rows = bill(
    ops,
    ops.filter((o) => o.type === 'component').map((o) => ({ name: o.name || 'Item', volume: 100 })),
  )
  assert.deepEqual(
    rows.map((r) => r.qty),
    [2, 2, 1, 1, 1],
  )
  const text = await bomCSV(rows, ['Steel, "A"']).text()
  assert.match(text, /"'=1\+2/)
  assert.match(text, /"Steel, ""A"""/)
})
const settings = { axis: 0, direction: 0, force: 1000, young: 100000, poisson: 0, divisions: 10 }
const solve = async (ops, params = {}) =>
  simulate(
    { ...settings, ...params, step: await (await runCAD(ops, 0)).blob.text() },
    new AbortController().signal,
  )
test('desktop handoff accepts local STEP only and simulation rejects unbounded settings', async () => {
  let opened
  const page = createPage({
    openCAD: async (step) => {
      opened = step
      return { opened: true }
    },
  })
  const post = (route, data, origin = 'ghostcad://app') =>
    page.respond(
      new Request('ghostcad://app/api/' + route, {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { Origin: origin, 'X-GhostCAD': '1', 'Content-Type': 'application/json' },
      }),
    )
  const step = await (await runCAD([box], 0)).blob.text()
  assert.equal((await post('open-cad', { step }, 'https://invalid.example')).status, 403)
  assert.equal((await post('open-cad', { step: 'no' })).status, 400)
  assert.equal(opened, undefined)
  assert.equal((await post('open-cad', { step })).status, 200)
  assert.equal(opened, step)
  for (const params of [{ axis: 3 }, { poisson: 0.5 }, { young: -1 }, { force: 0 }, { divisions: 200 }]) {
    assert.equal((await post('simulate', { ...settings, ...params, step })).status, 400)
  }
})
test(
  'optional local FEA matches axial bar theory and rejects spherical ends',
  { skip: !process.env.GHOSTCAD_PYTHON },
  async () => {
    const study = await solve([box])
    assert(Math.abs(study.displacement - 0.005) < 1e-9)
    assert(Math.abs(study.reaction + 1000) < 1e-6)
    assert(Math.abs(study.loadedArea - 100) < 1e-6)
    await assert.rejects(solve([{ type: 'sphere', radius: 10 }]), /flat faces/)
  },
)
