import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, inspect } from '../cad/engine.mjs'
import { runCAD } from '../cad/assembly.mjs'
import { faceAreaNear } from '../cad/engineering.mjs'
import { drawing } from '../src/drawing.mjs'
import { schedule } from '../src/engineering.mjs'

before(initKernel)

test('benchmark: complex symmetric cast/machined arched housing bracket with mirror, shell, ribs, lugs, selective fillets, face area and SECTION A-A', async () => {
  const bracket = [
    // Build the symmetric outer body profile in XZ (rotated from XY) with sloped front + arched back
    {
      type: 'profile',
      name: 'Main housing block',
      points: [
        [-64, 0],
        [-64, 32],
        [-10, 80],
        [10, 80],
        [45, 36],
        [64, 24],
        [64, 0],
      ],
      height: 72,
      rotate: [90, 0, 0],
    },
    // Hollow bottom cavity with 6 mm walls while keeping outer contour
    { type: 'shell', name: 'Shell interior', thickness: 6, plane: 'XY', offset: 0 },
    // Arched saddle cutout through center
    { type: 'cylinder', name: 'Central arch cutout', radius: 30, height: 90, rotate: [90, 0, 0], at: [0, 0, 0], cut: true },
    // Top pivot boss & bore
    { type: 'cylinder', name: 'Top boss', radius: 14, height: 72, rotate: [90, 0, 0], at: [0, 0, 74] },
    { type: 'cylinder', name: 'Top pivot bore', radius: 8, height: 80, rotate: [90, 0, 0], at: [0, 0, 74], cut: true },
    // Right mounting lugs (build one half on +Y, mirror across XZ plane!)
    { type: 'box', name: 'Side lug ear', size: [20, 10, 18], corner: 4, at: [62, 26, 12] },
    { type: 'cylinder', name: 'Lug bore', radius: 5, height: 16, rotate: [90, 0, 0], at: [64, 26, 12], cut: true },
    { type: 'mirror', name: 'Mirror lugs symmetrically', plane: 'XZ', offset: 0, keep: true },
    // Selective fillet on the top circular pivot bore rim
    { type: 'fillet', name: 'Top bore fillet', radius: 1.5, curve: 'circle', near: [0, 36, 82], within: 18 },
  ]

  const solid = buildPart(bracket)
  const part = inspect(solid)
  assert(part.volume > 50000 && part.volume < 250000, 'Expected cast housing volume, got ' + part.volume)

  // Verify symmetric face area query (front flat face at y = -36)
  const sideFace = faceAreaNear(solid, [-40, -36, 15])
  assert(sideFace && sideFace.area > 1000, 'Expected measurable grey side surface area')

  // Verify true SECTION A-A cuts cleanly through the shelled cavity and arch
  const { report } = await runCAD(bracket, { view: 0, section: { axis: 'Y', at: 0 } })
  assert(report.section.cut.length >= 6)
  assert(report.section.hatch.length > 15)
  const eng = (await runCAD(bracket, 'engineering')).report
  const svg = drawing(report, schedule(eng.parts, 0), 'Cast Housing Bracket', 'P1 · Bracket', 1)
  assert.match(svg, /SECTION A-A/)
})
