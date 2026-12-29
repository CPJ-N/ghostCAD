// Nominal envelopes in mm for layout and fit checks. Fasteners use plain
// shanks/bores. The bearing represents the package, not moving internals.
export const hardware = {}
const cylinder = (diameter, height, z = 0, cut = false) => ({
  type: 'cylinder',
  radius: diameter / 2,
  height,
  at: [0, 0, z],
  cut,
})
for (const [id, inside, outside, width] of [
  ['608', 8, 22, 7],
  ['6000', 10, 26, 8],
  ['6001', 12, 28, 8],
  ['6201', 12, 32, 10],
  ['6202', 15, 35, 11],
  ['6203', 17, 40, 12],
  ['6204', 20, 47, 14],
]) {
  const groove = (outside - inside) * 0.1
  const a = inside / 2 + groove,
    b = outside / 2 - groove,
    h = width / 2,
    d = h - 0.3
  hardware['bearing-' + id] = {
    name: id + ' bearing',
    detail: [inside, outside, width].join(' × ') + ' mm',
    make: () => [
      {
        type: 'revolve',
        points: [
          [inside / 2, -h],
          [a, -h],
          [a, -d],
          [b, -d],
          [b, -h],
          [outside / 2, -h],
          [outside / 2, h],
          [b, h],
          [b, d],
          [a, d],
          [a, h],
          [inside / 2, h],
        ],
      },
    ],
  }
}
for (const [m, flats, head, nut, hole, outer, thick] of [
  [3, 5.5, 2, 2.4, 3.2, 7, 0.5],
  [4, 7, 2.8, 3.2, 4.3, 9, 0.8],
  [5, 8, 3.5, 4, 5.3, 10, 1],
  [6, 10, 4, 5, 6.4, 12, 1.6],
  [8, 13, 5.3, 6.5, 8.4, 16, 1.6],
  [10, 17, 6.4, 8, 10.5, 20, 2],
]) {
  const hex = (height, z) => ({ type: 'polygon', sides: 6, width: flats, height, at: [0, 0, z] })
  hardware['bolt-M' + m] = {
    name: 'M' + m + ' hex bolt',
    detail: flats + ' mm across flats',
    length: 20,
    make: (length) => [hex(head, head / 2), cylinder(m, length + 0.1, (0.1 - length) / 2)],
  }
  hardware['nut-M' + m] = {
    name: 'M' + m + ' hex nut',
    detail: flats + ' mm across flats',
    make: () => [hex(nut, 0), cylinder(m, nut + 2, 0, true)],
  }
  hardware['washer-M' + m] = {
    name: 'M' + m + ' washer',
    detail: [hole, outer, thick].join(' × ') + ' mm',
    make: () => [cylinder(outer, thick), cylinder(hole, thick + 2, 0, true)],
  }
}

// Sample the two mirrored involute flanks of each 20° spur tooth. Below
// the base circle use radial roots. This omits cutter fillets and backlash.
export function gearProfile({ teeth, module: m }) {
  const pitch = (teeth * m) / 2,
    pressure = Math.PI / 9
  const base = pitch * Math.cos(pressure),
    tip = pitch + m,
    root = pitch - 1.25 * m
  const angle = (r) => {
    const t = Math.acos(base / r)
    return Math.PI / (2 * teeth) + Math.tan(pressure) - pressure - Math.tan(t) + t
  }
  const flank = []
  for (let i = 0; i <= 6; i++) {
    const start = Math.max(base, root)
    const r = start + ((tip - start) * i) / 6
    flank.push([r, angle(r)])
  }
  if (root < base - 1e-7) flank.unshift([root, flank[0][1]])
  const profile = []
  for (let i = 0; i < teeth; i++) {
    const middle = (2 * Math.PI * i) / teeth
    for (const side of [-1, 1]) {
      for (const [r, a] of side === 1 ? [...flank].reverse() : flank) {
        profile.push([r * Math.cos(middle + side * a), r * Math.sin(middle + side * a)])
      }
    }
  }
  return profile
}

export function components(recipe) {
  const groups = []
  for (const [index, op] of recipe.entries()) {
    if (op.type === 'component')
      groups.push({
        header: op,
        name: op.name || 'Part ' + (groups.length + 1),
        group: op.group,
        material: op.material,
        of: op.of,
        repeat: op.repeat,
        start: index + 1,
        ops: [],
      })
    else {
      if (!groups.length) groups.push({ name: op.name || 'Part 1', start: 0, ops: [] })
      groups.at(-1).ops.push(op)
    }
  }
  return groups
}
