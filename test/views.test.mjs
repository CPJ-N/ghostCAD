// Exploded and X-ray views, and the videos made from them.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, buildPieces, inspect } from '../cad/engine.mjs'
import { explode, spread } from '../cad/explode.mjs'
import { flange, motorMount, starters } from '../cad/examples.mjs'
import { separable } from '../cad/recipe.mjs'
import { defaultCamera, featureEdges, renderPixels } from '../src/render.mjs'
import { fps, frames, filmFrame, prepareFilm, seconds } from '../src/film.mjs'

before(initKernel)
const near = (a, b, t = 1e-3) => assert(Math.abs(a - b) <= t, a + ' not close to ' + b)
const volume = (pieces) => pieces.reduce((sum, p) => sum + p.volume, 0)
const unit = (v) => v.map((x) => Number((x / Math.hypot(...v)).toFixed(2)) + 0)
const box = { type: 'box', size: [40, 40, 10] }

test('the pieces of an exploded part add up to exactly the original solid', () => {
  const recipes = [
    ...starters.map((s) => s.make()),
    // A boss that fills an earlier hole, and an inner fillet that adds material.
    [
      box,
      { type: 'cylinder', radius: 8, height: 20, cut: true },
      { type: 'cylinder', radius: 8, height: 30 },
      { type: 'fillet', radius: 1, plane: 'XY', offset: 5 },
    ],
    // A body cut in two and joined again by a bridge.
    [box, { type: 'box', size: [6, 60, 20], cut: true }, { type: 'box', size: [40, 8, 4], at: [0, 0, 6] }],
  ]
  for (const recipe of recipes) {
    const whole = inspect(buildPart(recipe)).volume
    near(volume(buildPieces(recipe)), whole, whole * 1e-5)
  }
})

test('only parts joined from several bodies can come apart', () => {
  const plate = starters.find((s) => s.key === 'plate').make()
  assert.equal(separable(plate), false)
  assert.equal(buildPieces(plate).length, 1)
  assert.equal(separable(flange()), true)
  assert.equal(separable([box, { ...box, at: [0, 0, 8], cut: true }]), false)
  assert.equal(
    separable([{ type: 'cylinder', radius: 3, height: 4, repeat: { count: 2, step: [2, 0, 0] } }]),
    true,
  )
})

test('each piece is pulled straight off the face it sits on', () => {
  const direction = (recipe) =>
    buildPieces(recipe)
      .slice(1)
      .map((p) => unit(p.offset))
  const pin = { type: 'cylinder', radius: 5, height: 20 }
  assert.deepEqual(direction([box, { ...pin, at: [5, 5, 14] }]), [[0, 0, 1]])
  assert.deepEqual(direction([box, { ...pin, at: [5, 5, -14] }]), [[0, 0, -1]])
  assert.deepEqual(direction([box, { ...pin, radius: 3, rotate: [0, 90, 0], at: [-28, 0, 0] }]), [[-1, 0, 0]])
  // Through a plate: one half leaves on each side.
  assert.deepEqual(direction([box, { ...pin, height: 40 }]).sort(), [
    [0, 0, -1],
    [0, 0, 1],
  ])
  // Around a shaft, at any angle.
  const spokes = direction([
    { type: 'cylinder', radius: 20, height: 12 },
    {
      type: 'cylinder',
      radius: 4,
      height: 24,
      rotate: [0, 90, 0],
      at: [28, 0, 0],
      repeat: { count: 6, axis: 'Z' },
    },
  ])
  assert.equal(spokes.length, 6)
  spokes.forEach(([x, y, z]) => {
    const angle = (Math.atan2(y, x) * 180) / Math.PI
    near(z, 0, 0.02)
    near(angle, Math.round(angle / 60) * 60, 2)
  })
})

test('pieces leave without passing through each other, and carry what is attached to them', () => {
  // A post inside a box has to clear the walls.
  const [, ...posts] = buildPieces(starters.find((s) => s.key === 'enclosure').make())
  assert.equal(posts.length, 4)
  for (const post of posts) assert(post.center[2] - post.dimensions[2] / 2 + post.offset[2] > 35)

  // The upright lifts off the base. Its hub and ribs follow, then come off it.
  const pieces = buildPieces(motorMount())
  assert.deepEqual(pieces[0].offset, [0, 0, 0])
  const lift = pieces[1].offset[2]
  assert(lift > 10)
  for (const p of pieces.slice(2)) {
    near(p.offset[2], lift, 0.01)
    assert(Math.abs(p.offset[1]) > 10, 'still attached: ' + p.offset)
  }

  const apart = spread(pieces, 1)
  assert.equal(
    apart.triangles.length,
    pieces.reduce((n, p) => n + p.triangles.length, 0),
  )
  assert(apart.dimensions[2] > 104 + lift - 0.1)
  const together = spread(pieces, 0)
  together.dimensions.forEach((v, i) => near(v, [146, 90, 104][i], 0.01))
})

