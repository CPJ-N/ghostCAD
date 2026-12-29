import { useEffect, useMemo, useState, useRef } from 'react'
import { DraftingCompass, ClipboardCheck, ListTree, Activity, Download } from 'lucide-react'
import { Dialog } from './controls.jsx'
import { compute } from './kernel.mjs'
import { filename } from './model.mjs'
import { bill, bomCSV, boreCSV, criteria, csv, limits, mm, schedule, screen } from './engineering.mjs'
import { engineeringMaterials, lookupDensity } from '../cad/materials.mjs'
import { drawing, dxf, flatPatternSVG, flatPatternDXF } from './drawing.mjs'

const tabs = [
  ['Drawing', DraftingCompass],
  ['Checks', ClipboardCheck],
  ['Bill of materials', ListTree],
  ['Simulation', Activity],
]
const desktop = location.protocol === 'ghostcad:'

async function localRequest(route, body, signal) {
  const reply = await fetch('/api/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GhostCAD': '1' },
    body: JSON.stringify(body),
    signal,
  })
  const result = await reply.json()
  if (!reply.ok) throw new Error(result.error || 'Could not reach the local app.')
  return result
}

function PartSelect({ parts, value, change, all = false, disabled = false }) {
  return (
    <select
      disabled={disabled}
      aria-label="Component"
      value={value}
      onChange={(e) => change(e.target.value === 'all' ? 'all' : Number(e.target.value))}
    >
      {all && parts.length > 1 && <option value="all">Full assembly</option>}
      {parts.map((p, i) => (
        <option value={i} key={i}>
          P{i + 1} · {p.name}
        </option>
      ))}
    </select>
  )
}

