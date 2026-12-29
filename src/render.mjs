// Orthographic, depth-buffered CAD renderer. It also runs without WebGL, e.g. in
// a desktop webview, on a remote desktop or when creating project thumbnails.
import { Vector3 } from 'three/src/math/Vector3.js'

export const defaultCamera = { yaw: 0.56, pitch: 0.49, zoom: 1, panX: 0, panY: 0 }
export const views = {
  '3D view': [defaultCamera.yaw, defaultCamera.pitch],
  Isometric: [Math.PI / 4, Math.asin(1 / Math.sqrt(3))],
  Front: [0, 0],
  Back: [Math.PI, 0],
  Right: [Math.PI / 2, 0],
  Left: [-Math.PI / 2, 0],
  Top: [0, Math.PI / 2],
  Bottom: [0, -Math.PI / 2],
}

export function basis({ yaw, pitch }) {
  const right = new Vector3(Math.cos(yaw), Math.sin(yaw), 0)
  const eye = new Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch))
  const up = eye.clone().cross(right)
  return [right, up, eye]
}

// Use both versions' world-space bounds for a physically meaningful wipe.
export function combinedFrame(a, b) {
  const vertices = new Float32Array(a.vertices.length + b.vertices.length)
  vertices.set(a.vertices)
  vertices.set(b.vertices, a.vertices.length)
  const min = a.center.map((v, i) => Math.min(v - a.dimensions[i] / 2, b.center[i] - b.dimensions[i] / 2))
  const max = a.center.map((v, i) => Math.max(v + a.dimensions[i] / 2, b.center[i] + b.dimensions[i] / 2))
  return { vertices, center: min.map((v, i) => (v + max[i]) / 2), dimensions: min.map((v, i) => max[i] - v) }
}

export function projection(part, camera, width, height, fill = 0.675) {
  const { vertices: v, center } = camera.frame || part
  const [x, y, z] = basis(camera)
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity
  for (let i = 0; i < v.length; i += 3) {
    const u = v[i] * x.x + v[i + 1] * x.y + v[i + 2] * x.z,
      w = v[i] * y.x + v[i + 1] * y.y + v[i + 2] * y.z
    x0 = Math.min(x0, u)
    x1 = Math.max(x1, u)
    y0 = Math.min(y0, w)
    y1 = Math.max(y1, w)
  }
  const scale = camera.fit || Math.min((width * fill) / (x1 - x0), (height * fill) / (y1 - y0))
  const s = scale * camera.zoom
  const origin = new Vector3(...center)
  const dx = camera.offset?.[0] ?? (x0 + x1) / 2 - x.dot(origin)
  const dy = camera.offset?.[1] ?? (y0 + y1) / 2 - y.dot(origin)
  const cx = width * (0.5 + camera.panX) - (x.dot(origin) + dx) * s
  const cy = height * (0.5 + camera.panY) + (y.dot(origin) + dy) * s
  function point(a, b, c) {
    return [
      cx + s * (a * x.x + b * x.y + c * x.z),
      cy - s * (a * y.x + b * y.y + c * y.z),
      s * (a * z.x + b * z.y + c * z.z),
    ]
  }
  function unproject(u, v, depth) {
    return x
      .clone()
      .multiplyScalar((u - cx) / s)
      .addScaledVector(y, (cy - v) / s)
      .addScaledVector(z, depth / s)
      .toArray()
  }
  return { point, unproject, x, y, z, scale, s, offset: [dx, dy] }
}

