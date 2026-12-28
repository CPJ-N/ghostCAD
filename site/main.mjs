import { defaultCamera, renderPixels } from '../src/render.mjs'
import { fromSample } from '../src/kernel.mjs'

const model = document.querySelector('#model')
const camera = { ...defaultCamera }
const modes = document.querySelectorAll('[data-mode]')
let mode = 'Shaded'
let drag
let frame

function draw(canvas, part, view, options, scale) {
  canvas.width = Math.round(canvas.clientWidth * scale)
  canvas.height = Math.round(canvas.clientHeight * scale)
  const ctx = canvas.getContext('2d')
  const { pixels, proj } = renderPixels(part, view, canvas.width, canvas.height, options)
  ctx.putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0)
  return { ctx, proj }
}

// Project the edges of the base in the same coordinate system as the solid.
function dimensions({ ctx, proj }, canvas = model) {
  const unit = ctx.canvas.width / 620
  ctx.scale(unit, unit)
  const style = getComputedStyle(canvas)
  ctx.fillStyle = ctx.strokeStyle = style.getPropertyValue('--accent').trim()
  const size = Math.max(14, (12 * 620) / canvas.clientWidth)
  ctx.font = '500 ' + size + 'px Barlow, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  const point = (...args) => proj.point(...args).map((value) => value / unit)
  function line(x, y, endX, endY) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(endX, endY)
    ctx.stroke()
  }
  function measure([x, y], [x2, y2], label) {
    const length = Math.hypot(x2 - x, y2 - y)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(Math.atan2(y2 - y, x2 - x))
    const gap = ctx.measureText(label).width / 2 + 8
    line(0, 9, 0, 42)
    line(length, 9, length, 42)
    line(0, 35, length / 2 - gap, 35)
    line(length / 2 + gap, 35, length, 35)
    for (const [end, delta] of [
      [0, 8],
      [length, -8],
    ]) {
      ctx.beginPath()
      ctx.moveTo(end, 35)
      ctx.lineTo(end + delta, 32.5)
      ctx.lineTo(end + delta, 37.5)
      ctx.fill()
    }
    ctx.fillText(label, length / 2, 35)
    ctx.restore()
  }
  measure(point(-73, -45, 0), point(73, -45, 0), '146 mm')
  measure(point(73, -45, 0), point(73, 45, 0), '90 mm')
  const [x, y] = point(-14.14, 4, 71.14)
  ctx.save()
  ctx.lineWidth = 2.5
  ctx.strokeStyle = style.getPropertyValue('--page').trim()
  line(x, y, 135, 69)
  ctx.restore()
  line(x, y, 135, 69)
  line(135, 69, 56, 69)
  ctx.beginPath()
  ctx.arc(x, y, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = style.getPropertyValue('--page').trim()
  ctx.stroke()
  ctx.fillText('Ø40 mm', 95, 52)
}

function render() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    const view = draw(
      model,
      fromSample('mount'),
      camera,
      { mode, dark: true, color: 'Silver', fill: 0.79, quick: !!drag },
      drag ? 1 : 2,
    )
    if (!drag && camera.yaw === defaultCamera.yaw && camera.pitch === defaultCamera.pitch) dimensions(view)
  })
}
function rotate(dx, dy) {
  camera.yaw += dx
  camera.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, camera.pitch + dy))
  render()
}
function reset() {
  Object.assign(camera, defaultCamera)
  render()
}
model.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return
  model.setPointerCapture(e.pointerId)
  drag = e
}
model.onpointermove = (e) => {
  if (drag?.pointerId !== e.pointerId) return
  rotate((drag.clientX - e.clientX) / 110, (e.clientY - drag.clientY) / 110)
  drag = e
}
model.onlostpointercapture = () => {
  drag = null
  render()
}
model.onkeydown = (e) => {
  const move = { ArrowRight: [-0.15, 0], ArrowLeft: [0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] }
  if (e.key === 'Home') reset()
  else if (Object.hasOwn(move, e.key)) rotate(...move[e.key])
  else return
  e.preventDefault()
}
document.querySelector('#reset').onclick = reset
for (const button of modes)
  button.onclick = () => {
    mode = button.dataset.mode
    for (const other of modes) other.setAttribute('aria-pressed', other === button)
    render()
  }
new ResizeObserver(render).observe(model)

