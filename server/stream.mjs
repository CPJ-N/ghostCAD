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

export const usageLimit = /(rate|usage|session|weekly)[ _]limit|rate_limited|quota/i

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
  const events = {
    claude(e) {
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
      if (e.type === 'error') state.failure = String(e.message ?? '')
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
