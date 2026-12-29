import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { initKernel } from '../cad/kernel-node.mjs'
import { buildPart, inspect } from '../cad/engine.mjs'
import { runCAD } from '../cad/assembly.mjs'
import { flattenSheet } from '../cad/sheetmetal.mjs'
import { engineeringMaterials, meshMassProperties } from '../cad/materials.mjs'
import { createMCPHandler } from '../cli/mcp.mjs'

const execFileAsync = promisify(execFile)
before(initKernel)
const near = (a, b, t = 0.05) => assert(Math.abs(a - b) < t, a + ' not close to ' + b)

test('plastic, structural, and spring primitives build valid solids (helix, rib, boss, snap, beams)', () => {
  // Helical compression spring
  const spring = inspect(
    buildPart([{ type: 'helix', radius: 10, pitch: 4, turns: 5, wireRadius: 1.1 }]),
  )
  assert(spring.volume > 1000)
  near(spring.dimensions[2], 22.2, 0.5)

  // Plastic housing plate with gusset rib, ribbed screw boss, and cantilever snap-fit hooks
  const plastic = inspect(
    buildPart([
      { type: 'box', size: [70, 50, 3], corner: 4 },
      { type: 'boss', radius: 5, height: 14, bore: 3.2, boreDepth: 11, ribs: 4, ribWidth: 1.6, ribLength: 4, at: [-18, 0, 1] },
      { type: 'rib', length: 22, height: 14, thickness: 3, chamfer: 2, at: [4, 0, 1] },
      { type: 'snap', length: 16, width: 6, thickness: 1.8, hook: 1.4, at: [28, -14, 1] },
      { type: 'snap', length: 16, width: 6, thickness: 1.8, hook: 1.4, at: [28, 14, 1] },
    ]),
  )
  assert(plastic.volume > 12000)

  // All 6 structural beam profiles
  for (const profile of ['I', 'C', 'L', 'T', 'SHS', 'RHS']) {
    const b = inspect(
      buildPart([{ type: 'beam', profile, width: 30, depth: 40, thickness: 3.5, length: 120, corner: profile === 'SHS' ? 2 : undefined }]),
    )
    assert(b.volume > 5000, 'Expected solid volume for beam ' + profile)
    near(b.dimensions[2], 120, 0.1)
  }
})

test('sheet metal 180° hem builds in 3D and adds hem bend row to flat pattern', () => {
  const hemmed = {
    type: 'sheet',
    thickness: 1.5,
    bendRadius: 2,
    kFactor: 0.44,
    size: [100, 60],
    flanges: [
      { tag: 'A', edge: '+X', length: 25, angle: 90, direction: 'down', hem: { length: 6, direction: 'in', gap: 0.5 } },
    ],
  }
  const part = inspect(buildPart([hemmed]))
  assert(part.volume > 10000)
  const flat = flattenSheet(hemmed)
  assert.equal(flat.bendLines.length, 2)
  assert.equal(flat.bendLines[1].tag, 'AH')
  assert.equal(flat.bendLines[1].angle, 180)
  assert(flat.bounds.width > 130)
})

test('exact mass, center of mass and principal moments of inertia match analytic formulas', () => {
  // Solid 40 × 20 × 10 mm Aluminum 6061 block centered at [5, 0, 10]
  const part = inspect(buildPart([{ type: 'box', size: [40, 20, 10], at: [5, 0, 10] }]))
  const rho = engineeringMaterials.al6061.density // 2.7 g/cm³
  const props = meshMassProperties(part, rho)
  const vol = 40 * 20 * 10
  const mKg = (vol * rho) / 1e6
  near(props.volumeMm3, vol, 0.1)
  near(props.massKg, mKg, 1e-6)
  near(props.centerOfMass[0], 5, 1e-3)
  near(props.centerOfMass[2], 10, 1e-3)
  // Analytic box inertia: Ixx = m*(b^2 + c^2)/12 in kg·m²
  const [a, b, c] = [0.04, 0.02, 0.01]
  near(props.inertiaKgM2.ixx, (mKg * (b * b + c * c)) / 12, 1e-9)
  near(props.inertiaKgM2.iyy, (mKg * (a * a + c * c)) / 12, 1e-9)
  near(props.inertiaKgM2.izz, (mKg * (a * a + b * b)) / 12, 1e-9)
})

