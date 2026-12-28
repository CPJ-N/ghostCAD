import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronsLeftRight,
  Table2,
  FlipHorizontal2,
  Slice,
  X,
  Box,
  BoxSelect,
  ChevronDown,
  Grid2X2,
  Hand,
  Maximize,
  Minimize,
  Minus,
  Orbit,
  Plus,
  Scan,
  Ruler,
  ChevronUp,
  PenTool,
  RotateCcw,
  CircleHelp,
  LoaderCircle,
  ScanEye,
  Ungroup,
} from 'lucide-react'
import { basis, combinedFrame, defaultCamera, finishes, views } from './render.mjs'
import { paint } from './canvas.mjs'
import { spread } from '../cad/explode.mjs'
import { Menu, Item, IconButton } from './controls.jsx'

const swatches = {
  Blue: '#477fcb',
  Silver: '#aaa',
  Graphite: '#555',
  Copper: '#c37c51',
  Sage: '#548c84',
}
const modes = { Shaded: Box, Edges: BoxSelect, 'X-ray': ScanEye, Drawing: PenTool }
const mm = (n) => Number(n.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 })
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))

function Compass({ camera, onView }) {
  const [right, up, z] = basis(camera)
  const dirs = ['x', 'y', 'z']
    .flatMap((k, i) =>
      [1, -1].map((sign) => ({
        x: 46 + right[k] * 31 * sign,
        y: 46 - up[k] * 31 * sign,
        z: z[k] * sign,
        name: k.toUpperCase(),
        sign,
        color: ['#e15e5c', '#42a071', '#4784dc'][i],
        view: (sign > 0 ? ['Right', 'Back', 'Top'] : ['Left', 'Front', 'Bottom'])[i],
      })),
    )
    .sort((a, b) => a.z - b.z)
  return (
    <svg className="compass" viewBox="0 0 92 92" aria-label="Orientation controls">
      {dirs.map((d) => (
        <line
          key={d.view}
          x1="46"
          y1="46"
          x2={d.x}
          y2={d.y}
          stroke={d.color}
          strokeWidth="1.8"
          opacity={d.sign > 0 ? 1 : 0.36}
        />
      ))}
      <circle cx="46" cy="46" r="3.5" fill="#8892a3" />
      {dirs.map((d) => (
        <g
          key={d.view}
          tabIndex={0}
          role="button"
          aria-label={d.view + ' view'}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onView(d.view)
          }}
          onClick={() => onView(d.view)}
        >
          <title>{d.view}</title>
          <circle
            cx={d.x}
            cy={d.y}
            r={d.sign > 0 ? 9.2 : 4.5}
            fill={d.color}
            opacity={d.sign > 0 ? 1 : 0.38}
          />
          {d.sign > 0 && (
            <text x={d.x} y={d.y + 3.3} textAnchor="middle" fontSize="10" fontWeight="650" fill="white">
              {d.name}
            </text>
          )}
        </g>
      ))}
    </svg>
  )
}

// Where the selected step is, also behind other material.
function StepOutline({ step, project }) {
  if (!step || !project) return null
  const path = step.lines
    .map(
      (line) =>
        'M' +
        line
          .map((p) => {
            const [x, y] = project.proj.point(...p)
            return (x / project.ratio).toFixed(1) + ' ' + (y / project.ratio).toFixed(1)
          })
          .join('L'),
    )
    .join('')
  return (
    <svg className={'stepOutline' + (step.cut ? ' cut' : '')} width="100%" height="100%" aria-hidden="true">
      <path className="halo" d={path} />
      <path d={path} />
    </svg>
  )
}

function Measure({ points, project }) {
  if (!project || !points.length) return null
  const screen = points.map((p) => project.proj.point(...p).map((x) => x / project.ratio))
  return (
    <svg className="measure" width="100%" height="100%">
      {screen.length === 2 && (
        <line
          x1={screen[0][0]}
          y1={screen[0][1]}
          x2={screen[1][0]}
          y2={screen[1][1]}
          stroke="#e44b6d"
          strokeWidth="2"
          strokeDasharray="5 3"
        />
      )}
      {screen.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={5} fill="#e44b6d" stroke="#fff" strokeWidth="2" />
      ))}
    </svg>
  )
}

