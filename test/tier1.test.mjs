import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, inspect, exportPart } from '../cad/engine.mjs'
import { validateRecipe, describeOperation } from '../cad/recipe.mjs'
import { importSTEP, measureVolume } from 'replicad'

before(initKernel)
const near = (a, b, t = 1e-2) => assert(Math.abs(a - b) < t, a + ' not close to ' + b)

test('boolean intersect and mirror build exact symmetric and overlapping solids', () => {
  const overlapped = inspect(
    buildPart([
      { type: 'box', size: [20, 20, 20] },
      { type: 'box', size: [20, 20, 20], at: [10, 0, 0], intersect: true },
    ]),
  )
  near(overlapped.volume, 10 * 20 * 20, 1e-3)
  assert.throws(
    () =>
      buildPart([
        { type: 'box', size: [10, 10, 10] },
        { type: 'box', size: [10, 10, 10], at: [30, 0, 0], intersect: true },
      ]),
    /intersection produced no solid/,
  )
  assert.throws(() => validateRecipe([{ type: 'box', size: [10, 10, 10], cut: true, intersect: true }]))

  // Mirror fuses a half-bracket into a full symmetric bracket.
  const half = [{ type: 'box', size: [10, 20, 10], at: [5, 0, 0] }]
  const mirrored = inspect(buildPart([...half, { type: 'mirror', plane: 'YZ', offset: 0 }]))
  near(mirrored.volume, 4000, 1e-3)
  near(mirrored.center[0], 0, 1e-3)

  // keep:false flips without fusing.
  const flipped = inspect(buildPart([...half, { type: 'mirror', plane: 'YZ', offset: 0, keep: false }]))
  near(flipped.volume, 2000, 1e-3)
  near(flipped.center[0], -5, 1e-3)
})

test('draft angles taper vertical walls around a neutral plane', () => {
  const h = 20,
    w = 20,
    ang = 5
  const drafted = inspect(
    buildPart([
      { type: 'box', size: [w, w, h], at: [0, 0, h / 2] },
      { type: 'draft', angle: ang, plane: 'XY', offset: 0 },
    ]),
  )
  const top = w - 2 * h * Math.tan((ang * Math.PI) / 180)
  const expected = (h / 3) * (w * w + w * top + top * top)
  near(drafted.volume, expected, 0.5)
  assert.match(describeOperation({ type: 'draft', angle: 5, plane: 'XY', offset: 0 }).primary, /5°/)
})

test('profiles support inner holes, cubic Bezier segments, smooth splines and partial revolves', () => {
  const plateWithHoles = inspect(
    buildPart([
      {
        type: 'profile',
        points: [
          [-20, -20],
          [20, -20],
          [20, 20],
          [-20, 20],
        ],
        holes: [
          [
            [-5, -5],
            [5, -5],
            [5, 5],
            [-5, 5],
          ],
        ],
        height: 10,
      },
    ]),
  )
  near(plateWithHoles.volume, (1600 - 100) * 10, 1e-2)

  // Cubic Bezier profile segment
  const bezier = inspect(
    buildPart([
      {
        type: 'profile',
        points: [
          [0, 0],
          [20, 0],
          [20, 20, 25, 5, 25, 15],
          [0, 20],
        ],
        height: 5,
      },
    ]),
  )
  assert(bezier.volume > 20 * 20 * 5, 'Outward cubic bezier bulge should exceed square area')

  // Smooth closed spline profile
  const smooth = inspect(
    buildPart([
      {
        type: 'profile',
        smooth: true,
        points: [
          [20, 0],
          [0, 15],
          [-20, 0],
          [0, -15],
        ],
        height: 10,
      },
    ]),
  )
  assert(smooth.volume > 9000 && smooth.volume < 10000)

  // Partial 90° revolve
  const rev90 = inspect(
    buildPart([
      {
        type: 'revolve',
        angle: 90,
        points: [
          [5, 0],
          [10, 0],
          [10, 10],
          [5, 10],
        ],
      },
    ]),
  )
  near(rev90.volume, (Math.PI * (100 - 25) * 10) / 4, 0.05)
})

