// Turns an agent CLI's output lines into progress updates, an answer and a
// failure reason. Codex and Claude Code print JSON events. Copilot prints text.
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

export function createReader(id, onProgress = () => {}) {
  const state = { answer: '', failure: '' }
  let text = '',
    last = ''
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
  }
}
