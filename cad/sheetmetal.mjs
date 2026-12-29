import { makeBox, makeCylinder, Sketcher } from 'replicad'

const deg = (a) => (a * Math.PI) / 180

// Build a single 2D-profiled bend + flange leg in local coordinates:
// Base plate top/bottom sits at z ∈ [-t/2, +t/2], edge at x = 0, flange extends into +x and ±z.
function buildFlangeSolid(edgeLength, t, flange, defaultRadius) {
  const rIn = flange.bendRadius ?? defaultRadius
  const rOut = rIn + t
  const theta = deg(flange.angle ?? 90)
  const down = (flange.direction ?? 'down') === 'down'
  const sgn = down ? -1 : 1
  const inset0 = flange.inset?.[0] ?? 0
  const inset1 = flange.inset?.[1] ?? 0
  const width = edgeLength - inset0 - inset1
  if (width < 0.5) throw new Error('Flange width after inset is too small.')
  const yCenter = (inset0 - inset1) / 2

  // Center of circular bend arcs sits at (0, sgn * (t/2 + rIn)) in (x, z).
  const cz = sgn * (t / 2 + rIn)
  // Bend outer mold line setback for straight leg calculation.
  const sb = rOut * Math.tan(theta / 2)
  const leg = Math.max(0.5, flange.length - sb)

  // Key arc endpoints in (x, z): angle runs from phi0 (touching base plate) to phi1 = phi0 - sgn * theta.
  // For down (sgn = -1): center is below plate at z = -(t/2 + rIn).
  //   Inner arc starts at (0, -t/2) [phi = +pi/2] and sweeps clockwise to phi = pi/2 - theta.
  // For up (sgn = +1): center is above plate at z = +(t/2 + rIn).
  //   Inner arc starts at (0, +t/2) [phi = -pi/2] and sweeps CCW to phi = -pi/2 + theta.
  const pt = (r, a) => [r * Math.cos(a), cz + r * Math.sin(a)]
  const phi0 = down ? Math.PI / 2 : -Math.PI / 2
  const phiMid = down ? Math.PI / 2 - theta / 2 : -Math.PI / 2 + theta / 2
  const phi1 = down ? Math.PI / 2 - theta : -Math.PI / 2 + theta

  // Tangent direction along straight flange leg after bend.
  const tx = Math.cos(theta)
  const tz = sgn * Math.sin(theta)
  const inStart = pt(rIn, phi0)
  const inMid = pt(rIn, phiMid)
  const inEnd = pt(rIn, phi1)
  const outStart = pt(rOut, phi0)
  const outMid = pt(rOut, phiMid)
  const outEnd = pt(rOut, phi1)
  const inTip = [inEnd[0] + tx * leg, inEnd[1] + tz * leg]
  const outTip = [outEnd[0] + tx * leg, outEnd[1] + tz * leg]

  // Small 0.15 mm overlap into base plate ensures clean boolean fusion.
  const overlap = -0.15
  const pen = new Sketcher('XZ')
    .movePointerTo([overlap, outStart[1]])
    .lineTo(outStart)
    .threePointsArcTo(outEnd, outMid)
    .lineTo(outTip)
    .lineTo(inTip)
    .lineTo(inEnd)
    .threePointsArcTo(inStart, inMid)
    .lineTo([overlap, inStart[1]])
    .close()

  let solid = pen.extrude(width).translateY(width / 2 + yCenter)

  // Optional 180° folded safety hem at the tip of the flange.
  if (flange.hem) {
    const hLen = flange.hem.length
    const hGap = flange.hem.gap ?? 0.4
    const hIn = (flange.hem.direction ?? 'in') === 'in'
    // Normal pointing inward vs outward from flange leg.
    const nx = Math.sin(theta)
    const nz = -sgn * Math.cos(theta)
    const hSign = hIn ? -1 : 1
    const hRad = hGap / 2
    const hCenter = [
      (hIn ? inTip[0] : outTip[0]) + hSign * nx * hRad,
      (hIn ? inTip[1] : outTip[1]) + hSign * nz * hRad,
    ]
    const hemOuterR = hRad + t
    const backTipIn = [hCenter[0] + hSign * nx * hRad - tx * hLen, hCenter[1] + hSign * nz * hRad - tz * hLen]
    const backTipOut = [
      hCenter[0] + hSign * nx * hemOuterR - tx * hLen,
      hCenter[1] + hSign * nz * hemOuterR - tz * hLen,
    ]
    const arcMidIn = [hCenter[0] + tx * hRad, hCenter[1] + tz * hRad]
    const arcMidOut = [hCenter[0] + tx * hemOuterR, hCenter[1] + tz * hemOuterR]
    const startIn = hIn ? inTip : outTip
    const startOut = hIn ? outTip : inTip
    const endIn = [hCenter[0] + hSign * nx * hRad, hCenter[1] + hSign * nz * hRad]
    const endOut = [hCenter[0] + hSign * nx * hemOuterR, hCenter[1] + hSign * nz * hemOuterR]
    const hemPen = new Sketcher('XZ')
      .movePointerTo([startOut[0] - tx * 0.15, startOut[1] - tz * 0.15])
      .lineTo(startOut)
      .threePointsArcTo(endOut, arcMidOut)
      .lineTo(backTipOut)
      .lineTo(backTipIn)
      .lineTo(endIn)
      .threePointsArcTo(startIn, arcMidIn)
      .lineTo([startIn[0] - tx * 0.15, startIn[1] - tz * 0.15])
      .close()
    solid = solid.fuse(hemPen.extrude(width).translateY(width / 2 + yCenter))
  }

  // Cut optional holes or keyholes placed in flange coordinates: u along width (centered), v from bend line along leg.
  if (flange.cutouts?.length) {
    // Normal pointing out of the flange exterior face.
    const nx = Math.sin(theta)
    const nz = -sgn * Math.cos(theta)
    for (const c of expandPattern(flange.cutouts)) {
      const u = c.at?.[0] ?? 0
      const v = c.at?.[1] ?? flange.length / 2
      const legDist = Math.max(0.2, v - sb)
      const cx = (inEnd[0] + outEnd[0]) / 2 + tx * legDist
      const czPt = (inEnd[1] + outEnd[1]) / 2 + tz * legDist
      const cutter = makeCutoutSolid(c, t + 8)
      // Align cutter Z axis to flange normal (nx, 0, nz), then place at (cx, u + yCenter, czPt).
      const tiltDeg = (Math.atan2(nx, nz) * 180) / Math.PI
      const placed = cutter.rotate(tiltDeg, [0, 0, 0], [0, 1, 0]).translate([cx, u + yCenter, czPt])
      solid = solid.cut(placed)
    }
  }
  return solid
}

