import { compoundShapes, exportSTEP, importSTEP, measureDistanceBetween, measureVolume } from 'replicad'
import { buildPart, inspect, envelope, solidsOf, measureBores, exportPart, buildPieces } from './engine.mjs'
import { components } from './library.mjs'
import { validateRecipe } from './recipe.mjs'
import { projections, partData } from './engineering.mjs'
import { explode } from './explode.mjs'

export async function readSolids(source) {
  if (!source || source.size > 20000000) throw new Error('STEP file missing or over 20 MB.')
  let shapes
  try {
    shapes = solidsOf(await importSTEP(source))
  } catch {
    throw new Error('STEP file could not be read.')
  }
  if (!shapes.length || shapes.length > 12) throw new Error('STEP files must contain 1–12 closed solids.')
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
  return components(recipe).map(({ header, name, ops, start }) => {
    try {
      let shape = buildPart(ops, undefined, imports)
      header?.rotate?.forEach((angle, i) => {
        if (angle)
          shape = shape.rotate(
            angle,
            [0, 0, 0],
            [0, 1, 2].map((k) => +(k === i)),
          )
      })
      if (header?.at) shape = shape.translate(header.at)
      return { name, shape }
    } catch (e) {
      throw new Error(e.message.replace(/^Operation (\d+)/, (_, n) => 'Operation ' + (start + Number(n))))
    }
  })
}

// A distance of zero may mean contact or penetration. Only the latter
// has positive common volume. Never treat a failed boolean as a pass.
export function fitPairs(parts) {
  const pairs = []
  for (const [i, a] of parts.entries())
    for (let j = i + 1; j < parts.length; j++) {
      const b = parts[j]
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
  if (format === 'engineering') return { report: { parts: parts.map(partData), pairs: fitPairs(parts) } }
  if (format?.view !== undefined) {
    const shape =
      format.view === 'all' ? compoundShapes(parts.map((p) => p.shape.clone())) : parts[format.view].shape
    return { report: projections(shape) }
  }
  if (format === 'pieces') return { pieces: explode(parts.map(({ shape }) => inspect(shape))) }
  if (format === 'step' && parts.length > 1)
    return { blob: exportSTEP(parts.map((p) => ({ ...p, color: '#b2b6bd' }))) }
  if (Number.isInteger(format) && parts[format]) return { blob: exportPart(parts[format].shape, 'step') }
  const solid = parts.length === 1 ? parts[0].shape : compoundShapes(parts.map((p) => p.shape.clone()))
  if (format && !importing && format !== 'inspect') return { blob: exportPart(solid, format) }
  const part = inspect(solid)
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
    part.pairs = fitPairs(parts)
  }
  if (importing) part.recipe = recipe
  return { part }
}
