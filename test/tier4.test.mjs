import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, inspect, exportPart } from '../cad/engine.mjs'
import { runCAD } from '../cad/assembly.mjs'
import { flattenSheet } from '../cad/sheetmetal.mjs'
import { flatPatternSVG, flatPatternDXF } from '../src/drawing.mjs'
import { importSTEP, measureVolume } from 'replicad'

before(initKernel)
const near = (a, b, t = 0.05) => assert(Math.abs(a - b) < t, a + ' not close to ' + b)

test('sheet metal louvered enclosure with 4 flanges, 14 louvers and keyholes builds 3D solid, K-factor flat pattern, Bend Table SVG and DXF', async () => {
  const enclosure = {
    type: 'sheet',
    name: 'Louvered enclosure cover',
    thickness: 1.5,
    bendRadius: 2,
    kFactor: 0.44,
    size: [200, 165],
    flanges: [
      {
        tag: 'A',
        edge: '-X',
        length: 42,
        angle: 90,
        direction: 'down',
        inset: [8, 8],
        cutouts: [
          { type: 'keyhole', at: [0, 20], radius: 6, slotRadius: 3, slotLength: 14 },
        ],
      },
      {
        tag: 'B',
        edge: '+X',
        length: 42,
        angle: 90,
        direction: 'down',
        inset: [8, 8],
        cutouts: [
          { type: 'keyhole', at: [0, 20], radius: 6, slotRadius: 3, slotLength: 14 },
        ],
      },
      {
        tag: 'E',
        edge: '-Y',
        length: 20,
        angle: 90,
        direction: 'down',
        inset: [16, 16],
        cutouts: [
          { type: 'hole', at: [-42.5, 11], radius: 2.5 },
          { type: 'hole', at: [42.5, 11], radius: 2.5 },
        ],
      },
      {
        tag: 'F',
        edge: '+Y',
        length: 20,
        angle: 90,
        direction: 'down',
        inset: [16, 16],
        cutouts: [
          { type: 'hole', at: [-42.5, 11], radius: 2.5 },
          { type: 'hole', at: [42.5, 11], radius: 2.5 },
        ],
      },
    ],
    louvers: [
      { at: [-50, -60], length: 34, width: 9, height: 4.5, direction: '+Y', repeat: { count: 7, step: [0, 20] } },
      { at: [50, -60], length: 34, width: 9, height: 4.5, direction: '+Y', repeat: { count: 7, step: [0, 20] } },
    ],
  }

  // 1. Build 3D sheet metal solid and verify manifoldness & STEP round-trip
  const solid = buildPart([enclosure])
  const part = inspect(solid)
  assert(part.volume > 50000, 'Expected full sheet enclosure volume, got ' + part.volume)
  // Overall X spans 200 + 2*(2 + 1.5) = 207 mm; Z spans ~42 + 4.5 (louver height)
  near(part.dimensions[0], 207, 0.5)
  near(part.dimensions[1], 172, 0.5)
  assert(part.dimensions[2] > 44 && part.dimensions[2] < 48)
  const step = exportPart(solid, 'step')
  near(measureVolume(await importSTEP(step)), part.volume, 1)

  // 2. Verify K-factor flat pattern math: BA = (pi/2) * (2 + 0.44 * 1.5) = 4.1783 mm
  const flat = flattenSheet(enclosure)
  assert.equal(flat.bendLines.length, 4)
  assert.equal(flat.louvers.length, 14)
  assert.equal(flat.cutouts.length, 6) // 2 keyholes + 4 holes mapped onto flat pattern
  const expectedBA = (Math.PI / 2) * (2 + 0.44 * 1.5)
  near(flat.bendLines[0].bendAllowance, expectedBA, 0.01)
  // Each 90° flange leg = 42 - (2 + 1.5) = 38.5; flat extension = 38.5 + BA = 42.678 mm
  near(flat.bounds.width, 200 + 2 * (38.5 + expectedBA), 0.05)

  // 3. Verify engineering report automatically exposes flatPatterns
  const eng = (await runCAD([enclosure], 'engineering')).report
  assert.equal(eng.flatPatterns.length, 1)
  assert.equal(eng.flatPatterns[0].bendLines.length, 4)

  // 4. Verify Flat Pattern SVG (with Bend Table) & 4-layer laser-cutter DXF
  const svg = flatPatternSVG(flat, 'Louvered Enclosure', 1)
  assert.match(svg, /BEND TABLE/)
  assert.match(svg, /FLAT PATTERN/)
  assert.match(svg, />DOWN</)
  assert.match(svg, /14 louvers/)

  const dxfText = flatPatternDXF(flat)
  assert.match(dxfText, /OUTER\r\n/)
  assert.match(dxfText, /BEND_DOWN\r\n/)
  assert.match(dxfText, /CUTOUTS\r\n/)
  assert.match(dxfText, /FORMING\r\n/)
})
