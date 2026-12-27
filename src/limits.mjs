// Limits are hints from the local CLIs, scoped to this session. A user can
// still choose a model after a plan change or an early reset.
const modelKey = (agent, model = '') => agent + ':' + model.toLowerCase()

// A bare clock time from a local CLI means the next occurrence on this
// computer. Resolve it once at receipt so it cannot keep moving to tomorrow.
export function resetTime(value, now = Date.now()) {
  if (Number.isFinite(value)) return value
  if (typeof value !== 'string') return
  const time = value.trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i)
  if (time) {
    const [, hour, minute, period] = time
    if (+minute > 59 || (period ? +hour < 1 || +hour > 12 : +hour > 23)) return
    const hours = period ? (+hour % 12) + (/pm/i.test(period) ? 12 : 0) : +hour
    const at = new Date(now)
    at.setHours(hours, +minute, 0, 0)
    if (at.getTime() <= now) at.setDate(at.getDate() + 1)
    return at.getTime()
  }
  if (/^[A-Za-z]{3,9} \d{1,2}(?:st|nd|rd|th)?, \d{4} \d{1,2}:\d{2}\s*(?:am|pm)?$/i.test(value)) {
    const at = Date.parse(value.replace(/(\d)(st|nd|rd|th),/i, '$1,').replace(/(\d)(am|pm)$/i, '$1 $2'))
    if (Number.isFinite(at)) return at
  }
}

export const usedUp = (limit, now = Date.now()) => !!limit && !((limit.until ?? limit.resets) <= now)

export function recordLimit(limits, agent, model, limit, now = Date.now()) {
  const saved = { ...limit, observed: now, until: resetTime(limit.resets, now) }
  if (!limit.model) return { ...limits, [agent]: saved }
  const next = { ...limits, [modelKey(agent, model)]: saved }
  // A CLI default can identify the model in its error (e.g. Opus). Mark
  // that alias as well, leaving every other model on the agent available.
  if (/^[\w.-]+$/.test(limit.model)) next[modelKey(agent, limit.model)] = saved
  return next
}

export function limitFor(limits, agent, model, now = Date.now()) {
  const plan = limits[agent]
  if (usedUp(plan, now)) return plan
  const specific = limits[modelKey(agent, model)]
  return usedUp(specific, now) ? specific : undefined
}

export function clearLimit(limits, agent, model, started) {
  const matched = new Set([limits[agent], limits[modelKey(agent, model)]])
  // An older request finishing in another project cannot clear a more
  // recent refusal. Remove all aliases for the successful model together.
  return Object.fromEntries(
    Object.entries(limits).filter(([, value]) => !matched.has(value) || value.observed > started),
  )
}

export function expireLimits(limits, now = Date.now()) {
  return Object.fromEntries(Object.entries(limits).filter(([, value]) => usedUp(value, now)))
}
