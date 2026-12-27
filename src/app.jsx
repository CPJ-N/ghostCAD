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
  LoaderCircle,
  PanelLeft,
  PanelLeftOpen,
  SquarePen,
  TriangleAlert,
  BoxSelect,
  Film,
  Ungroup,
} from 'lucide-react'
import { Dialog, IconButton, Menu, Item } from './controls.jsx'
import { Examples, Settings, PasteDialog, Projects, Help } from './Dialogs.jsx'
import Chat from './Chat.jsx'
import { Viewport } from './Viewport.jsx'
import {
  addProject,
  agentIds,
  agents,
  appendTurn,
  choiceFor,
  contextFor,
  filename,
  finishRun,
  firstAgent,
  limitText,
  loadPrefs,
  loadWorkspace,
  maxRuns,
  nextAgent,
  prefsKey,
  storeKey,
  newProject,
  unpackProject,
  templateReply,
  uid,
  usable,
  favoritesKey,
  loadFavorites,
  toggleFavorite,
} from './model.mjs'
import { getModels, getProviders, requestPart } from './bridge.mjs'
import { fromSample, compute } from './kernel.mjs'
import { makeVideo } from './video.mjs'
import { separable } from '../cad/recipe.mjs'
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
// The desktop app on a Mac puts the window buttons in the header.
if (location.protocol === 'ghostcad:' && /Mac/.test(navigator.userAgent))
  document.documentElement.classList.add('macWindow')
const everyAgent = (state) => Object.fromEntries(agentIds.map((id) => [id, state]))

