import { mm } from './engineering.mjs'

const escape = (value) =>
  String(value)
    .replace(/[\x00-\x1f]/g, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const ink = '#162633',
  blue = '#16669c'
const label = (x, y, s, size = 15, anchor = 'start', color = ink) =>
  '<text x="' +
  x +
  '" y="' +
  y +
  '" font-size="' +
  size +
  '" text-anchor="' +
  anchor +
  '" fill="' +
  color +
  '">' +
  escape(s) +
  '</text>'
const path = (d, color = ink, width = 1, extra = '') =>
  '<path stroke="' + color + '" fill="none" stroke-width="' + width + '" ' + extra + ' d="' + d + '"/>'

function dimension(x, y, span, value, vertical) {
  const transform = 'translate(' + x + ' ' + y + ')' + (vertical ? ' rotate(-90)' : '')
  const ticks = [0, span].map((t) => 'M' + t + ' -5v32m-4 -1l8 -8').join('')
  return (
    '<g transform="' +
    transform +
    '">' +
    path('M0 22H' + span + ticks, blue, 1.2) +
    label(span / 2, 40, mm(value), 16, 'middle', blue) +
    '</g>'
  )
}

export function drawing({ center, dimensions, views }, bores, title, part, revision) {
  const [x, y, z] = dimensions
  const scale = Math.min(530 / x, 265 / y, 265 / z)
  let body = ''
  function view(i, u, v, cx, cy, name) {
    const w = dimensions[u] * scale,
      h = dimensions[v] * scale
    const left = cx - w / 2,
      bottom = cy + h / 2
    const draw = (edges) =>
      edges
        .map(
          (points) =>
            'M' +
            points
              .map(([a, b]) => mm(cx + (a - center[u]) * scale) + ' ' + mm(cy - (b - center[v]) * scale))
              .join('L'),
        )
        .join('')
    body +=
      path(draw(views[i].hidden), '#8b9aa6', 1, 'stroke-dasharray="6 4"') +
      path(draw(views[i].visible), ink, 1.85)
    // Center marks follow the bore axis, including concentric counterbores.
    const centers = new Set()
    for (const bore of bores) {
      if (bore.axes !== 'XYZ'[u] + 'XYZ'[v]) continue
      const [a, b] = bore.center
      const x = mm(cx + (a - center[u]) * scale),
        y = mm(cy - (b - center[v]) * scale)
      if (centers.has(x + ',' + y)) continue
      centers.add(x + ',' + y)
      body += path('M' + x + ' ' + y + 'm-6 0h12m-6 -6v12', blue, 0.9)
    }
    body += label(cx, cy - 151, name, 14, 'middle')
    if (i === 0)
      body += dimension(left, bottom + 9, w, x, false) + dimension(left + w + 9, bottom, h, y, true)
    if (i === 1) body += dimension(left + w + 9, bottom, h, z, true)
  }
  view(0, 0, 1, 332, 201, 'TOP   /   X–Y')
  view(1, 0, 2, 332, 593, 'FRONT   /   X–Z')
  view(2, 1, 2, 951, 593, 'RIGHT   /   Y–Z')
  body += label(715, 56, 'BORE SCHEDULE   /   WORLD COORDINATES', 15, 'start', blue)
  const columns = [715, 802, 866, 944, 1138]
  const row = (y, items) => items.map((s, i) => label(columns[i], y, s, 14)).join('')
  body += row(90, ['Feature', 'Axis', 'Ø', 'Center', 'Depth']) + path('M715 101H1215', '#b6c0c9')
  bores.slice(0, 10).forEach((b, j) => {
    body += row(124 + 25 * j, [
      b.id,
      b.axis,
      mm(b.diameter),
      b.axes + '  ' + b.center.map(mm).join(', '),
      b.through ? 'THRU' : mm(b.depth),
    ])
  })
  if (!bores.length) body += label(715, 135, 'No complete axis-aligned bores detected.')
  if (bores.length > 10)
    body += label(715, 382, 'Showing 10 of ' + bores.length + ' · See bore CSV for the full schedule.', 14)
  body += label(
    715,
    408,
    'Envelope minimum XYZ   ' + dimensions.map((d, i) => mm(center[i] - d / 2)).join(', '),
    14,
    'start',
    blue,
  )
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 1260 891" font-family="Arial, sans-serif">' +
    '<rect width="1260" height="891" fill="white"/>' +
    path('M18 18H1242V873H18ZM18 793H1242M680 793V873M1060 793V873') +
    body +
    label(42, 827, short(title, 40), 22) +
    label(42, 854, short(part, 56), 16) +
    label(702, 825, 'THIRD ANGLE   /   mm   /   DO NOT SCALE', 15) +
    label(702, 852, 'Reference dimensions · Verify before fabrication', 14) +
    label(1082, 827, 'GhostCAD', 22) +
    label(1082, 853, 'REV   ' + revision, 15, 'start', blue) +
    '</svg>'
  )
}

// Unscaled positive-up model coordinates. Keep visible and hidden geometry
// separate so a downstream CAD user can turn the latter off.
export function dxf(view) {
  const lines = [
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$ACADVER',
    1,
    'AC1015',
    9,
    '$INSUNITS',
    70,
    4,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
  ]
  for (const layer of ['visible', 'hidden'])
    for (const points of view[layer]) {
      lines.push(
        0,
        'LWPOLYLINE',
        100,
        'AcDbEntity',
        8,
        layer.toUpperCase(),
        100,
        'AcDbPolyline',
        90,
        points.length,
        70,
        0,
      )
      for (const [x, y] of points) lines.push(10, +x.toFixed(6), 20, +y.toFixed(6))
    }
  return [...lines, 0, 'ENDSEC', 0, 'EOF', ''].join('\r\n')
}
