import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Box,
  ChevronRight,
  Download,
  DraftingCompass,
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
import {
  Examples,
  Settings,
  PasteDialog,
  AlternativeDialog,
  CompareDialog,
  Projects,
  Help,
} from './Dialogs.jsx'
import Chat from './Chat.jsx'
import { ThemeMenu, useTheme } from './theme.jsx'
import { Viewport } from './Viewport.jsx'
import {
  addProject,
  agentIds,
  agents,
  appendTurn,
  choiceFor,
  designRequest,
  filename,
  finishRun,
  openQuestion,
  firstAgent,
  limitText,
  loadPrefs,
  loadWorkspace,
  maxRuns,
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
import {
  agentKey,
  bindAgent,
  keepNotice,
  loadAgent,
  loadComposers,
  openNotices,
  repeats,
  saveComposers,
  sessionKey,
} from './session.mjs'
import { clearLimit, expireLimits, recordLimit } from './limits.mjs'
import { fromSample, compute } from './kernel.mjs'
import { inspectDesign } from './review.mjs'
import { makeVideo } from './video.mjs'
import { separable, stepName, validateRecipe } from '../cad/recipe.mjs'
import { describeEdits, editedOperation, identical, isEdited, startEdit } from './steps.mjs'
import { Library } from './Assembly.jsx'
import { stepSource, portableProject, decodeSTEP, prepareReference } from './sources.mjs'
import { outline, inComponent } from './outline.mjs'
import { makePrompt, parseReply } from '../cad/conversation.mjs'
import { Engineering } from './Engineering.jsx'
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

const hostedDemo = document.documentElement.hasAttribute('data-demo')
const offline = location.protocol === 'file:' || hostedDemo
// The desktop app on a Mac puts the window buttons in the header.
if (location.protocol === 'ghostcad:' && /Mac/.test(navigator.userAgent))
  document.documentElement.classList.add('macWindow')
const everyAgent = (state) => Object.fromEntries(agentIds.map((id) => [id, state]))

function App() {
  const { theme, choose: chooseTheme, dark } = useTheme()
  const [workspace, setWorkspace] = useState(loadWorkspace)
  const { projects, current } = workspace
  const project = projects.find((p) => p.id === current)
  const versions = project.turns.filter((t) => t.recipe)
  const version = versions.find((t) => t.version === project.active)
  const [tab, setTab] = useState('chat')
  // Drafts, failures and running agents are keyed by project, so each
  // conversation carries on while another one is open.
  const [restored] = useState(() => loadComposers(projects))
  const [bindings, setBindings] = useState(restored.bindings)
  const [references, setReferences] = useState({})
  const imageRef = useRef(null)
  const reference = references[current]
  const [drafts, setDrafts] = useState(restored.drafts)
  const [failures, setFailures] = useState(restored.failures)
  const [handoff, setHandoff] = useState(null)
  const [retryVersion, setRetryVersion] = useState(null)
  const [runs, setRuns] = useState({})
  const [limits, setLimits] = useState({})
  const [notice, setNotice] = useState(null)
  const [modal, setModal] = useState('')
  const [exporting, setExporting] = useState('')
  // Changes by hand that are not a version yet, by the version they started
  // from, and the step that is open.
  const [edits, setEdits] = useState({})
  const [openStep, setOpenStep] = useState(null)
  const [together, setTogether] = useState(false)
  const [applying, setApplying] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [status, setStatus] = useState(() => everyAgent(offline ? 'offline' : 'checking'))
  const [models, setModels] = useState({})
  // The agent of a project without its own: the last one picked, if it still works.
  const [picked, setPicked] = useState(loadAgent)
  const [firstFound, setFirstFound] = useState(offline ? 'local' : 'codex')
  const [unanswered, setUnanswered] = useState(null)
  const [defaults, setPrefs] = useState(loadPrefs)
  const [favorites, setFavorites] = useState(loadFavorites)
  const [saved, setSaved] = useState(true)
  const [composersSaved, setComposersSaved] = useState(true)
  const [loading, setLoading] = useState(false)
  const [compare, setCompare] = useState(null)
  const [comparing, setComparing] = useState(false)
  const compareJob = useRef(null)
  const readyToCompare = useRef(new Set())
  const [renderError, setRenderError] = useState('')
  const [, redraw] = useState(0)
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
  const latestDrafts = useRef(drafts)
  latestDrafts.current = drafts
  const asked = openQuestion(project)
  const question = asked?.id === unanswered ? null : asked
  const selection = bindings[current]
  const pickedWorks = !status[picked] || status[picked] === 'checking' || usable(status[picked])
  const selected = selection?.provider ?? (picked && pickedWorks ? picked : firstFound)
  const prefs = { ...defaults, ...selection?.choices }
  const run = runs[current]
  const working = Object.keys(runs).filter((id) => id !== current).length
  const busy = !!run || !!exporting || comparing || applying
  const getPart = (t) => (t?.sample ? fromSample(t.sample) : parts.current.get(t?.id))
  const part = getPart(version)
  const canExplode = !!version && separable(version.recipe)
  const steps = edits[version?.id]?.items ?? startEdit(version?.recipe ?? [])
  const edited = !!version && isEdited(version.recipe, steps)
  // The steps that the next change goes to, to show them on the part.
  const place = steps.findIndex((item) => item.from === openStep)
  const outlined =
    tab === 'recipe' && !compare && !expanded && place >= 0
      ? [place, ...(together ? identical(steps, place) : [])].map((i) => ({
          op: steps[i].op,
          header: steps.slice(0, i).findLast((item) => item.op.type === 'component')?.op,
        }))
      : null
  const stepLines = useMemo(
    () =>
      outlined && {
        lines: outlined.flatMap(({ op, header }) => inComponent(outline(op), header)),
        cut: outlined[0].op.cut,
      },
    [JSON.stringify(outlined)],
  )
  function showStep(from) {
    setOpenStep(from)
    setTogether(false)
  }
  function remember(id, mesh) {
    const cache = parts.current
    cache.set(id, mesh)
    if (cache.size > 25)
      cache.delete([...cache.keys()].find((key) => key !== id && key !== viewing.current.version))
    redraw((n) => n + 1)
  }
  const draft = (id, change) => setDrafts((old) => ({ ...old, [id]: change(old[id] || '') }))
  function rememberAgent(id, agent, choice, changed) {
    setBindings((old) => ({ ...old, [id]: bindAgent(old[id], agent, choice, changed) }))
  }
  function setText(value) {
    // Keep the agent this was written for. A stand-in for a missing one does not count.
    if (!selection && usable(status[selected])) rememberAgent(current, selected, prefs[selected])
    draft(current, () => value)
  }
  const setNotices = (id, change) => setFailures((old) => ({ ...old, [id]: change(old[id] ?? []) }))
  // Report a request that ended without a part, and whether the composer holds other text.
  function report(id, job, details) {
    const written = (latestDrafts.current[id] || '').trim()
    const separate = !repeats(job) && !!written && written !== job.query
    setNotices(id, (old) => keepNotice(old, { id: job.id, job, separate, ...details }))
    return separate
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
      const mesh = getPart(turn) || (await compute(turn.recipe, null, job.signal, project.id))
      if (job.signal.aborted) return
      remember(turn.id, mesh)
      setCompare({ part: mesh, before: turn.version, after: version.version })
    } catch (e) {
      if (!job.signal.aborted) setNotice({ text: e.message })
    } finally {
      if (!job.signal.aborted) setComparing(false)
    }
  }
  // A result can arrive while a different project is on screen. Wait until
  // the new part is actually shown before opening its comparison.
  useEffect(() => {
    if (!part || !version?.alternative || !readyToCompare.current.delete(version.id)) return
    const source = versions.find((t) => t.version === version.alternative)
    if (source) compareWith(source)
  }, [part, version?.id])
  function update(next) {
    setWorkspace((ws) => ({ ...ws, projects: ws.projects.map((p) => (p.id === next.id ? next : p)) }))
  }
  function open(id) {
    stopCompare()
    showStep(null)
    setWorkspace((ws) => ({ ...ws, current: id }))
    setNotice(null)
    setTab('chat')
    close()
    setExpanded(false)
  }
  function create(p = newProject()) {
    const keep = [
      ...Object.keys(runs),
      ...Object.keys(references).filter((id) => references[id]),
      ...Object.keys(drafts).filter((id) => drafts[id].trim()),
      ...Object.keys(failures).filter((id) => failures[id].length),
    ]
    if (usable(status[selected])) rememberAgent(p.id, selected, prefs[selected])
    setWorkspace((ws) => addProject(ws, p, keep))
    open(p.id)
    requestAnimationFrame(() => inputRef.current?.focus())
  }
  function remove(id) {
    controllers.current.get(id)?.abort()
    controllers.current.delete(id)
    if (projects.find((p) => p.id === id)?.stepInfo)
      stepSource(id, null).catch(() => setNotice({ text: 'Could not remove the local STEP source.' }))
    for (const clear of [setReferences, setDrafts, setBindings, setFailures])
      clear(({ [id]: removed, ...others }) => others)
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
      showStep(null)
      update({ ...project, active: v })
      setNotices(current, (old) => openNotices(old))
    }
  }
  function upload() {
    fileRef.current?.click()
  }
  async function attach(file, page = 1) {
    if (!file) return
    const token = uid()
    setReferences((old) => ({ ...old, [current]: { loading: true, token } }))
    try {
      const ref = await prepareReference(file, page)
      setReferences((old) => (old[current]?.token === token ? { ...old, [current]: ref } : old))
    } catch (e) {
      setReferences((old) => (old[current]?.token === token ? { ...old, [current]: null } : old))
      setNotice({ text: 'Unable to attach drawing. ' + e.message })
    }
  }
  async function importFile(e) {
    const file = e.target.files[0]
    if (!file) return
    e.target.value = ''
    setApplying(true)
    try {
      const step = /\.ste?p$/i.test(file.name)
      if (file.size > (step ? 20000000 : 32000000))
        throw new Error('Choose a STEP file up to 20 MB or a project up to 32 MB.')
      const raw = step ? null : JSON.parse(await file.text())
      let p = step ? newProject(file.name.replace(/\.ste?p$/i, '').slice(0, 90)) : unpackProject(raw)
      if (step || p.turns.some((t) => t.recipe?.some((op) => op.type === 'step'))) {
        const source = step ? file : decodeSTEP(raw.stepData)
        const mesh = await compute(null, 'import', null, null, source)
        if (step) {
          p = appendTurn(p, 'Imported ' + file.name, 'manual', {
            recipe: mesh.recipe,
            summary: 'Imported STEP geometry.',
          })
          remember(p.turns[0].id, mesh)
        } else if (
          p.turns.some((t) =>
            t.recipe?.some((op) => op.type === 'step' && op.index >= (mesh.components?.length ?? 1)),
          )
        )
          throw new Error('Missing STEP geometry.')
        p.stepInfo = JSON.stringify({
          dimensions: mesh.dimensions,
          center: mesh.center,
          bores: mesh.bores.slice(0, 36),
          components: mesh.components,
          envelopes: mesh.envelopes,
        })
        await stepSource(p.id, source)
      }
      create(p)
    } catch (e) {
      close()
      setNotice({
        text:
          'Could not open project. ' +
          (e instanceof SyntaxError ? 'Choose a STEP or GhostCAD project file.' : e.message),
      })
    } finally {
      setApplying(false)
    }
  }

  async function insert(recipe, name) {
    if (busy || edited) throw new Error('Apply or discard any changes first.')
    validateRecipe(recipe)
    setApplying(true)
    try {
      const mesh = await compute(recipe, null, null, current)
      const job = {
        id: uid(),
        project: current,
        base: project.active,
        provider: 'manual',
        meta: {},
        query: 'Added ' + name,
      }
      remember(job.id, mesh)
      setWorkspace((ws) =>
        finishRun(ws, job, { title: name, recipe, summary: 'Added from the component library.' }),
      )
      stopCompare()
      close()
      showStep(null)
      setTab('recipe')
    } finally {
      setApplying(false)
    }
  }
  async function saveComponent(index) {
    setExporting('Exporting STEP…')
    try {
      download(
        await compute(version.recipe, index, null, current),
        filename(project.title, project.active) + '_part_' + (index + 1) + '.step',
      )
    } catch (e) {
      setNotice({ text: e.message })
    } finally {
      setExporting('')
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
  // Store only enough to recover unsent text or an interrupted request. A
  // progress event with no change to that snapshot needs no storage write.
  const composers = saveComposers(projects, bindings, drafts, runs, failures)
  useEffect(() => {
    try {
      localStorage.setItem(sessionKey, composers)
      setComposersSaved(true)
    } catch {
      setComposersSaved(false)
    }
  }, [composers])
  useEffect(() => {
    try {
      localStorage.setItem(prefsKey, JSON.stringify(defaults))
      localStorage.setItem(favoritesKey, JSON.stringify(favorites))
      if (picked) localStorage.setItem(agentKey, picked)
    } catch {
      /* Storage may be unavailable. */
    }
  }, [defaults, favorites, picked])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), notice.project ? 9000 : 5000)
    return () => clearTimeout(id)
  }, [notice])
  useEffect(() => {
    const next = Math.min(
      ...Object.values(limits)
        .map((l) => l.until)
        .filter(Number.isFinite),
    )
    if (!Number.isFinite(next)) return
    const timer = setTimeout(
      () => setLimits((old) => expireLimits(old)),
      Math.min(2147483647, Math.max(0, next - Date.now())),
    )
    return () => clearTimeout(timer)
  }, [limits])
  useEffect(() => {
    setRenderError('')
    if (!version || part) {
      setLoading(false)
      return
    }
    const stop = new AbortController()
    setLoading(true)
    compute(version.recipe, null, stop.signal, project.id)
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
    if (offline) return
    setStatus(everyAgent('checking'))
    try {
      const result = await getProviders()
      setStatus(result)
      setFirstFound(firstAgent(result))
      for (const id of agentIds.filter((id) => usable(result[id]))) loadModels(id)
    } catch {
      setStatus(everyAgent('offline'))
      setFirstFound('local')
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
    const choice = { ...prefs[id], ...change }
    setPrefs((old) => ({ ...old, [id]: choice }))
    rememberAgent(current, selected, choice, id)
  }
  function choose(id, change) {
    if (status[id] && !usable(status[id])) {
      setModal('settings')
      return false
    }
    if (id !== selected)
      setNotices(current, (old) =>
        old.filter((n) => n.interrupted || repeats(n.job) || n.job.query !== text.trim()),
      )
    setPicked(id)
    const choice = { ...prefs[id], ...change }
    rememberAgent(current, id, choice)
    if (change && status[id]) setPrefs((old) => ({ ...old, [id]: choice }))
    return true
  }
  function changeProvider(id) {
    if (!choose(id)) return
    setModal('')
    inputRef.current?.focus()
  }
  function stop() {
    if (!run) return
    // A plain request goes back into the composer. Keep what would not fit there.
    const written = text.trim() && text.trim() !== run.query
    if (run.repair || (written && !repeats(run)))
      report(
        current,
        { ...run, stopped: true },
        {
          error:
            (run.repair ? 'Repair' : 'Request') + ' stopped.' + (written ? ' Your draft is unchanged.' : ''),
          interrupted: true,
        },
      )
    controllers.current.get(current)?.abort()
  }
  function setSteps(items) {
    setEdits((old) => ({ ...old, [version.id]: { items } }))
  }
  function discardSteps() {
    setEdits(({ [version.id]: gone, ...others }) => others)
  }
  // Builds the changed steps. Only a part that works becomes a version.
  async function applySteps() {
    if (!edited || busy) return
    const recipe = steps.map(editedOperation)
    const query = describeEdits(version.recipe, steps).join('\n').slice(0, 2000) || 'Changed the steps'
    const job = { id: uid(), project: project.id, base: version.version, provider: 'manual', meta: {}, query }
    setApplying(true)
    try {
      validateRecipe(recipe)
      const mesh = await compute(recipe, null, null, current)
      remember(job.id, mesh)
      setWorkspace((ws) => finishRun(ws, job, { recipe, summary: 'Edited by hand.' }))
      discardSteps()
      // Keep the step open, unless another project is on screen by now.
      if (viewing.current.project === job.project) setOpenStep(place < 0 ? null : place)
    } catch (e) {
      const [, number, text] = e.message.match(/^Operation (\d+)(?: \(\w+\) failed\.|:) (.*)$/s) ?? []
      const failed = number && Number(number) - 1
      const error = number ? { step: stepName(recipe[failed]) + ' does not work', text } : { text: e.message }
      setEdits((old) => (old[version.id] ? { ...old, [version.id]: { items: steps, error, failed } } : old))
    } finally {
      setApplying(false)
    }
  }
  // What the composer sends. An open question gets its answer from there.
  function send(inspect) {
    if (edited) {
      setNotice({ text: 'Apply or discard your changes to the steps first.' })
      return
    }
    if (!question) return submit({ inspect, reference })
    const { provider, model, effort, alternative, parent } = question
    submit({
      inspect,
      reference,
      using: provider,
      modelChoice: { model, effort },
      alternative,
      reply: true,
      base: parent ?? null,
    })
  }
  //   using, modelChoice   another agent than the project's
  //   base                 the version to start from, if not the one on screen
  //   alternative          the version to try again, or whose question this answers (reply)
  //   repair               the recipe that failed and its error
  //   resolved             the notice that this sends again
  async function submit({
    pasted,
    inspect,
    reference: attachment,
    query: prompt = text.trim(),
    base: from,
    repair,
    using,
    alternative,
    reply,
    modelChoice,
    resolved,
  } = {}) {
    const provider = using ?? selected
    if ((!prompt && !alternative) || busy || controllers.current.has(current)) return
    if (status[provider] && !usable(status[provider])) {
      setModal('settings')
      return
    }
    if (Object.keys(runs).length >= maxRuns) {
      setNotice({ text: maxRuns + ' agents are already working. Wait for one to finish or stop one.' })
      return
    }
    const source = from === undefined ? project : { ...project, active: from }
    const { base, data } = designRequest(source, prompt, reply ? undefined : alternative)
    if (attachment) {
      if (!attachment.jpeg || !['codex', 'claude'].includes(provider)) {
        setNotice({ text: 'Choose Claude Code or Codex and wait for the drawing preview.' })
        return
      }
      data.reference = attachment.jpeg
    }
    if (data.recipe?.some((op) => op.type === 'step')) data.stepInfo = project.stepInfo
    const query = data.prompt
    if (repair) data.repair = repair
    if (provider === 'paste' && !pasted) {
      try {
        setHandoff({ query, base, repair, alternative, reply, resolved, prompt: makePrompt(data) })
      } catch (e) {
        setNotice({ text: e.message })
        return
      }
      setModal('paste')
      return
    }
    stopCompare()
    setTab('chat')
    close()
    const id = project.id
    const local = provider === 'local' || !!pasted
    const meta = local ? {} : choiceFor(models[provider], modelChoice ?? prefs[provider])
    if (!alternative && (selection || usable(status[provider]))) rememberAgent(id, provider, meta)
    const job = {
      id: uid(),
      project: id,
      base,
      alternative,
      reply,
      repair,
      query,
      provider,
      meta,
      ...(attachment ? { usedReference: true } : {}),
      started: Date.now(),
      progress: local ? { phase: 'building' } : undefined,
    }
    const ctl = new AbortController()
    controllers.current.set(id, ctl)
    setRuns((old) => ({ ...old, [id]: job }))
    if (!repeats(job)) draft(id, (old) => (old.trim() === query ? '' : old))
    setNotices(id, (old) => openNotices(old, { resolved, query, base, alternative, repair }))
    const track = (progress) =>
      setRuns((old) => (old[id]?.id === job.id ? { ...old, [id]: { ...old[id], progress } } : old))
    const elsewhere = () => viewing.current.project !== id
    const name = (title) => (project.title === 'New project' && title) || project.title
    let result
    try {
      let reviewedMesh
      if (local)
        result =
          pasted ||
          templateReply(
            query,
            versions.find((t) => t.version === base),
          )
      else {
        const request = {
          ...data,
          provider,
          allowApi: status[provider] === 'api',
          ...(meta.model ? { model: meta.model } : {}),
          ...(meta.effort ? { effort: meta.effort } : {}),
        }
        if (inspect && ['codex', 'claude'].includes(provider)) {
          const reviewed = await inspectDesign(request, ctl.signal, track, {
            build: (recipe, format, signal) => compute(recipe, format, signal, id),
          })
          result = reviewed.result
          reviewedMesh = reviewed.mesh
        } else result = parseReply(JSON.stringify(await requestPart(request, ctl.signal, track)))
      }
      ctl.signal.throwIfAborted()
      if (result.recipe) {
        track({ phase: 'building' })
        const mesh =
          reviewedMesh ??
          (result.sample ? fromSample(result.sample) : await compute(result.recipe, null, ctl.signal, id))
        ctl.signal.throwIfAborted()
        remember(job.id, mesh)
        if (alternative) readyToCompare.current.add(job.id)
      }
      if (attachment) {
        result.usedReference = true
        if (result.recipe) setReferences((old) => (old[id] === attachment ? { ...old, [id]: null } : old))
      }
      setWorkspace((ws) => finishRun(ws, job, result))
      if (!local) setLimits((old) => clearLimit(old, provider, meta.model, job.started))
      if (elsewhere())
        setNotice({
          text: result.question
            ? agents[provider].name + ' has a question about ' + name()
            : name(result.title) + ' is ready',
          project: id,
        })
    } catch (e) {
      if (!ctl.signal.aborted) {
        if (e.candidate) result = { recipe: e.candidate }
        // A limit on one model leaves the agent's other models.
        if (e.limit) setLimits((old) => recordLimit(old, provider, meta.model, e.limit))
        report(
          id,
          { ...job, failed: true },
          {
            error: [e.message, e.limit && limitText(e.limit)].filter(Boolean).join(' '),
            limit: e.limit,
            // Another agent can take over what this one could not finish.
            handOver: !result && !!status[provider],
            broken:
              result?.recipe && provider !== 'local'
                ? { recipe: result.recipe, error: e.message.slice(0, 500) }
                : null,
          },
        )
        if (elsewhere()) setNotice({ text: name(result?.title) + ': ' + e.message, project: id })
      }
      if (!repeats(job) && controllers.current.get(id) === ctl) draft(id, (old) => old || query)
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
    if (selected === 'paste') rememberAgent(next.id, 'local')
  }
  // The bodies of a version, for the exploded view. Built once, when needed.
  function getPieces({ id, recipe }) {
    const cache = pieces.current
    if (!cache.has(id)) {
      const job = compute(recipe, 'pieces', null, current)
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
          new Blob([JSON.stringify(await portableProject(project), null, 2)], { type: 'application/json' }),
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
      else download(await compute(version.recipe, format, null, current), name + '.' + format)
    } catch (e) {
      setNotice({ text: e.message })
    } finally {
      setExporting('')
    }
  }
  const close = () => {
    setModal('')
    setHandoff(null)
    setRetryVersion(null)
  }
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
            className={'saveState ' + (saved && composersSaved ? '' : 'failed')}
            title={
              saved && composersSaved ? 'Stored on this computer' : 'Storage is unavailable. Export a backup.'
            }
          >
            {saved && composersSaved ? <i /> : <TriangleAlert size={15} />}
            {saved && composersSaved ? 'Saved locally' : 'Session only'}
          </span>
          {version && (
            <button
              aria-label="Engineering"
              title="Engineering"
              className="secondary engineeringButton"
              disabled={busy}
              onClick={() => setModal('engineering')}
            >
              <DraftingCompass size={16} />
              <span>Engineering</span>
            </button>
          )}
          <ThemeMenu theme={theme} choose={chooseTheme} />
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
              STEP<small>{part?.components ? 'All components as separate solids' : 'Solid CAD file'}</small>
            </Item>
            <Item icon={<BoxSelect size={17} />} onClick={() => exportFile('stl')}>
              STL<small>Binary mesh for printing</small>
            </Item>
            <Item icon={<BoxSelect size={17} />} onClick={() => exportFile('3mf')}>
              3MF<small>Multi-color mesh for slicers</small>
            </Item>
            <Item icon={<FileBox size={17} />} onClick={() => exportFile('glb')}>
              GLB (glTF)<small>3D scene with PBR materials</small>
            </Item>
            <Item icon={<BoxSelect size={17} />} onClick={() => exportFile('obj')}>
              OBJ<small>Wavefront mesh</small>
            </Item>
            <Item icon={<FileJson size={17} />} onClick={() => exportFile('urdf')}>
              URDF<small>Robotics description with inertia</small>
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
              Recipe JSON
              <small>
                {project.stepInfo
                  ? 'Operations only · excludes STEP source'
                  : 'Operations for version ' + project.active}
              </small>
            </Item>
            <Item icon={<FileJson size={17} />} onClick={() => exportFile('json')}>
              GhostCAD project
              <small>{project.stepInfo ? 'Includes original STEP file' : 'All versions and chat'}</small>
            </Item>
          </Menu>
        </div>
      </header>
      {!expanded && (
        <Chat
          {...{
            hostedDemo,
            project,
            version,
            provider: selected,
            submit,
            busy,
            run,
            select,
            getPart,
            tab,
            setTab,
            text,
            setText,
            notices: failures[current] ?? [],
            question,
            send,
            stop,
            chooseExample,
            reference,
            attach,
            chooseReference: () => imageRef.current.click(),
            detach: () => setReferences((old) => ({ ...old, [current]: null })),
            saveComponent,
            upload,
            inputRef,
            compare,
            compareWith,
          }}
          steps={{
            items: steps,
            setItems: setSteps,
            opened: openStep,
            setOpened: showStep,
            together,
            setTogether,
            failed: edits[version?.id]?.failed,
            apply: applySteps,
            disabled: busy,
          }}
          edit={
            edited && {
              changes: describeEdits(version.recipe, steps),
              error: edits[version.id].error,
              busy,
              apply: applySteps,
              discard: discardSteps,
            }
          }
          picker={{
            provider: selected,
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
          tryAnother={(turn) => {
            setRetryVersion(turn)
            setModal('alternative')
          }}
          dismiss={(id) => setNotices(current, (old) => old.filter((n) => n.id !== id))}
          skipQuestion={() => setUnanswered(question.id)}
          openModal={setModal}
        />
      )}
      <Viewport
        {...{ part, dark, expanded, canvasRef, empty, compare, stopCompare, canExplode, look, stepLines }}
        getPieces={() => getPieces(version)}
        onError={(e) => setNotice({ text: e.message })}
        cancel={exporting.startsWith('Rendering') ? () => video.current?.abort() : null}
        projectId={project.id}
        toggleExpand={() => setExpanded(!expanded)}
        busy={exporting || (loading || comparing || applying ? 'Building preview…' : '')}
        onHelp={() => setModal('help')}
        onCompareDetails={() => setModal('compare')}
      />
      {notice && (
        <div className="toast" role="alert">
          {notice.text}
          {notice.project && projects.some((p) => p.id === notice.project) && (
            <button onClick={() => open(notice.project)}>Open</button>
          )}
        </div>
      )}
      <input
        type="file"
        hidden
        ref={fileRef}
        accept=".json,.step,.stp,application/json"
        onChange={importFile}
      />
      <input
        type="file"
        hidden
        ref={imageRef}
        accept="image/png,image/jpeg,image/webp,.pdf"
        onChange={(e) => {
          attach(e.target.files[0])
          e.target.value = ''
        }}
      />
      {modal === 'engineering' && version && (
        <Engineering key={version.id} {...{ project, version, offline, download }} onClose={close} />
      )}
      {modal === 'library' && <Library version={version} insert={insert} onClose={close} />}
      {modal === 'settings' && hostedDemo && (
        <Dialog title="Agent settings" onClose={close}>
          <p>
            This demo can’t connect to Claude Code, Codex, or other agents on your computer. You can edit
            templates, paste a recipe from another AI chat, and export parts here.
          </p>
          <a className="setupLink" href="../index.html#install">
            Set up GhostCAD locally
          </a>
        </Dialog>
      )}
      {modal === 'settings' && !hostedDemo && (
        <Settings onClose={close} {...{ status, models, prefs, setPref, refresh }} select={changeProvider} />
      )}
      {modal === 'alternative' && retryVersion && (
        <AlternativeDialog
          turn={retryVersion}
          onClose={close}
          request={designRequest(project, '', retryVersion.version).data.prompt}
          {...{ status, models, prefs, limits, submit }}
          full={Object.keys(runs).length >= maxRuns}
        />
      )}
      {modal === 'compare' && compare && part && (
        <CompareDialog
          left={{ turn: versions.find((t) => t.version === compare.before), part: compare.part }}
          right={{ turn: version, part }}
          onClose={close}
          onChoose={(v) => {
            select(v)
            close()
          }}
          disabled={busy}
        />
      )}
      {modal === 'paste' && handoff && (
        <PasteDialog
          onClose={close}
          prompt={handoff.prompt}
          submit={(pasted) => submit({ ...handoff, using: 'paste', pasted })}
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
          <p>Open a new project from a local template. You can change dimensions in Recipe.</p>
          <Examples choose={chooseExample} />
        </Dialog>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')).render(<App />)
