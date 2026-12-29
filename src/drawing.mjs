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

export function drawing({ center, dimensions, views, section }, bores, title, part, revision, options = {}) {
  const [x, y, z] = dimensions
  const scale = Math.min(530 / x, 265 / y, 265 / z)
  let body = ''
  const drawPoly = (edges, u, v, cx, cy) =>
    edges
      .map(
        (points) =>
          'M' +
          points
            .map(([a, b]) => mm(cx + (a - center[u]) * scale) + ' ' + mm(cy - (b - center[v]) * scale))
            .join('L'),
      )
      .join('')
  function view(i, u, v, cx, cy, name) {
    const w = dimensions[u] * scale,
      h = dimensions[v] * scale
    const left = cx - w / 2,
      bottom = cy + h / 2
    body +=
      path(drawPoly(views[i].hidden, u, v, cx, cy), '#8b9aa6', 1, 'stroke-dasharray="6 4"') +
      path(drawPoly(views[i].visible, u, v, cx, cy), ink, 1.85)
    // Center marks follow the bore axis, including concentric counterbores.
    const centers = new Set()
    for (const bore of bores) {
      if (bore.axes !== 'XYZ'[u] + 'XYZ'[v]) continue
      const [a, b] = bore.center
      const bx = mm(cx + (a - center[u]) * scale),
        by = mm(cy - (b - center[v]) * scale)
      if (centers.has(bx + ',' + by)) continue
      centers.add(bx + ',' + by)
      body += path('M' + bx + ' ' + by + 'm-6 0h12m-6 -6v12', blue, 0.9)
    }
    // Cutting-plane indicator line A — — A on the Top view (for X or Y sections) or Front view (for Z sections).
    if (section) {
      if (i === 0 && section.axis === 'Y') {
        const sy = cy - (section.at - center[1]) * scale
        body +=
          path('M' + mm(left - 18) + ' ' + mm(sy) + 'H' + mm(left + w + 8), '#b42318', 1.4, 'stroke-dasharray="14 4 3 4"') +
          label(left - 22, sy + 5, 'A', 15, 'end', '#b42318') +
          label(left + w + 4, sy - 7, 'A', 15, 'end', '#b42318')
      } else if (i === 0 && section.axis === 'X') {
        const sx = cx + (section.at - center[0]) * scale
        body +=
          path('M' + mm(sx) + ' ' + mm(bottom - h - 20) + 'V' + mm(bottom + 20), '#b42318', 1.4, 'stroke-dasharray="14 4 3 4"') +
          label(sx, bottom - h - 25, 'A', 15, 'middle', '#b42318') +
          label(sx, bottom + 36, 'A', 15, 'middle', '#b42318')
      } else if (i === 1 && section.axis === 'Z') {
        const sz = cy - (section.at - center[2]) * scale
        body +=
          path('M' + mm(left - 22) + ' ' + mm(sz) + 'H' + mm(left + w + 22), '#b42318', 1.4, 'stroke-dasharray="14 4 3 4"') +
          label(left - 28, sz + 5, 'A', 15, 'end', '#b42318') +
          label(left + w + 28, sz + 5, 'A', 15, 'start', '#b42318')
      }
    }
    // Numbered balloon callouts on Top view for multi-part assembly BOMs.
    if (i === 0 && options.balloons?.length) {
      options.balloons.slice(0, 12).forEach((b, idx) => {
        const px = cx + (b.center[u] - center[u]) * scale
        const py = cy - (b.center[v] - center[v]) * scale
        const bx = left + w + 36 + (idx % 2) * 34
        const by = bottom - h + 16 + idx * 24
        body +=
          path('M' + mm(px) + ' ' + mm(py) + 'L' + mm(bx) + ' ' + mm(by), blue, 0.9) +
          '<circle cx="' + mm(bx) + '" cy="' + mm(by) + '" r="10" fill="white" stroke="' + blue + '" stroke-width="1.3"/>' +
          label(bx, by + 5, String(b.item), 12, 'middle', blue)
      })
    }
    body += label(cx, cy - 151, name, 14, 'middle')
    if (i === 0)
      body += dimension(left, bottom + 9, w, x, false) + dimension(left + w + 9, bottom, h, y, true)
    if (i === 1) body += dimension(left + w + 9, bottom, h, z, true)
  }
  view(0, 0, 1, 332, 201, 'TOP   /   X–Y')
  view(1, 0, 2, 332, 593, 'FRONT   /   X–Z')
  if (section) {
    // Render true cross-section view with 45° hatching in the lower-right view box.
    const cx = 951,
      cy = 593
    body +=
      path(drawPoly(section.background, section.u, section.v, cx, cy), '#6b7a88', 1.1) +
      path(drawPoly(section.hatch, section.u, section.v, cx, cy), '#3f688a', 0.85) +
      path(drawPoly(section.cut, section.u, section.v, cx, cy), ink, 2.2) +
      label(cx, cy - 151, section.label + '   (' + section.axis + ' = ' + mm(section.at) + ' mm)', 14, 'middle', '#b42318')
  } else {
    view(2, 1, 2, 951, 593, 'RIGHT   /   Y–Z')
  }
  if (options.bom?.length) {
    body += label(715, 56, 'BILL OF MATERIALS', 15, 'start', blue)
    const cols = [715, 760, 1085, 1148]
    const row = (ry, items) => items.map((s, i) => label(cols[i], ry, s, 13)).join('')
    body += row(90, ['#', 'Part', 'Qty', 'Vol (mm³)']) + path('M715 101H1215', '#b6c0c9')
    options.bom.slice(0, 10).forEach((r, j) => {
      body += row(124 + 24 * j, [String(j + 1), short(r.name, 34), String(r.qty), mm(r.volume)])
    })
  } else {
    body += label(715, 56, 'BORE SCHEDULE   /   WORLD COORDINATES', 15, 'start', blue)
    const columns = [715, 802, 866, 944, 1138]
    const row = (ry, items) => items.map((s, i) => label(columns[i], ry, s, 14)).join('')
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
  }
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

export function flatPatternSVG(flat, title = 'Sheet Metal', revision = 1) {
  const { min, width, height } = flat.bounds
  const scale = Math.min(620 / width, 540 / height)
  const cx = 360,
    cy = 400
  const xMid = min[0] + width / 2,
    yMid = min[1] + height / 2
  const sx = (x) => mm(cx + (x - xMid) * scale)
  const sy = (y) => mm(cy - (y - yMid) * scale)
  let body = ''
  for (const { rect: [x0, y0, x1, y1] } of flat.panels) {
    body +=
      '<rect x="' +
      sx(x0) +
      '" y="' +
      sy(y1) +
      '" width="' +
      mm((x1 - x0) * scale) +
      '" height="' +
      mm((y1 - y0) * scale) +
      '" fill="#f6f8fa" stroke="' +
      ink +
      '" stroke-width="1.6"/>'
  }
  for (const b of flat.bendLines) {
    const color = b.direction === 'UP' ? '#0f766e' : '#b42318'
    body +=
      path('M' + sx(b.start[0]) + ' ' + sy(b.start[1]) + 'L' + sx(b.end[0]) + ' ' + sy(b.end[1]), color, 1.4, 'stroke-dasharray="8 4"') +
      label((Number(sx(b.start[0])) + Number(sx(b.end[0]))) / 2, (Number(sy(b.start[1])) + Number(sy(b.end[1]))) / 2 - 4, b.tag, 13, 'middle', color)
  }
  for (const c of flat.cutouts) {
    const [x, y] = c.at ?? [0, 0]
    if ((c.type || 'hole') === 'hole') {
      body += '<circle cx="' + sx(x) + '" cy="' + sy(y) + '" r="' + mm(c.radius * scale) + '" fill="white" stroke="' + ink + '" stroke-width="1.2"/>'
    } else if (c.type === 'rect' || c.type === 'slot') {
      const [w, h] = c.size
      body += '<rect x="' + sx(x - w / 2) + '" y="' + sy(y + h / 2) + '" width="' + mm(w * scale) + '" height="' + mm(h * scale) + '" rx="' + (c.type === 'slot' ? mm((Math.min(w, h) / 2) * scale) : 0) + '" fill="white" stroke="' + ink + '" stroke-width="1.2"/>'
    } else if (c.type === 'keyhole') {
      const r1 = c.radius * scale,
        r2 = c.slotRadius * scale,
        len = c.slotLength * scale
      const ox = Number(sx(x)),
        oy = Number(sy(y))
      const dx = Math.sqrt(Math.max(0, r1 * r1 - r2 * r2))
      body +=
        '<path d="M' +
        mm(ox + dx) +
        ' ' +
        mm(oy - r2) +
        'H' +
        mm(ox + len) +
        'A' +
        mm(r2) +
        ' ' +
        mm(r2) +
        ' 0 1 1 ' +
        mm(ox + len) +
        ' ' +
        mm(oy + r2) +
        'H' +
        mm(ox + dx) +
        'A' +
        mm(r1) +
        ' ' +
        mm(r1) +
        ' 0 1 1 ' +
        mm(ox + dx) +
        ' ' +
        mm(oy - r2) +
        'Z" fill="white" stroke="' +
        ink +
        '" stroke-width="1.2"/>'
    }
  }
  for (const l of flat.louvers) {
    const [x, y] = l.at ?? [0, 0]
    const w = l.direction === '+X' || l.direction === '-X' ? l.width : l.length
    const h = l.direction === '+X' || l.direction === '-X' ? l.length : l.width
    body += '<rect x="' + sx(x - w / 2) + '" y="' + sy(y + h / 2) + '" width="' + mm(w * scale) + '" height="' + mm(h * scale) + '" fill="#dbeafe" stroke="' + blue + '" stroke-width="1"/>'
  }
  const wPx = width * scale,
    hPx = height * scale
  body += dimension(cx - wPx / 2, cy + hPx / 2 + 12, wPx, width, false)
  body += dimension(cx + wPx / 2 + 12, cy + hPx / 2, hPx, height, true)
  body += label(cx, 56, 'FLAT PATTERN   /   K = ' + flat.kFactor + '   /   T = ' + mm(flat.thickness) + ' mm', 15, 'middle', blue)

  // Bend Table on the right
  body += label(740, 80, 'BEND TABLE', 15, 'start', blue)
  const cols = [740, 795, 895, 975, 1085]
  const row = (ry, items) => items.map((s, i) => label(cols[i], ry, s, 14)).join('')
  body += row(112, ['Tag', 'Direction', 'Angle', 'Inner R', 'Allowance']) + path('M740 124H1215', '#b6c0c9')
  flat.bendLines.forEach((b, j) => {
    body += row(148 + j * 26, [b.tag, b.direction, mm(b.angle) + '°', mm(b.innerRadius) + ' mm', mm(b.bendAllowance) + ' mm'])
  })
  body += label(740, 500, 'Blank size: ' + mm(width) + ' × ' + mm(height) + ' mm', 14, 'start', blue)

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 1260 891" font-family="Arial, sans-serif">' +
    '<rect width="1260" height="891" fill="white"/>' +
    path('M18 18H1242V873H18ZM18 793H1242M680 793V873M1060 793V873') +
    body +
    label(42, 827, short(title, 40), 22) +
    label(42, 854, 'FLATTEN · ' + flat.bendLines.length + ' bends · ' + flat.louvers.length + ' louvers', 16) +
    label(702, 825, 'FLAT PATTERN   /   mm   /   K-FACTOR ' + flat.kFactor, 15) +
    label(702, 852, 'Verify bend tooling and grain direction before fabrication', 14) +
    label(1082, 827, 'GhostCAD', 22) +
    label(1082, 853, 'REV   ' + revision, 15, 'start', blue) +
    '</svg>'
  )
}

