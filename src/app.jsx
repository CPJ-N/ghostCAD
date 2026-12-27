import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Box,
  ChevronRight,
  Download,
  FileBox,
  FileJson,
  Folder,
  Image,
  PanelLeft,
  PanelLeftOpen,
  SquarePen,
  TriangleAlert,
  BoxSelect,
} from 'lucide-react'
import { Dialog, IconButton, Menu, Item } from './controls.jsx'
import { Examples, Settings, PasteDialog, Projects, Help } from './Dialogs.jsx'
import Chat from './Chat.jsx'
import { Viewport } from './Viewport.jsx'
import {
  agents,
  agentEfforts,
  appendTurn,
  contextFor,
  filename,
  loadPrefs,
  loadWorkspace,
  modelPattern,
  prefsKey,
  storeKey,
  newProject,
  unpackProject,
  templateReply,
} from './model.mjs'
import { fromSample, compute } from './kernel.mjs'
import { parseReply } from '../cad/conversation.mjs'
import './app.css'

function download(blob, name) {
  if (!blob) throw new Error('Unable to export this view.')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

const localFile = location.protocol === 'file:'
const initialStatus = localFile ? 'offline' : 'checking'
async function getJSON(path, body, signal) {
  let response
  try {
    response = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-GhostCAD': '1', 'Content-Type': 'application/json' },
      signal,
      body: body && JSON.stringify(body),
    })
  } catch {
    throw new Error('The local agent server is unavailable. Start it with npm run dev.')
  }
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Local agent unavailable.')
  return data
}