function makeCutoutSolid(c, depth) {
  const type = c.type || 'hole'
  let s
  if (type === 'hole') {
    s = makeCylinder(c.radius, depth, [0, 0, -depth / 2])
  } else if (type === 'rect') {
    const [w, h] = c.size
    s = makeBox([-w / 2, -h / 2, -depth / 2], [w / 2, h / 2, depth / 2])
  } else if (type === 'slot') {
    const [w, h] = c.size
    const r = Math.min(w, h) / 2
    const l = Math.max(w, h) / 2 - r
    if (l < 1e-4) s = makeCylinder(r, depth, [0, 0, -depth / 2])
    else {
      s = new Sketcher('XY', -depth / 2)
        .movePointerTo([-l, -r])
        .lineTo([l, -r])
        .threePointsArcTo([l, r], [l + r, 0])
        .lineTo([-l, r])
        .threePointsArcTo([-l, -r], [-l - r, 0])
        .close()
        .extrude(depth)
      if (w < h) s = s.rotate(90)
    }
  } else if (type === 'keyhole') {
    const r1 = c.radius
    const r2 = c.slotRadius
    const len = c.slotLength
    const big = makeCylinder(r1, depth, [0, 0, -depth / 2])
    const stem = makeBox([0, -r2, -depth / 2], [len, r2, depth / 2])
    const tip = makeCylinder(r2, depth, [len, 0, -depth / 2])
    s = big.fuse(stem).fuse(tip)
  } else {
    throw new Error('Unknown sheet cutout type: ' + type)
  }
  if (c.angle) s = s.rotate(c.angle, [0, 0, 0], [0, 0, 1])
  return s
}

function expandPattern(list = []) {
  const out = []
  for (const item of list) {
    const r = item.repeat
    if (!r) {
      out.push(item)
      continue
    }
    const [x0, y0] = item.at ?? [0, 0]
    for (let k = 0; k < r.count; k++) {
      out.push({
        ...item,
        at: [x0 + r.step[0] * k, y0 + r.step[1] * k],
        repeat: undefined,
      })
    }
  }
  return out
}