// The same part through the design conversation. Each stage is drawn once, then
// a wipe reveals the next one, like the version comparison in the app.
const stage = document.querySelector('#stage')
const state = document.querySelector('#state')
const steps = document.querySelectorAll('[data-stage]')
const stages = [
  { part: 'original', mode: 'Shaded', label: 'Version 1' },
  { part: 'mount', mode: 'Shaded', label: 'Version 2' },
  { part: 'mount', mode: 'X-ray', label: 'Version 2, X-ray' },
  { part: 'mount', mode: 'Drawing', label: 'Version 2, 146 × 90 × 104 mm' },
]
const still = matchMedia('(prefers-reduced-motion: reduce)')
let layers = []
let current = 0
let wipe
function layer(index) {
  if (!layers[index]) {
    const canvas = document.createElement('canvas')
    const { part, mode } = stages[index]
    // Only elements on the page have a size, so give this one the size of the stage.
    for (const side of ['clientWidth', 'clientHeight'])
      Object.defineProperty(canvas, side, { value: stage[side] })
    const options = { mode, dark: true, color: 'Silver', fill: 0.79 }
    const view = draw(canvas, fromSample(part), defaultCamera, options, 2)
    // An X-ray is translucent. Draw it over itself so that it stands out from the page.
    if (mode === 'X-ray') view.ctx.drawImage(canvas, 0, 0)
    if (index === 3) dimensions(view, stage)
    layers[index] = canvas
  }
  return layers[index]
}
function show(next, animate) {
  cancelAnimationFrame(wipe)
  const from = layer(current)
  const to = layer(next)
  // Scrolling back wipes in the other direction.
  const back = next < current
  current = next
  state.textContent = stages[next].label
  for (const step of steps) step.classList.toggle('on', +step.dataset.stage === next)
  const { width, height } = to
  stage.width = width
  stage.height = height
  const ctx = stage.getContext('2d')
  const start = performance.now()
  const tick = (now) => {
    const t = animate && !still.matches ? Math.min(1, Math.max(0, now - start) / 700) : 1
    const eased = 1 - (1 - t) ** 3
    const x = Math.round(width * (back ? 1 - eased : eased))
    const [left, right] = back ? [from, to] : [to, from]
    ctx.clearRect(0, 0, width, height)
    if (x > 0) ctx.drawImage(left, 0, 0, x, height, 0, 0, x, height)
    if (x < width) ctx.drawImage(right, x, 0, width - x, height, x, 0, width - x, height)
    if (t === 1) return
    ctx.fillStyle = '#fff'
    ctx.fillRect(x - 1, 0, 2, height)
    wipe = requestAnimationFrame(tick)
  }
  tick(start)
}
let near = false
const progress = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries)
      if (isIntersecting && +target.dataset.stage !== current) show(+target.dataset.stage, true)
  },
  { rootMargin: '-60% 0px -39% 0px' },
)
new IntersectionObserver(
  ([{ isIntersecting }], observer) => {
    if (!isIntersecting) return
    observer.disconnect()
    near = true
    show(current)
    for (const step of steps) progress.observe(step)
  },
  { rootMargin: '400px' },
).observe(stage)
new ResizeObserver(() => {
  layers = []
  if (near) show(current)
}).observe(stage)

// Example parts turn into line drawings while they are pointed at.
const seen = new Set()
function drawExample(canvas, mode = 'Shaded') {
  if (!seen.has(canvas)) return
  const view = { ...defaultCamera, pitch: 0.62 }
  draw(canvas, fromSample(canvas.dataset.part), view, { mode, dark: true, color: 'Silver', fill: 0.74 }, 2)
}
const gallery = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue
      seen.add(target)
      drawExample(target)
      gallery.unobserve(target)
    }
  },
  { rootMargin: '300px' },
)
const resized = new ResizeObserver((entries) => entries.forEach(({ target }) => drawExample(target)))
for (const canvas of document.querySelectorAll('[data-part]')) {
  gallery.observe(canvas)
  resized.observe(canvas)
  const card = canvas.closest('article')
  card.onpointerenter = (e) => e.pointerType === 'mouse' && drawExample(canvas, 'Drawing')
  card.onpointerleave = (e) => e.pointerType === 'mouse' && drawExample(canvas)
}
// Dimension text is part of the picture, so draw it again in the right typeface.
document.fonts.load('500 16px Barlow').then(() => {
  render()
  layers = []
  if (near) show(current)
})

const menu = document.querySelector('#menu')
const nav = document.querySelector('#nav')
function toggle(open) {
  nav.classList.toggle('open', open)
  menu.setAttribute('aria-expanded', open)
}
menu.onclick = () => toggle(!nav.classList.contains('open'))
nav.onclick = () => toggle(false)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    toggle(false)
    menu.focus()
  }
})

const tabs = document.querySelectorAll('[data-command]')
for (const tab of tabs)
  tab.onclick = () => {
    for (const other of tabs) other.setAttribute('aria-pressed', other === tab)
    document.querySelector('#command').textContent = tab.dataset.command
    document.querySelector('#launch').textContent =
      tab.dataset.command === 'dev'
        ? 'Open http://127.0.0.1:3210 in your browser.'
        : 'The desktop app opens automatically.'
  }
const feedback = document.querySelector('#copy span')
let timer
document.querySelector('#copy').onclick = async () => {
  const code = document.querySelector('code')
  try {
    await navigator.clipboard.writeText(code.textContent)
    feedback.textContent = 'Copied'
  } catch {
    window.getSelection().selectAllChildren(code)
    feedback.textContent = 'Selected'
  }
  clearTimeout(timer)
  timer = setTimeout(() => {
    feedback.textContent = 'Copy'
  }, 2500)
}
