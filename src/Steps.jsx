// The history of a part: its steps in order, with the values behind them.
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Braces, Check, Copy as CopyIcon, Eye, EyeOff, Trash2 } from 'lucide-react'
import { describeOperation, diffRecipes } from '../cad/recipe.mjs'
import { parameters } from '../cad/parameters.mjs'
import { IconButton } from './controls.jsx'
import {
  adjustParameter,
  editedOperation,
  editStep,
  identical,
  moveStep,
  removeStep,
  stepChanged,
  stepFields,
} from './steps.mjs'

// Holds what is typed, and passes it on once it is a number that can be used.
function NumberField({ label, field, onChange }) {
  const { value, min, max, whole, empty, unit } = field
  const blank = min === 0 && empty === 0
  const show = blank && value === 0 ? '' : String(value)
  const [text, setText] = useState(show)
  const read = (typed) => (typed === '' ? empty : Number(typed))
  const valid = (n) =>
    Number.isFinite(n) && n >= (min ?? -10000) && n <= (max ?? 10000) && (!whole || Number.isInteger(n))
  useEffect(() => {
    if (read(text) !== value) setText(show)
  }, [value])
  return (
    <label className="numberField">
      <span>{label}</span>
      <input
        type="number"
        step={whole ? 1 : 'any'}
        aria-label={field.label}
        title={unit ? 'In ' + (unit === '°' ? 'degrees' : 'millimeters') : undefined}
        aria-invalid={!valid(read(text))}
        placeholder={blank ? 'None' : undefined}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          const n = read(e.target.value)
          if (valid(n)) onChange(n)
        }}
        onBlur={() => !valid(read(text)) && setText(show)}
        onWheel={(e) => e.currentTarget.blur()}
      />
    </label>
  )
}

function Fields({ group, change }) {
  // "Position X" is just "X" under the heading "Position".
  const short = (label) => (label.startsWith(group.label + ' ') ? label.slice(group.label.length + 1) : label)
  const fields = group.fields.map((field) =>
    field.options ? (
      <label key={field.label} className="numberField wide">
        <span>{group.fields.length > 1 ? field.label : ''}</span>
        <select aria-label={field.label} value={field.value} onChange={(e) => change(field, e.target.value)}>
          {field.options.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
    ) : (
      <NumberField
        key={field.label}
        label={short(field.label)}
        field={field}
        onChange={(value) => change(field, value)}
      />
    ),
  )
  if (group.label === 'Points' || group.label === 'Sections')
    return (
      <details className="fieldGroup">
        <summary>{group.label}</summary>
        <div>{fields}</div>
      </details>
    )
  return (
    <fieldset className="fieldGroup">
      <legend>{group.label}</legend>
      <div>{fields}</div>
    </fieldset>
  )
}

function StepForm({ items, index, setItems, apply, together, setTogether }) {
  const { op } = items[index]
  // Preserve the trailing space between keystrokes while keeping the saved name trimmed.
  const [typedName, setTypedName] = useState(null)
  const boundary = op.type === 'component'
  const others = boundary ? 0 : identical(items, index).length
  const end = items.findIndex((item, i) => i > index && item.op.type === 'component')
  const afterGroup = end === -1 ? items.length : end
  const change = (field, value) => setItems(editStep(items, index, field, value, together))
  return (
    <form
      className="stepForm"
      onSubmit={(e) => {
        e.preventDefault()
        apply()
      }}
    >
      <div className="stepTools">
        <input
          aria-label="Name"
          maxLength={100}
          value={typedName ?? op.name ?? op.label ?? ''}
          placeholder={describeOperation({ ...op, name: undefined, label: undefined }).title}
          onChange={(e) => {
            setTypedName(e.target.value)
            change({ path: ['name'] }, e.target.value)
          }}
          onBlur={() => setTypedName(null)}
        />
        <IconButton
          disabled={op.type === 'component'}
          title={op.off ? 'Turn on' : 'Turn off'}
          onClick={() => change({ path: ['off'] }, !op.off)}
        >
          {op.off ? <EyeOff size={15} /> : <Eye size={15} />}
        </IconButton>
        <IconButton
          title="Move up"
          disabled={!index || boundary || items[index - 1].op.type === 'component'}
          onClick={() => setItems(moveStep(items, index, -1))}
        >
          <ArrowUp size={15} />
        </IconButton>
        <IconButton
          title="Move down"
          disabled={boundary || index === items.length - 1 || items[index + 1].op.type === 'component'}
          onClick={() => setItems(moveStep(items, index, 1))}
        >
          <ArrowDown size={15} />
        </IconButton>
        <IconButton
          title={boundary ? 'Remove component and its steps' : 'Delete step'}
          disabled={boundary ? index === 0 && afterGroup === items.length : items.length < 2}
          onClick={() =>
            setItems(
              boundary ? [...items.slice(0, index), ...items.slice(afterGroup)] : removeStep(items, index),
            )
          }
        >
          <Trash2 size={15} />
        </IconButton>
      </div>
      {op.links && (
        <small className="linkNote">
          Linked to {[...new Set(Object.values(op.links).map((link) => link[0]))].join(', ')}
        </small>
      )}
      {others > 0 && (
        <label className="together">
          <input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} />
          {'Also change ' + others + (others === 1 ? ' identical step' : ' identical steps')}
        </label>
      )}
      {stepFields(op).map((group) => (
        <Fields key={group.label} group={group} change={change} />
      ))}
      {/* Enter in any field applies the changes. */}
      <button type="submit" hidden />
    </form>
  )
}

