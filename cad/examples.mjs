const box = (name, size, at, extra = {}) => ({ type: 'box', name, size, at, ...extra })
const cylinder = (name, radius, height, at, extra = {}) => ({
  type: 'cylinder',
  name,
  radius,
  height,
  at,
  ...extra,
})

export function motorMount({ reinforced = true, bore = 40, bolts = 6 } = {}) {
  const recipe = [
    box('Base plate', [146, 90, 12], [0, 0, 6], { corner: 10, bevel: 1.3 }),
    {
      type: 'profile',
      name: 'Upright',
      points: [
        [-47, 9],
        [47, 9],
        [47, 57],
        [-47, 57, 0, 104],
      ],
      height: 16,
      rotate: [90, 0, 0],
      at: [0, 16, 0],
      bevel: 1.25,
    },
    cylinder('Hub', 28, 23, [0, 13, 57], { rotate: [90, 0, 0], bevel: 1 }),
    cylinder('Center bore', bore / 2, 40, [0, 12, 57], {
      links: { radius: ['Bore diameter', 0.5] },
      rotate: [90, 0, 0],
      cut: true,
    }),
    cylinder('Bore recess', bore / 2 + 2.5, 6, [0, 1, 57], {
      links: { radius: ['Bore diameter', 0.5, 2.5] },
      rotate: [90, 0, 0],
      cut: true,
    }),
  ]
  let slot = 0
  for (const x of [-57, 57])
    for (const y of [-21, 21]) {
      slot++
      recipe.push(
        { type: 'slot', name: 'Mounting slot ' + slot, size: [10, 24, 20], at: [x, y, 6], cut: true },
        { type: 'slot', name: 'Slot recess ' + slot, size: [16, 30, 7], at: [x, y, 12], cut: true },
      )
    }
  if (reinforced) {
    for (const x of [-42, 42])
      recipe.push({
        type: 'profile',
        name: x < 0 ? 'Left rib' : 'Right rib',
        points: [
          [-36, 10],
          [12, 10],
          [12, 61],
          [8, 61],
          [-36, 15],
        ],
        height: 8,
        rotate: [90, 0, 90],
        at: [x, 0, 0],
        bevel: 1.1,
      })
    for (let i = 0; i < bolts; i++) {
      const a = ((i + 0.5) * 2 * Math.PI) / bolts
      const x = +(36 * Math.cos(a)).toFixed(5),
        z = +(57 + 36 * Math.sin(a)).toFixed(5)
      recipe.push(
        cylinder('Bolt hole ' + (i + 1), 3.5, 24, [x, 16, z], { rotate: [90, 0, 0], cut: true }),
        cylinder('Counterbore ' + (i + 1), 5.5, 6, [x, 8, z], { rotate: [90, 0, 0], cut: true }),
      )
    }
  }
  return recipe
}

export function flange({ diameter = 100, bore = 32, bolts = 6, thickness = 12 } = {}) {
  const r = diameter / 2
  const recipe = [
    cylinder('Disc', r, thickness, [0, 0, thickness / 2], { bevel: 1 }),
    cylinder('Hub', r * 0.56, thickness + 5, [0, 0, thickness + 2], { bevel: 1 }),
    cylinder('Center bore', bore / 2, thickness * 4 + 12, [0, 0, thickness], { cut: true }),
  ]
  for (let i = 0; i < bolts; i++) {
    const a = (i * 2 * Math.PI) / bolts
    const x = r * 0.78 * Math.cos(a),
      y = r * 0.78 * Math.sin(a)
    recipe.push(
      cylinder('Bolt hole ' + (i + 1), r * 0.08, thickness + 4, [x, y, thickness / 2], { cut: true }),
      cylinder('Counterbore ' + (i + 1), r * 0.13, thickness / 2, [x, y, thickness], { cut: true }),
    )
  }
  return recipe
}

export function plate({ width = 100, depth = 70, thickness = 8, hole = 6 } = {}) {
  const recipe = [
    box('Plate', [width, depth, thickness], [0, 0, thickness / 2], {
      links: {
        'size.0': ['Plate width', 1],
        'size.1': ['Plate depth', 1],
        'size.2': ['Thickness', 1],
        'at.2': ['Thickness', 0.5],
      },
      corner: Math.min(width, depth) / 10,
      bevel: 0.6,
    }),
  ]
  for (const x of [-width * 0.38, width * 0.38])
    for (const y of [-depth * 0.35, depth * 0.35])
      recipe.push(
        cylinder('Hole ' + recipe.length, hole / 2, thickness + 4, [x, y, thickness / 2], {
          cut: true,
          links: {
            radius: ['Hole diameter', 0.5],
            height: ['Thickness', 1, 4],
            'at.2': ['Thickness', 0.5],
            'at.0': ['Plate width', Math.sign(x) * 0.38],
            'at.1': ['Plate depth', Math.sign(y) * 0.35],
          },
        }),
      )
  return recipe
}

export function enclosure({ width = 96, depth = 62, thickness = 3, height = 35 } = {}) {
  const t = thickness
  const recipe = [
    box('Shell', [width, depth, height], [0, 0, height / 2], { corner: 8, bevel: 0.8 }),
    box('Inside', [width - 2 * t, depth - 2 * t, height], [0, 0, height / 2 + t], { corner: 5, cut: true }),
  ]
  let post = 0
  for (const x of [-width / 2 + 9, width / 2 - 9])
    for (const y of [-depth / 2 + 9, depth / 2 - 9]) {
      post++
      recipe.push(
        cylinder('Screw post ' + post, 4, height - 5, [x, y, (height - 5) / 2], { bevel: 0.5 }),
        cylinder('Screw hole ' + post, 1.6, height, [x, y, height / 2 + t], { cut: true }),
      )
    }
  for (let i = -3; i <= 3; i++)
    recipe.push({
      type: 'slot',
      name: 'Vent ' + (i + 4),
      size: [3, 14, t + 4],
      rotate: [90, 0, 0],
      at: [i * 6, -depth / 2 + t / 2, height / 2],
      cut: true,
    })
  return recipe
}

export const starters = [
  {
    key: 'mount',
    title: 'Motor mount',
    make: motorMount,
    prompt: 'Design a motor mount with a 40 mm bore, four base slots, support ribs and six bolt holes.',
  },
  {
    key: 'flange',
    title: 'Shaft flange',
    make: flange,
    prompt: 'Make a 100 mm diameter shaft flange with a 32 mm bore and six counterbored bolt holes.',
  },
  {
    key: 'plate',
    title: 'Mounting plate',
    make: plate,
    prompt: 'Create a 100 × 70 × 8 mm mounting plate with four 6 mm holes and rounded corners.',
  },
  {
    key: 'enclosure',
    title: 'Vented enclosure',
    make: enclosure,
    prompt:
      'Design a 96 × 62 × 35 mm open electronics enclosure with 3 mm walls, vents and four screw posts.',
  },
]
