import { useState } from 'react'
import { Download } from 'lucide-react'
import { Dialog, IconButton } from './controls.jsx'
import { hardware, components } from '../cad/library.mjs'

const kinds = {
  bearing: 'Bearing',
  gear: 'Spur gear',
  bolt: 'Hex bolt',
  nut: 'Hex nut',
  washer: 'Washer',
  shaft: 'Shaft',
  block: 'Block',
  drill: 'Drill a hole',
}
const defaults = { teeth: 24, module: 1.5, bore: 8, height: 8, length: 20, diameter: 6, width: 30, depth: 20 }
const fields = {
  gear: ['teeth', 'module', 'height', 'bore'],
  bolt: ['length'],
  shaft: ['diameter', 'length'],
  block: ['width', 'depth', 'height'],
  drill: ['diameter', 'length'],
}
export function Library({ onClose, version, insert }) {
  const [kind, setKind] = useState('bearing')
  const [choice, setChoice] = useState('')
  const [values, setValues] = useState(defaults)
  const [pos, setPos] = useState([0, 0, 0])
  const [target, setTarget] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const options = Object.keys(hardware).filter((id) => id.startsWith(kind + '-'))
  const code = choice || options[0]
  const groups = components(version?.recipe ?? [])
  const drill = kind === 'drill'
  async function submit(e) {
    e.preventDefault()
    const { diameter, length, width, depth, height, teeth, module, bore } = values
    const name = hardware[code]?.name ?? kinds[kind]
    const shape = code
      ? { type: 'hardware', code, ...(kind === 'bolt' ? { length } : {}) }
      : kind === 'gear'
        ? { type: 'gear', teeth, module, bore, height }
        : kind === 'block'
          ? { type: 'box', size: [width, depth, height] }
          : { type: 'cylinder', radius: diameter / 2, height: length, ...(drill ? { cut: true } : {}) }
    const recipe = version?.recipe.slice() ?? []
    if (drill) {
      const group = groups[target]
      recipe.splice(group.start + group.ops.length, 0, { ...shape, name: 'Drilled hole', at: pos })
    } else {
      if (recipe.length && recipe[0].type !== 'component')
        recipe.unshift({ type: 'component', name: recipe[0].name || 'Part 1' })
      if (recipe.length) recipe.push({ type: 'component', name, at: pos }, { ...shape, name })
      else recipe.push({ ...shape, name, at: pos })
    }
    setPending(true)
    try {
      await insert(recipe, name)
    } catch (e) {
      setError(e.message)
      setPending(false)
    }
  }
  return (
    <Dialog title="Component library" onClose={() => !pending && onClose()}>
      <form className="library" onSubmit={submit}>
        <label>
          Part or operation
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value)
              setChoice('')
              setError('')
            }}
          >
            {Object.entries(kinds)
              .filter(([key]) => key !== 'drill' || version)
              .map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        {code && (
          <label>
            Size
            <select value={code} onChange={(e) => setChoice(e.target.value)}>
              {options.map((key) => (
                <option key={key} value={key}>
                  {hardware[key].name} · {hardware[key].detail}
                </option>
              ))}
            </select>
          </label>
        )}
        {drill && (
          <label>
            Cut into
            <select value={target} onChange={(e) => setTarget(+e.target.value)}>
              {groups.map((g, i) => (
                <option key={i} value={i}>
                  {i + 1}. {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="dimensions">
          {fields[kind]?.map((key) => (
            <label key={key}>
              {key[0].toUpperCase() + key.slice(1)}
              {key !== 'teeth' ? ' (mm)' : ''}
              <input
                type="number"
                required
                step={key === 'teeth' ? 1 : 'any'}
                min={key === 'teeth' ? 18 : key === 'bore' ? 0 : 0.01}
                max={key === 'teeth' ? 60 : 10000}
                value={values[key]}
                onChange={(e) =>
                  setValues({ ...values, [key]: e.target.value === '' ? '' : Number(e.target.value) })
                }
              />
            </label>
          ))}
        </div>
        <div className="dimensions">
          {['X', 'Y', 'Z'].map((axis, i) => (
            <label key={axis}>
              {axis} (mm)
              <input
                type="number"
                required
                min="-10000"
                max="10000"
                step="any"
                value={pos[i]}
                onChange={(e) => setPos(pos.with(i, e.target.value === '' ? '' : Number(e.target.value)))}
              />
            </label>
          ))}
        </div>
        <small>
          {drill
            ? 'Cylinder center in component coordinates. Extend the cut past both faces for a through hole.'
            : kind === 'bolt'
              ? 'The head sits above Z. The plain shank extends downward from Z.'
              : kind === 'gear'
                ? 'Centered along Z. Sampled 20° involute teeth, without backlash or root fillets.'
                : 'Centered at the given position, along Z.'}
          {code && ' Simplified hardware for layout and fit. No modeled threads or moving internals.'}
        </small>
        {error && <div role="alert">{error}</div>}
        <button className="primary" disabled={pending}>
          {pending ? 'Building…' : drill ? 'Cut hole' : version ? 'Add component' : 'Create part'}
        </button>
      </form>
    </Dialog>
  )
}

const mm = (n) => Number(n.toFixed(4))
export function Assembly({ part, save, disabled }) {
  const [minimum, setMinimum] = useState('0.2')
  if (!part?.pairs) return null
  const issues = part.pairs.filter((p) => p.overlap || p.unknown || p.gap < Number(minimum))
  return (
    <details className="assembly" open>
      <summary>
        {part.components.length} components ·{' '}
        {issues.length ? issues.length + ' to check' : 'No fit warnings'}
      </summary>
      {part.components.map((name, i) => (
        <div key={i}>
          <span>
            {i + 1}. {name}
          </span>
          <IconButton
            disabled={disabled}
            title={'Export part ' + (i + 1) + ' as STEP'}
            onClick={() => save(i)}
          >
            <Download size={15} />
          </IconButton>
        </div>
      ))}
      <label>
        Minimum gap (mm)
        <input
          type="number"
          min="0"
          step="any"
          value={minimum}
          onChange={(e) => setMinimum(e.target.value)}
        />
      </label>
      <section>
        {part.pairs.map((p) => (
          <div key={p.i + '-' + p.j} className={issues.includes(p) ? 'problem' : ''}>
            <span>
              Parts {p.i + 1} &amp; {p.j + 1}
            </span>
            {p.unknown
              ? 'Check unavailable'
              : p.overlap
                ? 'Overlap ' + mm(p.overlap) + ' mm³'
                : p.gap
                  ? 'Gap ' + mm(p.gap) + ' mm'
                  : 'Touching'}
          </div>
        ))}
      </section>
      <small>Saved positions only. Contact may be intentional.</small>
    </details>
  )
}