const palettes = {
  Blue: [
    [11, 33, 83],
    [52, 114, 202],
    [170, 211, 255],
  ],
  Silver: [
    [48, 48, 48],
    [162, 162, 162],
    [249, 249, 249],
  ],
  Graphite: [
    [27, 27, 27],
    [84, 84, 84],
    [170, 170, 170],
  ],
  Copper: [
    [70, 30, 18],
    [189, 101, 56],
    [255, 219, 169],
  ],
  Sage: [
    [20, 53, 50],
    [65, 136, 123],
    [173, 229, 206],
  ],
  Steel: [
    [42, 48, 56],
    [136, 148, 162],
    [232, 238, 246],
  ],
  Brass: [
    [68, 52, 16],
    [186, 152, 68],
    [252, 232, 158],
  ],
  Gold: [
    [82, 58, 12],
    [212, 172, 52],
    [255, 240, 172],
  ],
  Red: [
    [78, 16, 18],
    [194, 54, 48],
    [255, 172, 164],
  ],
  Clear: [
    [140, 174, 204],
    [214, 234, 248],
    [252, 254, 255],
  ],
  Smoke: [
    [34, 40, 48],
    [98, 108, 122],
    [194, 204, 216],
  ],
}
const defaultOpacity = { Clear: 0.34, Smoke: 0.48 }
export const finishes = ['Blue', 'Silver', 'Graphite', 'Copper', 'Sage']
const clamp = (a, lo = 0, hi = 1) => Math.max(lo, Math.min(a, hi))

function resolveMaterial(material, fallback = 'Blue') {
  if (!material) return { palette: palettes[fallback] || palettes.Blue, opacity: 1 }
  if (typeof material === 'string') {
    return { palette: palettes[material] || palettes[fallback] || palettes.Blue, opacity: defaultOpacity[material] ?? 1 }
  }
  const hex = material.color || '#3472ca'
  const r = parseInt(hex.slice(1, 3), 16),
    g = parseInt(hex.slice(3, 5), 16),
    b = parseInt(hex.slice(5, 7), 16)
  const palette = [
    [Math.round(r * 0.3), Math.round(g * 0.3), Math.round(b * 0.3)],
    [r, g, b],
    [Math.round(r + (255 - r) * 0.65), Math.round(g + (255 - g) * 0.65), Math.round(b + (255 - b) * 0.65)],
  ]
  return { palette, opacity: material.opacity ?? 1 }
}

function rasterInto(mesh, proj, w, h, section, state, id = 0, partBounds = null) {
  const { vertices: v, normals: n, triangles: t } = mesh
  const { d, nx, ny, nz, back, mat } = state
  const p = new Float32Array(v.length)
  const axis = section ? 'XYZ'.indexOf(section.axis) : -1
  const cutSign = section?.flip ? -1 : 1
  const bounds = partBounds || mesh
  const cutAt = section
    ? bounds.center[axis] - bounds.dimensions[axis] / 2 + section.position * bounds.dimensions[axis]
    : 0
  for (let i = 0; i < v.length; i += 3) {
    const a = proj.point(v[i], v[i + 1], v[i + 2])
    p[i] = a[0]
    p[i + 1] = a[1]
    p[i + 2] = a[2]
  }
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3,
      b = t[i + 1] * 3,
      c = t[i + 2] * 3
    let sa = 0,
      sb = 0,
      sc = 0
    if (section) {
      sa = (v[a + axis] - cutAt) * cutSign
      sb = (v[b + axis] - cutAt) * cutSign
      sc = (v[c + axis] - cutAt) * cutSign
      if (sa > 0 && sb > 0 && sc > 0) continue
    }
    const ax = p[a],
      ay = p[a + 1],
      bx = p[b],
      by = p[b + 1],
      cx = p[c],
      cy = p[c + 1]
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))),
      x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)))
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))),
      y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy)))
    if (x0 > x1 || y0 > y1) continue
    const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    if (Math.abs(det) < 1e-8) continue
    const ux = (cy - ay) / det,
      uy = (ax - cx) / det,
      vx = (ay - by) / det,
      vy = (bx - ax) / det
    for (let y = y0; y <= y1; y++) {
      let u = (x0 - ax) * ux + (y - ay) * uy,
        v2 = (x0 - ax) * vx + (y - ay) * vy
      for (let j = y * w + x0, end = y * w + x1; j <= end; j++, u += ux, v2 += vx) {
        const f = 1 - u - v2
        if (u < -0.00001 || v2 < -0.00001 || f < -0.00001) continue
        if (section && f * sa + u * sb + v2 * sc > 0) continue
        const depth = f * p[a + 2] + u * p[b + 2] + v2 * p[c + 2]
        if (depth < d[j]) continue
        d[j] = depth
        nx[j] = f * n[a] + u * n[b] + v2 * n[c]
        ny[j] = f * n[a + 1] + u * n[b + 1] + v2 * n[c + 1]
        nz[j] = f * n[a + 2] + u * n[b + 2] + v2 * n[c + 2]
        if (back) back[j] = nx[j] * proj.z.x + ny[j] * proj.z.y + nz[j] * proj.z.z < 0 ? 1 : 0
        if (mat) mat[j] = id
      }
    }
  }
}

