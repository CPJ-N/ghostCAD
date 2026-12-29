import { components } from '../cad/library.mjs'

export const mm = (n) => String(+n.toFixed(3))
export const limits = { drill: 2, aspect: 5, web: 1, gap: 0.2 }
export const criteria = {
  drill: 'Min bore Ø (mm)',
  aspect: 'Max depth / Ø',
  web: 'Min web (mm)',
  gap: 'Min gap (mm)',
}

export function screen({ parts, pairs }, { drill, aspect, web, gap }) {
  const findings = []
  for (const [i, p] of parts.entries()) {
    const flag = (detail) => findings.push(['P' + (i + 1) + ' · ' + p.name, detail])
    for (const [j, b] of p.bores.entries()) {
      const id = 'B' + (j + 1) + ' · ' + b.axis + ' Ø' + mm(b.diameter)
      if (b.diameter < drill) flag(id + ' mm is below the minimum diameter.')
      if (b.depth / b.diameter > aspect) flag(id + ' has depth / Ø of ' + mm(b.depth / b.diameter) + '.')
      if (!b.through) continue
      const dims = p.dimensions.filter((_, k) => 'XYZ'[k] !== b.axis)
      const center = p.center.filter((_, k) => 'XYZ'[k] !== b.axis)
      const margin =
        Math.min(...dims.map((d, k) => d / 2 - Math.abs(b.center[k] - center[k]))) - b.diameter / 2
      if (margin + 1e-6 < web) flag(id + ' has at most ' + mm(margin) + ' mm to the envelope edge.')
      for (const [k, other] of p.bores.slice(0, j).entries()) {
        if (!other.through || other.axis !== b.axis) continue
        const width =
          Math.hypot(...b.center.map((v, n) => v - other.center[n])) - (b.diameter + other.diameter) / 2
        if (width + 1e-6 < web) flag(id + ' has ' + mm(width) + ' mm to B' + (k + 1) + '.')
      }
    }
  }
  for (const pair of pairs) {
    const label = 'P' + (pair.i + 1) + ' / P' + (pair.j + 1)
    if (pair.unknown) findings.push([label, 'Could not evaluate fit.'])
    else if (pair.overlap) findings.push([label, mm(pair.overlap) + ' mm³ interference.'])
    else if (pair.gap + 1e-6 < gap)
      findings.push([label, mm(pair.gap) + ' mm clearance. Check intended contact.'])
  }
  return findings
}

// Only combine identical definitions. Preserve STEP indices and relative
// transforms within a part. Stock hardware has its own purchasing identity.
export function bill(recipe, parts) {
  const groups = new Map()
  const keyByName = new Map()
  let partIdx = 0
  for (const { header, name, of, repeat, ops } of components(recipe)) {
    const stock = !of && ops.length === 1 && ops[0].type === 'hardware' ? ops[0] : null
    const code = stock ? stock.code + (stock.length ? ' × ' + stock.length + ' mm' : '') : ''
    const baseKey =
      of && !ops.length
        ? keyByName.get(of) ?? of
        : code || JSON.stringify(ops.map(({ name: _n, label: _l, links: _k, ...geometry }) => geometry))
    if (header?.name && !keyByName.has(header.name)) keyByName.set(header.name, { key: baseKey, code })
    const resolved = of && !ops.length && keyByName.get(of) ? keyByName.get(of) : { key: baseKey, code }
    const count = repeat?.count ?? 1
    for (let k = 0; k < count; k++) {
      const p = parts[partIdx]
      if (!p) break
      if (!groups.has(resolved.key))
        groups.set(resolved.key, { code: resolved.code, volume: p.volume, refs: [], names: new Set() })
      const row = groups.get(resolved.key)
      row.refs.push('P' + (partIdx + 1))
      row.names.add(k === 0 ? p.name : name)
      partIdx++
    }
  }
  return Array.from(groups.values(), (row) => ({
    ...row,
    name: [...row.names].join(' / '),
    qty: row.refs.length,
  }))
}

export function csv(rows) {
  const cell = (value) => {
    let s = String(value)
    if (typeof value === 'string' && /^[\s\u0000-\u001f]*[=+@-]/.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }
  return new Blob(['\ufeff', rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'], {
    type: 'text/csv;charset=utf-8',
  })
}
export function bomCSV(rows, materials) {
  return csv([
    ['Parts', 'Description', 'Catalog', 'Quantity', 'Material', 'Each (mm³)', 'Total (mm³)'],
    ...rows.map((r, i) => [
      r.refs.join(', '),
      r.name,
      r.code,
      r.qty,
      materials[i] || '',
      mm(r.volume),
      mm(r.volume * r.qty),
    ]),
  ])
}

export function schedule(parts, view) {
  return parts.flatMap((part, i) =>
    view === 'all' || view === i
      ? part.bores.map((b, j) => ({
          ...b,
          id: 'P' + (i + 1) + ' B' + (j + 1),
          axes: 'XYZ'.replace(b.axis, ''),
        }))
      : [],
  )
}
export function boreCSV(bores) {
  return csv([
    [
      'Feature',
      'Axis',
      'Diameter (mm)',
      'Center axes',
      'First (mm)',
      'Second (mm)',
      'Depth (mm)',
      'Through envelope',
    ],
    ...bores.map((b) => [b.id, b.axis, b.diameter, b.axes, ...b.center, b.depth, b.through ? 'Yes' : 'No']),
  ])
}