function App() {
  const [workspace, setWorkspace] = useState(loadWorkspace)
  const { projects, current } = workspace
  const project = projects.find((p) => p.id === current)
  const versions = project.turns.filter((t) => t.recipe)
  const version = versions.find((t) => t.version === project.active)
  const [tab, setTab] = useState('chat')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [repair, setRepair] = useState(null)
  const [notice, setNotice] = useState('')
  const [modal, setModal] = useState('')
  const [pending, setPending] = useState(null)
  const [exporting, setExporting] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [status, setStatus] = useState({
    codex: initialStatus,
    claude: initialStatus,
    copilot: initialStatus,
  })
  const [provider, setProvider] = useState(localFile ? 'local' : 'codex')
  const [prefs, setPrefs] = useState(loadPrefs)
  const [saved, setSaved] = useState(true)
  const [loading, setLoading] = useState(false)
  const [compare, setCompare] = useState(null)
  const [comparing, setComparing] = useState(false)
  const compareJob = useRef(null)
  const [renderError, setRenderError] = useState('')
  const [, redraw] = useState(0)
  const agentChosen = useRef(false)
  const parts = useRef(new Map())
  const controller = useRef(null)
  const inputRef = useRef(null),
    canvasRef = useRef(null),
    fileRef = useRef(null)
  const busy = !!pending || !!exporting || comparing
  const getPart = (t) => (t?.sample ? fromSample(t.sample) : parts.current.get(t?.id))
  const part = getPart(version)
  function remember(id, mesh) {
    const cache = parts.current
    cache.set(id, mesh)
    if (cache.size > 25) cache.delete(cache.keys().next().value)
    redraw((n) => n + 1)
  }
  function stopCompare() {
    compareJob.current?.abort()
    setCompare(null)
    setComparing(false)
  }
  async function compareWith(turn) {
    stopCompare()
    if (!part) return
    if (compare?.before === turn.version) return
    const job = new AbortController()
    compareJob.current = job
    setComparing(true)
    try {
      const mesh = getPart(turn) || (await compute(turn.recipe, null, job.signal))
      if (job.signal.aborted) return
      remember(turn.id, mesh)
      setCompare({ part: mesh, before: turn.version, after: version.version })
    } catch (e) {
      if (!job.signal.aborted) setNotice(e.message)
    } finally {
      if (!job.signal.aborted) setComparing(false)
    }
  }
  function update(next) {
    setWorkspace((ws) => ({ ...ws, projects: ws.projects.map((p) => (p.id === next.id ? next : p)) }))
  }
  function open(id) {
    stopCompare()
    setWorkspace((ws) => ({ ...ws, current: id }))
    setText('')
    setRepair(null)
    setError('')
    setTab('chat')
    setModal('')
    setExpanded(false)
  }
  function create(p = newProject()) {
    setWorkspace((ws) => ({
      ...ws,
      projects: [p, ...ws.projects.filter((other) => other.turns.length || other.title !== 'New project')],
    }))
    open(p.id)
    requestAnimationFrame(() => inputRef.current?.focus())
  }
  function remove(id) {
    const remaining = projects.filter((p) => p.id !== id)
    if (!remaining.length) remaining.push(newProject())
    setWorkspace({ projects: remaining, current: id === current ? remaining[0].id : current })
    if (id === current) open(remaining[0].id)
  }
  function rename(id, title) {
    update({ ...projects.find((p) => p.id === id), title })
  }
  function select(v) {
    if (!busy) {
      stopCompare()
      update({ ...project, active: v })
      setRepair(null)
      setError('')
    }
  }
  function upload() {
    fileRef.current?.click()
  }
  async function importFile(e) {
    const file = e.target.files[0]
    if (!file) return
    e.target.value = ''
    try {
      if (file.size > 5000000) throw new Error('Project files are limited to 5 MB.')
      const p = unpackProject(JSON.parse(await file.text()))
      create(p)
    } catch {
      setModal('')
      setNotice('Could not open the project. Choose a valid GhostCAD JSON file under 5 MB.')
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem(storeKey, JSON.stringify(workspace))
      setSaved(true)
    } catch {
      setSaved(false)
    }
    document.title = project.title + ' · GhostCAD'
  }, [workspace])
  useEffect(() => {
    try {
      localStorage.setItem(prefsKey, JSON.stringify(prefs))
    } catch {
      /* Storage may be unavailable. */
    }
  }, [prefs])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(id)
  }, [notice])
  useEffect(() => {
    setRenderError('')
    if (!version || part) {
      setLoading(false)
      return
    }
    const stop = new AbortController()
    setLoading(true)
    compute(version.recipe, null, stop.signal)
      .then((data) => {
        if (!stop.signal.aborted) remember(version.id, data)
      })
      .catch((e) => {
        if (!stop.signal.aborted) setRenderError(e.message)
      })
      .finally(() => {
        if (!stop.signal.aborted) setLoading(false)
      })
    return () => stop.abort()
  }, [version?.id])
  useEffect(() => {
    const esc = (e) => {
      if (e.key === 'Escape' && !modal) setExpanded(false)
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [modal])
  async function refresh() {
    if (localFile) return
    setStatus({ codex: 'checking', claude: 'checking', copilot: 'checking' })
    try {
      const result = await getJSON('providers')
      setStatus(result)
      if (!agentChosen.current)
        setProvider(
          result.codex === 'ready'
            ? 'codex'
            : result.claude === 'ready'
              ? 'claude'
              : result.copilot === 'installed'
                ? 'copilot'
                : 'paste',
        )
    } catch {
      setStatus({ codex: 'offline', claude: 'offline', copilot: 'offline' })
      if (!agentChosen.current) setProvider('local')
    }
  }
  useEffect(() => {
    refresh()
  }, [])
  function changeProvider(id) {
    if (status[id] && !['ready', 'installed'].includes(status[id])) {
      setModal('settings')
      return
    }
    agentChosen.current = true
    setRepair(null)
    setModal('')
    setProvider(id)
    setError('')
    inputRef.current?.focus()
  }
  async function submit(pasted, retry = false) {
    const query = text.trim()
    if (!query || busy) return
    if (status[provider] && !['ready', 'installed'].includes(status[provider])) {
      setModal('settings')
      return
    }
    const data = contextFor(project, query)
    if (retry && repair) data.repair = repair
    if (provider === 'paste' && !pasted) {
      setModal('paste')
      return
    }
    stopCompare()
    setTab('chat')
    setError('')
    setModal('')
    const ctl = new AbortController()
    controller.current = ctl
    setPending({
      query,
      label:
        provider === 'local' || pasted ? 'Building solid…' : 'Designing with ' + agents[provider].name + '…',
    })
    setText('')
    setRepair(null)
    let result
    const meta =
      !pasted && agentEfforts[provider]
        ? {
            model: modelPattern.test(prefs?.[provider]?.model || '') ? prefs[provider].model : '',
            effort: agentEfforts[provider].includes(prefs?.[provider]?.effort)
              ? prefs[provider].effort
              : '',
          }
        : {}
    try {
      result =
        pasted ||
        (provider === 'local'
          ? templateReply(query, version)
          : parseReply(
              JSON.stringify(
                await getJSON(
                  'generate',
                  {
                    ...data,
                    provider,
                    ...(meta.model ? { model: meta.model } : {}),
                    ...(meta.effort ? { effort: meta.effort } : {}),
                  },
                  ctl.signal,
                ),
              ),
            ))
      if (ctl.signal.aborted) return
      const next = appendTurn(project, query, provider, result, meta)
      if (result.recipe) {
        setPending({ query, label: 'Building solid…' })
        const mesh = result.sample
          ? fromSample(result.sample)
          : await compute(result.recipe, null, ctl.signal)
        if (ctl.signal.aborted) return
        remember(next.turns.at(-1).id, mesh)
      }
      update(next)
    } catch (e) {
      if (!ctl.signal.aborted) {
        setError(e.message)
        if (result?.recipe && status[provider])
          setRepair({ recipe: result.recipe, error: e.message.slice(0, 500), query })
      }
      setText((old) => old || query)
    } finally {
      if (controller.current === ctl) {
        setPending(null)
        controller.current = null
      }
    }
  }
  function chooseExample(s) {
    if (busy) return
    const result = templateReply(s.prompt)
    const next = appendTurn(newProject(), s.prompt, 'local', result)
    create(next)
    if (!status[provider] || !['ready', 'installed'].includes(status[provider])) changeProvider('local')
  }
  async function exportFile(format) {
    setExporting('Exporting ' + format.toUpperCase() + '…')
    const name = filename(project.title, project.active)
    try {
      if (format === 'json')
        download(
          new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
          name + '.ghostcad.json',
        )
      else if (format === 'recipe')
        download(
          new Blob([JSON.stringify(version.recipe, null, 2)], { type: 'application/json' }),
          name + '.recipe.json',
        )
      else if (format === 'png')
        download(await new Promise((done) => canvasRef.current.toBlob(done, 'image/png')), name + '.png')
      else download(await compute(version.recipe, format), name + '.' + format)
    } catch (e) {
      setNotice(e.message)
    } finally {
      setExporting('')
    }
  }
  const close = () => setModal('')
  const empty = version ? (
    <div className="emptyView">
      <p>{renderError}</p>
    </div>
  ) : (
    <div className="emptyView">
      <Box size={52} strokeWidth={1.05} />
      <h2>Your part will appear here</h2>
      <p>Send a prompt or open an example to start.</p>
      <button className="secondary" disabled={busy} onClick={() => setModal('examples')}>
        Browse examples
      </button>
    </div>
  )
  return (
    <div className={'app' + (expanded ? ' expanded' : '')}>
      <header>
        <div className="brand">
          <button
            className="wordmark"
            onClick={() => setModal('projects')}
            disabled={busy}
            title="GhostCAD projects"
          >
            <img src="./ghost.svg" alt="" />
            GhostCAD
          </button>
          <div className="brandActions">
            <IconButton title="New project" disabled={busy} onClick={() => create()}>
              <SquarePen />
            </IconButton>
            <IconButton title={expanded ? 'Show chat' : 'Hide chat'} onClick={() => setExpanded(!expanded)}>
              {expanded ? <PanelLeftOpen /> : <PanelLeft />}
            </IconButton>
          </div>
        </div>
        <div className="projectBar">
          <button
            title="Open projects"
            aria-label="Open projects"
            disabled={busy}
            className="crumb"
            onClick={() => setModal('projects')}
          >
            <Folder size={17} />
            <span>Projects</span>
          </button>
          <ChevronRight className="crumbArrow" size={15} />
          <button
            disabled={busy}
            className="projectTitle"
            onClick={() => setModal('projects')}
            title={project.title}
          >
            {project.title}
          </button>
          {version && (
            <Menu
              buttonClass="versionMenu"
              label="Select version"
              disabled={busy}
              trigger={'v' + project.active}
            >
              {versions
                .slice()
                .reverse()
                .map((t) => (
                  <Item key={t.id} checked={t.version === project.active} onClick={() => select(t.version)}>
                    Version {t.version}
                  </Item>
                ))}
            </Menu>
          )}
          <span
            className={'saveState ' + (saved ? '' : 'failed')}
            title={saved ? 'Stored in this browser' : 'Storage is unavailable. Export a backup.'}
          >
            {saved ? <i /> : <TriangleAlert size={15} />}
            {saved ? 'Saved locally' : 'Session only'}
          </span>
          <Menu
            label="Export"
            align="right exports"
            disabled={busy || !version}
            buttonClass="primary exportButton"
            trigger={
              <>
                <Download size={16} />
                <span>Export</span>
              </>
            }
          >
            <div className="menuLabel">Export version {project.active}</div>
            <Item icon={<FileBox size={17} />} onClick={() => exportFile('step')}>
              STEP<small>Solid CAD file</small>
            </Item>
            <Item icon={<BoxSelect size={17} />} onClick={() => exportFile('stl')}>
              STL<small>Binary mesh for printing</small>
            </Item>
            <Item disabled={!part || !!compare} icon={<Image size={17} />} onClick={() => exportFile('png')}>
              PNG<small>Current view</small>
            </Item>
            <hr />
            <Item icon={<FileJson size={17} />} onClick={() => exportFile('recipe')}>
              Recipe JSON<small>Operations for version {project.active}</small>
            </Item>
            <Item icon={<FileJson size={17} />} onClick={() => exportFile('json')}>
              GhostCAD project<small>All versions and chat</small>
            </Item>
          </Menu>
        </div>
      </header>
      {!expanded && (
        <Chat
          {...{
            project,
            version,
            status,
            provider,
            prefs,
            changeProvider,
            submit,
            busy,
            pending,
            select,
            getPart,
            tab,
            setTab,
            text,
            setText,
            error,
            chooseExample,
            upload,
            inputRef,
            compare,
            compareWith,
          }}
          canCompare={!!part}
          fix={repair && repair.query === text.trim() ? () => submit(null, true) : null}
          clearError={() => setError('')}
          openModal={setModal}
          stop={() => controller.current?.abort()}
        />
      )}
      <Viewport
        {...{ part, expanded, canvasRef, empty, compare, stopCompare }}
        projectId={project.id}
        toggleExpand={() => setExpanded(!expanded)}
        busy={exporting || (loading || comparing ? 'Building preview…' : '')}
        onHelp={() => setModal('help')}
      />
      {notice && (
        <div className="toast" role="alert">
          {notice}
        </div>
      )}
      <input type="file" hidden ref={fileRef} accept=".json,application/json" onChange={importFile} />
      {modal === 'settings' && (
        <Settings onClose={close} {...{ status, prefs, setPrefs, refresh }} select={changeProvider} />
      )}
      {modal === 'paste' && <PasteDialog onClose={close} data={contextFor(project, text)} submit={submit} />}
      {modal === 'projects' && (
        <Projects {...{ projects, current, create, open, remove, rename, upload }} onClose={close} />
      )}
      {modal === 'help' && <Help onClose={close} />}
      {modal === 'examples' && (
        <Dialog title="Example parts" onClose={close}>
          <p>Open a new project from a local template. Choose an AI agent to continue the design.</p>
          <Examples choose={chooseExample} />
        </Dialog>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')).render(<App />)
