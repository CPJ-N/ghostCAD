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
    const proc = spawn(shell, ['-ilc', `printf '%s' "${mark}$PATH${mark}"`], {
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
      resolve(output.split(mark)[1] ?? '')
    }
    proc.on('error', finish)
    proc.on('close', finish)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk) => {
      output += chunk
      if (output.split(mark).length > 2) finish()
    })
  })
}

// An app opened from the Dock or a launcher does not get the PATH that a
// terminal has, so ask the login shell where the agent CLIs are.
export async function agentPath({ env = process.env, shell = env.SHELL || '/bin/zsh', timeout = 5000 } = {}) {
  const found = await askShell(shell, env, timeout)
  const folders = [
    ...found.split(':'),
    ...(env.PATH ?? '').split(':'),
    ...usual,
    ...(env.HOME ? personal.map((folder) => join(env.HOME, folder)) : []),
  ]
  return [...new Set(folders.filter(Boolean))].join(':')
}
