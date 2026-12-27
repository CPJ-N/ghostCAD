import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseReply, makePrompt } from '../cad/conversation.mjs'
import { createReader } from './stream.mjs'

const commands = { codex: 'codex', claude: 'claude', copilot: 'copilot' }
const descriptions = { codex: 'Codex', claude: 'Claude Code', copilot: 'GitHub Copilot' }
const modelPattern = /^[a-zA-Z0-9._:/-]{1,80}$/
const allowedEfforts = {
  codex: new Set(['low', 'medium', 'high', 'xhigh']),
  claude: new Set(['low', 'medium', 'high', 'xhigh', 'max']),
}

function validateModelOptions(id, model, effort) {
  if (model !== undefined && model !== '') {
    if (typeof model !== 'string' || !modelPattern.test(model)) throw new Error('Invalid model name.')
  }
  if (effort !== undefined && effort !== '') {
    if (!allowedEfforts[id]?.has(effort)) throw new Error('Invalid reasoning effort level.')
  }
  return { model: model || '', effort: effort || '' }
}

// Use the vendor's login and exclude API-key overrides from the child.
function sessionEnv() {
  const env = { ...process.env }
  for (const k of Object.keys(env)) {
    if (
      /^(OPENAI_|ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN|CLAUDECODE$|CODEX_API_KEY|CODEX_THREAD_ID|COPILOT_(ALLOW_ALL|ASSISTED_APPROVAL|GITHUB_TOKEN|PROVIDER|MODEL_PROVIDER)|GH_TOKEN|GITHUB_TOKEN|GITHUB_COPILOT_PROMPT_MODE_)/i.test(
        k,
      )
    )
      delete env[k]
  }
  env.NO_COLOR = '1'
  return env
}

// With onLine, output is delivered line by line and not collected.
export function invoke(binary, args, { cwd, input = '', signal, timeout = 600000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Generation stopped.'))
    const proc = spawn(binary, args, {
      cwd,
      env: sessionEnv(),
      windowsHide: true,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = '',
      stderr = '',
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
    })
    proc.stdin.on('error', () => {})
    proc.stdin.end(input)
    proc.on('close', (code) => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      signal?.removeEventListener('abort', abort)
      if (onLine && stdout) onLine(stdout)
      if (failure) reject(failure)
      else resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

export async function providerState(id, run = invoke) {
  if (!Object.hasOwn(commands, id)) throw new Error('Unknown agent.')
  try {
    const check = {
      codex: ['login', 'status'],
      claude: ['auth', 'status', '--json'],
      copilot: ['--version', '--no-auto-update'],
    }
    const { code, stdout, stderr } = await run(commands[id], check[id], { timeout: 10000, cwd: tmpdir() })
    if (id === 'copilot') return code === 0 ? 'installed' : 'unknown'
    if (id === 'codex') {
      if (code === 0 && /logged in using ChatGPT/i.test(stdout + ' ' + stderr)) return 'ready'
      if (/api key/i.test(stdout + ' ' + stderr)) return 'api'
    } else {
      const auth = JSON.parse(stdout || '{}')
      if (auth.loggedIn && auth.authMethod === 'claude.ai') return 'ready'
      if (auth.loggedIn) return 'api'
    }
    return 'signin'
  } catch (e) {
    return e.code === 'ENOENT' ? 'missing' : 'unknown'
  }
}

export async function listProviders() {
  const statuses = await Promise.all(Object.keys(commands).map((id) => providerState(id)))
  return Object.fromEntries(Object.keys(commands).map((id, i) => [id, statuses[i]]))
}

export async function generate(data, { signal, run = invoke, onProgress } = {}) {
  const id = data?.provider
  if (!Object.hasOwn(commands, id)) throw new Error('Choose Codex, Claude Code or GitHub Copilot.')
  const { model, effort } = validateModelOptions(id, data?.model, data?.effort)
  const input = makePrompt(data)
  const status = await providerState(id, run)
  if (status !== 'ready' && status !== 'installed')
    throw new Error('Check your ' + descriptions[id] + ' subscription login in Agent settings.')
  const dir = await mkdtemp(join(tmpdir(), 'ghostcad-'))
  try {
    const out = join(dir, 'answer.txt')
    const args =
      id === 'codex'
        ? [
            'exec',
            '--json',
            '--skip-git-repo-check',
            '--ephemeral',
            '--ignore-user-config',
            '--sandbox',
            'read-only',
            '-c',
            'features.shell_tool=false',
            '--no-subagents',
            '-c',
            'features.apps=false',
            '-c',
            'features.plugins=false',
            '-c',
            'web_search="disabled"',
            ...(model ? ['-m', model] : []),
            ...(effort ? ['-c', 'model_reasoning_effort="' + effort + '"'] : []),
            '-o',
            out,
            '-',
          ]
        : id === 'copilot'
          ? [
              '--silent',
              '--no-auto-update',
              '--no-custom-instructions',
              '--disable-builtin-mcps',
              '--available-tools=ask_user',
              '--no-ask-user',
              '--sync-session=off',
            ]
          : [
              '-p',
              '--output-format',
              'stream-json',
              '--verbose',
              '--include-partial-messages',
              '--tools',
              '',
              // Personal instructions, hooks and plugins do not belong in a part
              // request, and they use up the plan's allowance.
              '--setting-sources',
              '',
              '--no-session-persistence',
              '--strict-mcp-config',
              '--disable-slash-commands',
              ...(model ? ['--model', model] : []),
              ...(effort ? ['--effort', effort] : []),
            ]
    const reader = createReader(id, onProgress)
    const { code, stderr = '' } = await run(commands[id], args, {
      cwd: dir,
      input,
      signal,
      onLine: reader.line,
    })
    const { answer, failure } = reader.state
    if (code !== 0 || (failure && id === 'claude')) {
      const reason = failure || stderr + ' ' + answer
      if (id === 'copilot' && /login|sign in|authenticat/i.test(reason))
        throw new Error('Sign in with copilot login in a terminal and retry.')
      if (/(rate|usage|session|weekly).limit|quota/i.test(reason))
        throw new Error('The agent reached its usage limit. Try another connected agent.')
      throw new Error(
        failure
          ? descriptions[id] + ': ' + failure.slice(0, 300)
          : descriptions[id] +
              ' stopped before returning a part. Check your connection, CLI version and login.',
      )
    }
    return parseReply(id === 'codex' ? await readFile(out, 'utf8') : answer)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
