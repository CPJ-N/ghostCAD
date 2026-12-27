import { spawn } from 'node:child_process'
import { join } from 'node:path'

// Starts with a character that cannot continue the name of a shell variable.
const mark = '<ghostcad>'
const usual = ['/opt/homebrew/bin', '/usr/local/bin']
const personal = ['.local/bin', '.grok/bin', '.opencode/bin', '.bun/bin', '.npm-global/bin', '.volta/bin']

function askShell(shell, env, timeout) {
  return new Promise((resolve) => {
    let output = ''
    // An interactive login shell reads every profile, which can start other
    // programs or wait for one. It gets its own group so all of it can be stopped.
    const print = `printf '%s' "${mark}$PATH${mark}"; /usr/bin/env -0; printf '%s' "${mark}"`
    const proc = spawn(shell, ['-ilc', print], {
      env: { ...env, DISABLE_AUTO_UPDATE: 'true' },
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const timer = setTimeout(finish, timeout)
    function finish() {
      clearTimeout(timer)
      try {
        process.kill(-proc.pid, 'SIGKILL')
      } catch {
        /* Already exited. */
      }
      proc.stdout.destroy()
      const [, path = '', variables = ''] = output.split(mark)
      resolve({ path, variables: variables.split('\0').filter((line) => line.includes('=')) })
    }
    proc.on('error', finish)
    proc.on('close', finish)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk) => {
      output += chunk
      if (output.split(mark).length > 3) finish()
    })
  })
}

// What belongs to that shell and not to the app.
const own = /^(PATH|PWD|OLDPWD|SHLVL|_|TERM.*|DISABLE_AUTO_UPDATE|ELECTRON_.*|NODE_OPTIONS)$/

// An app opened from the Dock or a launcher does not get the settings that a
// terminal has. Ask the login shell where the agent CLIs are, and for what they
// may need, such as a proxy or an API key. Returns what to add to process.env.
export async function shellEnv({
  env = process.env,
  shell = env.SHELL || '/bin/zsh',
  timeout = 5000,
  platform = process.platform,
} = {}) {
  // Windows gives every program the same settings.
  if (platform === 'win32') return {}
  const { path, variables } = await askShell(shell, env, timeout)
  const folders = [
    ...path.split(':'),
    ...(env.PATH ?? '').split(':'),
    ...usual,
    ...(env.HOME ? personal.map((folder) => join(env.HOME, folder)) : []),
  ]
  const found = variables.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
  return {
    ...Object.fromEntries(found.filter(([name]) => !own.test(name) && !(name in env))),
    PATH: [...new Set(folders.filter(Boolean))].join(':'),
  }
}