test('an X-ray shows what shading hides', () => {
  // Same outside. One has a closed cavity.
  const block = { type: 'box', size: [40, 40, 40] }
  const shell = (z) => ({ type: 'box', size: [40, 40, 20], at: [0, 0, z] })
  const pocket = { type: 'cylinder', radius: 8, height: 12, cut: true }
  const solid = inspect(buildPart([block]))
  const hollow = inspect(buildPart([shell(-10), { ...pocket, at: [0, 0, -4] }, shell(10.0)]))
  hollow.dimensions.forEach((v, i) => near(v, solid.dimensions[i], 0.01))
  const view = { ...defaultCamera, yaw: 0.3, pitch: 0.2 }
  // The cavity is 5 mm below the center.
  const at = 115 * 200 + 100
  const alpha = (part, mode, j = at) =>
    renderPixels(part, view, 200, 200, { mode, quick: true }).pixels[j * 4 + 3]
  assert.equal(alpha(solid, 'Shaded'), 255)
  assert.equal(alpha(hollow, 'Shaded'), 255)
  assert(alpha(solid, 'X-ray') > 60 && alpha(solid, 'X-ray') < 255)
  assert(alpha(hollow, 'X-ray') < alpha(solid, 'X-ray') - 8, 'the cavity should let more light through')
  assert.equal(alpha(solid, 'X-ray', 0), 0)

  // Every pixel inside the outline is covered once, with no seams or specks.
  const flat = renderPixels(solid, { ...defaultCamera, yaw: 0, pitch: 0 }, 200, 200, { mode: 'X-ray' }).pixels
  const seen = new Set()
  for (let y = 60; y < 140; y++) for (let x = 60; x < 140; x++) seen.add(flat[(y * 200 + x) * 4 + 3])
  assert.equal(seen.size, 1)
})

test('edge lines follow real corners, not the mesh or the seam of a cylinder', () => {
  const length = (part) =>
    featureEdges(part).reduce((sum, [a, b]) => sum + Math.hypot(...a.map((v, i) => v - b[i])), 0)
  near(length(inspect(buildPart([box]))), 8 * 40 + 4 * 10, 0.01)
  near(length(inspect(buildPart([{ type: 'cylinder', radius: 10, height: 30 }]))), 2 * 2 * Math.PI * 10, 0.5)
})

test('videos loop smoothly and keep the whole part in the picture', () => {
  assert.equal(frames, fps * seconds)
  const pieces = buildPieces(motorMount())
  const part = inspect(buildPart(motorMount()))
  for (const kind of ['exploded', 'xray']) {
    const film = prepareFilm({ kind, part, pieces, mode: 'Shaded', color: 'Blue' }, 192, 108)
    const [first, middle] = [0, 0.5].map((t) => filmFrame(film, t))
    assert.equal(first.options.xray, 0)
    assert.equal(middle.options.xray, kind === 'xray' ? 1 : 0)
    assert.equal(middle.part.dimensions[2] > part.dimensions[2] + 10, kind === 'exploded')
    // The last frame leads into the first without a jump.
    const last = filmFrame(film, (frames - 1) / frames)
    near(last.camera.fit, first.camera.fit, first.camera.fit * 0.001)
    near(first.camera.yaw + 2 * Math.PI - last.camera.yaw, (2 * Math.PI) / frames, 1e-6)

    for (let i = 0; i < 12; i++) {
      const shot = filmFrame(film, i / 12)
      const { depth } = renderPixels(shot.part, shot.camera, 192, 108, { quick: true })
      let covered = 0
      for (let y = 0; y < 108; y++)
        for (let x = 0; x < 192; x++) {
          if (depth[y * 192 + x] === -Infinity) continue
          covered++
          assert(x > 3 && x < 188 && y > 3 && y < 104, kind + ' is cut off at ' + i / 12)
        }
      assert(covered > 192 * 108 * 0.05)
    }
  }
})