function Drawing({ report, build, project, revision, save, rows }) {
  const [view, change] = useState(report.parts.length > 1 ? 'all' : 0)
  const [sectionAxis, setSectionAxis] = useState('')
  const [plane, setPlane] = useState(0)
  const [zoom, setZoom] = useState(false)
  const [status, setStatus] = useState('')
  const [opening, setOpening] = useState(false)
  const [result, setResult] = useState(null)
  const active = useRef(null)
  useEffect(() => {
    const job = new AbortController()
    active.current = job
    setStatus('')
    setOpening(false)
    setResult(null)
    const request = sectionAxis ? { view, section: { axis: sectionAxis } } : { view }
    build(request, job.signal)
      .then((data) => {
        if (!job.signal.aborted) setResult({ view, sectionAxis, data })
      })
      .catch((error) => {
        if (!job.signal.aborted) setResult({ view, sectionAxis, error: error.message })
      })
    return () => job.abort()
  }, [view, sectionAxis, build])
  const data = result?.view === view && result?.sectionAxis === sectionAxis && result.data
  const part = view === 'all' ? 'Full assembly' : 'P' + (view + 1) + ' · ' + report.parts[view].name
  const suffix = view === 'all' ? '_assembly' : '_P' + (view + 1)
  const bores = useMemo(() => schedule(report.parts, view), [report, view])
  const drawOpts = useMemo(() => {
    if (view !== 'all' || !rows?.length || report.parts.length <= 1) return {}
    const balloons = rows.map((r, i) => {
      const idx = Number(r.refs[0].slice(1)) - 1
      return { item: i + 1, center: report.parts[idx].center }
    })
    return { bom: rows, balloons }
  }, [view, rows, report.parts])
  const svg = useMemo(
    () => data && drawing(data, bores, project.title, part, revision, drawOpts),
    [data, bores, project.title, part, revision, drawOpts],
  )
  const source = useMemo(() => svg && 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), [svg])
  const planes = ['Top', 'Front', 'Right']
  async function open() {
    const { signal } = active.current
    setOpening(true)
    setStatus('')
    try {
      const step = await (await build(view === 'all' ? 'step' : view, signal)).text()
      const result = await localRequest('open-cad', { step }, signal)
      if (!signal.aborted && result.opened) setStatus('Opened in your default STEP app.')
    } catch (e) {
      if (!signal.aborted) setStatus(e.message)
    } finally {
      if (!signal.aborted) setOpening(false)
    }
  }
  return (
    <>
      <div className="engRow">
        <PartSelect all parts={report.parts} value={view} change={change} disabled={opening} />
        <select
          aria-label="Section view"
          value={sectionAxis}
          onChange={(e) => setSectionAxis(e.target.value)}
          disabled={opening}
        >
          <option value="">Right view</option>
          <option value="Y">Section A-A (Y)</option>
          <option value="X">Section A-A (X)</option>
          <option value="Z">Section A-A (Z)</option>
        </select>
        {desktop && (
          <button className="secondary" onClick={open} disabled={opening}>
            {opening ? 'Opening…' : 'Save and open in CAD'}
          </button>
        )}
        <button
          className="primary"
          disabled={!svg}
          onClick={() => save(new Blob([svg], { type: 'image/svg+xml' }), suffix + '.svg')}
        >
          <Download size={15} />
          Drawing SVG
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      {source ? (
        <button
          className={'engSheet' + (zoom ? ' enlarged' : '')}
          aria-label={zoom ? 'Fit drawing' : 'Enlarge drawing'}
          onClick={() => setZoom(!zoom)}
        >
          <img src={source} alt={'Dimensioned drawing of ' + part} />
        </button>
      ) : (
        <p role="status">{result?.error || 'Projecting solid edges…'}</p>
      )}
      <div className="engRow engExports">
        <select aria-label="DXF view" value={plane} onChange={(e) => setPlane(+e.target.value)}>
          {planes.map((p, i) => (
            <option key={p} value={i}>
              {p}
            </option>
          ))}
        </select>
        <button
          className="secondary"
          disabled={!data}
          onClick={() =>
            save(
              new Blob([dxf(data.views[plane])], { type: 'application/dxf' }),
              suffix + '_' + planes[plane] + '.dxf',
            )
          }
        >
          View DXF
        </button>
        <button
          className="secondary"
          disabled={!bores.length}
          onClick={() => save(boreCSV(bores), suffix + '_bores.csv')}
        >
          Bores CSV
        </button>
        {report.flatPatterns?.length > 0 && (
          <>
            <button
              className="secondary"
              onClick={() =>
                save(
                  new Blob([flatPatternSVG(report.flatPatterns[0], project.title, revision)], { type: 'image/svg+xml' }),
                  '_flat_pattern.svg',
                )
              }
            >
              Flat pattern SVG
            </button>
            <button
              className="secondary"
              onClick={() =>
                save(
                  new Blob([flatPatternDXF(report.flatPatterns[0])], { type: 'application/dxf' }),
                  '_flat_pattern.dxf',
                )
              }
            >
              Flat pattern DXF
            </button>
          </>
        )}
      </div>
      <p>
        A3 sheet in mm. Click to zoom. DXF separates visible and hidden lines at full size. Curves are
        polylines. Use STEP for precise geometry.
      </p>
    </>
  )
}