test('3MF, GLB (with PBR & translucency), OBJ, and URDF (with inertia) export valid artifacts', async () => {
  const robotics = [
    { type: 'component', name: 'Frame rail', material: 'Silver', at: [0, 0, 0] },
    { type: 'hardware', code: 'extrusion-2020', length: 120 },
    { type: 'component', name: 'NEMA 17 motor', material: 'Graphite', at: [32, 0, 30], rotate: [0, 90, 0] },
    { type: 'hardware', code: 'motor-nema17' },
    { type: 'component', name: 'Clear guard', material: 'Clear', at: [0, 0, 0] },
    { type: 'box', size: [26, 26, 40], at: [0, 0, -25] },
    { type: 'shell', thickness: 2, open: [{ plane: 'XY', offset: -5 }, { plane: 'XY', offset: -45 }] },
  ]

  // 1. 3MF (valid ZIP + 3D/3dmodel.model + colorgroup)
  const mfBlob = (await runCAD(robotics, '3mf')).blob
  const mfBuf = Buffer.from(await mfBlob.arrayBuffer())
  assert.equal(mfBuf.readUInt32LE(0), 0x04034b50, '3MF must start with ZIP local header')
  const mfText = mfBuf.toString('latin1')
  assert.match(mfText, /3D\/3dmodel\.model/)
  assert.match(mfText, /unit="millimeter"/)
  assert.match(mfText, /<m:colorgroup/)
  assert.match(mfText, /NEMA 17 motor/)

  // 2. GLB (valid glTF 2.0 binary header + PBR + alphaMode BLEND for Clear guard)
  const glbBlob = (await runCAD(robotics, 'glb')).blob
  const glbBuf = Buffer.from(await glbBlob.arrayBuffer())
  assert.equal(glbBuf.readUInt32LE(0), 0x46546c67, 'GLB magic must be glTF')
  assert.equal(glbBuf.readUInt32LE(4), 2, 'GLB version must be 2')
  const jsonLen = glbBuf.readUInt32LE(12)
  const gltf = JSON.parse(glbBuf.subarray(20, 20 + jsonLen).toString('utf8'))
  assert.equal(gltf.asset.version, '2.0')
  assert.equal(gltf.nodes.length, 3)
  assert(gltf.materials.some((m) => m.alphaMode === 'BLEND'), 'Clear guard should export with alphaMode BLEND')

  // 3. OBJ
  const objText = await (await runCAD(robotics, 'obj')).blob.text()
  assert.match(objText, /^# Exported by GhostCAD/)
  assert.match(objText, /o Frame_rail/)
  assert.match(objText, /o NEMA_17_motor/)

  // 4. URDF (with real inertial mass & inertia tensor)
  const urdfText = await (await runCAD(robotics, 'urdf')).blob.text()
  assert.match(urdfText, /<robot name="ghostcad_assembly">/)
  assert.match(urdfText, /<mass value="0\.\d+/)
  assert.match(urdfText, /<inertia ixx="/)
  assert.match(urdfText, /<joint name="base_to_nema_17_motor_2" type="fixed">/)
})

test('built-in MCP server and headless CLI build, inspect, render PNG, and export 3MF/GLB', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'ghostcad-mcp-'))
  try {
    const mcp = createMCPHandler()
    const initRes = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    assert.equal(initRes.result.serverInfo.name, 'ghostcad-mcp')

    const listRes = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    assert(listRes.result.tools.length >= 6)

    const recipe = [
      { type: 'box', name: 'Base', size: [50, 30, 8], corner: 3 },
      { type: 'boss', name: 'Center boss', radius: 6, height: 12, bore: 3.2, ribs: 4, at: [0, 0, 3.5] },
    ]
    const buildRes = await mcp({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'cad_build', arguments: { title: 'Boss Plate', recipe, material: 'petg' } },
    })
    const built = JSON.parse(buildRes.result.content[0].text)
    assert(built.volumeMm3 > 10000)
    assert(built.mass.massG > 10)

    const inspectRes = await mcp({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'cad_inspect', arguments: { material: 'steel304', faceNear: [20, 0, -4] } },
    })
    const inspected = JSON.parse(inspectRes.result.content[0].text)
    assert(inspected.faceNear.area > 1200)
    assert(inspected.mass.massG > built.mass.massG * 5)

    const renderPath = join(tmp, 'preview.png')
    const renderRes = await mcp({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'cad_render', arguments: { view: 'Isometric', width: 240, height: 180, outputPath: renderPath } },
    })
    assert.equal(renderRes.result.content[0].type, 'image')
    assert.equal(renderRes.result.content[0].mimeType, 'image/png')
    const pngBytes = await readFile(renderPath)
    assert.equal(pngBytes[0], 137)
    assert.equal(pngBytes.subarray(1, 4).toString('ascii'), 'PNG')

    const glbPath = join(tmp, 'boss.glb')
    const expRes = await mcp({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'cad_export', arguments: { format: 'glb', outputPath: glbPath } },
    })
    assert(JSON.parse(expRes.result.content[0].text).bytes > 200)

    // Test headless CLI directly
    const recipePath = join(tmp, 'boss.recipe.json')
    await writeFile(recipePath, JSON.stringify(recipe))
    const cliInspect = await execFileAsync(process.execPath, ['cli/ghostcad.mjs', 'inspect', recipePath, '--material', 'al6061'])
    assert(JSON.parse(cliInspect.stdout).mass.massG > 20)
    const mfPath = join(tmp, 'boss.3mf')
    const cliExp = await execFileAsync(process.execPath, ['cli/ghostcad.mjs', 'export', recipePath, '-o', mfPath])
    assert.equal(JSON.parse(cliExp.stdout).format, '3mf')
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})