function raster(part, proj, w, h, section) {
  const state = {
    d: new Float32Array(w * h).fill(-Infinity),
    nx: new Float32Array(w * h),
    ny: new Float32Array(w * h),
    nz: new Float32Array(w * h),
    back: section ? new Uint8Array(w * h) : null,
    mat: null,
  }
  rasterInto(part, proj, w, h, section, state)
  return state
}

// The lines where two faces meet at a real corner. Faces do not share vertices
// in the mesh, so match their borders by position and compare the normals.
const edgeCache = new WeakMap()
export function featureEdges(part) {
  if (part.pieces)
    return part.pieces.flatMap((piece) => {
      const by = piece.offset.map((v) => v * part.amount)
      return featureEdges(piece).map((edge) => edge.map((p) => p.map((v, i) => v + by[i])))
    })
  if (edgeCache.has(part)) return edgeCache.get(part)
  const { vertices: v, normals: n, triangles: t } = part
  const at = (i) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]
  const name = (i) =>
    at(i)
      .map((x) => Math.round(x * 1000))
      .join()
  const borders = new Map()
  for (let i = 0; i < t.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = t[i + k],
        b = t[i + ((k + 1) % 3)],
        key = Math.min(a, b) + ' ' + Math.max(a, b)
      if (borders.has(key)) borders.set(key, null)
      else borders.set(key, [a, b])
    }
  const lines = new Map()
  for (const border of borders.values()) {
    if (!border) continue
    const [a, b] = border
    const ends = [name(a), name(b)]
    if (ends[0] === ends[1]) continue
    const key = ends.sort().join(' ')
    const first = lines.get(key)
    if (!first) lines.set(key, { a, b, sharp: true })
    else {
      const other = name(first.a) === name(a) ? first.a : first.b
      first.sharp =
        n[a * 3] * n[other * 3] + n[a * 3 + 1] * n[other * 3 + 1] + n[a * 3 + 2] * n[other * 3 + 2] < 0.94
    }
  }
  const edges = [...lines.values()].filter((l) => l.sharp).map((l) => [at(l.a), at(l.b)])
  edgeCache.set(part, edges)
  return edges
}

