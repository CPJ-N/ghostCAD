#!/usr/bin/env node
// Headless GhostCAD CLI: validate, inspect, render, export, and MCP server.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { initKernel } from '../cad/kernel-node.mjs'
import { runCAD } from '../cad/assembly.mjs'
import { validateRecipe } from '../cad/recipe.mjs'
import { lookupDensity, meshMassProperties } from '../cad/materials.mjs'
import { defaultCamera, renderPixels, views } from '../src/render.mjs'
import { drawing, dxf, flatPatternDXF, flatPatternSVG } from '../src/drawing.mjs'
import { bill, schedule } from '../src/engineering.mjs'
import { encodePNG } from './png.mjs'
import { startStdioMCP } from './mcp.mjs'

function parseArgs(argv) {
  const pos = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const k = a.slice(2)
      const next = argv[i + 1]
      if (!next || next.startsWith('-')) flags[k] = true
      else {
        flags[k] = next
        i++
      }
    } else if (a === '-o' && argv[i + 1]) {
      flags.out = argv[++i]
    } else {
      pos.push(a)
    }
  }
  return { cmd: pos[0], file: pos[1], flags }
}

async function readRecipe(file) {
  const raw = JSON.parse(await readFile(resolve(file), 'utf8'))
  return Array.isArray(raw) ? raw : raw.recipe
}

const help = `GhostCAD CLI
Usage:
  ghostcad mcp                                              Start stdio MCP server
  ghostcad validate <recipe.json>                           Validate recipe schema
  ghostcad inspect <recipe.json> [--material al6061]        Build & print dimensions, volume, mass, bores, fit
  ghostcad render <recipe.json> -o preview.png [options]    Render PNG (--view Isometric --mode Shaded --color Blue --width 640 --height 480)
  ghostcad export <recipe.json> -o out.<ext> [options]      Export step|stl|3mf|glb|obj|urdf|svg|dxf (--section Y --flat)
`

const { cmd, file, flags } = parseArgs(process.argv.slice(2))
if (!cmd || cmd === 'help' || flags.help) {
  process.stdout.write(help)
  process.exit(0)
}
if (cmd === 'mcp') {
  startStdioMCP()
} else {
  if (!file) {
    console.error('Missing recipe JSON path.')
    process.exit(1)
  }
  const recipe = await readRecipe(file)
  validateRecipe(recipe)
  if (cmd === 'validate') {
    console.log(JSON.stringify({ valid: true, operations: recipe.length }))
    process.exit(0)
  }
  await initKernel()
  if (cmd === 'inspect') {
    const { part } = await runCAD(recipe, 'inspect')
    const density = lookupDensity(flags.material || 'al6061')
    const mass = meshMassProperties(part, density)
    console.log(
      JSON.stringify(
        {
          dimensionsMm: part.dimensions.map((n) => Number(n.toFixed(3))),
          centerMm: part.center.map((n) => Number(n.toFixed(3))),
          volumeMm3: Number(part.volume.toFixed(3)),
          areaMm2: Number(part.area.toFixed(3)),
          mass,
          bores: part.bores,
          components: part.components,
          pairs: part.pairs,
        },
        null,
        2,
      ),
    )
  } else if (cmd === 'render') {
    if (!flags.out) throw new Error('Specify output PNG with -o <path>.')
    const { part } = await runCAD(recipe, 'inspect')
    const w = Number(flags.width || 640)
    const h = Number(flags.height || 480)
    const [yaw, pitch] = views[flags.view] ?? views['3D view']
    const { pixels } = renderPixels(part, { ...defaultCamera, yaw, pitch }, w, h, {
      mode: flags.mode || 'Shaded',
      color: flags.color || 'Blue',
    })
    const dest = resolve(flags.out)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, encodePNG(pixels, w, h))
    console.log(JSON.stringify({ rendered: dest, width: w, height: h }))
  } else if (cmd === 'export') {
    if (!flags.out) throw new Error('Specify output path with -o <path>.')
    const dest = resolve(flags.out)
    const fmt = (flags.format || extname(dest).slice(1)).toLowerCase()
    await mkdir(dirname(dest), { recursive: true })
    let bytes
    if (flags.flat) {
      const eng = (await runCAD(recipe, 'engineering')).report
      if (!eng.flatPatterns?.length) throw new Error('No sheet metal operation in recipe.')
      const flat = eng.flatPatterns[0]
      bytes = Buffer.from(fmt === 'dxf' ? flatPatternDXF(flat) : flatPatternSVG(flat, flags.title || 'Sheet Metal', 1), 'utf8')
    } else if (fmt === 'svg' || fmt === 'dxf') {
      const eng = (await runCAD(recipe, 'engineering')).report
      const section = flags.section ? { axis: flags.section } : null
      const proj = (await runCAD(recipe, { view: 'all', section })).report
      const rows = eng.parts.length > 1 ? bill(recipe, eng.parts) : null
      const balloons = rows
        ? rows.map((r, i) => ({ item: i + 1, center: eng.parts[Number(r.refs[0].slice(1)) - 1].center }))
        : null
      const text =
        fmt === 'dxf'
          ? dxf(proj.views[0])
          : drawing(
              proj,
              schedule(eng.parts, 'all'),
              flags.title || 'GhostCAD Part',
              eng.parts.length > 1 ? 'Full assembly' : eng.parts[0].name,
              1,
              rows ? { bom: rows, balloons } : {},
            )
      bytes = Buffer.from(text, 'utf8')
    } else {
      const { blob } = await runCAD(recipe, fmt)
      bytes = Buffer.from(await blob.arrayBuffer())
    }
    await writeFile(dest, bytes)
    console.log(JSON.stringify({ exported: dest, format: fmt, bytes: bytes.byteLength }))
  } else {
    console.error('Unknown command: ' + cmd)
    process.exit(1)
  }
}