export function Thumbnail({ part }) {
  const ref = useRef(null)
  useEffect(() => {
    if (part) paint(ref.current, part, defaultCamera, { fill: 0.92, thumbnail: true, color: 'Silver' })
  }, [part])
  return (
    <div className="thumb">{part ? <canvas ref={ref} width={144} height={126} /> : <Box size={22} />}</div>
  )
}

function signedMm(n) {
  return (n > 0 ? '+' : n < 0 ? '−' : '') + mm(Math.abs(n))
}

function Divider({ split, setSplit, compare, part, onClose, onDetails }) {
  const change = (value) => setSplit(Math.max(3, Math.min(97, value)))
  function drag(e) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const rect = e.currentTarget.parentElement.getBoundingClientRect()
    change(((e.clientX - rect.left) * 100) / rect.width)
  }
  const dVol = (part.volume - compare.part.volume) / 1000
  const pct = compare.part.volume > 0 ? ((part.volume - compare.part.volume) / compare.part.volume) * 100 : 0
  return (
    <>
      <div
        className="divider"
        style={{ left: split + '%' }}
        role="slider"
        aria-label="Version comparison divider"
        aria-orientation="horizontal"
        tabIndex={0}
        aria-valuemin={3}
        aria-valuemax={97}
        aria-valuenow={Math.round(split)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') change(split - 3)
          if (e.key === 'ArrowRight') change(split + 3)
        }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={drag}
        onDoubleClick={() => setSplit(50)}
      >
        <span>
          <ChevronsLeftRight size={18} />
        </span>
      </div>
      <div className="compareTitle surface">
        <span>v{compare.before}</span>
        <ChevronsLeftRight size={15} />
        <strong>v{compare.after}</strong>
        <span className="compareDelta" title="Volume change from comparison base">
          {Math.abs(dVol) < 0.005 ? 'Same vol' : signedMm(dVol) + ' cm³ (' + signedMm(pct) + '%)'}
        </span>
        <IconButton title="Compare properties" onClick={onDetails}>
          <Table2 />
        </IconButton>
        <IconButton title="End comparison" onClick={onClose}>
          <X />
        </IconButton>
      </div>
    </>
  )
}

