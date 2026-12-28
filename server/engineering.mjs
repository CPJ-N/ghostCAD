import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function validateSTEP({ step }) {
  if (
    typeof step !== 'string' ||
    step.length > 20000000 ||
    !step.startsWith('ISO-10303-21;') ||
    !step.trimEnd().endsWith('END-ISO-10303-21;')
  )
    throw new Error('Expected a STEP part up to 20 MB.')
  return step
}

const solver =
  process.env.GHOSTCAD_PYTHON ||
  join(homedir(), '.ghostcad', 'solver', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
let running = false
export async function simulate(data, signal) {
  const step = validateSTEP(data)
  const { axis, direction, force, young, poisson, divisions } = data
  const between = (x, a, b) => Number.isFinite(x) && x >= a && x <= b
  if (
    ![axis, direction].every((n) => [0, 1, 2].includes(n)) ||
    !between(force, -1e9, 1e9) ||
    !force ||
    !between(young, 0.01, 1e7) ||
    !between(poisson, 0, 0.49) ||
    !Number.isInteger(divisions) ||
    !between(divisions, 4, 18)
  )
    throw new Error('Check load, material and mesh settings.')
  if (running) throw new Error('A local simulation is already running.')
  running = true
  try {
    const source = await readFile(new URL('./solve.py', import.meta.url), 'utf8')
    signal.throwIfAborted()
    return await new Promise((resolve, reject) => {
      // Only the bundled script runs. STEP and numeric inputs travel on stdin.
      const child = spawn(solver, ['-I', '-c', source], {
        signal,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
      })
      let output = ''
      const timer = setTimeout(() => child.kill('SIGKILL'), 60000)
      child.on('error', () => reject(new Error('Local solver unavailable. Check the Python environment.')))
      child.stdin.on('error', () => {})
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        output += chunk
        if (output.length > 8192) child.kill('SIGKILL')
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        try {
          if (code !== 0) throw new Error()
          const result = JSON.parse(output)
          if (result.error) reject(new Error(result.error))
          else resolve(result)
        } catch {
          reject(new Error('Solver stopped or exceeded the time limit. Try fewer divisions.'))
        }
      })
      child.stdin.end(JSON.stringify({ step, axis, direction, force, young, poisson, divisions }))
    })
  } finally {
    running = false
  }
}