// How much a part would absorb along each line of sight: its thickness there,
// plus a little for each surface, more where it is seen edge-on.
function xrayPixels(part, camera, w, h, { color = 'Blue', fill, section, dark: darkBackground }) {
  const proj = projection(part, camera, w, h, fill)
  const { vertices: v, triangles: t } = part
  const depth = new Float32Array(w * h).fill(-Infinity)
  const thickness = new Float32Array(w * h),
    surface = new Float32Array(w * h)
  const p = new Float32Array(v.length)
  for (let i = 0; i < v.length; i += 3) p.set(proj.point(v[i], v[i + 1], v[i + 2]), i)
  const axis = section ? 'XYZ'.indexOf(section.axis) : 0
  const side = section?.flip ? -1 : 1
  const cutAt = section && part.center[axis] + (section.position - 0.5) * part.dimensions[axis]
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3].sort(
      (m, n) => p[m + 1] - p[n + 1] || p[m] - p[n],
    )
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2],
      vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2]
    const det = ux * vy - uy * vx
    if (!det) continue
    const dx = (uz * vy - uy * vz) / det,
      dy = (ux * vz - uz * vx) / det
    // Facing comes from the winding of the triangle, not from its sorted order.
    const [q, r, s] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]
    const front = (p[r] - p[q]) * (p[s + 1] - p[q + 1]) - (p[r + 1] - p[q + 1]) * (p[s] - p[q]) < 0 ? 1 : -1
    const absorb = Math.min(8, Math.hypot(dx, dy, 1))
    const [sa, sb, sc] = section ? [a, b, c].map((k) => (v[k + axis] - cutAt) * side) : [0, 0, 0]
    const first = Math.max(0, Math.ceil(p[a + 1])),
      end = Math.min(h, Math.ceil(p[c + 1]))
    // Half-open spans between the same end points for both neighbors of an
    // edge, so that every pixel is counted exactly once for each surface.
    for (let y = first; y < end; y++) {
      const long = p[a] + ((y - p[a + 1]) / vy) * vx
      const short =
        y < p[b + 1]
          ? p[a] + ((y - p[a + 1]) / uy) * ux
          : p[b] + ((y - p[b + 1]) / (p[c + 1] - p[b + 1])) * (p[c] - p[b])
      const x1 = Math.min(w, Math.ceil(Math.max(long, short)))
      for (let x = Math.max(0, Math.ceil(Math.min(long, short))); x < x1; x++) {
        if (section) {
          const f = ((x - p[a]) * vy - (y - p[a + 1]) * vx) / det,
            g = (ux * (y - p[a + 1]) - uy * (x - p[a])) / det
          if ((1 - f - g) * sa + f * sb + g * sc > 0) continue
        }
        const z = p[a + 2] + (x - p[a]) * dx + (y - p[a + 1]) * dy
        const j = y * w + x
        thickness[j] += z * front
        surface[j] += absorb
        if (z > depth[j]) depth[j] = z
      }
    }
  }
  const [dark, mid] = palettes[color] || palettes.Blue
  const pixels = new Uint8ClampedArray(w * h * 4)
  const reach = (part.pieces ? Math.max(...part.pieces[0].whole) : Math.max(...part.dimensions)) * proj.s
  for (let j = 0; j < surface.length; j++) {
    if (!surface[j]) continue
    // A cut-open part has no closed thickness, so use its surfaces alone.
    const solid = section ? 0 : clamp(thickness[j] / reach, 0, 1.8)
    const tau = 1.05 * solid + (section ? 0.13 : 0.045) * surface[j]
    const tone = clamp(tau / 2.4)
    // A denser region should be brighter against a dark canvas.
    for (let k = 0; k < 3; k++) {
      const shade = mid[k] + (dark[k] - mid[k]) * tone
      pixels[j * 4 + k] = darkBackground ? mid[k] + (255 - shade) * 0.46 : shade
    }
    pixels[j * 4 + 3] = 255 * (1 - Math.exp(-tau))
  }
  return { pixels, proj, depth }
}

function samples(radius, count) {
  const result = []
  for (let i = 0; i < count; i++) {
    const r = 1.5 + radius * ((i + 1) / count) ** 1.75
    const x = Math.round(r * Math.cos(i * 2.39996)),
      y = Math.round(r * Math.sin(i * 2.39996))
    result.push([x, y, x * x + y * y])
  }
  return result
}

