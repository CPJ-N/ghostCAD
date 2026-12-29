import { compoundShapes, exportSTEP, importSTEP, measureDistanceBetween, measureVolume } from 'replicad'
import { buildPart, inspect, envelope, solidsOf, measureBores, exportPart, buildPieces } from './engine.mjs'
import { components } from './library.mjs'
import { MAX_COMPONENTS, validateRecipe } from './recipe.mjs'
import { projections, partData } from './engineering.mjs'
import { flattenSheet } from './sheetmetal.mjs'
import { export3MF, exportGLB, exportOBJ, exportURDF } from './formats.mjs'
import { explode } from './explode.mjs'

const axes = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const materialHex = {
  Blue: '#3472ca',
  Silver: '#a2a2a2',
  Graphite: '#545454',
  Copper: '#bd6538',
  Sage: '#41887b',
  Steel: '#8d99a6',
  Brass: '#c4a448',
  Gold: '#d4af37',
  Red: '#c0392b',
  Clear: '#d8ecfa',
  Smoke: '#5a636e',
}
const stepColor = (material) =>
  typeof material === 'string'
    ? materialHex[material] || '#b2b6bd'
    : material?.color || '#b2b6bd'

export async function readSolids(source) {
  if (!source || source.size > 20000000) throw new Error('STEP file missing or over 20 MB.')
  let shapes
  try {
    shapes = solidsOf(await importSTEP(source))
  } catch {
    throw new Error('STEP file could not be read.')
  }
  if (!shapes.length || shapes.length > MAX_COMPONENTS)
    throw new Error('STEP files must contain 1–' + MAX_COMPONENTS + ' closed solids.')
  return shapes
}

export function importRecipe(shapes) {
  return shapes.flatMap((_, index) => [
    ...(shapes.length > 1 ? [{ type: 'component', name: 'Part ' + (index + 1) }] : []),
    { type: 'step', index, name: 'Imported solid ' + (index + 1) },
  ])
}

export function assemble(recipe, imports = []) {
  validateRecipe(recipe)
  const prototypes = new Map()
  const result = []
  try {
    for (const { header, name, group, material, of, repeat, ops, start } of components(recipe)) {
      const offset = of && ops.length ? start - 1 : start
      try {
        let local
        if (of) {
          const proto = prototypes.get(of)
          if (!proto) throw new Error('Unknown component prototype "' + of + '".')
          local = ops.length
            ? buildPart([{ type: 'step', index: 0 }, ...ops], undefined, [proto.shape.clone()])
            : proto.shape.clone()
        } else {
          local = buildPart(ops, undefined, imports)
        }
        const resolvedMaterial = material ?? (of ? prototypes.get(of)?.material : undefined)
        const sourceKey =
          of && !ops.length
            ? prototypes.get(of)?.sourceKey ?? of
            : JSON.stringify(ops.map(({ name: _n, label: _l, links: _k, ...geometry }) => geometry))
        if (header?.name && !prototypes.has(header.name))
          prototypes.set(header.name, { shape: local.clone(), material: resolvedMaterial, sourceKey })

        let placed = local
        header?.rotate?.forEach((angle, i) => {
          if (angle) placed = placed.rotate(angle, [0, 0, 0], axes[i])
        })
        if (header?.at) placed = placed.translate(header.at)

        const count = repeat?.count ?? 1
        for (let k = 0; k < count; k++) {
          let shape = k ? placed.clone() : placed
          if (k) {
            shape = repeat.step
              ? shape.translate(repeat.step.map((v) => v * k))
              : shape.rotate(
                  k * (repeat.angle ?? 360 / count),
                  repeat.center ?? [0, 0, 0],
                  axes['XYZ'.indexOf(repeat.axis)],
                )
          }
          result.push({
            name: count > 1 && k > 0 ? name + ' #' + (k + 1) : name,
            group,
            material: resolvedMaterial,
            sourceKey,
            shape,
          })
        }
      } catch (e) {
        throw new Error(e.message.replace(/^Operation (\d+)/, (_, n) => 'Operation ' + (offset + Number(n))))
      }
    }
    return result
  } finally {
    for (const proto of prototypes.values()) proto.shape.delete()
  }
}

function boxGap(a, b) {
  let d2 = 0
  for (let k = 0; k < 3; k++) {
    const gap = Math.abs(a.center[k] - b.center[k]) - (a.dimensions[k] + b.dimensions[k]) / 2
    if (gap > 0) d2 += gap * gap
  }
  return Math.sqrt(d2)
}

