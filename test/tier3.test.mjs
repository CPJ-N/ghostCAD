import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { runCAD } from '../cad/assembly.mjs'
import { buildPart } from '../cad/engine.mjs'
import { faceAreaNear } from '../cad/engineering.mjs'
import { measure, validateChecks } from '../cad/checks.mjs'
import { drawing } from '../src/drawing.mjs'
import { bill, schedule } from '../src/engineering.mjs'

before(initKernel)
const near = (a, b, t = 0.05) => assert(Math.abs(a - b) < t, a + ' not close to ' + b)

test('true SECTION A-A cuts a hollow piston with 45° hatching and renders cutting-plane SVG', async () => {
  const piston = [
    {
      type: 'revolve',
      name: 'Piston body',
      points: [
        [0, 35],
        [42.5, 35],
        [42.5, 22],
        [38.5, 22],
        [38.5, 19],
        [42.5, 19],
        [42.5, 13],
        [38.5, 13],
        [38.5, 10],
        [42.5, 10],
        [42.5, -40],
        [34, -40],
        [34, 18],
        [0, 18],
      ],
    },
    { type: 'cylinder', name: 'Wrist pin bore', radius: 14, height: 92, rotate: [90, 0, 0], at: [0, 0, -10], cut: true },
  ]
  const { report } = await runCAD(piston, { view: 0, section: { axis: 'Y', at: 0 } })
  assert(report.section, 'Expected section view data')
  assert(report.section.cut.length >= 4, 'Expected cut contour edges')
  assert(report.section.hatch.length > 10, 'Expected 45° hatch segments inside cut walls, got ' + report.section.hatch.length)
  assert(report.section.background.length > 0, 'Expected background edges behind section plane')

  const { parts } = (await runCAD(piston, 'engineering')).report
  const svg = drawing(report, schedule(parts, 0), 'Engine Piston', 'P1 · Piston', 1)
  assert.match(svg, /SECTION A-A/)
  assert.match(svg, /stroke-dasharray="14 4 3 4"/)
  assert.match(svg, /#3f688a/)
})

test('assembly drawing includes BOM table and numbered balloon callouts', async () => {
  const recipe = [
    { type: 'component', name: 'Plate', at: [0, 0, 0] },
    { type: 'box', size: [80, 40, 6] },
    { type: 'component', name: 'Boss', at: [-20, 0, 10], repeat: { count: 2, step: [40, 0, 0] } },
    { type: 'cylinder', radius: 8, height: 14 },
  ]
  const { report: proj } = await runCAD(recipe, { view: 'all' })
  const { parts } = (await runCAD(recipe, 'engineering')).report
  const rows = bill(recipe, parts)
  const balloons = rows.map((r, i) => ({ item: i + 1, center: parts[Number(r.refs[0].slice(1)) - 1].center }))
  const svg = drawing(proj, [], 'Assembly Sheet', 'Full assembly', 2, { bom: rows, balloons })
  assert.match(svg, /BILL OF MATERIALS/)
  assert.match(svg, /<circle cx=/)
  assert.match(svg, />Boss</)
})

test('faceAreaNear and volume/area checks verify CAD challenge surface and volume targets', async () => {
  const bracket = [
    { type: 'box', size: [60, 40, 10] },
    { type: 'cylinder', radius: 10, height: 14, cut: true },
  ]
  const solid = buildPart(bracket)
  const topFace = faceAreaNear(solid, [25, 15, 5])
  assert(topFace && topFace.distance < 1e-4)
  near(topFace.area, 60 * 40 - Math.PI * 100, 0.05)

  const { part } = await runCAD(bracket, 'inspect')
  const expectedVol = (60 * 40 - Math.PI * 100) * 10
  const checks = validateChecks([{ volume: expectedVol, tolerance: 0.002 }, { area: part.area, tolerance: 0.002 }])
  assert.deepEqual(measure(part, checks, '').failures, [])
  assert(measure(part, validateChecks([{ volume: expectedVol * 1.2, tolerance: 0.002 }]), '').failures.length === 1)
})
