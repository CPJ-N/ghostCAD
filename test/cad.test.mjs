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

test('polygons, and extrusions that twist or taper', () => {
  const hex = { type: 'polygon', sides: 6, width: 18, height: 8 }
  const area = (6 * 9 * 9) / Math.sqrt(3)
  const part = inspect(buildPart([hex]))
  near(part.volume, area * 8, 1e-3)
  // Flats face Y, corners point along X.
  near(part.dimensions[1], 18, 1e-3)
  near(part.dimensions[0], 36 / Math.sqrt(3), 1e-3)
  // Turning does not change how much material there is.
  near(inspect(buildPart([{ ...hex, twist: 60 }])).volume, area * 8, 0.5)
  near(inspect(buildPart([{ ...hex, taper: 0.5 }])).volume, (area * 8 * 1.75) / 3, 0.1)
  const points = [
    [-15, -10],
    [15, -10],
    [15, 10],
    [-15, 10],
  ]
  const twisted = { type: 'profile', points, height: 40, twist: 90 }
  const { volume, dimensions } = inspect(buildPart([twisted]))
  near(volume, 24000, 5)
  near(dimensions[2], 40, 1e-3)
  assert.throws(() => validateRecipe([{ ...hex, sides: 2 }]), /sides/)
  assert.throws(() => validateRecipe([{ ...hex, twist: 721 }]), /twist/)
  assert.throws(() => validateRecipe([{ ...hex, taper: 0 }]), /taper/)
})

test('a bolt and a nut have real threads that survive STEP', async () => {
  const thread = { type: 'thread', radius: 6, pitch: 1.75, height: 16, bevel: 1, at: [0, 0, 11] }
  const bolt = buildPart([{ type: 'polygon', sides: 6, width: 18, height: 7.5 }, thread])
  const part = inspect(bolt)
  near(part.dimensions[2], 22.75, 1e-3)
  near(measureVolume(await importSTEP(exportPart(bolt, 'step'))), part.volume, 0.01)
  // One pitch of an ISO thread, between its root and its crest.
  const rod = inspect(buildPart([{ type: 'thread', radius: 6, pitch: 1.75, height: 16 }]))
  near(rod.dimensions[0], 12, 0.15)
  const [root, crest] = [6 - 0.6134 * 1.75, 6].map((r) => Math.PI * r * r * 16)
  assert(rod.volume > root * 1.1 && rod.volume < crest * 0.95)
  const nut = [
    { type: 'polygon', sides: 6, width: 18, height: 10 },
    { type: 'thread', radius: 6.2, pitch: 1.75, height: 14, cut: true },
  ]
  const block = inspect(buildPart(nut.slice(0, 1))).volume
  const hole = block - inspect(buildPart(nut)).volume
  assert(hole > Math.PI * 5.13 ** 2 * 10 && hole < Math.PI * 6.2 ** 2 * 10)
  // A shank of the same size, and a cylinder that runs into the flanks.
  const shank = { type: 'cylinder', radius: 6, height: 20, at: [0, 0, -6] }
  assert(inspect(buildPart([shank, thread])).volume > 0)
  const core = { ...shank, radius: 5.5, at: [0, 0, 0] }
  assert.throws(() => validateRecipe([core, thread]), /Operation 2: the thread already includes its core/)
  const lying = [core, thread].map((op) => ({ ...op, at: [0, 0, 0], rotate: [90, 0, 0] }))
  assert.throws(() => validateRecipe(lying), /radius 4.87 or less/)
  validateRecipe([{ ...core, radius: 4.8 }, thread])
  validateRecipe([{ ...core, off: true }, shank, thread])
  validateRecipe([{ ...core, at: [20, 0, 0] }, thread])
  validateRecipe([{ ...core, rotate: [90, 0, 0] }, thread])
  assert.throws(() => validateRecipe([{ ...thread, height: 100 }]), /40 turns/)
  assert.throws(() => validateRecipe([{ ...thread, pitch: 9 }]), /pitch too large/)
  assert.throws(() => validateRecipe([{ ...thread, round: 1, bevel: undefined }]), /bevel to chamfer/)
})

test('tubes follow a path in space, with bends and a hollow inside', () => {
  const path = [
    [0, 0, 0],
    [0, 0, 40],
    [30, 0, 40],
    [30, 30, 40],
  ]
  // Pappus: the section times the length of the centerline, for any bend.
  const length = 40 + 30 + 30 - 2 * (20 - (Math.PI / 2) * 10)
  const bar = { type: 'tube', path, radius: 4, bend: 10 }
  near(inspect(buildPart([bar])).volume, Math.PI * 16 * length, 1)
  near(inspect(buildPart([{ ...bar, wall: 1 }])).volume, Math.PI * 7 * length, 1)
  assert(inspect(buildPart([{ type: 'tube', path, radius: 4 }])).volume > Math.PI * 16 * 90)
  // A run that is used up by the bends at both ends.
  const tight = { ...bar, path: path.map((p) => p.map((v) => (v === 30 ? 20 : v))) }
  assert(inspect(buildPart([tight])).volume > 0)
  assert.throws(() => validateRecipe([{ ...bar, bend: 16 }]), /too short for its bends/)
  assert.throws(() => validateRecipe([{ ...bar, bend: 3 }]), /larger than the tube/)
  assert.throws(() => validateRecipe([{ ...bar, wall: 4 }]), /wall/)
  assert.throws(() => validateRecipe([{ ...bar, path: [path[0], path[1], path[0]] }]), /turns back/)
  assert.throws(() => validateRecipe([{ ...bar, path: [path[0], path[0]] }]), /path/)
})

test('a part can be hollowed, and a hollow that cannot be made says why', () => {
  const shell = { type: 'shell', thickness: 2, plane: 'XY', offset: 5 }
  const part = inspect(buildPart([box, shell]))
  near(part.volume, 50 * 40 * 10 - 46 * 36 * 8, 1e-2)
  part.dimensions.forEach((v, i) => near(v, box.size[i], 1e-3))
  // Bosses that come later stay solid.
  const boss = { type: 'cylinder', radius: 4, height: 8, at: [0, 0, 0] }
  near(inspect(buildPart([box, shell, boss])).volume, part.volume + Math.PI * 16 * 7, 1e-2)
  // The walls follow a tapered and twisted body.
  const vase = { type: 'polygon', sides: 6, width: 50, height: 80, twist: 45, taper: 1.3 }
  const solid = inspect(buildPart([vase])).volume
  const hollow = inspect(buildPart([vase, { ...shell, offset: 40 }])).volume
  assert(hollow < solid * 0.25 && hollow > solid * 0.1)
  assert.throws(() => buildPart([box, { ...shell, offset: 4 }]), /Operation 2 \(shell\).*No flat face/)
  assert.throws(() => buildPart([box, { ...shell, thickness: 30 }]), /Operation 2 \(shell\).*thinner/)
  assert.throws(() => validateRecipe([shell]), /existing body/)
  assert.throws(() => validateRecipe([box, { ...shell, cut: true }]), /unsupported field cut/)
  assert.throws(() => validateRecipe([box, { type: 'shell', thickness: 2 }]), /open face/)
})
