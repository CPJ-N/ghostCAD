// Checks that the agent CLIs that npm installs are found and can report their
// sign-in. Install the ones to check first, and name them:
//   node test/real-clis.mjs codex claude
// It sends no request, so it needs no account.
import assert from 'node:assert/strict'
import { adapters } from '../server/agents.mjs'
import { invoke, providerState } from '../server/providers.mjs'

const problems = []
async function check(id) {
  const state = await providerState(id)
  console.log(id + ': ' + state)
  if (state === 'missing') problems.push(id + ' was not found')
  if (state !== 'unknown') return
  // A release of a CLI can be broken on one system. That is not for GhostCAD to
  // solve, so only fail if the CLI does start.
  const { code, stdout, stderr } = await invoke(adapters[id].command, ['--version'], { timeout: 30000 })
  if (code === 0) problems.push(id + ' starts, but its sign-in could not be read')
  else console.log(id + ' does not start on this system:\n' + (stderr || stdout))
}
const ids = process.argv.slice(2)
assert(ids.length, 'Name the agents to check.')
await Promise.all(ids.map(check))
assert.deepEqual(problems, [])
