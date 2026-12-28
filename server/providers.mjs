import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseReply, makePrompt } from '../cad/conversation.mjs'
import { adapters, requestFile } from './agents.mjs'
import { findCommand } from './command.mjs'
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

// An API key in the environment would replace the plan someone signed in with,
// and cost extra. Leave them all out. signIn adds an agent's own when needed.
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
export async function invoke(
  binary,
  args,
  { cwd, input = '', env, signal, timeout = 600000, onLine, onErrorLine } = {},
) {
  const command = await findCommand(binary)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Generation stopped.'))
    const proc = spawn(command.file, [...command.args, ...args], {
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
        // The CLI can be a script that started the real program. End both.
        if (process.platform === 'win32')
          spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }).on('error', () =>
            proc.kill(type),
          )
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

// Uses the plan someone signed in with. Only without one does an agent get its
// own keys from the environment, and that counts as an API login.
async function signIn(id, run, signal) {
  const { command, check, state, keys } = adapterFor(id)
  async function ask(env) {
    try {
      const {
        code,
        stdout = '',
        stderr = '',
      } = await run(command, check, {
        timeout: 10000,
        cwd: tmpdir(),
        signal,
        env,
      })
      return state({ code, stdout, output: stdout + ' ' + stderr })
    } catch (e) {
      return e.code === 'ENOENT' ? 'missing' : 'unknown'
    }
  }
  const status = await ask()
  if (status !== 'signin' || !keys) return { status }
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => keys.test(name)))
  if (Object.keys(env).length && ['ready', 'api'].includes(await ask(env))) return { status: 'api', env }
  return { status }
}

export const providerState = async (id, run = invoke, signal) => (await signIn(id, run, signal)).status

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
    const named = reason.match(/(?:hit|reached) your ([A-Z]\w+) limit/)?.[1]
    const model =
      named ?? (/\b(?:on|for) (?:this|the selected) model\b/i.test(reason) ? 'selected model' : null)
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
  const images = []
  for (const [jpeg, limit] of [
    [data.reference, 2000000],
    [data.review?.jpeg, 600000],
  ]) {
    if (jpeg === undefined) continue
    if (
      !['codex', 'claude'].includes(id) ||
      typeof jpeg !== 'string' ||
      jpeg.length > limit ||
      !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(jpeg)
    )
      throw new Error('Invalid inspection image.')
    images.push(jpeg)
  }
  signal?.throwIfAborted()
  const { status, env: keys } = await signIn(id, run, signal)
  signal?.throwIfAborted()
  // The login may have changed since the UI last showed the user their plan.
  if (status === 'api' && data.allowApi !== true)
    throw new Error(
      adapter.name +
        ' now uses a pay-per-use API login. Nothing was sent. Refresh Agent settings before retrying.',
    )
  if (!['ready', 'installed', 'api'].includes(status))
    throw new Error('Check your ' + adapter.name + ' login in Agent settings.')
  const dir = await mkdtemp(join(tmpdir(), 'ghostcad-'))
  try {
    const out = join(dir, 'answer.txt')
    let image,
      input = adapter.input ? adapter.input(prompt) : prompt
    if (images.length) {
      image = images.map((_, i) => join(dir, 'view-' + i + '.jpg'))
      if (id === 'codex') {
        for (const [i, jpeg] of images.entries()) await writeFile(image[i], Buffer.from(jpeg, 'base64'))
      } else {
        const content = images.map((data) => ({
          type: 'image',
          source: { type: 'base64', media_type: 'image/jpeg', data },
        }))
        content.push({ type: 'text', text: prompt })
        input = JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n'
      }
    }
    const fromFile = adapter.prompt === 'file'
    if (fromFile) await writeFile(join(dir, requestFile), prompt)
    // Some CLIs retry a used-up plan for minutes without saying so.
    const giveUp = new AbortController()
    const reader = createReader(id, onProgress, () => giveUp.abort())
    const { state } = reader
    let result
    try {
      signal?.throwIfAborted()
      result = await run(adapter.command, adapter.args({ ...options, out, image }), {
        cwd: dir,
        env: { ...adapter.env, ...keys },
        input: fromFile ? '' : input,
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
    return parseReply(id === 'codex' ? await readFile(out, 'utf8') : state.answer, data)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
