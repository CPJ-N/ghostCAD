# CAD contract

The agent returns one JSON object. To ask for information, return just a `question` string. To build a part, return a `title`, a short `summary` and the entire `recipe`. A recipe contains ordered, numeric operations. For example, this flange has a center bore and six equally spaced mounting holes.

```json
{
  "title": "Flange",
  "summary": "100 mm outside diameter, 32 mm bore, six 8 mm holes on a 76 mm bolt circle.",
  "recipe": [
    { "type": "cylinder", "radius": 50, "height": 10, "bevel": 1 },
    { "type": "cylinder", "radius": 16, "height": 12, "cut": true },
    {
      "type": "cylinder",
      "radius": 4,
      "height": 12,
      "at": [38, 0, 0],
      "repeat": { "count": 6, "axis": "Z" },
      "cut": true
    }
  ]
}
```

Millimeters, degrees, Z up. The first feature creates the body. Subsequent features add material by union or remove it with `"cut": true`. Make joins overlap and extend a through-cut past both surfaces. Each component must be one connected solid. Cutting nothing is an error.

| Feature             | Parameters                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `box`               | `size: [x,y,z]` centered on the origin. Optional XY corner radius `corner`                                                                                                                                                |
| `slot`              | Obround `size: [x,y,z]` centered on the origin. The longer XY dimension sets the slot axis                                                                                                                                |
| `cylinder`          | `radius`, `height`, centered, axis along Z                                                                                                                                                                                |
| `sphere`            | `radius`, centered                                                                                                                                                                                                        |
| `profile`           | `points` in XY, `height` centered about Z zero. Supports lines `[x,y]`, arcs `[x,y,viaX,viaY]`, cubic Beziers `[x,y,c1x,c1y,c2x,c2y]`, `smooth: true` closed splines, inner `holes`, `twist` and `taper`                  |
| `polygon`           | Regular polygon with `sides` (3–64) and `width` across the flats, extruded by `height`. A corner points along +X                                                                                                          |
| `revolve`           | `points` in the radius/Z plane (lines, arcs, Beziers or `smooth: true`). Revolves around Z by optional `angle` in `(0, 360]`                                                                                              |
| `loft`              | 2–24 `sections` with `radius`, `size` (+optional `corner`) or arbitrary 2D `points` (+`smooth`). Use increasing `z` (+`center`) or 3D oriented planes (`at`, `rotate`). Set `ruled: true` for straight spans                |
| `sweep`             | Variable- or constant-section 3D sweep along a `path` (2–80 points; `smooth: true` BSpline or polyline with `bend`). `sections` (1–16) support `t`, `radius`/`size`/`points`, `offset`, `rotate`, and optional `wall`       |
| `helix`             | Helical compression/extension spring or coil along Z (`radius`, `pitch`, `turns` 0.25–24, `wireRadius`, optional `leftHand`)                                                                                                |
| `rib`               | Structural triangular or chamfered gusset rib (`length`, `height`, `thickness`, optional `chamfer`)                                                                                                                         |
| `boss`              | Plastic/machined screw mounting boss along +Z (`radius`, `height`, optional `bore`/`boreDepth` and 1–8 radial gusset `ribs`)                                                                                                |
| `snap`              | Cantilever snap-fit hook along +Z (`length`, `width`, `thickness`, `hook`, optional `hookLength`, `taper`)                                                                                                                  |
| `beam`              | Structural weldment/frame member along Z (`profile`: `I`, `C`, `L`, `T`, `SHS`, `RHS`; `width`, `depth`, `thickness`, `length`, optional `corner`)                                                                          |
| `sheet`             | Sheet metal blank (`size`, `thickness`, `bendRadius`, `kFactor`) with bent `flanges` (+X/-X/+Y/-Y, up/down, 1–175°, flange cutouts, 180° `hem`), formed `louvers`, base `cutouts` and K-factor flat patterns                |
| `thread`            | ISO metric 60° right-hand thread along Z with outside `radius`, `pitch` and `height`. A solid rod, or a threaded hole with `"cut": true`. Optional `bevel` chamfers the ends                                              |
| `tube`              | Round bar of `radius` along a 3D `path` of 2–40 points. Optional `bend` is the centerline radius at corners. Optional `wall` makes it hollow                                                                              |
| `shell`             | Hollows the existing solid to walls of `thickness`, open at `plane`+`offset`, `near: [x,y,z]`, or a multi-face `open` list                                                                                                |
| `mirror`            | Mirrors the existing solid across `plane` (`XY`, `XZ` or `YZ`) at `offset` (default `0`). `keep: true` (default) fuses the symmetric copy; `keep: false` replaces                                                         |
| `draft`             | Applies a mold/casting draft `angle` (`±(0,45)°`) to side faces relative to neutral `plane` at `offset`, with optional `box` filter                                                                                       |
| `fillet`, `chamfer` | Finish edges of the existing solid with `radius`. Filter by `direction`, `plane`+`offset`, `box`, `near` (+`within`), or `curve` (`line`/`circle`/`ellipse`/`spline`)                                                     |