export function Viewport({
  part: whole,
  dark,
  projectId,
  expanded,
  toggleExpand,
  busy,
  empty,
  onHelp,
  canvasRef,
  compare,
  stopCompare,
  onCompareDetails,
  canExplode,
  getPieces,
  onError,
  cancel,
  look,
  stepLines,
}) {
  // Pieces of the part and how far apart they are, from 0 to 1.
  const [explosion, setExplosion] = useState(null)
  const part = useMemo(
    () => (explosion?.amount && !compare ? spread(explosion.pieces, explosion.amount) : whole),
    [whole, explosion, compare],
  )
  const viewport = useRef(null)
  const otherCanvas = useRef(null)
  const [split, setSplit] = useState(50)
  const frameData = useMemo(
    () => (compare && part ? combinedFrame(compare.part, part) : undefined),
    [part, compare],
  )
  const last = useRef(null)
  const drag = useRef(new Map())
  const idle = useRef(null)
  const [size, setSize] = useState([1, 1])
  const [camera, setCamera] = useState(defaultCamera)
  const [tool, setTool] = useState('Orbit')
  const [quick, setQuick] = useState(false)
  const [grid, setGrid] = useState(true)
  const [section, setSection] = useState(null)
  const [points, setPoints] = useState([])
  const [details, setDetails] = useState(false)
  const [mode, setMode] = useState('Shaded')
  const [color, setColor] = useState('Silver')
  const [, refresh] = useState(0)
  const prevProject = useRef(projectId)
  const current =
    Object.keys(views).find((k) => views[k][0] === camera.yaw && views[k][1] === camera.pitch) || 'Custom'
  const ModeIcon = modes[mode]
  look.current = { mode, color }
  const latest = useRef(whole)
  latest.current = whole
  const opening = useRef(0)
  function setAmount(amount) {
    cancelAnimationFrame(opening.current)
    setExplosion((old) => old && { ...old, amount })
    setCamera((c) => ({ ...c, fit: undefined, offset: undefined }))
  }
  async function toggleExplode() {
    cancelAnimationFrame(opening.current)
    if (explosion) return closeExplode()
    setPoints([])
    setTool('Orbit')
    setExplosion({ loading: true, amount: 0 })
    try {
      const pieces = await getPieces()
      if (latest.current !== whole) return
      if (pieces.length < 2) throw new Error('This part is one piece, so it cannot be exploded.')
      const started = performance.now()
      const time = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 650
      const step = (now) => {
        const t = Math.min(1, Math.max(0, now - started) / time)
        setExplosion((old) => old && { pieces, amount: 1 - (1 - t) ** 3 })
        interact()
        if (t < 1) opening.current = requestAnimationFrame(step)
      }
      setCamera((c) => ({ ...c, fit: undefined, offset: undefined }))
      opening.current = requestAnimationFrame(step)
    } catch (e) {
      if (latest.current !== whole) return
      setExplosion(null)
      onError(e)
    }
  }
  function closeExplode() {
    cancelAnimationFrame(opening.current)
    setExplosion(null)
    setCamera((c) => ({ ...c, fit: undefined, offset: undefined }))
  }
  function setView(view) {
    const [yaw, pitch] = views[view]
    setCamera({ ...defaultCamera, yaw, pitch })
  }
  function fit() {
    setCamera((c) => ({ ...defaultCamera, yaw: c.yaw, pitch: c.pitch }))
  }
  useLayoutEffect(() => {
    const el = viewport.current
    const resize = () => {
      setSize([el.clientWidth, el.clientHeight])
      setCamera((c) => ({ ...c, fit: undefined, offset: undefined }))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => {
      observer.disconnect()
      clearTimeout(idle.current)
    }
  }, [])
  useLayoutEffect(() => {
    cancelAnimationFrame(opening.current)
    setExplosion(null)
    setPoints([])
    setTool('Orbit')
    setSplit(50)
    if (prevProject.current !== projectId) {
      prevProject.current = projectId
      setCamera(defaultCamera)
      setSection(null)
    } else {
      setCamera((c) => ({ ...c, fit: undefined, offset: undefined, panX: 0, panY: 0, zoom: 1 }))
    }
  }, [whole, compare, projectId])
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const [w, h] = size
    if (!canvas || !part || !w || !h) return
    const frame = requestAnimationFrame(() => {
      const ratio = quick
        ? Math.min(1, Math.sqrt(440000 / (w * h)))
        : Math.min(2, Math.sqrt(3000000 / (w * h)))
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
      const options = {
        color,
        dark,
        mode,
        grid,
        quick,
        ratio,
        section: compare ? null : section,
        fill: Math.min(w < 590 ? 0.8 : 0.69, Math.max(0.45, 1 - 108 / h)),
      }
      const view = { ...camera, frame: frameData }
      last.current = paint(canvas, part, view, options)
      if (compare && otherCanvas.current) {
        const other = otherCanvas.current
        other.width = canvas.width
        other.height = canvas.height
        paint(other, compare.part, view, options)
      }
      if (points.length || stepLines) refresh((v) => v + 1)
    })
    return () => cancelAnimationFrame(frame)
  }, [
    part,
    size,
    camera,
    quick,
    grid,
    mode,
    color,
    dark,
    section,
    points.length,
    canvasRef,
    compare,
    frameData,
  ])

  const interact = useCallback(() => {
    clearTimeout(idle.current)
    setQuick(true)
    idle.current = setTimeout(() => setQuick(false), 140)
  }, [])
  const zoom = useCallback((factor, px = 0, py = 0) => {
    setCamera((c) => {
      const zoom = Math.max(0.14, Math.min(18, c.zoom * factor))
      return {
        ...c,
        zoom,
        panX: px + ((c.panX - px) * zoom) / c.zoom,
        panY: py + ((c.panY - py) * zoom) / c.zoom,
      }
    })
  }, [])
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const wheel = (e) => {
      e.preventDefault()
      interact()
      zoom(
        Math.exp(-Math.max(-160, Math.min(160, e.deltaY * (e.deltaMode ? 16 : 1))) * 0.002),
        e.offsetX / size[0] - 0.5,
        e.offsetY / size[1] - 0.5,
      )
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => canvas.removeEventListener('wheel', wheel)
  }, [size, part, interact, zoom, canvasRef])

  function selectTool(value) {
    setTool(value)
    setPoints([])
  }
  function pick(e) {
    const r = last.current
    if (!r) return
    const x = Math.max(0, Math.min(r.width - 1, Math.round(e.nativeEvent.offsetX * r.ratio)))
    const y = Math.max(0, Math.min(r.height - 1, Math.round(e.nativeEvent.offsetY * r.ratio)))
    const z = r.depth[y * r.width + x]
    if (Number.isFinite(z)) setPoints((old) => [...(old.length > 1 ? [] : old), r.proj.unproject(x, y, z)])
  }
  function down(e) {
    if (tool === 'Measure' && e.button === 0) {
      pick(e)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current.set(e.pointerId, [e.clientX, e.clientY, e.button !== 0 || e.shiftKey || tool === 'Pan'])
  }
  function move(e) {
    const previous = drag.current.get(e.pointerId)
    if (!previous || !last.current) return
    const x = e.clientX,
      y = e.clientY,
      dx = x - previous[0],
      dy = y - previous[1]
    const other = [...drag.current.entries()].find(([id]) => id !== e.pointerId)?.[1]
    drag.current.set(e.pointerId, [x, y, previous[2]])
    interact()
    if (other) {
      const dist = Math.hypot(x - other[0], y - other[1])
      const old = Math.hypot(previous[0] - other[0], previous[1] - other[1])
      if (old > 2 && dist > 2) zoom(dist / old)
    } else if (previous[2]) {
      setCamera((c) => ({ ...c, panX: c.panX + dx / size[0], panY: c.panY + dy / size[1] }))
    } else {
      const { proj, ratio } = last.current
      setCamera((c) => ({
        ...c,
        fit: c.fit || proj.scale / ratio,
        offset: c.offset || proj.offset,
        yaw: c.yaw - dx * 0.009,
        pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, c.pitch + dy * 0.009)),
      }))
    }
  }
  const end = (e) => drag.current.delete(e.pointerId)

  function key(e) {
    if (e.key === 'f') fit()
    else if (e.key === '+' || e.key === '=') zoom(1.2)
    else if (e.key === '-') zoom(1 / 1.2)
    else if (e.key === 'Escape') selectTool('Orbit')
    else if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      setCamera((c) => ({
        ...c,
        yaw: c.yaw + (e.key === 'ArrowRight' ? -0.1 : e.key === 'ArrowLeft' ? 0.1 : 0),
        pitch: Math.min(
          Math.PI / 2,
          Math.max(-Math.PI / 2, c.pitch + (e.key === 'ArrowDown' ? 0.1 : e.key === 'ArrowUp' ? -0.1 : 0)),
        ),
      }))
    }
  }
  return (
    <main className="viewport" ref={viewport} aria-label="3D viewport">
      {part ? (
        <canvas
          className={'scene ' + tool.toLowerCase()}
          aria-label="3D model. Drag to orbit, shift-drag to pan, scroll to zoom."
          tabIndex={0}
          ref={canvasRef}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={fit}
          onPointerDown={down}
          onPointerMove={move}
          onLostPointerCapture={end}
          onPointerCancel={end}
          onPointerUp={end}
          onKeyDown={key}
        />
      ) : (
        empty
      )}
      {part && (
        <>
          {compare && (
            <>
              <canvas
                className="previousScene"
                ref={otherCanvas}
                style={{ clipPath: 'inset(0 ' + (100 - split) + '% 0 0)' }}
                aria-label={'Version ' + compare.before}
              />
              <Divider
                {...{ split, setSplit, compare, part }}
                onClose={stopCompare}
                onDetails={onCompareDetails}
              />
            </>
          )}
          {!explosion?.amount && <StepOutline step={stepLines} project={last.current} />}
          <Measure points={points} project={last.current} />
          <div className="viewMenus">
            <Menu
              label="Camera view"
              buttonClass="surface"
              trigger={
                <>
                  <Box size={17} />
                  {current}
                </>
              }
            >
              {Object.keys(views).map((k) => (
                <Item key={k} checked={current === k} onClick={() => setView(k)}>
                  {k}
                </Item>
              ))}
            </Menu>
            <Menu
              label="Display style"
              buttonClass="surface"
              trigger={
                <>
                  <ModeIcon size={17} />
                  <span className="shadeLabel">{mode}</span>
                </>
              }
            >
              {Object.entries(modes).map(([k, I]) => (
                <Item icon={<I size={16} />} key={k} checked={mode === k} onClick={() => setMode(k)}>
                  {k}
                </Item>
              ))}
              <hr />
              <div className="menuLabel">Preview color</div>
              <div className="swatches">
                {finishes.map((k) => (
                  <button
                    key={k}
                    aria-label={k}
                    title={k}
                    style={{ background: swatches[k] }}
                    className={color === k ? 'chosen' : ''}
                    onClick={() => {
                      setColor(k)
                      if (mode === 'Drawing') setMode('Shaded')
                    }}
                  />
                ))}
              </div>
            </Menu>
          </div>
          <Compass camera={camera} onView={setView} />
          <div className="viewTools surface" role="toolbar" aria-label="View controls">
            <IconButton title="Orbit" active={tool === 'Orbit'} onClick={() => selectTool('Orbit')}>
              <Orbit />
            </IconButton>
            <IconButton title="Pan" active={tool === 'Pan'} onClick={() => selectTool('Pan')}>
              <Hand />
            </IconButton>
            <i />
            <IconButton title="Zoom out" onClick={() => zoom(0.8)}>
              <Minus />
            </IconButton>
            <IconButton title="Zoom in" onClick={() => zoom(1.25)}>
              <Plus />
            </IconButton>
            <IconButton title="Fit to view (F)" onClick={fit}>
              <Scan />
            </IconButton>
            <i />
            <IconButton
              title={compare ? 'End comparison to measure' : 'Measure distance'}
              disabled={!!compare || !!explosion}
              active={tool === 'Measure'}
              onClick={() => selectTool(tool === 'Measure' ? 'Orbit' : 'Measure')}
            >
              <Ruler />
            </IconButton>
            <IconButton
              title={compare ? 'End comparison for section view' : 'Cross-section plane'}
              disabled={!!compare}
              active={!!section}
              onClick={() => setSection((s) => (s ? null : { axis: 'Y', position: 0.5, flip: true }))}
            >
              <Slice />
            </IconButton>
            <IconButton
              title={
                compare
                  ? 'End comparison for exploded view'
                  : canExplode
                    ? 'Explode'
                    : 'This part is one piece'
              }
              disabled={!!compare || !canExplode || explosion?.loading}
              active={!!explosion}
              onClick={toggleExplode}
            >
              <Ungroup />
            </IconButton>
            <IconButton title="Toggle grid" active={grid} onClick={() => setGrid(!grid)}>
              <Grid2X2 />
            </IconButton>
            <IconButton title={expanded ? 'Show chat' : 'Expand viewport'} onClick={toggleExpand}>
              {expanded ? <Minimize /> : <Maximize />}
            </IconButton>
          </div>
          {explosion?.pieces && !compare && (
            <div
              className={'sectionBar explodeBar surface' + (section ? ' stacked' : '')}
              role="group"
              aria-label="Exploded view"
            >
              <Ungroup size={15} />
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                aria-label="Explode distance"
                value={explosion.amount}
                onChange={(e) => {
                  interact()
                  setAmount(Number(e.target.value))
                }}
              />
              <span className="sectionValue">{Math.round(explosion.amount * 100)}%</span>
              <IconButton title="Close exploded view" onClick={closeExplode}>
                <X size={15} />
              </IconButton>
            </div>
          )}
          {section && !compare && (
            <div className="sectionBar surface" role="group" aria-label="Cross-section plane">
              <div className="sectionAxes">
                {['X', 'Y', 'Z'].map((axis) => (
                  <button
                    key={axis}
                    className={'chip' + (section.axis === axis ? ' active' : '')}
                    aria-pressed={section.axis === axis}
                    onClick={() => setSection((s) => ({ ...s, axis }))}
                  >
                    {axis}
                  </button>
                ))}
              </div>
              <input
                type="range"
                min={0.05}
                max={0.98}
                step={0.01}
                aria-label="Section position"
                value={section.position}
                onChange={(e) => setSection((s) => ({ ...s, position: Number(e.target.value) }))}
              />
              <span className="sectionValue">
                {mm(
                  part.center['XYZ'.indexOf(section.axis)] -
                    part.dimensions['XYZ'.indexOf(section.axis)] / 2 +
                    section.position * part.dimensions['XYZ'.indexOf(section.axis)],
                )}{' '}
                mm
              </span>
              <IconButton
                title="Flip section side"
                active={section.flip}
                onClick={() => setSection((s) => ({ ...s, flip: !s.flip }))}
              >
                <FlipHorizontal2 size={15} />
              </IconButton>
              <IconButton title="Close section view" onClick={() => setSection(null)}>
                <X size={15} />
              </IconButton>
            </div>
          )}
          {tool === 'Measure' && (
            <div className="measureHint surface">
              {points.length === 2 ? (
                <span>
                  ≈ <b>{mm(distance(...points))} mm</b>
                  <span className="measureAxes">
                    {' · '}ΔX {mm(Math.abs(points[1][0] - points[0][0]))} · ΔY{' '}
                    {mm(Math.abs(points[1][1] - points[0][1]))} · ΔZ{' '}
                    {mm(Math.abs(points[1][2] - points[0][2]))}
                  </span>
                </span>
              ) : points.length ? (
                'Pick a second point'
              ) : (
                'Pick two points on the part'
              )}
              <IconButton
                title="Clear measurement"
                onClick={() => (points.length ? setPoints([]) : selectTool('Orbit'))}
              >
                <RotateCcw />
              </IconButton>
            </div>
          )}
          <div className="viewInfo" hidden={!!compare}>
            {details && (
              <div className="properties surface">
                <strong>Part properties</strong>
                <div>
                  Size (X × Y × Z)<b>{whole.dimensions.map(mm).join(' × ')} mm</b>
                </div>
                <div>
                  Surface area<b>{mm(whole.area)} mm²</b>
                </div>
                <div>
                  Volume<b>{mm(whole.volume / 1000)} cm³</b>
                </div>
                <div>
                  Triangles<b>{mm(whole.triangles.length / 3)}</b>
                </div>
              </div>
            )}
            <button aria-label="Part properties" onClick={() => setDetails(!details)}>
              <Box size={15} />
              {whole.dimensions.map(mm).join(' × ')} mm{' '}
              {details ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </button>
          </div>
          <IconButton className="viewHelp" title="Viewer help" onClick={onHelp}>
            <CircleHelp />
          </IconButton>
        </>
      )}
      {(busy || explosion?.loading) && (
        <div className="building surface">
          <LoaderCircle className="spin" size={16} />
          {busy || 'Separating the pieces…'}
          {cancel && (
            <IconButton title="Cancel video" onClick={cancel}>
              <X size={15} />
            </IconButton>
          )}
        </div>
      )}
    </main>
  )
}
