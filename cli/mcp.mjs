#!/usr/bin/env node
// Zero-dependency GhostCAD MCP server (JSON-RPC 2.0 over stdio).
// Lets external coding agents (Claude Code, Codex, Cursor, Antigravity, OpenCode, etc.)
// build, inspect, render, verify, and export parametric 3D CAD models directly.
import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { initKernel } from '../cad/kernel-node.mjs'
import { assemble, runCAD } from '../cad/assembly.mjs'
import { faceAreaNear } from '../cad/engineering.mjs'
import { instructions, validateRecipe } from '../cad/recipe.mjs'
import { hardware } from '../cad/library.mjs'
import { engineeringMaterials, lookupDensity, meshMassProperties } from '../cad/materials.mjs'
import { defaultCamera, renderPixels, views } from '../src/render.mjs'
import { drawing, dxf, flatPatternDXF, flatPatternSVG } from '../src/drawing.mjs'
import { bill, schedule } from '../src/engineering.mjs'
import { encodePNG } from './png.mjs'

let kernelReady = null
const ensureKernel = () => (kernelReady ??= initKernel())

const TOOLS = [
  {
    name: 'cad_contract',
    description:
      'Return GhostCAD’s declarative JSON recipe specification, available hardware catalog codes, and engineering material density presets.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'cad_build',
    description:
      'Validate and build a GhostCAD JSON recipe in OpenCascade. Stores it as the active design and returns dimensions, volume, surface area, mass properties, bores, components, and assembly clearances/overlaps.',
    inputSchema: {
      type: 'object',
      required: ['recipe'],
      properties: {
        title: { type: 'string', description: 'Optional part or assembly title.' },
        recipe: { type: 'array', description: 'Ordered array of GhostCAD JSON operations.' },
        material: {
          type: 'string',
          description: 'Engineering material preset (e.g. al6061, steel304, brass, pla, petg, abs, pc) for mass calculation.',
        },
      },
    },
  },
  {
    name: 'cad_inspect',
    description:
      'Inspect the active design: full mass/CoM/inertia tensor, optional face area nearest to a 3D point [x,y,z], bores, and component fit pairs.',
    inputSchema: {
      type: 'object',
      properties: {
        material: { type: 'string', description: 'Material preset or density in g/cm³.' },
        faceNear: {
          type: 'array',
          items: { type: 'number' },
          minItems: 3,
          maxItems: 3,
          description: 'Optional 3D point [x,y,z] in mm to measure the analytic area (mm²) of the nearest face.',
        },
        component: { type: 'integer', minimum: 1, description: '1-based component index for faceNear (defaults to 1).' },
      },
    },
  },
  {
    name: 'cad_render',
    description:
      'Render a PNG preview of the active design from a standard view (3D view, Isometric, Top, Front, Right, Left, Back, Bottom) or custom yaw/pitch, with optional section cut.',
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', default: '3D view' },
        mode: { type: 'string', enum: ['Shaded', 'Edges', 'Drawing', 'X-ray'], default: 'Shaded' },
        color: { type: 'string', default: 'Blue' },
        width: { type: 'integer', minimum: 120, maximum: 1600, default: 640 },
        height: { type: 'integer', minimum: 120, maximum: 1600, default: 480 },
        section: {
          type: 'object',
          properties: {
            axis: { type: 'string', enum: ['X', 'Y', 'Z'] },
            position: { type: 'number', minimum: 0, maximum: 1 },
            flip: { type: 'boolean' },
          },
        },
        outputPath: { type: 'string', description: 'Optional absolute path to also save the PNG on disk.' },
      },
    },
  },
  {
    name: 'cad_drawing',
    description:
      'Generate an A3 engineering drawing SVG (with optional SECTION A-A axis and assembly BOM balloons) or a sheet-metal K-factor flat pattern SVG + Bend Table + DXF.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['drawing', 'flatpattern'], default: 'drawing' },
        sectionAxis: { type: 'string', enum: ['X', 'Y', 'Z'], description: 'Optional SECTION A-A cutting axis.' },
        sectionAt: { type: 'number', description: 'Optional section plane coordinate in mm (defaults to center).' },
        outputPath: { type: 'string', description: 'Optional path to save the SVG (or DXF if ending in .dxf).' },
      },
    },
  },
  {
    name: 'cad_export',
    description:
      'Export the active design to a file on disk: step, stl, 3mf (multi-color slicer), glb (glTF 2.0 with PBR materials), obj, urdf (robotics with inertia), dxf, or svg.',
    inputSchema: {
      type: 'object',
      required: ['format', 'outputPath'],
      properties: {
        format: { type: 'string', enum: ['step', 'stl', '3mf', 'glb', 'obj', 'urdf', 'dxf', 'svg'] },
        outputPath: { type: 'string', description: 'Output file path.' },
        sectionAxis: { type: 'string', enum: ['X', 'Y', 'Z'] },
      },
    },
  },
]