// A distance of zero may mean contact or penetration. Only the latter
// has positive common volume. Never treat a failed boolean as a pass.
export function fitPairs(parts) {
  const pairs = []
  const boxes = parts.length > 16 ? parts.map((p) => envelope(p.shape)) : null
  for (const [i, a] of parts.entries())
    for (let j = i + 1; j < parts.length; j++) {
      const b = parts[j]
      if (boxes) {
        const lower = boxGap(boxes[i], boxes[j])
        if (lower > 10) {
          pairs.push({ i, j, gap: lower, overlap: 0 })
          continue
        }
      }
      try {
        const gap = measureDistanceBetween(a.shape, b.shape)
        if (!Number.isFinite(gap) || gap < 0) throw new Error()
        const volume = gap < 1e-6 ? measureVolume(a.shape.intersect(b.shape)) : 0
        if (!Number.isFinite(volume) || volume < -1e-7) throw new Error()
        pairs.push({ i, j, gap: gap < 1e-6 ? 0 : gap, overlap: volume > 1e-7 ? volume : 0 })
      } catch {
        pairs.push({ i, j, unknown: true })
      }
    }
  return pairs
}

export async function runCAD(recipe, format, source) {
  const importing = format === 'import'
  const imports = importing || recipe?.some((op) => op.type === 'step') ? await readSolids(source) : []
  if (importing) recipe = importRecipe(imports)
  if (format === 'pieces' && !recipe.some((op) => op.type === 'component'))
    return { pieces: buildPieces(recipe) }
  const parts = assemble(recipe, imports)
  const flatPatterns = recipe
    .filter((op) => op.type === 'sheet' && !op.off)
    .map((op) => ({ name: op.name || 'Sheet metal', ...flattenSheet(op) }))
  if (format === 'flatpattern') return { report: { flatPatterns } }
  if (format === 'engineering')
    return {
      report: {
        parts: parts.map(partData),
        pairs: fitPairs(parts),
        ...(flatPatterns.length ? { flatPatterns } : {}),
      },
    }
  if (format?.view !== undefined) {
    const shape =
      format.view === 'all' ? compoundShapes(parts.map((p) => p.shape.clone())) : parts[format.view].shape
    return { report: projections(shape, format.section) }
  }
  if (format === 'pieces') return { pieces: explode(parts.map(({ shape }) => inspect(shape))) }
  if (format === 'step' && parts.length > 1)
    return { blob: exportSTEP(parts.map((p) => ({ name: p.name, shape: p.shape, color: stepColor(p.material) }))) }
  if (format === '3mf' || format === 'glb' || format === 'obj' || format === 'urdf') {
    const meshes = parts.map(({ name, group, material, shape }) => {
      const m = inspect(shape)
      return { name, group, material, vertices: m.vertices, normals: m.normals, triangles: m.triangles }
    })
    const blob =
      format === '3mf'
        ? export3MF(meshes)
        : format === 'glb'
          ? exportGLB(meshes)
          : format === 'obj'
            ? exportOBJ(meshes)
            : exportURDF(meshes)
    return { blob }
  }
  if (Number.isInteger(format) && parts[format]) return { blob: exportPart(parts[format].shape, 'step') }
  const solid = parts.length === 1 ? parts[0].shape : compoundShapes(parts.map((p) => p.shape.clone()))
  if (format && !importing && format !== 'inspect') return { blob: exportPart(solid, format) }
  const part = inspect(solid)
  if (parts.some((p) => p.material)) {
    part.meshes = parts.map(({ name, group, material, shape }) => {
      const m = inspect(shape)
      return {
        name,
        ...(group ? { group } : {}),
        ...(material ? { material } : {}),
        vertices: m.vertices,
        normals: m.normals,
        triangles: m.triangles,
      }
    })
  }
  if (importing || format === 'inspect') {
    // Whether a bore passes through its part is independent of any other
    // component sticking out of it, e.g. a shaft through a thin plate.
    part.envelopes = parts.map(({ shape }) => envelope(shape))
    part.bores = parts.flatMap(({ shape }, index) =>
      measureBores(shape, part.envelopes[index]).map((bore) => ({ ...bore, component: index + 1 })),
    )
  }
  if (parts.length > 1) {
    part.components = parts.map((p) => p.name)
    if (parts.some((p) => p.group)) part.groups = parts.map((p) => p.group || '')
    part.pairs = fitPairs(parts)
  }
  if (importing) part.recipe = recipe
  return { part }
}
