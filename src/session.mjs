// The local composer is separate from portable project files. Opening a
// shared project must never import its author's CLI choices or drafts.
import { validateRecipe } from '../cad/recipe.mjs'
import { agents, agentIds, designRequest, openQuestion, readChoice } from './model.mjs'

export const sessionKey = 'ghostcad.composers.v1'
export const agentKey = 'ghostcad.agent.v1'
const validQuery = (q) => typeof q === 'string' && q.trim() && q.length <= 4000
const knownAgent = (id) => typeof id === 'string' && Object.hasOwn(agents, id) && id !== 'manual'

export function bindAgent(previous, provider, choice, changed = provider) {
  if (!knownAgent(provider)) return null
  const choices = { ...previous?.choices }
  if (agentIds.includes(changed)) choices[changed] = readChoice(choice)
  return { provider, choices }
}

// The agent someone last picked, for projects that have none of their own.
export function loadAgent(read = () => localStorage.getItem(agentKey)) {
  try {
    const id = read()
    return knownAgent(id) ? id : null
  } catch {
    return null
  }
}

// A recovered prompt in the composer is just text. Keep the retry with its
// original version and repair context until that request is actually retried.
export const openNotices = (notices = [], { resolved, query, base, alternative, repair } = {}) =>
  notices.filter((n) => {
    if (n.id === resolved) return false
    if (!n.interrupted) return n.separate && n.job.query !== query
    return (
      n.job.query !== query ||
      n.job.base !== base ||
      n.job.alternative !== alternative ||
      !!n.job.repair ||
      !!repair
    )
  })
export const keepNotice = (notices, notice) => [...openNotices(notices), notice].slice(-5)

// Trying another model on a version repeats a request that the version still has.
export const repeats = (job) => !!job.alternative && !job.reply

const saveRequest = ({
  id,
  query,
  provider,
  base,
  alternative,
  reply,
  repair,
  failed,
  stopped,
  meta,
  usedReference,
}) => ({
  ...(usedReference === true ? { usedReference: true } : {}),
  id,
  query,
  provider,
  base,
  alternative,
  reply,
  repair,
  failed,
  stopped,
  meta: alternative && meta ? readChoice(meta) : undefined,
})

// A running prompt and a follow-up typed while it runs are distinct. Keep
// both, but never recreate an active run, a controller or an automatic retry.
export function saveComposers(projects, bindings, drafts, runs, failures) {
  const entries = {}
  for (const p of projects) {
    const id = p.id
    const selection = bindings[id]
    const draft = drafts[id] || ''
    const requests = [...(failures[id] ?? []).map((n) => n.job), ...(runs[id] ? [runs[id]] : [])]
      .filter((job) => !p.turns.some((t) => t.id === job.id))
      .map(saveRequest)
    if (selection || draft || requests.length)
      entries[id] = { selection, draft, requests: requests.length ? requests : undefined }
  }
  return JSON.stringify(entries)
}

// Only offer a request again if the project still has what it was made for.
function readRequest(project, saved) {
  if (!saved || !validQuery(saved.query) || !knownAgent(saved.provider) || typeof saved.id !== 'string')
    return
  if (project.turns.some((t) => t.id === saved.id)) return
  const base = saved.base ?? null
  if (base !== null && !project.turns.some((t) => t.recipe && t.version === base)) return
  const job = { ...saveRequest(saved), base }
  if (saved.alternative != null) {
    if (saved.reply) {
      const asked = openQuestion(project)
      if (asked?.alternative !== saved.alternative || (asked.parent ?? null) !== base) return
    } else {
      if (!project.turns.some((t) => t.recipe && t.version === saved.alternative)) return
      const original = designRequest(project, '', saved.alternative)
      if (original.base !== base || original.data.prompt !== saved.query) return
    }
  }
  try {
    const { recipe, error } = saved.repair
    job.repair = { recipe: validateRecipe(recipe), error: String(error).slice(0, 500) }
  } catch {
    delete job.repair
  }
  return job
}

export function loadComposers(projects, read = () => localStorage.getItem(sessionKey)) {
  const bindings = {},
    drafts = {},
    failures = {}
  let entries
  try {
    entries = JSON.parse(read())
  } catch {
    // A blocked or corrupt store has no drafts.
  }
  for (const p of projects) {
    const id = p.id
    const { selection, draft, requests } = entries?.[id] ?? {}
    if (knownAgent(selection?.provider)) {
      const choices = {}
      for (const agent of agentIds) {
        if (selection.choices?.[agent]) choices[agent] = readChoice(selection.choices[agent])
      }
      bindings[id] = { provider: selection.provider, choices }
    }
    if (validQuery(draft)) drafts[id] = draft
    const jobs = (Array.isArray(requests) ? requests : []).map((r) => readRequest(p, r)).filter(Boolean)
    if (!jobs.length) continue
    const last = jobs.at(-1)
    if (!drafts[id] && !repeats(last)) drafts[id] = last.query
    failures[id] = jobs.slice(-5).map((job) => {
      const reason = job.stopped ? 'was stopped' : job.failed ? 'failed' : 'was interrupted'
      return {
        id: job.id,
        error: 'The ' + agents[job.provider].name + ' request ' + reason + '. Nothing was resent.',
        separate: !repeats(job) && job.query !== drafts[id],
        interrupted: true,
        job,
      }
    })
  }
  return { bindings, drafts, failures }
}