function Checks({ report, values, setValues, save }) {
  const valid = Object.values(values).every((v) => v !== '' && Number.isFinite(+v) && +v >= 0)
  const findings = valid ? screen(report, values) : []
  const count = report.parts.reduce((a, p) => a + p.bores.length, 0)
  return (
    <>
      <h3>Manufacturing checks</h3>
      <p>
        Set limits for your process. These starting values are examples. Set the gap to zero to allow contact.
      </p>
      <div className="engFields">
        {Object.entries(criteria).map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              step="any"
              min="0"
              value={values[key]}
              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {valid ? (
        <>
          <div className="engRow">
            <strong>{findings.length ? findings.length + ' to review' : 'No limits exceeded'}</strong>
            <button
              className="secondary"
              onClick={() =>
                save(
                  csv([
                    ['Check', 'Value'],
                    ...Object.entries(criteria).map(([k, v]) => [v, values[k]]),
                    ['Detected bore segments', count],
                    ['Component pairs', report.pairs.length],
                    ['Findings', findings.length],
                    ...findings,
                  ]),
                  '_checks.csv',
                )
              }
            >
              Checks CSV
            </button>
          </div>
          <div className="engTable">
            <table>
              <tbody>
                {findings.map(([name, detail], i) => (
                  <tr key={i}>
                    <th>{name}</th>
                    <td>{detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="warning">Enter a nonnegative number for each limit.</p>
      )}
      <p>
        {count} complete axis-aligned bore segments · {report.pairs.length} component pairs. Web checks cover
        parallel through bores and distance to the bounding box. Verify actual walls, interrupted holes,
        tooling and tolerances separately.
      </p>
    </>
  )
}
function Parts({ rows, materials, setMaterials, save }) {
  const [preset, setPreset] = useState('al6061')
  const weightOf = (r, i) => {
    const label = materials[i] || engineeringMaterials[preset]?.name || 'al6061'
    return (r.volume * lookupDensity(label)) / 1000
  }
  const totalGrams = rows.reduce((sum, r, i) => sum + weightOf(r, i) * r.qty, 0)
  return (
    <>
      <div className="engRow">
        <strong>
          {rows.length} line items · {rows.reduce((n, r) => n + r.qty, 0)} components ·{' '}
          {totalGrams >= 1000 ? mm(totalGrams / 1000) + ' kg' : mm(totalGrams) + ' g'}
        </strong>
        <select aria-label="Default material" value={preset} onChange={(e) => setPreset(e.target.value)}>
          {Object.entries(engineeringMaterials).map(([id, m]) => (
            <option key={id} value={id}>
              {m.name} ({m.density} g/cm³)
            </option>
          ))}
        </select>
        <button className="primary" onClick={() => save(bomCSV(rows, materials), '_bom.csv')}>
          <Download size={15} />
          BOM CSV
        </button>
      </div>
      <div className="engTable">
        <table>
          <thead>
            <tr>
              {['Parts', 'Description', 'Qty', 'Each (mm³)', 'Mass (g)', 'Material'].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{r.refs.join(', ')}</td>
                <td>
                  {r.name}
                  {r.code && <div>{r.code}</div>}
                </td>
                <td>{r.qty}</td>
                <td>{mm(r.volume)}</td>
                <td>{mm(weightOf(r, i))}</td>
                <td>
                  <input
                    aria-label={'Material for ' + r.refs.join(', ')}
                    placeholder={engineeringMaterials[preset]?.name || 'Unspecified'}
                    maxLength={80}
                    value={materials[i] || ''}
                    onChange={(e) => setMaterials({ ...materials, [i]: e.target.value })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Identical definitions and matching catalog items share a row. Volumes use modeled solids, including
        simplified hardware. Mass uses the row’s material or the selected default density.
      </p>
    </>
  )
}

function Simulation({ parts, build, save, offline }) {
  const [part, setPart] = useState(0)
  const [values, setValues] = useState({
    axis: 0,
    direction: 2,
    force: -100,
    young: 70000,
    poisson: 0.33,
    divisions: 10,
  })
  const [study, setStudy] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = useRef(null)
  useEffect(() => () => job.current?.abort(), [])
  function reset() {
    setStudy(null)
    setError('')
  }
  async function solve(e) {
    e.preventDefault()
    reset()
    const inputs = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v)]))
    if (!inputs.force) return setError('Enter a nonzero force.')
    const { signal } = (job.current = new AbortController())
    setBusy(true)
    try {
      const step = await (await build(part, signal)).text()
      const result = await localRequest('simulate', { ...inputs, step }, signal)
      if (!signal.aborted) setStudy({ result, inputs })
    } catch (e) {
      if (!signal.aborted) setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const format = (n) => Number(n.toPrecision(5))
  return (
    <>
      <h3>Linear static study</h3>
      <p>
        Clamp the minimum face along the support axis. Spread the total force over the opposite face. Both
        ends must be flat. A negative force points along the negative load axis.
      </p>
      {offline ? (
        <p>Open this project in the desktop app or local server to run simulations.</p>
      ) : (
        <form onSubmit={solve}>
          <fieldset disabled={busy}>
            <PartSelect
              parts={parts}
              value={part}
              change={(i) => {
                reset()
                setPart(i)
              }}
            />
            <div className="engFields">
              {Object.entries({
                axis: 'Support axis',
                direction: 'Load axis',
                force: 'Total force (N)',
                young: 'Young’s modulus (MPa)',
                poisson: 'Poisson’s ratio',
                divisions: 'Mesh divisions',
              }).map(([key, label]) => {
                const props = {
                  value: values[key],
                  onChange: (e) => {
                    reset()
                    setValues({ ...values, [key]: e.target.value })
                  },
                }
                const range = {
                  force: [-1e9, 1e9],
                  young: [0.01, 1e7],
                  poisson: [0, 0.49],
                  divisions: [4, 18],
                }[key]
                return (
                  <label key={key}>
                    {label}
                    {range ? (
                      <input
                        type="number"
                        required
                        min={range[0]}
                        max={range[1]}
                        step={key === 'divisions' ? 1 : 'any'}
                        {...props}
                      />
                    ) : (
                      <select {...props}>
                        {['X', 'Y', 'Z'].map((a, i) => (
                          <option value={i} key={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                )
              })}
            </div>
          </fieldset>
          <div className="engRow">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Solving locally…' : 'Run simulation'}
            </button>
            {busy && (
              <button type="button" className="secondary" onClick={() => job.current.abort()}>
                Cancel
              </button>
            )}
            {study && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  save(
                    new Blob(
                      [
                        JSON.stringify(
                          {
                            part: parts[part].name,
                            units: 'mm, N, MPa',
                            axes: '0=X 1=Y 2=Z',
                            support: 'fixed minimum plane, distributed load on maximum plane',
                            ...study,
                          },
                          null,
                          2,
                        ),
                      ],
                      { type: 'application/json' },
                    ),
                    '_P' + (part + 1) + '_study.json',
                  )
                }
              >
                Study JSON
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {study && (
        <div className="engResult" role="status">
          <strong>Peak displacement {format(study.result.displacement)} mm</strong>
          <p>
            At XYZ ({study.result.position.map(mm).join(', ')}) mm · Reaction {format(study.result.reaction)}{' '}
            N · Loaded area {mm(study.result.loadedArea)} mm²
          </p>
          <p>
            {study.result.nodes} nodes · {study.result.elements} linear tetrahedra
          </p>
        </div>
      )}
      <p>
        One isolated solid in world coordinates. Assumes small displacements and uniform isotropic material.
        Check units, supports and mesh convergence before relying on estimates.
      </p>
      {!offline && (
        <details open={!!error}>
          <summary>Local solver setup</summary>
          <p>
            Optional Python environment with Gmsh and scikit-fem. Run once in a terminal with Python 3.12 and
            venv installed.
          </p>
          <pre>
            {/Win/.test(navigator.userAgent)
              ? 'py -3.12 -m venv "$HOME\\.ghostcad\\solver"\n& "$HOME\\.ghostcad\\solver\\Scripts\\python.exe" -m pip install gmsh scikit-fem'
              : 'python3.12 -m venv ~/.ghostcad/solver\n~/.ghostcad/solver/bin/python -m pip install gmsh scikit-fem'}
          </pre>
        </details>
      )}
    </>
  )
}

export function Engineering({ project, version, offline, download, onClose }) {
  const [tab, setTab] = useState('Drawing')
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [values, setValues] = useState(limits)
  const [materials, setMaterials] = useState({})
  const revision = version.version
  const build = useMemo(
    () => (format, signal) => compute(version.recipe, format, signal, project.id),
    [version.recipe, project.id],
  )
  useEffect(() => {
    const job = new AbortController()
    build('engineering', job.signal)
      .then((result) => {
        if (job.signal.aborted) return
        if (result.parts.length === 1 && version.recipe[0].type !== 'component')
          result.parts[0].name = project.title
        setReport(result)
      })
      .catch((e) => {
        if (!job.signal.aborted) setError(e.message)
      })
    return () => job.abort()
  }, [build, project.title, version.recipe])
  const save = (blob, suffix) => download(blob, filename(project.title, revision) + suffix)
  return (
    <Dialog className="engineering" title={'Engineering · v' + revision} onClose={onClose}>
      <div className="engTabs">
        {tabs.map(([name, Icon]) => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
            <Icon size={16} />
            {name}
          </button>
        ))}
      </div>
      {!report ? (
        <p role="status">{error || 'Measuring components…'}</p>
      ) : (
        <>
          {tab === 'Drawing' && (
            <Drawing {...{ report, build, project, revision, save, rows: bill(version.recipe, report.parts) }} />
          )}
          {tab === 'Checks' && <Checks {...{ report, values, setValues, save }} />}
          {tab === 'Bill of materials' && (
            <Parts rows={bill(version.recipe, report.parts)} {...{ materials, setMaterials, save }} />
          )}
          <div hidden={tab !== 'Simulation'}>
            <Simulation parts={report.parts} {...{ build, save, offline }} />
          </div>
        </>
      )}
    </Dialog>
  )
}
