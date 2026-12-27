// Turns an agent CLI's output lines into progress updates, an answer and a
// failure reason. Copilot prints text. The others print one JSON event per line.
const titlePattern = /"title"\s*:\s*("(?:[^"\\]|\\.)*")/

function outline(text) {
  const progress = { phase: 'writing' }
  try {
    progress.title = JSON.parse(text.match(titlePattern)[1]).slice(0, 90)
  } catch {
    /* The title has not arrived yet. */
  }
  const operations = text.match(/"type"\s*:/g)?.length
  if (operations) progress.operations = operations
  return progress
}

// The CLIs word a used-up plan in many ways, and change them between versions.
export const usageLimit =
  /(rate|usage|session|weekly)[ _]limit|rate_limited|(hit|reached) your (\S+ ){0,3}limit|out of (\S+ )?(usage|credits)|quota|resource_exhausted|too many requests/i

// When a plan can be used again: a time in ms, or the time as the CLI wrote it.
const units = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 }
export function resetOf(text, now = Date.now()) {
  const prefix = /(?:\b(?:resets|try again|retry) in\s+|quotaResetDelay\W+)/i.exec(text)
  if (prefix) {
    const duration =
      /\s*(\d+(?:\.\d+)?)\s*(ms|milliseconds?|d(?:ays?)?|h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)(?![a-z])(?:,?\s*(?:and\s+)?)?/iy
    duration.lastIndex = prefix.index + prefix[0].length
    let total = 0,
      match
    while ((match = duration.exec(text))) {
      const unit = match[2].toLowerCase()
      total += Number(match[1]) * units[unit === 'ms' || unit.startsWith('milli') ? 'ms' : unit[0]]
    }
    if (total > 0 && Number.isFinite(total)) return now + total
  }
  return text.match(
    /\b(?:resets|try again)(?: at| on)? ((?=[^.·(\n]*\d)(?!in )[^.·(\n]{3,40}?)\s*(?:[.·(\n]|$)/i,
  )?.[1]
}

// giveUp is called when the CLI keeps retrying something that will not recover.
export function createReader(id, onProgress = () => {}, giveUp = () => {}) {
  const state = { answer: '', failure: '' }
  let text = '',
    last = '',
    errors = 0,
    step
  function report(progress) {
    const key = JSON.stringify(progress)
    if (key !== last) onProgress(progress)
    last = key
  }
  function write(chunk) {
    text += chunk
    report(outline(text))
  }
  // Say that the CLI is waiting. Without this, minutes of retries look like work.
  const retrying = (attempt, of) => report({ phase: 'retrying', attempt, of })
  const events = {
    claude(e) {
      if (e.type === 'rate_limit_event') {
        const { status, resetsAt, overageStatus = '', isUsingOverage } = e.rate_limit_info ?? {}
        const paid = isUsingOverage || String(overageStatus).startsWith('allowed')
        state.resets = status === 'rejected' && !paid && resetsAt ? resetsAt * 1000 : undefined
      }
      if (e.type === 'system' && e.subtype === 'api_retry') {
        retrying(e.attempt, e.max_retries)
        // The waits grow to half a minute each. A brief limit has cleared by now.
        if (e.error === 'rate_limit' && e.attempt >= 5) {
          state.failure = e.error
          giveUp()
        }
      }
      if (e.type === 'stream_event') {
        const { type, content_block: block, delta } = e.event ?? {}
        if (type === 'message_start') text = ''
        if (type === 'content_block_start' && block?.type === 'thinking') report({ phase: 'thinking' })
        if (delta?.type === 'text_delta') write(delta.text)
      } else if (e.type === 'result') {
        if (e.is_error || e.subtype !== 'success') state.failure = String(e.result || e.subtype)
        else state.answer = e.result
      }
    },
    codex(e) {
      if (e.type === 'turn.started') report({ phase: 'thinking' })
      if (e.type === 'item.completed' && e.item?.type === 'agent_message') {
        text = ''
        write(e.item.text)
      }
      // An error event can precede a successful retry. The exit code decides.
      if (e.type === 'error') {
        state.failure = String(e.message ?? '')
        const [, attempt, of] = state.failure.match(/reconnecting\D*(\d+)\/(\d+)/i) ?? []
        if (of) retrying(Number(attempt), Number(of))
      }
      if (e.type === 'turn.failed') state.failure = String(e.error?.message ?? state.failure)
    },
    antigravity(e) {
      if (e.event === 'init') report({ phase: 'thinking' })
      const update = e.step_update
      if (update?.step_type === 'agent_response' && update.text_delta) {
        if (update.step_index !== step) text = ''
        step = update.step_index
        write(update.text_delta)
      }
      if (e.event === 'result') {
        const { status, response, error } = e.result ?? {}
        if (status === 'SUCCESS') state.answer = response
        else state.failure = String(error || status)
      }
    },
    grok(e) {
      if (e.type === 'thought') report({ phase: 'thinking' })
      if (e.type === 'text') {
        write(e.data)
        state.answer = text
      }
      if (e.type === 'error') state.failure = String(e.message)
    },
    opencode(e) {
      if (e.type === 'step_start') {
        text = ''
        report({ phase: 'thinking' })
      }
      if (e.type === 'text') {
        write(e.part?.text ?? '')
        state.answer = text
        // An earlier error was retried and passed.
        state.failure = ''
        errors = 0
      }
      // The log line for the same failure is more specific, so keep that one.
      if (e.type === 'error') state.failure ||= String(e.error?.data?.message ?? e.error?.name)
    },
    muse({ payload_type: type = '', payload = {} }) {
      if (type === 'run.lifecycle.started') report({ phase: 'thinking' })
      if (type === 'run.output.delta') write(payload.text)
      if (type === 'run.terminal.completed') state.answer = payload.text
      else if (type.startsWith('run.terminal.'))
        state.failure = String(payload.reason || payload.text || payload.terminal)
      if (type === 'task.lifecycle.status')
        for (const { error_kind: kind, attempt } of payload.event?.details?.facets ?? [])
          // A brief limit clears after a retry or two.
          if (kind === 'rate_limited' && attempt >= 3) {
            state.failure = kind
            giveUp()
          }
    },
  }
  return {
    state,
    line(line) {
      if (!events[id]) {
        write(line + '\n')
        state.answer = text
        return
      }
      let event
      try {
        event = JSON.parse(line)
      } catch {
        return
      }
      if (event) events[id](event)
    },
    errorLine(line) {
      if (id !== 'opencode') return
      const quoted = line.match(/ error(?:\.error)?=("(?:[^"\\]|\\.)*")/)?.[1]
      if (!quoted) return
      try {
        state.failure = JSON.parse(quoted).replace(/^\w*Error: /, '')
      } catch {
        return
      }
      if (usageLimit.test(state.failure) || ++errors >= 5) giveUp()
    },
  }
}