test('general loft supports arbitrary 2D profiles and 3D oriented sections', () => {
  // Custom star/polygon profile loft along Z
  const customLoft = inspect(
    buildPart([
      {
        type: 'loft',
        sections: [
          {
            z: 0,
            points: [
              [-15, -10],
              [15, -10],
              [10, 10],
              [-10, 10],
            ],
          },
          {
            z: 20,
            points: [
              [-8, -6],
              [8, -6],
              [6, 6],
              [-6, 6],
            ],
          },
        ],
      },
    ]),
  )
  assert(customLoft.volume > 3000 && customLoft.volume < 8000)

  // 3D bent elbow via oriented sections (at + rotate)
  const elbow = inspect(
    buildPart([
      {
        type: 'loft',
        sections: [
          { at: [0, 0, 0], rotate: [0, 0, 0], radius: 8 },
          { at: [10, 0, 15], rotate: [0, 45, 0], radius: 7 },
          { at: [25, 0, 25], rotate: [0, 90, 0], radius: 6 },
        ],
      },
    ]),
  )
  assert(elbow.volume > 4000 && elbow.dimensions[0] > 24 && elbow.dimensions[2] > 24)
})

test('variable-section sweep builds a hollow centrifugal pump volute and survives STEP', async () => {
  // Spiral volute path wrapping 300° and exiting tangentially into discharge nozzle
  const path = []
  for (let i = 0; i <= 20; i++) {
    const f = i / 20
    const a = f * 1.65 * Math.PI
    const r = 14 + f * 7
    path.push([Number((r * Math.cos(a)).toFixed(3)), Number((r * Math.sin(a)).toFixed(3)), 0])
  }
  // Tangential nozzle extension
  const end = path.at(-1)
  const prev = path.at(-2)
  const dx = end[0] - prev[0],
    dy = end[1] - prev[1]
  const len = Math.hypot(dx, dy)
  path.push([Number((end[0] + (dx / len) * 18).toFixed(3)), Number((end[1] + (dy / len) * 18).toFixed(3)), 0])

  const voluteRecipe = [
    {
      type: 'sweep',
      name: 'Spiral volute scroll',
      smooth: true,
      path,
      wall: 1.4,
      sections: [
        { t: 0, radius: 3.5 },
        { t: 0.35, radius: 5.0 },
        { t: 0.7, radius: 6.8 },
        { t: 1.0, radius: 7.5 },
      ],
    },
    { type: 'cylinder', name: 'Central housing hub', radius: 14, height: 14, at: [0, 0, 0] },
    { type: 'cylinder', name: 'Impeller bore', radius: 10.5, height: 22, cut: true },
    {
      type: 'box',
      name: 'Mounting ears',
      size: [14, 3.5, 10],
      corner: 1.2,
      at: [19, 0, -2],
      repeat: { count: 7, axis: 'Z' },
    },
  ]

  const solid = buildPart(voluteRecipe)
  const part = inspect(solid)
  assert(part.volume > 2000, 'Expected substantial pump volute solid volume, got ' + part.volume)
  const step = exportPart(solid, 'step')
  near(measureVolume(await importSTEP(step)), part.volume, 0.5)
})

test('smart fillet/chamfer filters and multi-face shell work on targeted edges and faces', () => {
  // Multi-face shell opens both top and bottom faces -> hollow square tube!
  const openTube = inspect(
    buildPart([
      { type: 'box', size: [40, 40, 20] },
      {
        type: 'shell',
        thickness: 2,
        open: [
          { plane: 'XY', offset: 10 },
          { plane: 'XY', offset: -10 },
        ],
      },
    ]),
  )
  near(openTube.volume, (40 * 40 - 36 * 36) * 20, 0.1)

  // Shell opened by near point
  const openTop = inspect(
    buildPart([
      { type: 'box', size: [30, 30, 10] },
      { type: 'shell', thickness: 2, near: [0, 0, 5] },
    ]),
  )
  near(openTop.volume, 30 * 30 * 10 - 26 * 26 * 8, 0.1)

  // Fillet single edge nearest to [15, 15, 0]
  const singleEdge = inspect(
    buildPart([
      { type: 'box', size: [30, 30, 10] },
      { type: 'fillet', radius: 3, near: [15, 15, 0] },
    ]),
  )
  near(singleEdge.volume, 9000 - 10 * (9 - (Math.PI * 9) / 4), 0.05)

  // Fillet inside a bounding box (only +X vertical edges)
  const twoEdges = inspect(
    buildPart([
      { type: 'box', size: [30, 30, 10] },
      { type: 'fillet', radius: 3, direction: 'Z', box: [[-1, -20, -10], [20, 20, 10]] },
    ]),
  )
  near(twoEdges.volume, 9000 - 2 * 10 * (9 - (Math.PI * 9) / 4), 0.05)

  // Chamfer only circular edges on a bossed plate
  const bossed = inspect(
    buildPart([
      { type: 'box', size: [40, 40, 6] },
      { type: 'cylinder', radius: 8, height: 10, at: [0, 0, 8] },
      { type: 'chamfer', radius: 1, curve: 'circle', plane: 'XY', offset: 13 },
    ]),
  )
  assert(bossed.volume < 40 * 40 * 6 + Math.PI * 64 * 10)
})
