import { motorMount, starters } from '../cad/examples.mjs'
import { validateRecipe } from '../cad/recipe.mjs'
export const agents = {
  codex: {
    name: 'Codex',
    login: 'codex login',
    install: 'npm install -g @openai/codex',
    description: 'Sign in with ChatGPT',
  },
  claude: {
    name: 'Claude Code',
    login: 'claude auth login',
    install: 'npm install -g @anthropic-ai/claude-code',
    description: 'Use your Claude account',
  },
  antigravity: {
    name: 'Antigravity',
    login: 'agy login',
    install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    description: 'Sign in with Google',
  },
  grok: {
    name: 'Grok Build',
    login: 'grok login',
    install: 'npm install -g @xai-official/grok',
    description: 'Sign in with your xAI account',
  },
  opencode: {
    name: 'OpenCode',
    login: 'opencode auth login',
    install: 'npm install -g opencode-ai',
    description: 'Connect a provider',
  },
  muse: {
    name: 'Muse Code',
    login: 'muse login',
    install: 'curl -fsSL https://dev.meta.ai/install.sh | bash',
    description: 'Sign in with Meta',
  },
  copilot: {
    name: 'GitHub Copilot',
    login: 'copilot login',
    install: 'npm install -g @github/copilot',
    description: 'Sign in with GitHub',
  },
  paste: { name: 'Other AI chat', description: 'Copy prompt and paste JSON' },
  local: { name: 'Local templates', description: 'Offline · four part families' },
}

// The agents that run as a CLI on this computer.
export const agentIds = Object.keys(agents).filter((id) => agents[id].login)
export const usable = (state) => state === 'ready' || state === 'installed'
export const firstAgent = (status) =>
  agentIds.find((id) => status[id] === 'ready') ?? agentIds.find((id) => usable(status[id])) ?? 'paste'

// A limit is { model?, resets? }, where resets is a time in ms or the CLI's own words.
export const usedUp = (limit, now = Date.now()) => !!limit && !(limit.resets <= now)
// Another connected agent that can take over a request.
export const nextAgent = (status, id, limits, now) =>
  agentIds.find((other) => other !== id && usable(status[other]) && !usedUp(limits[other], now))
function resetText(resets, now) {
  if (!resets) return ''
  if (typeof resets === 'string') return 'It resets ' + (/^\d/.test(resets) ? 'at ' : 'on ') + resets + '.'
  const at = new Date(resets)
  const day = at.toDateString() !== new Date(now).toDateString()
  return (
    'It resets ' +
    (day
      ? 'on ' + at.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ' '
      : '') +
    'at ' +
    at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) +
    '.'
  )
}
export const limitText = ({ model, resets }, now = Date.now()) =>
  [resetText(resets, now), model && 'Other models of this agent may still work.'].filter(Boolean).join(' ')

export const statusText = {
  installed: 'CLI installed',
  ready: 'Connected',
  api: 'Non-subscription login',
  signin: 'Sign in required',
  missing: 'CLI not installed',
  unknown: 'Unable to check',
  checking: 'Checking…',
  offline: 'Local server needed',
}

export const uid = () => crypto.randomUUID()
export function newProject(title = 'New project') {
  return { id: uid(), title, turns: [], active: null, updated: Date.now() }
}
export function seed() {
  const project = newProject('Motor mount')
  project.turns = [
    {
      id: uid(),
      request: 'Design a motor mount with a 40 mm center bore and four mounting slots in the base.',
      provider: 'claude',
      response:
        'I built the mount with a 146 × 90 mm base, four recessed slots and a raised hub around the bore.',
      version: 1,
      sample: 'original',
      recipe: motorMount({ reinforced: false }),
    },
    {
      id: uid(),
      request: 'Add support ribs and six bolt holes around the bore.',
      provider: 'codex',
      response:
        'Added two support ribs and six counterbored holes on a 72 mm bolt circle. The center bore stays at 40 mm.',
      version: 2,
      sample: 'mount',
      recipe: motorMount(),
      parent: 1,
    },
  ]
  project.active = 2
  project.example = true
  return project
}

