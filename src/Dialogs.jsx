import { useRef, useState } from 'react'
import {
  Check,
  Copy as CopyIcon,
  Plus,
  Trash2,
  Pencil,
  Upload,
  RefreshCw,
  ArrowUpRight,
  FolderOpen,
  ArrowRight,
} from 'lucide-react'
import { AgentIcon, Dialog, IconButton, RunStatus } from './controls.jsx'
import {
  agentIds,
  agents,
  choiceFor,
  effortsFor,
  levelName,
  statusText,
  usable,
  nextAgent,
  limitText,
} from './model.mjs'
import { limitFor } from './limits.mjs'
import { starters } from '../cad/examples.mjs'
import { parseReply } from '../cad/conversation.mjs'
import { Thumbnail } from './Viewport.jsx'
import { fromSample } from './kernel.mjs'

function Copy({ text, label }) {
  const [done, setDone] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const field = document.createElement('textarea')
      document.querySelector('dialog').append(field)
      field.value = text
      field.select()
      if (!document.execCommand('copy')) {
        field.remove()
        return
      }
      field.remove()
    }
    setDone(true)
    setTimeout(() => setDone(false), 2000)
  }
  return (
    <button
      className={label ? 'primary' : 'iconButton'}
      title="Copy to clipboard"
      aria-label={label || 'Copy to clipboard'}
      onClick={copy}
    >
      {done ? <Check size={16} /> : <CopyIcon size={16} />}
      {label && (done ? 'Copied' : label)}
    </button>
  )
}
export function Settings({ onClose, status, models, prefs, setPref, refresh, select }) {
  const checking = Object.values(status).includes('checking')
  const offline = Object.values(status).every((s) => s === 'offline')
  const readyCount = agentIds.filter((id) => usable(status[id])).length
  const signinCount = agentIds.filter((id) => status[id] === 'signin').length
  const summary = offline
    ? ''
    : checking
      ? 'Checking installed CLIs…'
      : readyCount
        ? readyCount +
          ' connected' +
          (signinCount ? ' · ' + signinCount + ' need' + (signinCount === 1 ? 's' : '') + ' sign-in' : '')
        : signinCount
          ? signinCount + ' installed — run the sign-in command below, then click Refresh.'
          : 'No agents connected yet. Install one you already subscribe to, sign in, then click Refresh.'
  return (
    <Dialog title="Agent settings" onClose={onClose}>
      <p>
        GhostCAD uses your signed-in local CLIs. Your selected agent receives your request, recent messages
        and the current part recipe. Your plan’s usage limits apply. An API login can cost extra for each
        request, so GhostCAD only uses one if you have no plan for that agent.
      </p>
      {summary && (
        <p className="settingsSummary" role="status">
          {summary}
        </p>
      )}
      <div className="settingsList">
        {agentIds.map((id) => {
          const agent = agents[id],
            state = status[id],
            efforts = effortsFor(models[id], prefs[id].model),
            needsLevel = models[id]?.some((m) => m.id === prefs[id].model && m.defaultEffort)
          return (
            <section key={id}>
              <div className="settingTitle">
                <AgentIcon id={id} size={21} />
                <strong>{agent.name}</strong>
                <span className={'state ' + state}>{statusText[state]}</span>
              </div>
              {usable(state) && (
                <div className="agentOptions">
                  <div className="field">
                    <label htmlFor={'model-' + id}>Model</label>
                    <input
                      id={'model-' + id}
                      type="text"
                      list={'models-' + id}
                      placeholder="CLI default"
                      maxLength={100}
                      value={prefs[id].model}
                      onChange={(e) => setPref(id, { model: e.target.value.trim() })}
                    />
                    <datalist id={'models-' + id}>
                      {models[id]?.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </datalist>
                  </div>
                  {efforts.length > 0 && (
                    <div className="field">
                      <label htmlFor={'effort-' + id}>Thinking level</label>
                      <select
                        id={'effort-' + id}
                        value={choiceFor(models[id], prefs[id]).effort}
                        onChange={(e) => setPref(id, { effort: e.target.value })}
                      >
                        {!needsLevel && <option value="">Default</option>}
                        {efforts.map((level) => (
                          <option key={level} value={level}>
                            {levelName(level)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
              {state === 'ready' || state === 'api' ? (
                <button className="secondary" onClick={() => select(id)}>
                  Use {agent.name}
                  <ArrowRight size={15} />
                </button>
              ) : (
                <>
                  <p>
                    {state === 'offline'
                      ? 'Start the local server with npm run dev to connect.'
                      : agent.description + ' in your terminal, then refresh.'}
                  </p>
                  {state === 'installed' && (
                    <p>
                      {id === 'opencode'
                        ? 'No provider is connected. OpenCode’s free models still work, with their own limits and data terms.'
                        : 'GhostCAD can detect the CLI. Sign-in is checked by Copilot when you send a prompt.'}
                    </p>
                  )}
                  {state !== 'offline' &&
                    [...(state === 'missing' ? [agent.install] : []), agent.login].map((cmd) => (
                      <div className="command" key={cmd}>
                        <code>{cmd}</code>
                        <Copy text={cmd} />
                      </div>
                    ))}
                  {state === 'installed' && (
                    <button className="secondary" onClick={() => select(id)}>
                      Use {agent.name}
                      <ArrowRight size={15} />
                    </button>
                  )}
                </>
              )}
            </section>
          )
        })}
      </div>
      <div className="dialogFoot">
        <button className="secondary" disabled={checking} onClick={refresh}>
          <RefreshCw className={checking ? 'spin' : ''} size={15} />
          Refresh
        </button>
        <button className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  )
}

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const delta = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, signDisplay: 'exceptZero' })

export function CompareDialog({ left, right, onClose, onChoose, disabled }) {
  const a = left.part,
    b = right.part
  const rows = [
    ...['X', 'Y', 'Z'].map((axis, i) => [axis + ' (mm)', a.dimensions[i], b.dimensions[i]]),
    ['Area (mm²)', a.area, b.area],
    ['Volume (cm³)', a.volume / 1000, b.volume / 1000],
  ]
  return (
    <Dialog title="Compare properties" onClose={onClose} className="compareDialog">
      <div className="compareCards">
        {[left, right].map(({ turn, part }) => (
          <div key={turn.id}>
            <Thumbnail part={part} />
            <div className="settingTitle">
              <AgentIcon id={turn.provider} size={15} />
              <strong>v{turn.version}</strong> {agents[turn.provider].name}
            </div>
            {(turn.model || turn.effort) && (
              <small>{[turn.model, turn.effort].filter(Boolean).join(' · ')}</small>
            )}
          </div>
        ))}
      </div>
      <div className="compareScroll">
        <table aria-label="Part properties by version">
          <thead>
            <tr>
              <th scope="col">Property</th>
              <th scope="col">v{left.turn.version}</th>
              <th scope="col">v{right.turn.version}</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, before, after]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{number.format(before)}</td>
                <td>{number.format(after)}</td>
                <td>{delta.format(after - before)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Changes from v{left.turn.version} to v{right.turn.version} are calculated before rounding. Both
        versions stay in your history.
      </p>
      <div className="dialogFoot">
        {[left, right].map(({ turn }) => (
          <button
            key={turn.id}
            className="secondary"
            disabled={disabled}
            onClick={() => onChoose(turn.version)}
          >
            Use v{turn.version}
            <ArrowRight size={15} />
          </button>
        ))}
      </div>
    </Dialog>
  )
}

export function AlternativeDialog({ turn, request, status, models, prefs, limits, onClose, submit, full }) {
  const available = agentIds.filter((id) => usable(status[id]))
  const [agent, setAgent] = useState(
    () =>
      nextAgent(status, turn.provider, limits, Date.now(), prefs) ??
      available.find((id) => !limitFor(limits, id, prefs[id]?.model)) ??
      'paste',
  )
  // Browsing alternatives must not change the model selected in the composer.
  const [choices, setChoices] = useState(prefs)
  const list = models[agent] ?? []
  const choice = choiceFor(models[agent], choices[agent])
  const known = list.find((m) => m.id === choice.model)
  const levels = effortsFor(list, choice.model)
  const update = (change) =>
    setChoices((old) => ({ ...old, [agent]: choiceFor(models[agent], { ...choice, ...change }) }))
  const manual = agent === 'paste'
  const limit = limitFor(limits, agent, choice.model)
  return (
    <Dialog title="Try another model" onClose={onClose} className="alternativeDialog">
      <div className="sourceVersion">
        <div className="settingTitle">
          <AgentIcon id={turn.provider} size={17} />
          <strong>v{turn.version}</strong>
          <span>{[agents[turn.provider].name, turn.model, turn.effort].filter(Boolean).join(' · ')}</span>
        </div>
        <p>{request}</p>
      </div>
      <p>
        Start {turn.parent ? 'from v' + turn.parent : 'from scratch'} with the same request. The new part will
        open in comparison with v{turn.version}. Your draft and model selection stay as they are.
      </p>
      <div className="agentOptions">
        <div className="field agentField">
          <label htmlFor="alternative-agent">Agent</label>
          <select id="alternative-agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
            {[...available, 'paste'].map((id) => (
              <option key={id} value={id}>
                {agents[id].name}
              </option>
            ))}
          </select>
        </div>
        {!manual && (
          <div className={'field' + (levels.length ? '' : ' agentField')}>
            <label htmlFor="alternative-model">Model</label>
            <select
              id="alternative-model"
              value={choice.model}
              onChange={(e) => update({ model: e.target.value })}
            >
              <option value="">Default model</option>
              {!known && choice.model && <option value={choice.model}>{choice.model}</option>}
              {list.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {limitFor(limits, agent, m.id)?.model ? ' · Limit reached' : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        {levels.length > 0 && (
          <div className="field">
            <label htmlFor="alternative-level">Thinking level</label>
            <select
              id="alternative-level"
              value={choice.effort}
              onChange={(e) => update({ effort: e.target.value })}
            >
              {!known?.defaultEffort && <option value="">Default</option>}
              {levels.map((level) => (
                <option key={level} value={level}>
                  {levelName(level)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {full ? (
        <p className="warning">All agents are busy. Wait for a request to finish.</p>
      ) : limit ? (
        <p className="warning">Usage limit reached. {limitText(limit)}</p>
      ) : (
        <p>
          {manual
            ? 'Review and copy the prompt into your own chat.'
            : status[agent] === 'api'
              ? 'Sends one request with the original design context. Your API login may be charged for it.'
              : 'Sends one request with the original design context. Your plan’s usage limits apply.'}
        </p>
      )}
      <div className="dialogFoot">
        <button className="secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={full || !request.trim()}
          onClick={() => submit({ alternative: turn.version, using: agent, modelChoice: choice })}
        >
          {manual ? 'Review prompt' : 'Run with ' + agents[agent].name}
          {status[agent] === 'api' && ' (pay per use)'}
          <ArrowRight size={15} />
        </button>
      </div>
    </Dialog>
  )
}

export function PasteDialog({ prompt, onClose, submit }) {
  const [text, setText] = useState(''),
    [error, setError] = useState('')
  return (
    <Dialog title="Use another AI chat" onClose={onClose}>
      <p>Copy the prepared design prompt into the AI chat you already use. Paste its JSON response here.</p>
      <details>
        <summary>Preview what you’ll share</summary>
        <pre>{prompt}</pre>
      </details>
      <div className="pasteActions">
        <Copy label="Copy design prompt" text={prompt} />
      </div>
      <textarea
        className="json"
        autoFocus
        placeholder="Paste the full JSON response…"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <p className="warning">{error}</p>}
      <div className="dialogFoot">
        <button className="secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={!text.trim()}
          onClick={() => {
            try {
              submit(parseReply(text))
            } catch (e) {
              setError(e.message)
            }
          }}
        >
          Build part
          <ArrowRight size={15} />
        </button>
      </div>
    </Dialog>
  )
}

export function Projects({
  projects,
  current,
  runs,
  failures,
  onClose,
  create,
  open,
  remove,
  rename,
  upload,
}) {
  const [editing, setEditing] = useState(null),
    [deleting, setDeleting] = useState(null)
  const name = useRef(null)
  function save() {
    if (name.current.value.trim()) rename(editing, name.current.value.trim())
    setEditing(null)
  }
  return (
    <Dialog title="Projects" onClose={onClose}>
      <div className="projects">
        {projects
          .slice()
          .sort((a, b) => b.updated - a.updated)
          .map((p) => (
            <section key={p.id}>
              {editing === p.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    save()
                  }}
                >
                  <input
                    aria-label="Project name"
                    autoFocus
                    defaultValue={p.title}
                    maxLength={90}
                    ref={name}
                  />
                  <button className="primary" type="submit">
                    Save
                  </button>
                </form>
              ) : deleting === p.id ? (
                <>
                  <span>
                    Delete “{p.title}” and its versions?{runs[p.id] && ' This stops its agent.'}
                  </span>
                  <button className="secondary" onClick={() => setDeleting(null)}>
                    Cancel
                  </button>
                  <button
                    className="primary danger"
                    onClick={() => {
                      remove(p.id)
                      setDeleting(null)
                    }}
                  >
                    Delete
                  </button>
                </>
              ) : (
                <>
                  <button className="projectName" onClick={() => open(p.id)}>
                    <FolderOpen size={19} />
                    <span>
                      {runs[p.id] && p.title === 'New project' ? runs[p.id].query : p.title}
                      {runs[p.id] ? (
                        <RunStatus run={runs[p.id]} />
                      ) : (
                        <small className={failures[p.id]?.length ? 'warning' : ''}>
                          {failures[p.id]?.at(-1)?.error
                            ? 'Needs attention'
                            : (p.example ? 'Example · ' : '') +
                              p.turns.filter((t) => t.recipe).length +
                              ' versions'}
                        </small>
                      )}
                    </span>
                    {current === p.id && <Check size={16} />}
                  </button>
                  <IconButton title="Rename project" onClick={() => setEditing(p.id)}>
                    <Pencil size={15} />
                  </IconButton>
                  <IconButton title="Delete project" onClick={() => setDeleting(p.id)}>
                    <Trash2 size={15} />
                  </IconButton>
                </>
              )}
            </section>
          ))}
      </div>
      <div className="dialogFoot">
        <button className="secondary" onClick={upload}>
          <Upload size={16} />
          Import project or STEP
        </button>
        <button className="primary" onClick={() => create()}>
          <Plus size={16} />
          New project
        </button>
      </div>
    </Dialog>
  )
}

export function Examples({ choose }) {
  return (
    <div className="examples">
      {starters.map((s) => (
        <button key={s.key} title={s.prompt} onClick={() => choose(s)}>
          <Thumbnail part={fromSample(s.key)} />
          {s.title}
          <ArrowUpRight size={14} />
        </button>
      ))}
    </div>
  )
}

export function Help({ onClose }) {
  return (
    <Dialog title="Using GhostCAD" onClose={onClose}>
      <p>
        Describe a part in chat. Each successful revision creates a version you can inspect, export or
        continue with a different agent. Earlier versions stay in the project.
      </p>
      <div className="shortcuts">
        {[
          ['Orbit', 'Drag or arrow keys'],
          ['Pan', 'Shift + drag or right drag'],
          ['Zoom', 'Scroll, pinch or + / −'],
          ['Fit part', 'Double-click or F'],
          ['Axis views', 'Select X, Y or Z'],
          ['Measure', 'Ruler, then two surface points'],
          ['Section cut', 'Slice icon to inspect interiors'],
          ['Exploded view', 'Explode icon to pull the pieces apart'],
          ['X-ray', 'Display style menu'],
        ].map(([k, v]) => (
          <div key={k}>
            {k}
            <b>{v}</b>
          </div>
        ))}
      </div>
      <p>
        Open Versions and select Compare to check two revisions at the same scale. Drag the divider to reveal
        each part.
      </p>
      <p>
        Measurements sample the visible mesh and are approximate. Check dimensions and tolerances before
        manufacturing. Preview color does not change the exported solid.
      </p>
      <p>
        Projects are stored in this browser. Export a GhostCAD project file to back up the conversation and
        all versions.
      </p>
    </Dialog>
  )
}
