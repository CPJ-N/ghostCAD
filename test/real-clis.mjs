// Checks that the agent CLIs that npm installs are found and can report their
// sign-in. Install the ones to check first, and name them:
//   node test/real-clis.mjs codex claude
// It sends no request, so it needs no account.
import assert from 'node:assert/strict'
import { providerState } from '../server/providers.mjs'

const states = await Promise.all(process.argv.slice(2).map(async (id) => [id, await providerState(id)]))
for (const [id, state] of states) console.log(id + ': ' + state)
assert(states.length)
assert.deepEqual(
  states.filter(([, state]) => state === 'missing' || state === 'unknown'),
  [],
)
