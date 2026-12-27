// The camera work of the exported videos: one slow turn that loops. Every
// frame is a function of time, so frames can be drawn in any order.
import { defaultCamera, projection } from './render.mjs'
import { spread } from '../cad/explode.mjs'

export const fps = 30
export const seconds = 8
export const frames = fps * seconds
const turn = 2 * Math.PI
const ease = (x) => {
  const t = Math.max(0, Math.min(1, x))
  return t * t * t * (t * (t * 6 - 15) + 10)
}
// Rises between a and b, holds, and falls between c and d.
const pulse = (t, a, b, c, d) => ease((t - a) / (b - a)) * (1 - ease((t - c) / (d - c)))

// The scale and height that keep a part in the picture for the whole turn.
function framing(part, pitch, width, height) {
  let side = 0,
    top = -Infinity,
    bottom = Infinity
  const unit = { yaw: 0, pitch, zoom: 1, panX: -0.5, panY: -0.5, fit: 1, offset: [0, 0] }
  for (let i = 0; i < 24; i++) {
    const { point } = projection(part, { ...unit, yaw: (i / 24) * turn }, 0, 0)
    const [x, y] = point(...part.center)
    const v = part.vertices
    for (let j = 0; j < v.length; j += 3) {
      const [a, b] = point(v[j], v[j + 1], v[j + 2])
      side = Math.max(side, Math.abs(a - x))
      top = Math.max(top, y - b)
      bottom = Math.min(bottom, y - b)
    }
  }
  return {
    center: part.center,
    ground: part.center[2] - part.dimensions[2] / 2,
    middle: (top + bottom) / 2,
    size: Math.max((2 * side) / (width * 0.86), (top - bottom) / (height * 0.78)),
  }
}

export function prepareFilm({ kind, part, pieces, mode, color }, width, height) {
  const pitch = 0.42
  const film = { kind, part, pieces, mode, color, pitch }
  film.start = framing(part, pitch, width, height)
  film.open = kind === 'exploded' ? framing(spread(pieces, 1), pitch, width, height) : film.start
  return film
}

export function filmFrame({ kind, part, pieces, mode, color, pitch, start, open }, t) {
  const exploded = kind === 'exploded'
  const amount = exploded ? pulse(t, 0.07, 0.33, 0.66, 0.92) : 0
  const between = (a, b) => a + (b - a) * amount
  const center = start.center.map((v, i) => between(v, open.center[i]))
  const depth = 2 * (center[2] - between(start.ground, open.ground))
  return {
    part: amount ? spread(pieces, amount) : part,
    camera: {
      ...defaultCamera,
      yaw: defaultCamera.yaw + t * turn,
      pitch,
      fit: 1 / between(start.size, open.size),
      offset: [0, between(start.middle, open.middle)],
      frame: { vertices: [], center, dimensions: [0, 0, depth] },
    },
    options: {
      mode,
      color,
      grid: true,
      // An exploded video keeps the display style. The other one fades into X-ray and back.
      xray: exploded ? Number(mode === 'X-ray') : pulse(t, 0.08, 0.26, 0.74, 0.92),
    },
  }
}