// Build a formed sheet-metal louver: punched vent slot + raised arched hood fused to the sheet.
function applyLouver(solid, l, t) {
  const len = l.length
  const w = l.width
  const h = l.height
  const dir = l.direction ?? '+Y'
  const rotZ = { '+Y': 0, '-Y': 180, '+X': -90, '-X': 90 }[dir] ?? 0
  const [x, y] = l.at ?? [0, 0]

  // Arch profile in YZ plane: ramps smoothly from y = -w/2 (sheet surface) up to y = +w/2 (raised opening by h).
  const hood = new Sketcher('YZ')
    .movePointerTo([-w / 2, -t / 2])
    .lineTo([-w / 2, t / 2])
    .threePointsArcTo([w / 2, t / 2 + h], [0, t / 2 + h * 0.72])
    .lineTo([w / 2, -t / 2 + h])
    .threePointsArcTo([-w / 2, -t / 2], [0, -t / 2 + h * 0.72])
    .close()
    .extrude(len)
    .translateX(-len / 2)

  // Side cheeks closing left & right ends of the louver dome so it forms a closed sheet hood.
  const cheek = (sideX) =>
    new Sketcher('YZ')
      .movePointerTo([-w / 2, -t / 2])
      .lineTo([w / 2, -t / 2])
      .lineTo([w / 2, t / 2 + h])
      .threePointsArcTo([-w / 2, t / 2], [0, t / 2 + h * 0.72])
      .close()
      .extrude(t)
      .translateX(sideX)

  const form = hood.fuse(cheek(-len / 2)).fuse(cheek(len / 2 - t))
  // Punch vent slot through base sheet directly beneath the raised louver hood.
  const vent = makeBox([-(len / 2 - t), -w / 2 + 0.4, -t * 1.5], [len / 2 - t, w / 2, t * 0.6])
  const placedVent = vent.rotate(rotZ, [0, 0, 0], [0, 0, 1]).translate([x, y, 0])
  const placedForm = form.rotate(rotZ, [0, 0, 0], [0, 0, 1]).translate([x, y, 0])
  return solid.cut(placedVent).fuse(placedForm)
}

export function buildSheet(op) {
  const [W, D] = op.size
  const t = op.thickness
  const rBend = op.bendRadius ?? t
  let solid = makeBox([-W / 2, -D / 2, -t / 2], [W / 2, D / 2, t / 2])

  for (const flange of op.flanges ?? []) {
    const edgeLen = flange.edge === '+X' || flange.edge === '-X' ? D : W
    let f = buildFlangeSolid(edgeLen, t, flange, rBend)
    if (flange.edge === '+X') f = f.translate([W / 2, 0, 0])
    else if (flange.edge === '-X') f = f.rotate(180, [0, 0, 0], [0, 0, 1]).translate([-W / 2, 0, 0])
    else if (flange.edge === '+Y') f = f.rotate(90, [0, 0, 0], [0, 0, 1]).translate([0, D / 2, 0])
    else if (flange.edge === '-Y') f = f.rotate(-90, [0, 0, 0], [0, 0, 1]).translate([0, -D / 2, 0])
    solid = solid.fuse(f)
  }

  for (const l of expandPattern(op.louvers)) solid = applyLouver(solid, l, t)

  for (const c of expandPattern(op.cutouts)) {
    const [cx, cy] = c.at ?? [0, 0]
    solid = solid.cut(makeCutoutSolid(c, t + 6).translate([cx, cy, 0]))
  }
  return solid
}

