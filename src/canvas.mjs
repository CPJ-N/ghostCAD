import { featureEdges, renderPixels, defaultCamera } from './render.mjs'

const newCanvas = (width, height) =>
  typeof document === 'undefined'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height })

function path(ctx, p, q) {
  ctx.moveTo(p[0], p[1])
  ctx.lineTo(q[0], q[1])
}

function grid(ctx, w, h, proj, part, ratio) {
  const { point, s } = proj
  const z = part.center[2] - part.dimensions[2] / 2
  if (Math.abs(proj.z.z) < 0.04) return
  let step = 10
  while (step * s < 16 * ratio) step *= 2
  while (step * s > 58 * ratio) step *= 0.5
  const range = step * Math.ceil((w + h) / step / s / Math.max(0.04, Math.abs(proj.z.z)))
  const center = proj.unproject(w / 2, h / 2, 0)
  const off = (z - center[2]) / proj.z.z
  const x = Math.round((center[0] + proj.z.x * off) / step) * step
  const y = Math.round((center[1] + proj.z.y * off) / step) * step
  ctx.save()
  const fade = ctx.createLinearGradient(0, 0, 0, h)
  fade.addColorStop(0, 'rgba(134,134,134,0.018)')
  fade.addColorStop(0.26, 'rgba(134,134,134,0.125)')
  fade.addColorStop(0.72, 'rgba(134,134,134,0.19)')
  fade.addColorStop(1, 'rgba(134,134,134,0.08)')
  ctx.strokeStyle = fade
  ctx.lineWidth = ratio * 0.8
  ctx.beginPath()
  for (let a = -range; a <= range; a += step) {
    path(ctx, point(x + a, y - range, z), point(x + a, y + range, z))
    path(ctx, point(x - range, y + a, z), point(x + range, y + a, z))
  }
  ctx.stroke()
  ctx.restore()
}

function hull(points) {
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (points) => {
    const out = []
    for (const p of points) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop()
      out.push(p)
    }
    out.pop()
    return out
  }
  return half(points).concat(half(points.reverse()))
}

function shadow(ctx, part, proj, ratio, quick, dark) {
  if (proj.z.z < 0.02) return
  const v = part.vertices
  const base = part.center[2] - part.dimensions[2] / 2
  const points = []
  const stride = 3 * Math.max(1, Math.floor(v.length / 6000))
  for (let i = 0; i < v.length; i += stride) points.push(proj.point(v[i], v[i + 1], base))
  const outline = hull(points)
  if (outline.length < 3) return
  ctx.save()
  ctx.beginPath()
  for (const p of outline) ctx.lineTo(p[0], p[1])
  ctx.closePath()
  if (!quick) {
    ctx.filter = 'blur(' + Math.round(14 * ratio) + 'px)'
    ctx.translate(8 * ratio, 10 * ratio)
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.45)' : 'rgba(41,62,91,0.23)'
    ctx.fill()
    ctx.translate(-8 * ratio, -10 * ratio)
  }
  ctx.filter = 'blur(' + Math.round(3 * ratio) + 'px)'
  ctx.fillStyle = dark ? 'rgba(0,0,0,0.32)' : 'rgba(33,52,76,0.20)'
  ctx.fill()
  ctx.restore()
}

// Inner and hidden edges stay visible through an X-ray.
function xrayEdges(ctx, part, proj, ratio, section, dark) {
  const axis = 'XYZ'.indexOf(section?.axis)
  const cutAt = section && part.center[axis] + (section.position - 0.5) * part.dimensions[axis]
  ctx.save()
  ctx.beginPath()
  for (const edge of featureEdges(part)) {
    if (section && edge.some((p) => (p[axis] - cutAt) * (section.flip ? -1 : 1) > 0.01)) continue
    path(ctx, proj.point(...edge[0]), proj.point(...edge[1]))
  }
  ctx.lineWidth = ratio * 0.9
  ctx.lineCap = 'round'
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.65)' : 'rgba(25,25,25,0.5)'
  ctx.stroke()
  ctx.restore()
}

export function paint(canvas, part, camera = defaultCamera, options = {}) {
  const { width, height } = canvas,
    ratio = options.ratio || 1
  const ctx = canvas.getContext('2d')
  const xray = options.xray ?? Number(options.mode === 'X-ray')
  // While one style fades into the other, both are drawn.
  const layers = [
    ...(xray ? [{ mode: 'X-ray', alpha: 1 }] : []),
    ...(xray < 1 ? [{ mode: options.mode === 'X-ray' ? 'Shaded' : options.mode, alpha: 1 - xray }] : []),
  ].map((layer) => {
    const view = { ...camera, fit: camera.fit ? camera.fit * ratio : undefined }
    const image = renderPixels(part, view, width, height, { ...options, mode: layer.mode })
    const canvas = newCanvas(width, height)
    canvas.getContext('2d').putImageData(new ImageData(image.pixels, width, height), 0, 0)
    return { ...layer, ...image, canvas }
  })
  const { proj, depth } = layers[0]
  ctx.clearRect(0, 0, width, height)
  if (!options.thumbnail) {
    const bg = ctx.createLinearGradient(0, 0, 0, height)
    bg.addColorStop(0, options.dark ? '#202022' : '#f7f8fa')
    bg.addColorStop(1, options.dark ? '#141415' : '#f0f2f5')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)
    if (options.grid) grid(ctx, width, height, proj, camera.frame || part, ratio)
    // Light passes through, and a dark shadow behind would hide the inside.
    ctx.globalAlpha = 1 - 0.75 * xray
    shadow(ctx, part, proj, ratio, options.quick, options.dark)
    ctx.globalAlpha = 1
  }
  for (const layer of layers) {
    ctx.globalAlpha = layer.alpha
    ctx.drawImage(layer.canvas, 0, 0)
    if (layer.mode === 'X-ray' && !options.thumbnail)
      xrayEdges(ctx, part, proj, ratio, options.section, options.dark)
  }
  ctx.globalAlpha = 1
  return { proj, depth, ratio, width, height }
}