export function flatPatternDXF(flat) {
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
  const poly = (layer, pts, closed = true) => {
    lines.push(0, 'LWPOLYLINE', 100, 'AcDbEntity', 8, layer, 100, 'AcDbPolyline', 90, pts.length, 70, closed ? 1 : 0)
    for (const [x, y] of pts) lines.push(10, +x.toFixed(4), 20, +y.toFixed(4))
  }
  for (const { rect: [x0, y0, x1, y1] } of flat.panels) {
    poly('OUTER', [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ])
  }
  for (const b of flat.bendLines) {
    poly(b.direction === 'UP' ? 'BEND_UP' : 'BEND_DOWN', [b.start, b.end], false)
  }
  for (const c of flat.cutouts) {
    const [cx, cy] = c.at ?? [0, 0]
    if ((c.type || 'hole') === 'hole') {
      lines.push(0, 'CIRCLE', 100, 'AcDbEntity', 8, 'CUTOUTS', 100, 'AcDbCircle', 10, +cx.toFixed(4), 20, +cy.toFixed(4), 40, +c.radius.toFixed(4))
    } else if (c.type === 'rect' || c.type === 'slot') {
      const [w, h] = c.size
      poly('CUTOUTS', [
        [cx - w / 2, cy - h / 2],
        [cx + w / 2, cy - h / 2],
        [cx + w / 2, cy + h / 2],
        [cx - w / 2, cy + h / 2],
      ])
    } else if (c.type === 'keyhole') {
      lines.push(0, 'CIRCLE', 100, 'AcDbEntity', 8, 'CUTOUTS', 100, 'AcDbCircle', 10, +cx.toFixed(4), 20, +cy.toFixed(4), 40, +c.radius.toFixed(4))
      poly('CUTOUTS', [
        [cx, cy - c.slotRadius],
        [cx + c.slotLength, cy - c.slotRadius],
        [cx + c.slotLength, cy + c.slotRadius],
        [cx, cy + c.slotRadius],
      ])
    }
  }
  for (const l of flat.louvers) {
    const [cx, cy] = l.at ?? [0, 0]
    const w = l.direction === '+X' || l.direction === '-X' ? l.width : l.length
    const h = l.direction === '+X' || l.direction === '-X' ? l.length : l.width
    poly('FORMING', [
      [cx - w / 2, cy - h / 2],
      [cx + w / 2, cy - h / 2],
      [cx + w / 2, cy + h / 2],
      [cx - w / 2, cy + h / 2],
    ])
  }
  return [...lines, 0, 'ENDSEC', 0, 'EOF', ''].join('\r\n')
}