A profile starts at an XY pair. A subsequent point `[x,y]` ends a line. A point `[endX,endY,viaX,viaY]` ends a circular arc passing through the via point. Omit the closing duplicate point.

Give every feature a short `name`, such as `"Left rib"`. People see it in the list of steps, which they can edit by hand. A feature with `"off": true` is checked but left out of the part.

A thread includes its own core, or its whole hole when it cuts. A cylinder on the same axis has to stay inside the root or outside the crest. The crest is modeled 0.015 mm under size, or over size for a hole, so that a shank of the same diameter joins cleanly. A threaded component can be separated from an assembly but its own features cannot be exploded. Give the inside thread about 0.2 mm more radius when parts have to screw together.

Hollow a part before adding bosses, ribs, holes and small rounded edges.

A primitive may have a `round` or `bevel` before joining. Apply `rotate: [rx,ry,rz]` about the origin in X, Y, Z order, followed by `at: [x,y,z]`. A pattern repeats the placed feature, including its orientation. A linear pattern has `repeat: {count, step: [dx,dy,dz]}`. A polar pattern has `repeat: {count, axis, center, angle}`, where center defaults to the origin and angle defaults to 360/count. Count includes the original.

Limits include 500 operations after expanding patterns, 64 instances per pattern, 2,400 profile vertices in total, 240 per outline, 40 turns of thread in a part, coordinate magnitudes up to 10,000, and lengths of at least 0.01. The worker has a 45-second time limit per build. Invalid or disconnected geometry is rejected before publishing a new revision.

The executable definitions are in [recipe.mjs](../cad/recipe.mjs), [engine.mjs](../cad/engine.mjs) and [sheetmetal.mjs](../cad/sheetmetal.mjs). Color, lighting, camera and the grid never enter the solid.

## Assemblies and standard parts

A `component` marker begins a separate part. Build its following steps in local coordinates until the next marker. Then rotate the complete part around the origin in X, Y, Z order and translate by `at`. If the recipe begins with a primitive, the first component is implicit. Up to 64 components are supported. Reuse an earlier named component via `of`, pattern components with `repeat`, organize subassemblies with `group`, and assign per-component preview/STEP materials with `material` (`Blue`, `Silver`, `Graphite`, `Copper`, `Sage`, `Steel`, `Brass`, `Gold`, `Red`, `Clear`, `Smoke`, or `{ color, opacity }`). Matching parameter names drive all linked dimensions across the assembly.

```json
[
  { "type": "component", "name": "Bearing" },
  { "type": "hardware", "code": "bearing-608" },
  { "type": "component", "name": "Shaft", "at": [0, 0, 0] },
  { "type": "cylinder", "radius": 3.9, "height": 30 }
]
```

