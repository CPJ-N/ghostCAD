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

Millimeters, degrees, Z up. The first feature creates the body. Subsequent features add material by union or remove it with `"cut": true`. Make joins overlap and extend a through-cut past both surfaces. The final shape must be one connected solid. Cutting nothing is an error.

| Feature | Parameters |
| --- | --- |
| `box` | `size: [x,y,z]` centered on the origin. Optional XY corner radius `corner` |
| `slot` | Obround `size: [x,y,z]` centered on the origin. The longer XY dimension sets the slot axis |
| `cylinder` | `radius`, `height`, centered, axis along Z |
| `sphere` | `radius`, centered |
| `profile` | `points` in XY, `height` centered about Z zero. The outline closes automatically |
| `revolve` | `points` in the radius/Z plane. The closed profile revolves once around Z |
| `loft` | 2–12 `sections` in increasing Z. Each has `z`, optional `center: [x,y]`, and either `radius` or `size: [x,y]` with optional `corner`. Set `ruled: true` for straight spans |
| `fillet`, `chamfer` | Finish edges of the existing solid with `radius`. Filter by `direction` (X, Y or Z), or `plane` (XY, YZ, XZ) at a signed `offset` along the remaining positive axis |

A profile starts at an XY pair. A subsequent point `[x,y]` ends a line. A point `[endX,endY,viaX,viaY]` ends a circular arc passing through the via point. Omit the closing duplicate point.

Give every feature a short `name`, such as `"Left rib"`. People see it in the list of steps, which they can edit by hand. A feature with `"off": true` is checked but left out of the part.

A primitive may have a `round` or `bevel` before joining. Apply `rotate: [rx,ry,rz]` about the origin in X, Y, Z order, followed by `at: [x,y,z]`. A pattern repeats the placed feature, including its orientation. A linear pattern has `repeat: {count, step: [dx,dy,dz]}`. A polar pattern has `repeat: {count, axis, center, angle}`, where center defaults to the origin and angle defaults to 360/count. Count includes the original.

Limits include 100 operations after expanding patterns, 64 instances per pattern, 600 profile vertices in total, 180 per outline, coordinate magnitudes up to 10,000, and lengths of at least 0.01. The worker has a 45-second time limit per build. Invalid or disconnected geometry is rejected before publishing a new revision.

The executable definitions are in [recipe.mjs](../cad/recipe.mjs) and [engine.mjs](../cad/engine.mjs). Color, lighting, camera and the grid never enter the solid.