export function appendTurn(project, request, provider, result, meta = {}) {
  const last = project.turns.filter((t) => t.recipe).at(-1)
  const version = result.recipe ? (last?.version ?? 0) + 1 : null
  const turn = {
    id: meta.id ?? uid(),
    request,
    provider,
    response: result.question || result.summary,
    version,
    parent: project.active,
    recipe: result.recipe,
    sample: result.sample,
    ...(meta.model ? { model: meta.model } : {}),
    ...(meta.effort ? { effort: meta.effort } : {}),
  }
  const title = !last && result.title && project.title === 'New project' ? result.title : project.title
  return {
    ...project,
    title,
    updated: Date.now(),
    turns: [...project.turns, turn],
    active: version ?? project.active,
  }
}

// Agents can work in several projects at once. A run records the version it
// started from and rejoins the latest state of its own project when it ends.
export const maxRuns = 4
export function finishRun(workspace, run, result) {
  return {
    ...workspace,
    projects: workspace.projects.map((p) =>
      p.id === run.project
        ? appendTurn({ ...p, active: run.base }, run.query, run.provider, result, { ...run.meta, id: run.id })
        : p,
    ),
  }
}

// Clear out unused projects, except those with a run or a draft in progress.
export function addProject(workspace, project, keep = []) {
  const others = workspace.projects.filter(
    (p) => p.turns.length || p.title !== 'New project' || keep.includes(p.id),
  )
  return { projects: [project, ...others], current: project.id }
}

export function runLabel({ provider, progress = {} }) {
  const { phase, title, operations, attempt, of } = progress
  if (phase === 'building') return 'Building solid…'
  if (phase === 'retrying')
    return agents[provider].name + ' is busy. Retry ' + attempt + (of ? ' of ' + of : '') + '…'
  if (phase === 'thinking') return agents[provider].name + ' is thinking…'
  if (phase !== 'writing') return 'Starting ' + agents[provider].name + '…'
  if (!title) return 'Writing the part…'
  const count = operations ? ' · ' + operations + (operations === 1 ? ' operation' : ' operations') : ''
  return 'Writing ' + title + count
}

export function elapsed(ms) {
  const s = Math.floor(ms / 1000)
  return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's'
}

// Follow the selected branch, so restoring V1 and asking for a change does
// not send the unrelated V2 geometry to a different provider.
export function contextFor(project, prompt) {
  let next = project.active
  const history = []
  const current = project.turns.find((t) => t.recipe && t.version === next)
  for (const t of project.turns.slice().reverse()) {
    if (t.recipe ? t.version !== next : t.parent !== next) continue
    history.unshift({ request: t.request, response: t.response })
    if (t.recipe) next = t.parent
    if (history.length >= 8) break
  }
  return { prompt, recipe: current?.recipe, history }
}

export function filename(title, version) {
  return (
    (title
      .replace(/[^a-z0-9_-]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase() || 'part') +
    '_v' +
    version
  )
}

export function unpackProject(raw) {
  if (!raw || !Array.isArray(raw.turns) || raw.turns.length > 1000 || typeof raw.title !== 'string')
    throw new Error('Invalid GhostCAD project.')
  let version = 0
  const turns = raw.turns.map((t) => {
    if (
      !t ||
      typeof t.request !== 'string' ||
      typeof t.response !== 'string' ||
      !Object.hasOwn(agents, t.provider)
    )
      throw new Error('Invalid project history.')
    if (t.recipe) {
      validateRecipe(t.recipe)
      if (t.version !== ++version) throw new Error('Invalid version number.')
    }
    return {
      id: uid(),
      provider: t.provider,
      request: t.request.slice(0, 4000),
      response: t.response.slice(0, 1600),
      recipe: t.recipe,
      version: t.recipe ? t.version : null,
      parent:
        Number.isInteger(t.parent) && t.parent > 0 && t.parent < (t.recipe ? t.version : version + 1)
          ? t.parent
          : null,
      ...(typeof t.model === 'string' && modelPattern.test(t.model) ? { model: t.model } : {}),
      ...(typeof t.effort === 'string' && effortPattern.test(t.effort) ? { effort: t.effort } : {}),
    }
  })
  return {
    ...newProject(raw.title.slice(0, 90) || 'Imported part'),
    turns,
    example: raw.example === true,
    active:
      Number.isInteger(raw.active) && raw.active > 0 && raw.active <= version ? raw.active : version || null,
  }
}

const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+~-]{0,99}$/
const effortPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,19}$/