function App() {
  const [workspace, setWorkspace] = useState(loadWorkspace)
  const { projects, current } = workspace
  const project = projects.find((p) => p.id === current)
  const versions = project.turns.filter((t) => t.recipe)
  const version = versions.find((t) => t.version === project.active)
  const [tab, setTab] = useState('chat')
  // Drafts, failures and running agents are keyed by project, so each
  // conversation carries on while another one is open.
  const [drafts, setDrafts] = useState({})
  const [failures, setFailures] = useState({})
  const [runs, setRuns] = useState({})
  const [limits, setLimits] = useState({})
  const [notice, setNotice] = useState(null)
  const [modal, setModal] = useState('')
  const [exporting, setExporting] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [status, setStatus] = useState(() => everyAgent(localFile ? 'offline' : 'checking'))
  const [models, setModels] = useState({})
  const [selected, setProvider] = useState(localFile ? 'local' : 'codex')
  const [prefs, setPrefs] = useState(loadPrefs)
  const [favorites, setFavorites] = useState(loadFavorites)
  const [saved, setSaved] = useState(true)
  const [loading, setLoading] = useState(false)
  const [compare, setCompare] = useState(null)
  const [comparing, setComparing] = useState(false)
  const compareJob = useRef(null)
  const [renderError, setRenderError] = useState('')
  const [, redraw] = useState(0)
  const agentChosen = useRef(false)
  const parts = useRef(new Map())
  const controllers = useRef(new Map())
  const pieces = useRef(new Map())
  const video = useRef(null)
  const look = useRef({})
  const viewing = useRef(null)
  viewing.current = { project: current, version: version?.id }
  const inputRef = useRef(null),
    canvasRef = useRef(null),
    fileRef = useRef(null)
  const text = drafts[current] || ''
  const { error = '', repair = null, again = null } = failures[current] || {}
  const provider = selected
  const run = runs[current]
  const working = Object.keys(runs).filter((id) => id !== current).length
  const busy = !!run || !!exporting || comparing
  const getPart = (t) => (t?.sample ? fromSample(t.sample) : parts.current.get(t?.id))
  const part = getPart(version)
  const canExplode = !!version && separable(version.recipe)
  function remember(id, mesh) {
    const cache = parts.current
    cache.set(id, mesh)
    if (cache.size > 25)
      cache.delete([...cache.keys()].find((key) => key !== id && key !== viewing.current.version))
    redraw((n) => n + 1)
  }
  const draft = (id, change) => setDrafts((old) => ({ ...old, [id]: change(old[id] || '') }))
  const setText = (value) => draft(current, () => value)
  const fail = (id, failure) => setFailures((old) => ({ ...old, [id]: failure }))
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
      if (!job.signal.aborted) setNotice({ text: e.message })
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
    setNotice(null)
    setTab('chat')
    setModal('')
    setExpanded(false)
  }
  function create(p = newProject()) {
    const keep = [...Object.keys(runs), ...Object.keys(drafts).filter((id) => drafts[id].trim())]
    setWorkspace((ws) => addProject(ws, p, keep))
    open(p.id)
    requestAnimationFrame(() => inputRef.current?.focus())
  }
  function remove(id) {
    controllers.current.get(id)?.abort()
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
      fail(current, null)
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
      setNotice({ text: 'Could not open the project. Choose a valid GhostCAD JSON file under 5 MB.' })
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
      localStorage.setItem(favoritesKey, JSON.stringify(favorites))
    } catch {
      /* Storage may be unavailable. */
    }
  }, [prefs, favorites])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), notice.project ? 9000 : 5000)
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
    setStatus(everyAgent('checking'))
    try {
      const result = await getProviders()
      setStatus(result)
      if (!agentChosen.current) setProvider(firstAgent(result))
      for (const id of agentIds.filter((id) => usable(result[id]))) loadModels(id)
    } catch {
      setStatus(everyAgent('offline'))
      if (!agentChosen.current) setProvider('local')
    }
  }
  useEffect(() => {
    refresh()
  }, [])
  function loadModels(id) {
    getModels(id)
      .catch(() => [])
      .then((list) => setModels((old) => ({ ...old, [id]: list })))
  }
  function setPref(id, change) {
    setPrefs((old) => ({ ...old, [id]: { ...old[id], ...change } }))
  }
  function choose(id, change) {
    if (status[id] && !usable(status[id])) {
      setModal('settings')
      return false
    }
    agentChosen.current = true
    if (id !== provider) fail(current, null)
    setProvider(id)
    if (change && status[id]) setPref(id, change)
    return true
  }
  function changeProvider(id) {
    if (!choose(id)) return
    setModal('')
    inputRef.current?.focus()
  }
  // Hand a request that an agent could not finish to another one. It gets the
  // same conversation and part, so nothing has to be repeated.
  function continueWith(id) {
    if (!choose(id)) return
    if (id === 'paste') {
      setText(again.query)
      setModal('paste')
    } else submit({ ...again, using: id })
  }
  async function submit({ pasted, query = text.trim(), repair, using: provider = selected } = {}) {
    if (!query || busy) return
    if (status[provider] && !usable(status[provider])) {
      setModal('settings')
      return
    }
    if (Object.keys(runs).length >= maxRuns) {
      fail(current, { error: maxRuns + ' agents are already working. Wait for one to finish or stop one.' })
      return
    }
    const data = contextFor(project, query)
    if (repair) data.repair = repair
    if (provider === 'paste' && !pasted) {
      setModal('paste')
      return
    }
    stopCompare()
    setTab('chat')
    setModal('')
    const id = project.id
    const local = provider === 'local' || !!pasted
    const meta = local ? {} : choiceFor(models[provider], prefs[provider])
    const job = {
      id: uid(),
      project: id,
      base: project.active,
      query,
      provider,
      meta,
      started: Date.now(),
      progress: local ? { phase: 'building' } : undefined,
    }
    const ctl = new AbortController()
    controllers.current.set(id, ctl)
    setRuns((old) => ({ ...old, [id]: job }))
    draft(id, (old) => (old.trim() === query ? '' : old))
    fail(id, null)
    const report = (progress) =>
      setRuns((old) => (old[id]?.id === job.id ? { ...old, [id]: { ...old[id], progress } } : old))
    const elsewhere = () => viewing.current.project !== id
    const name = (title) => (project.title === 'New project' && title) || project.title
    let result
    try {
      result =
        pasted ||
        (provider === 'local'
          ? templateReply(query, version)
          : parseReply(
              JSON.stringify(
                await requestPart(
                  {
                    ...data,
                    provider,
                    ...(meta.model ? { model: meta.model } : {}),
                    ...(meta.effort ? { effort: meta.effort } : {}),
                  },
                  ctl.signal,
                  report,
                ),
              ),
            ))
      if (ctl.signal.aborted) return
      if (result.recipe) {
        report({ phase: 'building' })
        const mesh = result.sample
          ? fromSample(result.sample)
          : await compute(result.recipe, null, ctl.signal)
        if (ctl.signal.aborted) return
        remember(job.id, mesh)
      }
      setWorkspace((ws) => finishRun(ws, job, result))
      if (!local) setLimits(({ [provider]: over, ...others }) => others)
      if (elsewhere())
        setNotice({
          text: result.question
            ? agents[provider].name + ' has a question about ' + name()
            : name(result.title) + ' is ready',
          project: id,
        })
    } catch (e) {
      if (!ctl.signal.aborted) {
        // A limit on one model leaves the agent's other models.
        if (e.limit && !e.limit.model) setLimits((old) => ({ ...old, [provider]: e.limit }))
        fail(id, {
          error: [e.message, e.limit && limitText(e.limit)].filter(Boolean).join(' '),
          again: !result && status[provider] ? { query, repair, from: provider } : null,
          repair:
            result?.recipe && status[provider]
              ? { recipe: result.recipe, error: e.message.slice(0, 500), query }
              : null,
        })
        if (elsewhere()) setNotice({ text: name(result?.title) + ': ' + e.message, project: id })
      }
      draft(id, (old) => old || query)
    } finally {
      if (controllers.current.get(id) === ctl) controllers.current.delete(id)
      setRuns((old) => {
        if (old[id]?.id !== job.id) return old
        const { [id]: done, ...rest } = old
        return rest
      })
    }
  }
  function chooseExample(s) {
    const result = templateReply(s.prompt)
    const next = appendTurn(newProject(), s.prompt, 'local', result)
    create(next)
    if (!usable(status[provider])) changeProvider('local')
  }
  // The bodies of a version, for the exploded view. Built once, when needed.
  function getPieces({ id, recipe }) {
    const cache = pieces.current
    if (!cache.has(id)) {
      const job = compute(recipe, 'pieces')
      cache.set(id, job)
      job.catch(() => cache.delete(id))
      if (cache.size > 8) cache.delete(cache.keys().next().value)
    }
    return cache.get(id)
  }
  async function exportVideo(kind, name) {
    const job = (video.current = new AbortController())
    try {
      const scene = {
        kind,
        part,
        ...look.current,
        pieces: kind === 'exploded' ? await getPieces(version) : null,
      }
      if (scene.pieces?.length === 1) throw new Error('This part is one piece, so it cannot be exploded.')
      let shown = 0
      const file = await makeVideo(scene, {
        signal: job.signal,
        onProgress(done) {
          const percent = Math.round(done * 100)
          if (percent > shown) setExporting('Rendering video… ' + (shown = percent) + '%')
        },
      })
      download(file, name + '_' + kind + '.mp4')
    } catch (e) {
      if (!job.signal.aborted) throw e
    } finally {
      video.current = null
    }
  }
  async function exportFile(format) {
    const film = format === 'exploded' || format === 'xray'
    setExporting(film ? 'Rendering video… 0%' : 'Exporting ' + format.toUpperCase() + '…')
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
      else if (film) await exportVideo(format, name)
      else download(await compute(version.recipe, format), name + '.' + format)
    } catch (e) {
      setNotice({ text: e.message })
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
      {!run && (
        <>
          <p>Send a prompt or open an example to start.</p>
          <button className="secondary" onClick={() => setModal('examples')}>
            Browse examples
          </button>
        </>
      )}
    </div>
  )
  return (
    <div className={'app' + (expanded ? ' expanded' : '')}>
      <header>
        <div className="brand">
          <button className="wordmark" onClick={() => setModal('projects')} title="GhostCAD projects">
            <img src="./ghost.svg" alt="" />
            GhostCAD
          </button>
          <div className="brandActions">
            <IconButton title="New project" onClick={() => create()}>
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
            className="crumb"
            onClick={() => setModal('projects')}
          >
            <Folder size={17} />
            <span>Projects</span>
          </button>
          <ChevronRight className="crumbArrow" size={15} />
          <button className="projectTitle" onClick={() => setModal('projects')} title={project.title}>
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
          {working > 0 && (
            <button
              className="working"
              title="Show agents working in other projects"
              aria-label={working + (working === 1 ? ' other agent working' : ' other agents working')}
              onClick={() => setModal('projects')}
            >
              <LoaderCircle size={13} className="spin" />
              {working} <span>working</span>
            </button>
          )}
          <span
            className={'saveState ' + (saved ? '' : 'failed')}
            title={saved ? 'Stored on this computer' : 'Storage is unavailable. Export a backup.'}
          >
            {saved ? <i /> : <TriangleAlert size={15} />}
            {saved ? 'Saved locally' : 'Session only'}
          </span>
          <Menu
            label="Export"
            align="right exports"
            disabled={!!exporting || !version}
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
            <Item
              disabled={!part || !!compare || !canExplode}
              icon={<Ungroup size={17} />}
              onClick={() => exportFile('exploded')}
            >
              Exploded video
              <small>{canExplode ? 'MP4 · the pieces come apart' : 'This part is one piece'}</small>
            </Item>
            <Item disabled={!part || !!compare} icon={<Film size={17} />} onClick={() => exportFile('xray')}>
              X-ray video<small>MP4 · see through the part</small>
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
            provider,
            submit,
            busy,
            run,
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
          picker={{
            provider,
            status,
            models,
            prefs,
            favorites,
            choose,
            toggleFavorite: (entry) => setFavorites((old) => toggleFavorite(old, entry)),
            loadModels,
            limits,
            connect: () => setModal('settings'),
          }}
          canCompare={!!part}
          fix={repair && repair.query === text.trim() ? () => submit({ repair }) : null}
          next={again && (nextAgent(status, again.from, limits) ?? 'paste')}
          continueWith={continueWith}
          clearError={() => fail(current, null)}
          openModal={setModal}
          stop={() => controllers.current.get(current)?.abort()}
        />
      )}
      <Viewport
        {...{ part, expanded, canvasRef, empty, compare, stopCompare, canExplode, look }}
        getPieces={() => getPieces(version)}
        onError={(e) => setNotice({ text: e.message })}
        cancel={exporting.startsWith('Rendering') ? () => video.current?.abort() : null}
        projectId={project.id}
        toggleExpand={() => setExpanded(!expanded)}
        busy={exporting || (loading || comparing ? 'Building preview…' : '')}
        onHelp={() => setModal('help')}
      />
      {notice && (
        <div className="toast" role="alert">
          {notice.text}
          {notice.project && projects.some((p) => p.id === notice.project) && (
            <button onClick={() => open(notice.project)}>Open</button>
          )}
        </div>
      )}
      <input type="file" hidden ref={fileRef} accept=".json,application/json" onChange={importFile} />
      {modal === 'settings' && (
        <Settings onClose={close} {...{ status, models, prefs, setPref, refresh }} select={changeProvider} />
      )}
      {modal === 'paste' && (
        <PasteDialog
          onClose={close}
          data={contextFor(project, text)}
          submit={(pasted) => submit({ pasted })}
        />
      )}
      {modal === 'projects' && (
        <Projects
          {...{ projects, current, runs, failures, create, open, remove, rename, upload }}
          onClose={close}
        />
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
