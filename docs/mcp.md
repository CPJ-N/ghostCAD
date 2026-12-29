# GhostCAD MCP Server & Headless CLI

GhostCAD includes a zero-dependency **Model Context Protocol (MCP)** server over stdio and a headless CLI so external coding agents (Claude Code, Codex, Cursor, Antigravity, OpenCode, Zed) and scripts can build, inspect, visually render, and export 3D CAD models directly.

## Connect an MCP client

### Claude Code
```sh
claude mcp add ghostcad -- node /path/to/ghostCAD/cli/mcp.mjs
```

### Generic MCP JSON (`claude_desktop_config.json`, Cursor, Zed, etc.)
```json
{
  "mcpServers": {
    "ghostcad": {
      "command": "node",
      "args": ["/path/to/ghostCAD/cli/mcp.mjs"]
    }
  }
}
```

## Available MCP tools

| Tool | Purpose |
| --- | --- |
| `cad_contract` | Returns the full JSON recipe specification, hardware catalog codes, and material density presets. |
| `cad_build` | Validates and builds a JSON recipe in OpenCascade, returning dimensions, volume, surface area, mass/CoM/inertia, bores, and assembly fit/interference checks. |
| `cad_inspect` | Computes mass/CoM/inertia for any material density and optional analytic face area nearest to a 3D point `[x, y, z]`. |
| `cad_render` | Renders a PNG viewport image (`Isometric`, `Top`, `Front`, `Right`, `Shaded`, `Edges`, `Drawing`, `X-ray`, optional section cut) and returns it directly as an MCP image block. |
| `cad_drawing` | Generates an A3 engineering drawing SVG (with optional `SECTION A-A` and assembly BOM balloons) or a sheet-metal K-factor flat pattern SVG / DXF + Bend Table. |
| `cad_export` | Exports the active design to `step`, `stl`, `3mf` (colored slicer mesh), `glb` (glTF 2.0 with PBR materials), `obj`, `urdf` (robotics with inertia), `dxf`, or `svg`. |

## Headless CLI

```sh
node cli/ghostcad.mjs validate part.recipe.json
node cli/ghostcad.mjs inspect part.recipe.json --material al6061
node cli/ghostcad.mjs render part.recipe.json -o preview.png --view Isometric --color Silver
node cli/ghostcad.mjs export part.recipe.json -o part.3mf
node cli/ghostcad.mjs export part.recipe.json -o scene.glb
node cli/ghostcad.mjs export part.recipe.json -o robot.urdf
node cli/ghostcad.mjs export part.recipe.json -o drawing.svg --section Y
node cli/ghostcad.mjs export sheet.recipe.json -o flat.dxf --flat
```