export function createMCPHandler() {
  const session = { title: 'GhostCAD Design', recipe: null, part: null, material: 'al6061' }

  const requireDesign = () => {
    if (!session.recipe || !session.part) throw new Error('No active design. Call cad_build first.')
  }

  async function callTool(name, args = {}) {
    if (name === 'cad_contract') {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                instructions,
                hardwareCodes: Object.keys(hardware),
                engineeringMaterials,
              },
              null,
              2,
            ),
          },
        ],
      }
    }

    await ensureKernel()

    if (name === 'cad_build') {
      validateRecipe(args.recipe)
      const { part } = await runCAD(args.recipe, 'inspect')
      session.recipe = structuredClone(args.recipe)
      session.part = part
      if (args.title) session.title = args.title
      if (args.material) session.material = args.material
      const density = lookupDensity(args.material ?? session.material)
      const mass = meshMassProperties(part, density)
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                title: session.title,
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
          },
        ],
      }
    }

    if (name === 'cad_inspect') {
      requireDesign()
      const density = lookupDensity(args.material ?? session.material)
      const mass = meshMassProperties(session.part, density)
      const result = {
        title: session.title,
        dimensionsMm: session.part.dimensions.map((n) => Number(n.toFixed(3))),
        volumeMm3: Number(session.part.volume.toFixed(3)),
        areaMm2: Number(session.part.area.toFixed(3)),
        mass,
        bores: session.part.bores,
        components: session.part.components,
        pairs: session.part.pairs,
      }
      if (Array.isArray(args.faceNear) && args.faceNear.length === 3) {
        const parts = assemble(session.recipe)
        const idx = Math.max(0, Math.min(parts.length - 1, (args.component ?? 1) - 1))
        result.faceNear = faceAreaNear(parts[idx].shape, args.faceNear)
      }
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }

    if (name === 'cad_render') {
      requireDesign()
      const w = Math.max(120, Math.min(1600, args.width ?? 640))
      const h = Math.max(120, Math.min(1600, args.height ?? 480))
      const [yaw, pitch] = views[args.view] ?? views['3D view']
      const cam = { ...defaultCamera, yaw, pitch }
      const { pixels } = renderPixels(session.part, cam, w, h, {
        mode: args.mode ?? 'Shaded',
        color: args.color ?? 'Blue',
        section: args.section ?? null,
      })
      const png = encodePNG(pixels, w, h)
      if (args.outputPath) {
        const dest = resolve(args.outputPath)
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, png)
      }
      return {
        content: [
          { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
          {
            type: 'text',
            text: `Rendered ${session.title} (${args.view ?? '3D view'}, ${w}×${h} px${args.outputPath ? ', saved to ' + resolve(args.outputPath) : ''}).`,
          },
        ],
      }
    }

    if (name === 'cad_drawing') {
      requireDesign()
      const eng = (await runCAD(session.recipe, 'engineering')).report
      let output, summary
      if (args.kind === 'flatpattern') {
        if (!eng.flatPatterns?.length) throw new Error('Active recipe has no sheet metal operation.')
        const flat = eng.flatPatterns[0]
        const wantDxf = args.outputPath?.toLowerCase().endsWith('.dxf')
        output = wantDxf ? flatPatternDXF(flat) : flatPatternSVG(flat, session.title, 1)
        summary = { flatBoundsMm: flat.bounds, bendCount: flat.bendLines.length, bendTable: flat.bendLines }
      } else {
        const section = args.sectionAxis ? { axis: args.sectionAxis, at: args.sectionAt } : null
        const proj = (await runCAD(session.recipe, { view: 'all', section })).report
        const rows = eng.parts.length > 1 ? bill(session.recipe, eng.parts) : null
        const balloons = rows
          ? rows.map((r, i) => ({ item: i + 1, center: eng.parts[Number(r.refs[0].slice(1)) - 1].center }))
          : null
        output = drawing(proj, schedule(eng.parts, 'all'), session.title, eng.parts.length > 1 ? 'Full assembly' : eng.parts[0].name, 1, rows ? { bom: rows, balloons } : {})
        summary = { dimensionsMm: proj.dimensions, section: proj.section ? proj.section.label : null, bomItems: rows?.length ?? 0 }
      }
      if (args.outputPath) {
        const dest = resolve(args.outputPath)
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, output, 'utf8')
        summary.savedTo = dest
      } else {
        summary.svgLength = output.length
      }
      return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] }
    }

    if (name === 'cad_export') {
      requireDesign()
      const dest = resolve(args.outputPath)
      await mkdir(dirname(dest), { recursive: true })
      const fmt = args.format
      let bytes
      if (fmt === 'svg' || fmt === 'dxf') {
        const eng = (await runCAD(session.recipe, 'engineering')).report
        const section = args.sectionAxis ? { axis: args.sectionAxis } : null
        const proj = (await runCAD(session.recipe, { view: 'all', section })).report
        const text =
          fmt === 'dxf'
            ? dxf(proj.views[0])
            : drawing(proj, schedule(eng.parts, 'all'), session.title, eng.parts[0].name, 1)
        bytes = Buffer.from(text, 'utf8')
      } else {
        const { blob } = await runCAD(session.recipe, fmt)
        bytes = Buffer.from(await blob.arrayBuffer())
      }
      await writeFile(dest, bytes)
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ format: fmt, outputPath: dest, bytes: bytes.byteLength }, null, 2),
          },
        ],
      }
    }

    throw new Error('Unknown tool: ' + name)
  }

  return async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return null
    const { id, method, params } = msg
    if (method === 'notifications/initialized' || id === undefined) return null
    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'ghostcad-mcp', version: '0.1.0' },
          },
        }
      }
      if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
      if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } }
      if (method === 'tools/call') {
        const result = await callTool(params?.name, params?.arguments)
        return { jsonrpc: '2.0', id, result }
      }
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } }
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: error?.message || String(error) }] },
      }
    }
  }
}

export function startStdioMCP() {
  const handle = createMCPHandler()
  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', async (chunk) => {
    buffer += chunk
    let idx
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      let req
      try {
        req = JSON.parse(line)
      } catch {
        continue
      }
      const res = await handle(req)
      if (res) process.stdout.write(JSON.stringify(res) + '\n')
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  startStdioMCP()
}
