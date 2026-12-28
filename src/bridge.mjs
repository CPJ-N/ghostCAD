// Browser side of the local agent bridge.
async function request(path, options) {
  try {
    return await fetch('/api/' + path, {
      headers: { 'X-GhostCAD': '1', 'Content-Type': 'application/json' },
      ...options,
    })
  } catch {
    throw new Error('The local agent server is unavailable. Start it with npm run dev.')
  }
}

export async function getProviders() {
  const response = await request('providers')
  if (!response.ok) throw new Error('Local agent unavailable.')
  return response.json()
}

export async function getModels(id) {
  const response = await request('models?agent=' + id)
  return response.ok ? response.json() : []
}

export async function requestPart(data, signal, onProgress) {
  return readReply(
    await request(data.review || data.reference ? 'inspect' : 'generate', {
      method: 'POST',
      body: JSON.stringify(data),
      signal,
    }),
    onProgress,
  )
}

// The server sends one JSON object per line: progress updates, then a reply or an error.
export async function readReply(response, onProgress = () => {}) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = '',
    outcome
  function read(line) {
    if (!line.trim()) return
    const event = JSON.parse(line)
    if (event.progress) onProgress(event.progress)
    else outcome = event
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()
      lines.forEach(read)
      if (done) break
    }
    read(buffer)
  } catch {
    outcome = null
  }
  if (outcome?.error) throw Object.assign(new Error(outcome.error), { limit: outcome.limit })
  if (!outcome?.reply) throw new Error('The connection to the local agent server was lost. Try again.')
  return outcome.reply
}
