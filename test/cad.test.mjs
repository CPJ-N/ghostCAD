import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, inspect, exportPart } from '../cad/engine.mjs'
import { motorMount, starters } from '../cad/examples.mjs'
import { validateRecipe, describeOperation, diffRecipes } from '../cad/recipe.mjs'
import { defaultCamera, projection, renderPixels, views } from '../src/render.mjs'
import { importSTEP, measureVolume } from 'replicad'

before(initKernel)
const box = { type: 'box', size: [50, 40, 10] }
const near = (a, b, t = 1e-4) => assert(Math.abs(a - b) < t, a + ' not close to ' + b)

test('units, subtractive modelling, bounding box and exported file contents', async () => {
  const solid = buildPart([box, { type: 'cylinder', radius: 4, height: 20, cut: true }])
  const part = inspect(solid)
  near(part.volume, 50 * 40 * 10 - Math.PI * 16 * 10)
  assert.deepEqual(part.dimensions.map(Math.round), box.size)
  const step = exportPart(solid, 'step')
  assert.match(await step.text(), /^ISO-10303-21;/)
  const restored = await importSTEP(step)
  near(measureVolume(restored), part.volume)
  const data = new DataView(await exportPart(solid, 'stl').arrayBuffer())
  const triangles = data.getUint32(80, true)
  assert.equal(data.byteLength, 84 + 50 * triangles)
  assert.equal(triangles * 3, part.triangles.length)
  assert.throws(() => exportPart(solid, 'exe'))
})

test('revolutions, fillets, chamfers, holes, rotations and rounded slots', () => {
  const rev = buildPart([
    {
      type: 'revolve',
      points: [
        [5, 0],
        [10, 0],
        [10, 12],
        [5, 12],
      ],
    },
  ])
  near(measureVolume(rev), Math.PI * (100 - 25) * 12)
  const slot = buildPart([{ type: 'slot', size: [10, 30, 7], rotate: [90, 0, 0], at: [1, 2, 3] }])
  const part = inspect(slot)
  assert.deepEqual(part.dimensions.map(Math.round), [10, 7, 30])
  assert.deepEqual(part.center.map(Math.round), [1, 2, 3])
  near(part.volume, (200 + 25 * Math.PI) * 7)
  const chamfer = buildPart([box, { type: 'chamfer', plane: 'XY', offset: 5, radius: 1 }])
  const fillet = buildPart([box, { type: 'fillet', radius: 2, direction: 'Z' }])
  assert(measureVolume(chamfer) < 20000)
  near(measureVolume(fillet), 20000 - 10 * (16 - Math.PI * 4))
})

test('rounded parts report their true size and center instead of spline control points', () => {
  const cylinder = inspect(buildPart([{ type: 'cylinder', radius: 20, height: 10, round: 2 }]))
  cylinder.dimensions.forEach((v, i) => near(v, [40, 40, 10][i], 1e-3))
  const plate = inspect(
    buildPart([{ type: 'box', size: [60, 90, 6], corner: 8, round: 1.5, rotate: [90, 0, 0], at: [5, 3, 7] }]),
  )
  plate.dimensions.forEach((v, i) => near(v, [60, 6, 90][i], 1e-3))
  plate.center.forEach((v, i) => near(v, [5, 3, 7][i], 1e-3))
})

test('bad input, empty cuts and disconnected pieces are rejected', () => {
  for (const recipe of [
    null,
    [],
    [{ ...box, cut: true }],
    [{ type: 'javascript' }],
    [{ ...box, corner: 21 }],
    [box, { type: 'sphere', radius: NaN }],
    [
      {
        type: 'profile',
        points: [
          [1, 2],
          [1, 2],
        ],
        height: 2,
      },
    ],
    [{ ...box, at: [1, 2, 1000000] }],
    Array(101).fill(box),
  ])
    assert.throws(() => validateRecipe(recipe))
  assert.throws(() => buildPart([box, { ...box, at: [100, 0, 0] }]), /Disconnected/)
  assert.throws(() => buildPart([box, { ...box, cut: true }]), /no solid/)
})

test('all shipped examples produce valid solids, meshes and separate versions', () => {
  const original = inspect(buildPart(motorMount({ reinforced: false })))
  for (const [i, starter] of starters.entries()) {
    const solid = buildPart(starter.make())
    const p = inspect(solid)
    assert(p.volume > 0 && p.area > 0 && p.triangles.length > 100)
    assert(p.triangles.every((j) => j * 3 < p.vertices.length))
    assert(p.vertices.every(Number.isFinite))
    if (i === 0) {
      assert.deepEqual(p.dimensions.map(Math.round), [146, 90, 104])
      assert.notEqual(p.volume, original.volume)
    }
  }
})

