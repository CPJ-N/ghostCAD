import { renderPixels, defaultCamera } from './render.mjs'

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
  fade.addColorStop(0, 'rgba(118,134,155,0.018)')
  fade.addColorStop(0.26, 'rgba(118,134,155,0.125)')
  fade.addColorStop(0.72, 'rgba(118,134,155,0.19)')
  fade.addColorStop(1, 'rgba(118,134,155,0.08)')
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

function shadow(ctx, part, proj, ratio, quick) {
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
    ctx.fillStyle = 'rgba(41,62,91,0.23)'
    ctx.fill()
    ctx.translate(-8 * ratio, -10 * ratio)
  }
  ctx.filter = 'blur(' + Math.round(3 * ratio) + 'px)'
  ctx.fillStyle = 'rgba(33,52,76,0.20)'
  ctx.fill()
  ctx.restore()
}

export function paint(canvas, part, camera = defaultCamera, options = {}) {
  const { width, height } = canvas,
    ratio = options.ratio || 1
  const ctx = canvas.getContext('2d')
  const { pixels, proj, depth } = renderPixels(
    part,
    { ...camera, fit: camera.fit ? camera.fit * ratio : undefined },
    width,
    height,
    options,
  )
  const temp = document.createElement('canvas')
  temp.width = width
  temp.height = height
  const c = temp.getContext('2d')
  c.putImageData(new ImageData(pixels, width, height), 0, 0)
  ctx.clearRect(0, 0, width, height)
  if (!options.thumbnail) {
    const bg = ctx.createLinearGradient(0, 0, 0, height)
    bg.addColorStop(0, '#f7f8fa')
    bg.addColorStop(1, '#f0f2f5')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)
    if (options.grid) grid(ctx, width, height, proj, camera.frame || part, ratio)
    shadow(ctx, part, proj, ratio, options.quick)
  }
  ctx.drawImage(temp, 0, 0)
  return { proj, depth, ratio, width, height }
}