function StepText({ op, tags }) {
  const info = describeOperation(op)
  return (
    <div className="opBody">
      <div className="opTitle">
        <strong>{info.title}</strong>
        {info.cut && <span className="opTag cut">cut</span>}
        {info.edge && <span className="opTag">edge</span>}
        {tags}
      </div>
      <small>
        {info.primary}
        {info.detail ? ' · ' + info.detail : ''}
      </small>
    </div>
  )
}

function Parameter({ group, change }) {
  const { name, value, targets } = group
  const [start] = useState(value)
  const range = Math.max(1, Math.abs(start) * 0.5)
  return (
    <div className="parameter">
      <div>
        <strong>{name}</strong>
        <small>{targets.length === 1 ? '1 field' : targets.length + ' linked fields'}</small>
        <input
          aria-label={name + ' slider'}
          type="range"
          min={start - range}
          max={start + range}
          step="any"
          value={value}
          onChange={(e) => change(Number(Number(e.target.value).toFixed(2)))}
        />
      </div>
      <NumberField label="mm" field={{ value, label: name + ' in mm' }} onChange={change} />
    </div>
  )
}

function Parameters({ items, setItems, disabled }) {
  const groups = parameters(items.map((item) => item.op))
  if (!groups.length) return null
  return (
    <details className="parameters" open>
      <summary>Parameters</summary>
      <fieldset className="plain" disabled={disabled}>
        {groups.map((group) => (
          <Parameter
            key={group.name}
            group={group}
            change={(value) => setItems(adjustParameter(items, group, value))}
          />
        ))}
      </fieldset>
    </details>
  )
}

export function StepList({
  version,
  items,
  setItems,
  opened,
  setOpened,
  failed,
  apply,
  together,
  setTogether,
  disabled,
  compare,
  before,
}) {
  const [raw, setRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  if (!version?.recipe)
    return (
      <div className="recipeEmpty">
        <p>Select or build a version to see the steps it is made of.</p>
      </div>
    )
  const recipe = items.map(editedOperation)
  const diff = compare && before?.recipe ? diffRecipes(before.recipe, version.recipe) : null
  const json = JSON.stringify(diff ? version.recipe : recipe, null, 2)
  async function copy() {
    try {
      await navigator.clipboard.writeText(json)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* Clipboard may be unavailable. */
    }
  }
  const count = (diff ? version.recipe : recipe).length
  return (
    <div className="recipeView">
      <div className="recipeHead">
        <span>
          <strong>v{version.version}</strong>
          <small>
            {count + (count === 1 ? ' step' : ' steps')}
            {diff && ' · +' + diff.added + ' −' + diff.removed + ' vs v' + before.version}
          </small>
        </span>
        <div className="recipeActions">
          <button className={'chip' + (!raw ? ' active' : '')} onClick={() => setRaw(false)}>
            Steps
          </button>
          <button className={'chip' + (raw ? ' active' : '')} onClick={() => setRaw(true)}>
            <Braces size={13} />
            JSON
          </button>
          <IconButton title={copied ? 'Copied' : 'Copy recipe JSON'} onClick={copy}>
            {copied ? <Check size={15} /> : <CopyIcon size={15} />}
          </IconButton>
        </div>
      </div>
      {!raw && !diff && <Parameters key={version.id} {...{ items, setItems, disabled }} />}
      {raw ? (
        <pre className="recipeJson">{json}</pre>
      ) : diff ? (
        <ol className="recipeList">
          {diff.items.map((item, i) => (
            <li key={i} className={'recipeOp ' + item.status}>
              <span className="opIndex">
                {item.status === 'added' ? '+' : item.status === 'removed' ? '−' : item.index}
              </span>
              <StepText op={item.op} />
            </li>
          ))}
        </ol>
      ) : (
        <ol className="recipeList">
          {items.map((item, i) => {
            const active = item.from === opened
            return (
              <li
                key={version.id + item.from}
                className={
                  'recipeOp step' +
                  (item.op.type === 'component' ? ' boundary' : '') +
                  (active ? ' open' : '') +
                  (item.op.off ? ' off' : '') +
                  (failed === i ? ' failed' : '')
                }
              >
                <button
                  className="stepHead"
                  aria-expanded={active}
                  aria-label={describeOperation(item.op).title}
                  onClick={() => setOpened(active ? null : item.from)}
                >
                  <span className="opIndex">{i + 1}</span>
                  <StepText
                    op={item.op}
                    tags={
                      <>
                        {item.op.off && <span className="opTag">Off</span>}
                        {stepChanged(version.recipe, item) && (
                          <i className="changed" title="Not applied yet" />
                        )}
                      </>
                    }
                  />
                </button>
                {active && (
                  <fieldset className="plain" disabled={disabled}>
                    <StepForm {...{ items, index: i, setItems, apply, together, setTogether }} />
                  </fieldset>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

// Stays in view on every tab, so that a change is never forgotten.
export function EditBar({ version, changes, error, busy, apply, discard }) {
  return (
    <div className={'editBar' + (error ? ' failed' : '')} role={error ? 'alert' : 'status'}>
      <div>
        {error ? (
          <>
            <strong>{error.step ?? 'The part could not be built'}</strong>
            <span>{error.text}</span>
          </>
        ) : (
          <>
            <strong>Changes to v{version.version}</strong>
            {changes.slice(0, 4).map((text) => (
              <span key={text}>{text}</span>
            ))}
            {changes.length > 4 && <span>and {changes.length - 4} more</span>}
          </>
        )}
      </div>
      <div className="editActions">
        <button className="secondary" disabled={busy} onClick={discard}>
          Discard
        </button>
        <button className="primary" disabled={busy} onClick={apply}>
          Apply changes
        </button>
      </div>
    </div>
  )
}