- `step` references a zero-based solid `index` in the project’s STEP source. It starts a component. Subsequent operations edit the imported solid.
- `hardware` accepts bearing codes 608, 6000, 6001, 6201, 6202, 6203 and 6204 with the `bearing-` prefix. Hex bolts, hex nuts and washers use `bolt-M6`, `nut-M6` and `washer-M6` style codes in M3, M4, M5, M6, M8 and M10. Bolts also need a positive `length`. The bearing is a single grooved ring. Bolts have plain shanks and nuts use nominal bores. The bolt head seats at Z zero with the shank extending downward.
- `gear` takes integer `teeth` from 18 to 60, `module` from 0.1 to 50 mm, a positive face width `height` and a `bore` diameter (zero for solid). The 20° involute flanks use line segments. Root fillets, backlash and tooth modifications are omitted.
- Each of these operations accepts `at` and `rotate`. Use a separate operation for cuts and finishes.

## Linked dimensions

An operation can have a `links` object mapping a numeric field to `[name, scale, offset]`. The offset defaults to zero. Each stored value must equal the named dimension in millimeters multiplied by the scale, plus the offset. Scales can be negative for mirrored locations. GhostCAD infers the starting dimension from the first occurrence and rejects inconsistent links. All fields stay numeric and no expressions are evaluated.

For example, this cut starts at −26 mm and places its second hole 52 mm to the right. Editing **Spacing** changes both values.

```json
{
  "type": "cylinder",
  "radius": 3.25,
  "height": 8,
  "at": [-26, 0, 0],
  "cut": true,
  "repeat": { "count": 2, "step": [52, 0, 0] },
  "links": { "at.0": ["Spacing", -0.5], "repeat.step.0": ["Spacing", 1] }
}
```

Names start with an ASCII letter and contain up to 40 letters, digits, spaces, hyphens or underscores. Links can target existing X/Y/Z components (indices 0, 1 and 2) of `size`, `at`, `repeat.step` and `repeat.center`, or a scalar length such as `length`, `module`, `bore`, `radius`, `height`, `width`, `pitch`, `thickness`, `offset`, `wall`, `bend`, `corner`, `bevel` or `round`.

## Inspection

For an opted-in request, the first agent response can include up to 16 checks alongside its recipe. For example, `[{"axis":"X","size":76},{"axis":"Z","diameter":6.5,"count":2,"spacing":52,"centers":[[-26,0],[26,0]],"through":true}]`. A revision cannot replace the targets. The app also recognizes simple explicit pairs such as “two holes 52 mm apart” in the request. Other targets rely on the model’s interpretation.

The worker uses the finished OpenCascade solid. It measures the axis-aligned bounding box and full internal cylindrical faces aligned with X, Y or Z. Centers use XYZ order with the bore axis omitted. Optional spacing is the straight-line distance between exactly two centers. A through check requires the cylindrical face to span its own component along that axis. Blind holes, stepped bores and recesses can yield separate faces. A through check can miss a chamfered hole or one in a thinner area. Slots, angled holes, interrupted cylinders and screw threads need separate review. Comparisons allow 0.001 mm of numerical error. This is not a manufacturing tolerance or a fit analysis.

The review response is either `{"accept":true}`, a complete revised part, or a question. A failed local check blocks acceptance. At most two follow-up calls are made, so a second revision receives local checks only. GhostCAD stores the readings with the version and regenerates the images for each review.


A check may include a one-based `component` number to scope an envelope or bore measurement. Coordinates refer to the assembled position. A check such as `{"between":[1,2],"minGap":0.1}` requires that much surface separation in mm. GhostCAD measures the minimum distance with OpenCascade. At zero distance it intersects the solids to distinguish contact from positive common volume. Visual review flags interference and rejects a failed explicit gap check. A missing distance calculation is shown as unavailable. The checks describe one pose and do not establish tolerances or assembly feasibility.