export function renderPixels(part, camera, width, height, options = {}) {
  const { mode = 'Shaded', color = 'Blue', fill, quick = false, section = null } = options
  const activeSection = section && section.position >= 0 && section.position < 1 ? section : null
  if (mode === 'X-ray')
    return xrayPixels(part, camera, width, height, {
      color,
      fill,
      section: activeSection,
      dark: options.dark,
    })
  const proj = projection(part, camera, width, height, fill)
  const { x: right, y: up, z: eye } = proj
  const multi = Array.isArray(part.meshes) && part.meshes.length > 0
  const resolved = multi ? part.meshes.map((m) => resolveMaterial(m.material, color)) : null
  const opaqueMeshes = multi ? part.meshes.map((m, i) => ({ m, i, ...resolved[i] })).filter((x) => x.opacity >= 0.99) : []
  const glassMeshes = multi ? part.meshes.map((m, i) => ({ m, i, ...resolved[i] })).filter((x) => x.opacity < 0.99) : []

  let d, nx, ny, nz, back, mat
  if (multi) {
    const state = {
      d: new Float32Array(width * height).fill(-Infinity),
      nx: new Float32Array(width * height),
      ny: new Float32Array(width * height),
      nz: new Float32Array(width * height),
      back: activeSection ? new Uint8Array(width * height) : null,
      mat: new Uint16Array(width * height),
    }
    for (const item of opaqueMeshes) rasterInto(item.m, proj, width, height, activeSection, state, item.i, part)
    ;({ d, nx, ny, nz, back, mat } = state)
  } else {
    ;({ d, nx, ny, nz, back } = raster(part, proj, width, height, activeSection))
  }

  const pixels = new Uint8ClampedArray(width * height * 4)
  const fallbackPalette = palettes[color] || palettes.Blue
  const radius = clamp(Math.min(...part.dimensions) * proj.s * 0.16, 10, 100)
  const kernel = samples(radius, quick ? 0 : 24)
  const wire = mode === 'Edges'
  const ink = mode === 'Drawing'
  const edges = wire || ink
  const maxD = Math.max(...part.dimensions) * proj.s
  const depthOrigin = proj.point(...part.center)[2]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const j = y * width + x,
        z = d[j]
      if (z === -Infinity) continue
      const inside = back ? back[j] === 1 : false
      const sgn = inside ? -1 : 1
      const a = nx[j] * sgn,
        b = ny[j] * sgn,
        c = nz[j] * sgn
      const u = a * right.x + b * right.y,
        v = a * up.x + b * up.y + c * up.z,
        w = a * eye.x + b * eye.y + c * eye.z
      const facing = Math.max(0.07, w)
      let ao = 0
      for (let k = 0; k < kernel.length; k++) {
        const sample = kernel[k],
          dx = sample[0],
          dy = sample[1]
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue
        const dz = d[j + dy * width + dx] - z
        if (Math.abs(dz) > radius * 2) continue
        const dot = dx * u - dy * v + dz * w
        if (dot > 0)
          ao += Math.max(0, dot / Math.sqrt(sample[2] + dz * dz) - 0.03) * (1 - Math.abs(dz) / (radius * 2))
      }
      ao = clamp((ao / 24) * 1.9, 0, 0.74)
      let outline = 0
      if (!quick || edges || activeSection)
        for (let k = 0; k < 4; k++) {
          const nx2 = x + (k === 0 ? -1 : k === 1 ? 1 : 0)
          const ny2 = y + (k === 2 ? 1 : k === 3 ? -1 : 0)
          if (nx2 < 0 || nx2 >= width || ny2 < 0 || ny2 >= height) continue
          const j2 = ny2 * width + nx2
          if (d[j2] === -Infinity || Math.abs(d[j2] - z) > 2.4 / facing) {
            outline = 1
            break
          }
          if (back && back[j2] !== back[j]) {
            outline = 1
            break
          }
          if (mat && mat[j2] !== mat[j]) {
            outline = Math.max(outline, 0.85)
            continue
          }
          if (a * nx[j2] * sgn + b * ny[j2] * sgn + c * nz[j2] * sgn < 0.91) outline = Math.max(outline, 0.74)
        }
      if (inside && !ink) {
        const hatch = (x + y) % 9 < 2 ? 0.84 : 1
        const tone = (0.62 + 0.25 * clamp(w)) * (1 - ao * 0.55) * (1 - outline * 0.45) * hatch
        pixels[j * 4] = 232 * tone
        pixels[j * 4 + 1] = 100 * tone
        pixels[j * 4 + 2] = 123 * tone
        pixels[j * 4 + 3] = 255
        continue
      }
      // Two broad studio lights and a narrow grazing reflection give the
      // machined edges and cylindrical faces independent highlights.
      const [dark, mid, bright] = mat ? resolved[mat[j]].palette : fallbackPalette
      const rim = Math.max(0, 1 - w)
      const key = clamp(-0.48 * u + 0.74 * v + 0.47 * w)
      const side = clamp(0.89 * u + 0.36 * v + 0.24 * w)
      const spec =
        clamp(-0.34 * u + 0.46 * v + 0.82 * w) ** 16 * 0.34 +
        clamp(0.87 * u + 0.26 * v + 0.42 * w) ** 20 * 0.27 +
        rim ** 4 * 0.25
      const level = clamp(
        0.2 +
          0.5 * key +
          0.19 * side +
          0.11 * c +
          (0.095 * (z - depthOrigin)) / maxD +
          0.11 * (0.5 - x / width) +
          0.11 * (0.5 - y / height) -
          0.045 * u,
      )
      const mix = level < 0.5 ? 2 * level : 2 * level - 1
      const low = level < 0.5 ? dark : mid,
        high = level < 0.5 ? mid : bright
      const shade = (1 - ao) * (1 - outline * (edges ? 0.89 : 0.31))
      for (let k = 0; k < 3; k++) {
        const base = low[k] + (high[k] - low[k]) * mix
        pixels[j * 4 + k] = ink ? 246 - outline * 206 - ao * 28 + k * 2 : (base + (255 - base) * spec) * shade
      }
      pixels[j * 4 + 3] = 255
    }

  // Translucent/clear components blend cleanly over the opaque depth buffer.
  for (const item of glassMeshes) {
    const gState = {
      d: new Float32Array(width * height).fill(-Infinity),
      nx: new Float32Array(width * height),
      ny: new Float32Array(width * height),
      nz: new Float32Array(width * height),
      back: null,
      mat: null,
    }
    rasterInto(item.m, proj, width, height, activeSection, gState, item.i, part)
    const [dark, mid, bright] = item.palette
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const j = y * width + x,
          gz = gState.d[j]
        if (gz === -Infinity || gz < d[j]) continue
        const a = gState.nx[j],
          b = gState.ny[j],
          c = gState.nz[j]
        const u = a * right.x + b * right.y,
          v = a * up.x + b * up.y + c * up.z,
          w = Math.abs(a * eye.x + b * eye.y + c * eye.z)
        const rim = Math.max(0, 1 - w)
        const key = clamp(-0.48 * u + 0.74 * v + 0.47 * w)
        const spec = clamp(-0.34 * u + 0.46 * v + 0.82 * w) ** 18 * 0.55 + rim ** 3 * 0.45
        const level = clamp(0.25 + 0.55 * key + 0.2 * rim)
        const mix = level < 0.5 ? 2 * level : 2 * level - 1
        const low = level < 0.5 ? dark : mid,
          high = level < 0.5 ? mid : bright
        const alpha = clamp(item.opacity + rim * 0.38 + spec * 0.25, 0.08, 0.92)
        const dstA = pixels[j * 4 + 3] / 255
        const outA = alpha + dstA * (1 - alpha)
        for (let k = 0; k < 3; k++) {
          const base = low[k] + (high[k] - low[k]) * mix
          const src = Math.min(255, base + (255 - base) * spec)
          pixels[j * 4 + k] = (src * alpha + pixels[j * 4 + k] * dstA * (1 - alpha)) / outA
        }
        pixels[j * 4 + 3] = Math.round(outA * 255)
        if (gz > d[j]) d[j] = gz
      }
  }
  return { pixels, proj, depth: d }
}
