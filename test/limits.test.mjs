// A used-up plan must never leave someone waiting or without a next step.
// Claude Code's lines were recorded from its CLI with a server that refuses requests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generate } from '../server/providers.mjs'
import { resetOf, usageLimit } from '../server/stream.mjs'
import { readReply } from '../src/bridge.mjs'
import { limitText, nextAgent, runLabel } from '../src/model.mjs'

const signedIn = {
  claude: { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' },
  codex: { code: 0, stdout: 'Logged in using ChatGPT' },
  antigravity: { code: 0, stdout: 'Signed in as someone@example.com (Google OAuth).' },
}
async function failure(provider, events, onProgress) {
  const run = async (command, args, { onLine, signal }) => {
    if (!onLine) return signedIn[provider]
    for (const event of events) {
      if (signal.aborted) throw new Error('Generation stopped.')
      onLine(JSON.stringify(event))
    }
    if (signal.aborted) throw new Error('Generation stopped.')
    return { code: 1, stdout: '', stderr: '' }
  }
  try {
    await generate({ prompt: 'Make a block', provider }, { run, onProgress })
  } catch (e) {
    return e
  }
  assert.fail('The request should have failed')
}
const rejected = (info) => ({
  type: 'rate_limit_event',
  rate_limit_info: { status: 'rejected', overageStatus: 'rejected', isUsingOverage: false, ...info },
})
const ended = (result) => ({ type: 'result', subtype: 'success', is_error: true, result })
const retry = (attempt, error = 'rate_limit', error_status = 429) => ({
  type: 'system',
  subtype: 'api_retry',
  attempt,
  max_retries: 10,
  retry_delay_ms: 593,
  error_status,
  error,
})

test('the wording each CLI uses for a used-up plan is recognized', () => {
  for (const text of [
    "You've hit your 5-hour limit · resets 12:34am (America/Chicago)",
    "You've hit your Opus limit · resets 12:34am (America/Chicago)",
    "You've hit your session limit",
    "You've reached your Fable limit for this week. Switch models?",
    "You've hit your monthly spend limit",
    "You're out of usage credits. Switch to another model",
    "You're out of extra usage",
    'You’ve hit your usage limit. Try again at Nov 11th, 2033 3:37 PM.',
    'exceeded retry limit, last status: 429 Too Many Requests',
    'RESOURCE_EXHAUSTED (code 429): You have exhausted your capacity on this model. Resets in 4m42s.',
    'rate_limit: Usage limit reached',
    'AI_APICallError: Free usage limit reached. Subscribe to keep going.',
  ])
    assert.match(text, usageLimit)
  for (const text of [
    'model nope is not recognized',
    'Prompt exceeds the context limit',
    'Overloaded',
    'fetch failed after 3 retries',
    'The plate is 429 mm long',
  ])
    assert.doesNotMatch(text, usageLimit)
})

test('the reset time is found in what the CLI says', () => {
  const now = Date.parse('2026-12-26T12:00:00Z')
  assert.equal(resetOf("You've hit your 5-hour limit · resets 12:34am (America/Chicago)", now), '12:34am')
  assert.equal(resetOf('Purchase more credits or try again at 3:37 PM.', now), '3:37 PM')
  assert.equal(resetOf('Try again at Nov 11th, 2033 3:37 PM.', now), 'Nov 11th, 2033 3:37 PM')
  assert.equal(resetOf('You have exhausted your capacity. Resets in 4m42s.', now), now + 282000)
  assert.equal(resetOf('reason:QUOTA_EXHAUSTED quotaResetDelay:1h2m3.5s', now), now + 3723500)
  assert.equal(resetOf('Please try again later.', now), undefined)
  assert.equal(resetOf('Try again in a moment.', now), undefined)
  assert.equal(resetOf('No reset here', now), undefined)
})

test('a used-up plan is reported with its reset time', async () => {
  const at = 1798353251
  const plan = await failure('claude', [
    rejected({ resetsAt: at, rateLimitType: 'five_hour' }),
    ended("You've hit your 5-hour limit · resets 12:34am (America/Chicago)"),
  ])
  assert.equal(plan.message, 'Claude Code reached its usage limit.')
  assert.deepEqual(plan.limit, { resets: at * 1000 })

  // Only one model is used up, so the others may still work.
  const model = await failure('claude', [
    rejected({ resetsAt: at, rateLimitType: 'seven_day_opus' }),
    ended("You've hit your Opus limit · resets 12:34am (America/Chicago)"),
  ])
  assert.equal(model.message, 'Claude Code reached its Opus limit.')
  assert.deepEqual(model.limit, { model: 'Opus', resets: at * 1000 })

  const codex = await failure('codex', [
    { type: 'turn.failed', error: { message: "You've hit your usage limit. Try again at 3:37 PM." } },
  ])
  assert.equal(codex.message, 'Codex reached its usage limit.')
  assert.deepEqual(codex.limit, { resets: '3:37 PM' })

  // Paid extra usage continues after the plan is used up, and other failures are not limits.
  const other = await failure('claude', [
    rejected({ resetsAt: at, rateLimitType: 'five_hour', overageStatus: 'allowed', isUsingOverage: true }),
    ended('No such model'),
  ])
  assert.equal(other.message, 'Claude Code: No such model')
  assert.equal(other.limit, undefined)
})

test('an agent that keeps retrying says so, and stops when it is refused again and again', async () => {
  const seen = []
  const refused = await failure(
    'claude',
    [1, 2, 3, 4, 5, 6].map((n) => retry(n)),
    (p) => seen.push(p),
  )
  assert.equal(refused.message, 'Claude Code reached its usage limit.')
  assert.deepEqual(
    seen,
    [1, 2, 3, 4, 5].map((attempt) => ({ phase: 'retrying', attempt, of: 10 })),
  )
  assert.equal(runLabel({ provider: 'claude', progress: seen[2] }), 'Claude Code is busy. Retry 3 of 10…')

  // A busy service can recover, so that is only shown.
  const busy = await failure('claude', [
    ...[1, 5, 9].map((n) => retry(n, 'overloaded', 529)),
    ended('Overloaded'),
  ])
  assert.equal(busy.message, 'Claude Code: Overloaded')
  assert.equal(busy.limit, undefined)

  const codex = []
  await failure('codex', [{ type: 'error', message: 'Reconnecting... 2/5' }], (p) => codex.push(p))
  assert.deepEqual(codex, [{ phase: 'retrying', attempt: 2, of: 5 }])
})

test('the limit reaches the page', async () => {
  const limit = { resets: 1798353251000 }
  const line = JSON.stringify({ error: 'Claude Code reached its usage limit.', limit }) + '\n'
  await assert.rejects(readReply(new Response(line)), (e) => {
    assert.equal(e.message, 'Claude Code reached its usage limit.')
    assert.deepEqual(e.limit, limit)
    return true
  })
})

test('the next agent is one that is connected and not used up', () => {
  const now = Date.parse('2026-12-26T12:00:00')
  const status = { codex: 'ready', claude: 'ready', antigravity: 'installed', grok: 'signin' }
  assert.equal(nextAgent(status, 'claude', {}, now), 'codex')
  assert.equal(nextAgent(status, 'claude', { codex: { resets: now + 1000 } }, now), 'antigravity')
  assert.equal(nextAgent(status, 'claude', { codex: { resets: '3:37 PM' } }, now), 'antigravity')
  // A limit that has reset no longer counts.
  assert.equal(nextAgent(status, 'claude', { codex: { resets: now - 1000 } }, now), 'codex')
  assert.equal(nextAgent({ claude: 'ready', codex: 'missing' }, 'claude', {}, now), undefined)

  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  assert.equal(limitText({ resets: now + 3600000 }, now), 'It resets at ' + time(now + 3600000) + '.')
  assert.match(limitText({ resets: now + 3 * 86400000 }, now), /^It resets on Tue.* at /)
  assert.equal(limitText({ resets: '3:37 PM' }, now), 'It resets at 3:37 PM.')
  assert.equal(limitText({}, now), '')
  assert.equal(
    limitText({ model: 'Opus', resets: '3:37 PM' }, now),
    'It resets at 3:37 PM. Other models of this agent may still work.',
  )
})
