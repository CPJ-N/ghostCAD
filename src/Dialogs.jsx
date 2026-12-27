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
import { agentIds, agents, choiceFor, effortsFor, levelName, statusText, usable } from './model.mjs'
import { starters } from '../cad/examples.mjs'
import { makePrompt, parseReply } from '../cad/conversation.mjs'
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
  return (
    <Dialog title="Agent settings" onClose={onClose}>
      <p>
        GhostCAD uses your signed-in local CLIs. Your selected agent receives your request, recent messages
        and the current part recipe. Your plan’s usage limits apply.
      </p>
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
              {state === 'ready' ? (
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

export function PasteDialog({ data, onClose, submit }) {
  const [text, setText] = useState(''),
    [error, setError] = useState('')
  const prompt = makePrompt(data)
  return (
    <Dialog title="Use another AI chat" onClose={onClose}>
      <p>
        Copy the instructions and current design into the AI chat you already use. Paste its JSON response
        here.
      </p>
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
                        <small className={failures[p.id]?.error ? 'warning' : ''}>
                          {failures[p.id]?.error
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
          Import project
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