// True K-factor flat pattern unfolding with bend allowance, bend lines, flat cutout mapping, and bend table.
export function flattenSheet(op) {
  const [W, D] = op.size
  const t = op.thickness
  const rDefault = op.bendRadius ?? t
  const kFactor = op.kFactor ?? 0.44
  const bendLines = []
  const panels = [{ name: 'Fixed Face', rect: [-W / 2, -D / 2, W / 2, D / 2] }]
  const cutouts = []

  let minX = -W / 2,
    maxX = W / 2,
    minY = -D / 2,
    maxY = D / 2

  for (const [idx, fl] of (op.flanges ?? []).entries()) {
    const tag = fl.tag || String.fromCharCode(65 + idx)
    const rIn = fl.bendRadius ?? rDefault
    const rOut = rIn + t
    const angle = fl.angle ?? 90
    const theta = deg(angle)
    const dir = (fl.direction ?? 'down').toUpperCase()
    const ba = theta * (rIn + kFactor * t)
    const sb = rOut * Math.tan(theta / 2)
    const flatLeg = Math.max(0.5, fl.length - sb)
    const hemBA = fl.hem ? Math.PI * ((fl.hem.gap ?? 0.4) / 2 + kFactor * t) : 0
    const hemExtra = fl.hem ? hemBA + fl.hem.length : 0
    const flatSpan = ba + flatLeg + hemExtra
    const inset0 = fl.inset?.[0] ?? 0
    const inset1 = fl.inset?.[1] ?? 0

    let rect, start, end
    if (fl.edge === '+X') {
      const y0 = -D / 2 + inset0,
        y1 = D / 2 - inset1
      rect = [W / 2, y0, W / 2 + flatSpan, y1]
      start = [W / 2 + ba / 2, y0]
      end = [W / 2 + ba / 2, y1]
      maxX = Math.max(maxX, rect[2])
    } else if (fl.edge === '-X') {
      const y0 = -D / 2 + inset1,
        y1 = D / 2 - inset0
      rect = [-W / 2 - flatSpan, y0, -W / 2, y1]
      start = [-W / 2 - ba / 2, y0]
      end = [-W / 2 - ba / 2, y1]
      minX = Math.min(minX, rect[0])
    } else if (fl.edge === '+Y') {
      const x0 = -W / 2 + inset1,
        x1 = W / 2 - inset0
      rect = [x0, D / 2, x1, D / 2 + flatSpan]
      start = [x0, D / 2 + ba / 2]
      end = [x1, D / 2 + ba / 2]
      maxY = Math.max(maxY, rect[3])
    } else {
      const x0 = -W / 2 + inset0,
        x1 = W / 2 - inset1
      rect = [x0, -D / 2 - flatSpan, x1, -D / 2]
      start = [x0, -D / 2 - ba / 2]
      end = [x1, -D / 2 - ba / 2]
      minY = Math.min(minY, rect[1])
    }
    panels.push({ name: 'Flange ' + tag, rect })
    bendLines.push({
      tag,
      edge: fl.edge,
      direction: dir,
      angle,
      innerRadius: rIn,
      kFactor,
      bendAllowance: Number(ba.toFixed(3)),
      flatExtension: Number(flatSpan.toFixed(3)),
      start,
      end,
    })
    if (fl.hem) {
      const hDir = (fl.hem.direction ?? 'in') === 'in' ? dir : dir === 'DOWN' ? 'UP' : 'DOWN'
      const hOff = ba + flatLeg + hemBA / 2
      let hStart, hEnd
      if (fl.edge === '+X') {
        hStart = [W / 2 + hOff, rect[1]]
        hEnd = [W / 2 + hOff, rect[3]]
      } else if (fl.edge === '-X') {
        hStart = [-W / 2 - hOff, rect[1]]
        hEnd = [-W / 2 - hOff, rect[3]]
      } else if (fl.edge === '+Y') {
        hStart = [rect[0], D / 2 + hOff]
        hEnd = [rect[2], D / 2 + hOff]
      } else {
        hStart = [rect[0], -D / 2 - hOff]
        hEnd = [rect[2], -D / 2 - hOff]
      }
      bendLines.push({
        tag: tag + 'H',
        edge: fl.edge,
        direction: hDir,
        angle: 180,
        innerRadius: (fl.hem.gap ?? 0.4) / 2,
        kFactor,
        bendAllowance: Number(hemBA.toFixed(3)),
        flatExtension: Number(hemExtra.toFixed(3)),
        start: hStart,
        end: hEnd,
      })
    }

    // Map flange cutouts onto flat pattern coordinates.
    const yCenter = (inset0 - inset1) / 2
    for (const c of expandPattern(fl.cutouts)) {
      const u = (c.at?.[0] ?? 0) + yCenter
      const v = ba + Math.max(0.2, (c.at?.[1] ?? fl.length / 2) - sb)
      let flatAt
      if (fl.edge === '+X') flatAt = [W / 2 + v, u]
      else if (fl.edge === '-X') flatAt = [-W / 2 - v, -u]
      else if (fl.edge === '+Y') flatAt = [-u, D / 2 + v]
      else flatAt = [u, -D / 2 - v]
      cutouts.push({ ...c, at: flatAt })
    }
  }

  for (const c of expandPattern(op.cutouts)) cutouts.push(c)
  const louvers = expandPattern(op.louvers)

  return {
    thickness: t,
    bendRadius: rDefault,
    kFactor,
    bounds: {
      min: [minX, minY],
      max: [maxX, maxY],
      width: Number((maxX - minX).toFixed(3)),
      height: Number((maxY - minY).toFixed(3)),
    },
    panels,
    bendLines,
    cutouts,
    louvers,
  }
}
