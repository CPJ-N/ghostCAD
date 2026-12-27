import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseReply, makePrompt } from '../cad/conversation.mjs'
import { adapters, requestFile } from './agents.mjs'
import { createReader, resetOf, usageLimit } from './stream.mjs'

// Neither may start with a dash, so a CLI cannot read one as an option.
const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+~-]{0,99}$/
const effortPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,19}$/

function adapterFor(id) {
  if (!Object.hasOwn(adapters, id ?? '')) throw new Error('Unknown agent. Choose one from the agent list.')
  return adapters[id]
}

function validateModelOptions(adapter, { model = '', effort = '' }) {
  if (model !== '' && !(typeof model === 'string' && modelPattern.test(model)))
    throw new Error('Invalid model name.')
  if (
    effort !== '' &&
    !((adapter.effort !== 'model' || model) && typeof effort === 'string' && effortPattern.test(effort))
  )
    throw new Error('Invalid reasoning effort level.')
  return { model, effort }
}

// Use the vendor's login and exclude API-key overrides from the child.
function sessionEnv(extra) {
  const env = { ...process.env }
  for (const k of Object.keys(env)) {
    if (
      /_API_KEY$|^(OPENAI_|ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN|CLAUDECODE$|CODEX_THREAD_ID|COPILOT_(ALLOW_ALL|ASSISTED_APPROVAL|GITHUB_TOKEN|PROVIDER|MODEL_PROVIDER)|GH_TOKEN|GITHUB_TOKEN|GITHUB_COPILOT_PROMPT_MODE_)/i.test(
        k,
      )
    )
      delete env[k]
  }
  return { ...env, NO_COLOR: '1', ...extra }
}

// With onLine, output is delivered line by line and not collected.
export function invoke(
  binary,
  args,
  { cwd, input = '', env, signal, timeout = 600000, onLine, onErrorLine } = {},
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Generation stopped.'))
    const proc = spawn(binary, args, {
      cwd,
      env: sessionEnv(env),
      windowsHide: true,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = '',
      stderr = '',
      errorLine = '',
      received = 0,
      failure,
      killTimer
    const kill = (type) => {
      try {
        if (process.platform === 'win32') proc.kill(type)
        else process.kill(-proc.pid, type)
      } catch {
        /* Already exited. */
      }
    }
    const stop = (reason) => {
      if (failure) return
      failure = new Error(reason)
      kill('SIGTERM')
      killTimer = setTimeout(() => kill('SIGKILL'), 1500)
    }
    const abort = () => stop('Generation stopped.')
    const timer = setTimeout(() => stop('The agent timed out. Try a smaller change.'), timeout)
    signal?.addEventListener('abort', abort, { once: true })
    proc.on('error', (e) => {
      failure = e
    })
    proc.stdout.setEncoding('utf8')
    proc.stderr.setEncoding('utf8')
    proc.stdout.on('data', (chunk) => {
      received += chunk.length
      if (received > (onLine ? 20000000 : 1500000)) return stop('Agent response is too large.')
      stdout += chunk
      if (!onLine) return
      const lines = stdout.split('\n')
      stdout = lines.pop()
      lines.forEach(onLine)
    })
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-10000)
      if (!onErrorLine) return
      const lines = (errorLine + chunk).split('\n')
      errorLine = lines.pop().slice(-10000)
      lines.forEach((line) => onErrorLine(line))
    })
    proc.stdin.on('error', () => {})
    proc.stdin.end(input)
    proc.on('close', (code) => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      signal?.removeEventListener('abort', abort)
      if (onLine && stdout) onLine(stdout)
      if (errorLine) onErrorLine(errorLine)
      if (failure) reject(failure)
      else resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

export async function providerState(id, run = invoke) {
  const { command, check, state } = adapterFor(id)
  try {
    const { code, stdout = '', stderr = '' } = await run(command, check, { timeout: 10000, cwd: tmpdir() })
    return state({ code, stdout, output: stdout + ' ' + stderr })
  } catch (e) {
    return e.code === 'ENOENT' ? 'missing' : 'unknown'
  }
}

export async function listProviders(run = invoke) {
  const ids = Object.keys(adapters)
  const states = await Promise.all(ids.map((id) => providerState(id, run)))
  return Object.fromEntries(ids.map((id, i) => [id, states[i]]))
}

// A list is a convenience. Without one, the default model and a typed name still work.
export async function listModels(id, run = invoke) {
  const { command, models, parseModels, published = [] } = adapterFor(id)
  try {
    const { stdout = '' } = models ? await run(command, models, { timeout: 15000, cwd: tmpdir() }) : {}
    const found = parseModels(stdout).filter((m) => modelPattern.test(m.id))
    return found.length ? found : published
  } catch {
    return published
  }
}

function explain({ name, login }, { failure, resets }, output) {
  const reason = failure || output
  if (usageLimit.test(reason)) {
    // Some limits are for one model, such as "You've hit your Opus limit".
    const model = reason.match(/(?:hit|reached) your ([A-Z]\w+) limit/)?.[1]
    const until = resets ?? resetOf(reason)
    return Object.assign(new Error(name + ' reached its ' + (model ?? 'usage') + ' limit.'), {
      limit: { ...(model ? { model } : {}), ...(until ? { resets: until } : {}) },
    })
  }
  if (login && /sign(ed)? in|log(ged)? ?in\b|authenticat|credentials/i.test(reason))
    return new Error('Sign in to ' + name + ' with ' + login + ' in a terminal and retry.')
  if (failure) return new Error(name + ': ' + failure.split('\n')[0].slice(0, 300))
  return new Error(name + ' stopped before returning a part. Check your connection, CLI version and login.')
}

export async function generate(data, { signal, run = invoke, onProgress } = {}) {
  const id = data?.provider
  const adapter = adapterFor(id)
  const options = validateModelOptions(adapter, data)
  const prompt = makePrompt(data)
  const status = await providerState(id, run)
  if (status !== 'ready' && status !== 'installed')
    throw new Error('Check your ' + adapter.name + ' subscription login in Agent settings.')
  const dir = await mkdtemp(join(tmpdir(), 'ghostcad-'))
  try {
    const out = join(dir, 'answer.txt')
    const fromFile = adapter.prompt === 'file'
    if (fromFile) await writeFile(join(dir, requestFile), prompt)
    // Some CLIs retry a used-up plan for minutes without saying so.
    const giveUp = new AbortController()
    const reader = createReader(id, onProgress, () => giveUp.abort())
    const { state } = reader
    let result
    try {
      result = await run(adapter.command, adapter.args({ ...options, out }), {
        cwd: dir,
        env: adapter.env,
        input: fromFile ? '' : adapter.input ? adapter.input(prompt) : prompt,
        signal: signal ? AbortSignal.any([signal, giveUp.signal]) : giveUp.signal,
        onLine: reader.line,
        onErrorLine: reader.errorLine,
      })
    } catch (e) {
      if (!giveUp.signal.aborted || signal?.aborted) throw e
      throw explain(adapter, state, '')
    }
    const { code, stderr = '' } = result
    // Codex can report an error and then recover, so its exit code decides.
    if (code !== 0 || (state.failure && id !== 'codex'))
      throw explain(adapter, state, stderr + ' ' + state.answer)
    return parseReply(id === 'codex' ? await readFile(out, 'utf8') : state.answer)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