test('pick positions round trip through each camera, and a bore stays visible', () => {
  const part = inspect(buildPart([box, { type: 'cylinder', radius: 8, height: 30, cut: true }]))
  for (const [yaw, pitch] of Object.values(views)) {
    const proj = projection(part, { ...defaultCamera, yaw, pitch, panX: 0.1, panY: -0.2, zoom: 2 }, 600, 400)
    const world = [1, 2, 3]
    const back = proj.unproject(...proj.point(...world))
    back.forEach((v, i) => near(v, world[i]))
  }
  const r = renderPixels(part, { ...defaultCamera, pitch: Math.PI / 2, yaw: 0 }, 300, 300)
  assert.equal(r.depth[150 * 300 + 150], -Infinity)
  near(r.depth[150 * 300 + 210] / r.proj.s, 5)
  assert(r.pixels[(150 * 300 + 210) * 4 + 3] === 255)
})

test('lofts and polar or linear drilling patterns preserve analytic volume', () => {
  const loft = buildPart([
    {
      type: 'loft',
      sections: [
        { z: 0, radius: 10 },
        { z: 12, radius: 6 },
      ],
    },
  ])
  near(measureVolume(loft), (Math.PI * 12 * (100 + 60 + 36)) / 3, 0.01)
  const drill = { type: 'cylinder', radius: 2, height: 15, cut: true }
  const part = buildPart([
    box,
    { ...drill, at: [14, 0, 0], repeat: { count: 6, axis: 'Z' } },
    { ...drill, at: [-6, 0, 0], repeat: { count: 3, step: [6, 0, 0] } },
  ])
  near(measureVolume(part), 20000 - 9 * Math.PI * 4 * 10)
  assert.throws(() => buildPart([box, { ...drill, at: [100, 0, 0] }]), /missed/)
  assert.throws(() => validateRecipe([box, { ...drill, repeat: { count: 1000, axis: 'X' } }]))
})

test('cross-section clipping discards geometry past the cut plane and exposes interior back faces', () => {
  const hollow = inspect(buildPart([box, { type: 'box', size: [30, 20, 14], cut: true }]))
  const full = renderPixels(hollow, { ...defaultCamera, pitch: Math.PI / 2, yaw: 0 }, 200, 200)
  const sliced = renderPixels(hollow, { ...defaultCamera, pitch: Math.PI / 2, yaw: 0 }, 200, 200, {
    section: { axis: 'Z', position: 0.5, flip: false },
  })
  const zTop = full.depth[100 * 200 + 45]
  assert.notEqual(zTop, -Infinity)
  assert(sliced.depth[100 * 200 + 45] < zTop)
  const edgeSliced = renderPixels(hollow, { ...defaultCamera, yaw: 0.56, pitch: 0.49 }, 220, 220, {
    section: { axis: 'Y', position: 0.5, flip: true },
  })
  let warmPixels = 0
  for (let i = 0; i < edgeSliced.pixels.length; i += 4)
    if (edgeSliced.pixels[i] > edgeSliced.pixels[i + 2] + 35) warmPixels++
  assert(warmPixels > 200, 'Expected hatched warm interior pixels on cut view, got ' + warmPixels)
})

test('recipe descriptions and LCS diffs summarize changes between versions', () => {
  const v1 = motorMount({ reinforced: false })
  const v2 = motorMount({ reinforced: true })
  const desc = describeOperation(v1[0])
  assert.equal(desc.type, 'box')
  assert.match(desc.primary, /146 × 90 × 12 mm/)
  assert.match(desc.detail, /R10 corner/)
  const diff = diffRecipes(v1, v2)
  assert.equal(diff.removed, 0)
  assert.equal(diff.added, v2.length - v1.length)
  assert.equal(diff.unchanged, v1.length)
})

test('unsupported geometry fields are rejected instead of silently building an unintended feature', () => {
  assert.throws(() => validateRecipe([{ ...box, position: [10, 10, 10] }]), /unsupported field position/)
  assert.throws(() => validateRecipe([box, { type: 'chamfer', offset: 2, radius: 1 }]), /requires a plane/)
  assert.throws(() => validateRecipe([{ type: 'toString' }]), /unknown shape/)
})