// The efforts a model accepts. A defaultEffort marks models that always need
// one, because the CLI takes it as part of the model's name. For the CLI's default or a typed name the model
// is unknown, so offer the levels that all listed models share.
export function effortsFor(models = [], id) {
  const model = models.find((m) => m.id === id)
  if (model) return model.efforts
  if (models.some((m) => m.defaultEffort)) return []
  const [first = [], ...rest] = models.map((m) => m.efforts).filter((levels) => levels.length)
  return first.filter((level) => rest.every((levels) => levels.includes(level)))
}

// The saved choice for an agent, without anything its CLI would refuse.
export function choiceFor(models, { model = '', effort = '' } = {}) {
  const valid = modelPattern.test(model) ? model : ''
  const standard = models?.find((m) => m.id === valid)?.defaultEffort ?? ''
  return { model: valid, effort: !models || effortsFor(models, valid).includes(effort) ? effort : standard }
}

export const levelName = (effort) =>
  effort === 'xhigh' ? 'Extra' : effort.charAt(0).toUpperCase() + effort.slice(1)

export function choiceLabel(provider, models, { model, effort }) {
  const name = models?.find((m) => m.id === model)?.name ?? model
  return [name || agents[provider].name, levelName(effort)].filter(Boolean).join(' ')
}

