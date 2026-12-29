import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { runCAD } from '../cad/assembly.mjs'
import { bill } from '../src/engineering.mjs'
import { defaultCamera, renderPixels } from '../src/render.mjs'

before(initKernel)

test('29-part 4-cylinder crankshaft, piston, conrod and ring assembly builds with instancing, materials and BOM', async () => {
  // 4 cylinders spaced 90 mm along X; crank throws at Z = +20, -20, -20, +20 (inline-4 firing geometry)
  const crankSpacing = 90
  const throws = [
    { x: -135, dz: 20 },
    { x: -45, dz: -20 },
    { x: 45, dz: -20 },
    { x: 135, dz: 20 },
  ]
  const recipe = [
    // 1. Crankshaft (single solid: 5 main journals + 4 crankpins + 8 counterweighted webs)
    { type: 'component', name: 'Crankshaft', group: 'Rotating assembly', material: 'Graphite' },
    { type: 'cylinder', name: 'Snout shaft', radius: 16, height: 60, rotate: [0, 90, 0], at: [-210, 0, 0] },
    {
      type: 'cylinder',
      name: 'Main journals',
      radius: 26,
      height: 24,
      rotate: [0, 90, 0],
      at: [-180, 0, 0],
      repeat: { count: 5, step: [crankSpacing, 0, 0] },
    },
    ...throws.flatMap((t, idx) => [
      {
        type: 'box',
        name: 'Crank web ' + (idx * 2 + 1),
        size: [92, 72, 14],
        corner: 24,
        rotate: [0, 90, 0],
        at: [t.x - 28, 0, t.dz * 0.4],
      },
      {
        type: 'box',
        name: 'Crank web ' + (idx * 2 + 2),
        size: [92, 72, 14],
        corner: 24,
        rotate: [0, 90, 0],
        at: [t.x + 28, 0, t.dz * 0.4],
      },
      {
        type: 'cylinder',
        name: 'Crankpin ' + (idx + 1),
        radius: 18,
        height: 46,
        rotate: [0, 90, 0],
        at: [t.x, 0, t.dz],
      },
    ]),

    // 2. Pistons (4 instances: define once, reuse with `of`!)
    {
      type: 'component',
      name: 'Piston',
      group: 'Cylinder 1',
      material: 'Blue',
      at: [throws[0].x, 0, throws[0].dz + 165],
    },
    {
      type: 'revolve',
      name: 'Piston crown & skirt',
      points: [
        [0, 35],
        [41, 35],
        [42.5, 32],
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
    ...throws.slice(1).map((t, i) => ({
      type: 'component',
      name: 'Piston ' + (i + 2),
      of: 'Piston',
      group: 'Cylinder ' + (i + 2),
      at: [t.x, 0, t.dz + 165],
    })),

    // 3. Wrist pins (4 instances)
    {
      type: 'component',
      name: 'Wrist pin',
      group: 'Cylinder 1',
      material: 'Silver',
      at: [throws[0].x, 0, throws[0].dz + 155],
    },
    { type: 'cylinder', name: 'Pin body', radius: 13.6, height: 74, rotate: [90, 0, 0] },
    { type: 'cylinder', name: 'Pin hollow', radius: 8, height: 80, rotate: [90, 0, 0], cut: true },
    ...throws.slice(1).map((t, i) => ({
      type: 'component',
      name: 'Wrist pin ' + (i + 2),
      of: 'Wrist pin',
      group: 'Cylinder ' + (i + 2),
      at: [t.x, 0, t.dz + 155],
    })),

    // 4. Connecting rods (4 instances)
    {
      type: 'component',
      name: 'Connecting rod',
      group: 'Cylinder 1',
      material: 'Brass',
      at: [throws[0].x, 0, throws[0].dz],
    },
    { type: 'box', name: 'Rod beam', size: [14, 18, 130], corner: 3, at: [0, 0, 82] },
    { type: 'cylinder', name: 'Small end', radius: 18, height: 22, rotate: [90, 0, 0], at: [0, 0, 155] },
    { type: 'cylinder', name: 'Small end bore', radius: 14.1, height: 30, rotate: [90, 0, 0], at: [0, 0, 155], cut: true },
    { type: 'cylinder', name: 'Big end upper', radius: 26, height: 28, rotate: [0, 90, 0], at: [0, 0, 0] },
    { type: 'box', name: 'Split big end', size: [40, 60, 35], at: [0, 0, -18], cut: true },
    { type: 'cylinder', name: 'Crankpin bearing bore', radius: 18.4, height: 36, rotate: [0, 90, 0], at: [0, 0, 0], cut: true },
    ...throws.slice(1).map((t, i) => ({
      type: 'component',
      name: 'Connecting rod ' + (i + 2),
      of: 'Connecting rod',
      group: 'Cylinder ' + (i + 2),
      at: [t.x, 0, t.dz],
    })),

    // 5. Rod caps (4 instances)
    {
      type: 'component',
      name: 'Rod cap',
      group: 'Cylinder 1',
      material: 'Brass',
      at: [throws[0].x, 0, throws[0].dz],
    },
    { type: 'cylinder', name: 'Cap body', radius: 26, height: 28, rotate: [0, 90, 0], at: [0, 0, 0] },
    { type: 'box', name: 'Split cap upper', size: [40, 60, 35], at: [0, 0, 17.5], cut: true },
    { type: 'cylinder', name: 'Cap bore', radius: 18.4, height: 36, rotate: [0, 90, 0], at: [0, 0, 0], cut: true },
    ...throws.slice(1).map((t, i) => ({
      type: 'component',
      name: 'Rod cap ' + (i + 2),
      of: 'Rod cap',
      group: 'Cylinder ' + (i + 2),
      at: [t.x, 0, t.dz],
    })),

    // 6. Piston rings (12 instances: 3 per cylinder using component repeat!)
    {
      type: 'component',
      name: 'Piston ring',
      group: 'Cylinder 1',
      material: 'Steel',
      at: [throws[0].x, 0, throws[0].dz + 176.5],
      repeat: { count: 3, step: [0, 0, 9] },
    },
    { type: 'cylinder', name: 'Ring OD', radius: 42.6, height: 2.4 },
    { type: 'cylinder', name: 'Ring ID', radius: 39.2, height: 4, cut: true },
    ...throws.slice(1).map((t, i) => ({
      type: 'component',
      name: 'Piston ring cyl ' + (i + 2),
      of: 'Piston ring',
      group: 'Cylinder ' + (i + 2),
      at: [t.x, 0, t.dz + 176.5],
      repeat: { count: 3, step: [0, 0, 9] },
    })),
  ]

  const { part } = await runCAD(recipe, 'inspect')
  assert.equal(part.components.length, 29, 'Expected 29 components in 4-cylinder engine')
  assert.equal(part.meshes.length, 29)
  assert.equal(part.groups.length, 29)

  // Check BOM groups identical instanced definitions cleanly into 6 line items
  const eng = (await runCAD(recipe, 'engineering')).report
  const rows = bill(recipe, eng.parts)
  assert.equal(rows.length, 6)
  assert.deepEqual(
    rows.map((r) => r.qty),
    [1, 4, 4, 4, 4, 12],
  )

  // Multi-material render produces colored pixels (blue pistons + brass rods + dark crank)
  const rendered = renderPixels(part, defaultCamera, 260, 200)
  let bluePx = 0,
    brassPx = 0
  for (let i = 0; i < rendered.pixels.length; i += 4) {
    const [r, g, b, a] = rendered.pixels.slice(i, i + 4)
    if (a < 255) continue
    if (b > r + 40) bluePx++
    if (r > b + 35 && g > b + 20) brassPx++
  }
  assert(bluePx > 200, 'Expected blue piston pixels, got ' + bluePx)
  assert(brassPx > 100, 'Expected brass rod pixels, got ' + brassPx)

  // Multi-color STEP export preserves named components
  const { blob } = await runCAD(recipe, 'step')
  const stepText = await blob.text()
  assert.match(stepText, /Crankshaft/)
  assert.match(stepText, /Piston/)
})

test('translucent polycarbonate housing reveals patterned internal cyclone cones', async () => {
  const recipe = [
    { type: 'component', name: 'Cyclone base', material: 'Graphite', at: [0, 0, 0] },
    { type: 'cylinder', radius: 42, height: 12 },
    { type: 'component', name: 'Inner cyclone cone', material: 'Red', at: [22, 0, 34], repeat: { count: 8, axis: 'Z' } },
    {
      type: 'loft',
      sections: [
        { z: -20, radius: 3.5 },
        { z: 20, radius: 7.5 },
      ],
    },
    { type: 'component', name: 'Clear outer bin', material: 'Clear', at: [0, 0, 36] },
    { type: 'cylinder', radius: 44, height: 56 },
    { type: 'shell', thickness: 2, open: [{ plane: 'XY', offset: 28 }, { plane: 'XY', offset: -28 }] },
  ]
  const { part } = await runCAD(recipe, 'inspect')
  assert.equal(part.components.length, 10)
  const rendered = renderPixels(part, defaultCamera, 220, 220)
  // Internal red cones must remain visibly tinted through the Clear outer bin!
  let redTintPx = 0
  for (let i = 0; i < rendered.pixels.length; i += 4) {
    const [r, g, b, a] = rendered.pixels.slice(i, i + 4)
    if (a > 100 && r > g + 25 && r > b + 20) redTintPx++
  }
  assert(redTintPx > 150, 'Expected internal red cones visible through Clear shell, got ' + redTintPx)
})