export function searchModels(models, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return models.filter((m) => {
    const text = [m.name, m.id, m.provider].join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export const prefsKey = 'ghostcad.prefs.v1'
export function loadPrefs() {
  let saved
  try {
    saved = JSON.parse(localStorage.getItem(prefsKey))
  } catch {
    /* Storage may be unavailable. */
  }
  const read = (value, pattern) => (typeof value === 'string' && pattern.test(value) ? value : '')
  return Object.fromEntries(
    agentIds.map((id) => [
      id,
      { model: read(saved?.[id]?.model, modelPattern), effort: read(saved?.[id]?.effort, effortPattern) },
    ]),
  )
}

export const favoritesKey = 'ghostcad.favorites.v1'
export function loadFavorites() {
  try {
    return JSON.parse(localStorage.getItem(favoritesKey)).filter(
      (f) => agentIds.includes(f?.agent) && modelPattern.test(f.model) && typeof f.name === 'string',
    )
  } catch {
    return []
  }
}
export function toggleFavorite(favorites, entry) {
  const others = favorites.filter((f) => f.agent !== entry.agent || f.model !== entry.model)
  return others.length < favorites.length ? others : [...favorites, entry]
}

export const storeKey = 'ghostcad.workspace.v1'
export function loadWorkspace() {
  try {
    const data = JSON.parse(localStorage.getItem(storeKey))
    if (data?.projects?.length && data.projects.some((p) => p.id === data.current)) return data
  } catch {
    /* File previews and private windows may lack storage. */
  }
  const initial = seed()
  return { projects: [initial], current: initial.id }
}

export function templateReply(text, current) {
  const prompt = text.toLowerCase()
  const exact = starters.find((s) => s.prompt.toLowerCase() === prompt)
  if (exact)
    return {
      title: exact.title,
      recipe: exact.make(),
      summary: 'Built the ' + exact.title.toLowerCase() + ' using the local template.',
      sample: exact.key,
    }
  const kind = /flange/.test(prompt)
    ? 'flange'
    : /enclosure|case/.test(prompt)
      ? 'enclosure'
      : /plate/.test(prompt)
        ? 'plate'
        : /motor|bracket/.test(prompt)
          ? 'mount'
          : null
  const starter = starters.find((s) => s.key === kind)
  const dims = prompt.match(
    /(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×]\s*(\d+(?:\.\d+)?)/,
  )
  const value = (label) => {
    const before = new RegExp('(\\d+(?:\\.\\d+)?)\\s*(?:mm)?\\s*(?:' + label + ')')
    const after = new RegExp('(?:' + label + ')\\s*(?:of|to|=|:|is)?\\s*(\\d+(?:\\.\\d+)?)')
    return +(prompt.match(before)?.[1] ?? prompt.match(after)?.[1]) || undefined
  }
  const bore = value('center bore|bore|centre bore'),
    bolts = value('bolt holes|bolts')
  const diameter = value('outer diameter|diameter'),
    hole = value('holes|hole diameter')
  if (/\b(?:inch|inches|cm)\b|\d\s*in\b|"/.test(prompt))
    throw new Error('Local templates use millimeters. Enter dimensions in mm.')
  if (bolts !== undefined && (!Number.isInteger(bolts) || bolts > 24 || bolts < 2))
    throw new Error('Use 2–24 bolt holes.')
  if (starter && !(current?.recipe && /(?:scale|resize).*?%/.test(prompt))) {
    const params = { bore, bolts, hole, diameter }
    if (dims) {
      params.width = +dims[1]
      params.depth = +dims[2]
      if (kind === 'plate') params.thickness = +dims[3]
      else params.height = +dims[3]
    }
    if (kind === 'mount' && (bore > 46 || (bolts && bolts !== 6)))
      throw new Error(
        'This mount supports a bore up to 46 mm and six bolts. Use an agent for other patterns.',
      )
    if (
      kind === 'flange' &&
      ((bore ?? 32) >= (diameter ?? 100) * 0.55 || (diameter ?? 100) < 20 || (bolts ?? 6) > 18)
    )
      throw new Error('Use a larger flange or a smaller bore and up to 18 holes.')
    if (
      kind === 'plate' &&
      (Math.min(params.width ?? 100, params.depth ?? 70) < (hole ?? 6) * 5 || params.thickness < 2)
    )
      throw new Error('The holes or bevel do not fit this plate.')
    if (kind === 'enclosure' && (params.width < 65 || params.depth < 35 || params.height < 24))
      throw new Error('The vented enclosure needs at least 65 × 35 × 24 mm.')
    const recipe = starter.make(params)
    const summary = {
      plate: 'Four Ø' + (hole ?? 6) + ' mm holes, rounded corners and a beveled edge.',
      flange: (bolts ?? 6) + ' counterbored holes around a Ø' + (bore ?? 32) + ' mm bore.',
      mount: 'Four slots, two ribs, six counterbores and a Ø' + (bore ?? 40) + ' mm bore.',
      enclosure: 'Open top, seven vents and four internal screw posts.',
    }[kind]
    return {
      title: starter.title,
      recipe,
      summary: 'Built from the ' + starter.title.toLowerCase() + ' template. ' + summary,
    }
  }
  if (current?.recipe) {
    const recipe = structuredClone(current.recipe)
    const scale = prompt.match(/(?:scale|resize).*?(\d+(?:\.\d+)?)\s*%/)
    if (scale) {
      const factor = +scale[1] / 100
      if (factor < 0.05 || factor > 10) throw new Error('Choose a scale between 5% and 1000%.')
      for (const op of recipe) {
        for (const prop of ['size', 'at']) if (op[prop]) op[prop] = op[prop].map((x) => x * factor)
        for (const prop of ['radius', 'height', 'corner', 'bevel', 'round', 'offset'])
          if (op[prop] != null) op[prop] *= factor
        if (op.sections)
          for (const s of op.sections) {
            for (const prop of ['center', 'size']) if (s[prop]) s[prop] = s[prop].map((x) => x * factor)
            for (const prop of ['z', 'radius', 'corner']) if (s[prop] != null) s[prop] *= factor
          }
        if (op.repeat)
          for (const prop of ['step', 'center'])
            if (op.repeat[prop]) op.repeat[prop] = op.repeat[prop].map((x) => x * factor)
        if (op.points) op.points = op.points.map((p) => p.map((x) => x * factor))
      }
      return {
        recipe,
        summary: 'Scaled the entire part to ' + scale[1] + '% of its previous size.',
        title: 'Scaled part',
      }
    }
    if (
      bore &&
      recipe[1]?.type === 'profile' &&
      recipe[2]?.type === 'cylinder' &&
      recipe[3]?.cut &&
      recipe[4]?.cut &&
      recipe[3].radius &&
      recipe[4].radius
    ) {
      const recessOffset = recipe[4].radius - recipe[3].radius
      if (bore / 2 + recessOffset >= recipe[2].radius - 0.5)
        throw new Error('That bore is too large for the hub.')
      recipe[3].radius = bore / 2
      recipe[4].radius = bore / 2 + recessOffset
      return {
        recipe,
        summary: 'Changed the center bore to Ø' + bore + ' mm and updated its recess.',
        title: 'Motor mount',
      }
    }
  }
  throw new Error(
    'Try “100 × 70 × 8 mm plate”, “flange”, “motor mount”, “enclosure” or “scale to 120%”. Select an AI agent for other requests.',
  )
}
