import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newProject, seed, unpackProject } from '../src/model.mjs'
import {
  bindAgent,
  saveComposers,
  loadComposers,
  loadAgent,
  keepNotice,
  openNotices,
} from '../src/session.mjs'

test('a project retains its agent and thinking levels across model switches and restarts', () => {
  const a = seed(),
    b = newProject()
  const codex = { model: 'gpt-big', effort: 'high' }
  const claude = { model: 'sonnet', effort: 'medium' }
  const bindings = {
    [a.id]: bindAgent(bindAgent(null, 'codex', codex), 'claude', claude),
    [b.id]: bindAgent(null, 'codex', { model: 'gpt-small' }),
  }
  const drafts = { [a.id]: 'Add ribs', [b.id]: 'Make a lid' }
  const saved = saveComposers([a, b], bindings, drafts, {}, {})
  const restored = loadComposers([a, b], () => saved)
  assert.deepEqual(restored, { bindings, drafts, failures: {} })
  assert.equal(restored.bindings[a.id].provider, 'claude')
  assert.deepEqual(restored.bindings[a.id].choices.codex, codex)
  assert.equal(restored.bindings[b.id].choices.codex.model, 'gpt-small')
  const kept = saveComposers([b], bindings, drafts, {}, {})
  assert.deepEqual(Object.keys(JSON.parse(kept)), [b.id])
  assert.deepEqual(Object.keys(loadComposers([b], () => saved).drafts), [b.id])
})

test('an interrupted run keeps both prompts and does not restart itself', () => {
  const p = seed(),
    id = p.id
  const job = {
    id: 'run-1',
    provider: 'codex',
    query: 'Change the bore',
    base: 2,
    progress: { phase: 'writing' },
    started: 123,
  }
  const saved = saveComposers([p], {}, { [id]: 'Then widen the base' }, { [id]: job }, {})
  assert.equal(saved.includes('writing'), false)
  const restored = loadComposers([p], () => saved)
  assert.deepEqual(restored.drafts, { [id]: 'Then widen the base' })
  assert.equal(restored.failures[id][0].job.query, job.query)
  assert.match(restored.failures[id][0].error, /Nothing was resent/)
  assert.equal(saveComposers([p], {}, restored.drafts, {}, restored.failures), saved)
  const empty = saveComposers([p], {}, {}, { [id]: job }, {})
  assert.equal(loadComposers([p], () => empty).drafts[id], job.query)
  const failed = saveComposers([p], {}, restored.drafts, {}, { [id]: [{ job: { ...job, failed: true } }] })
  assert.match(loadComposers([p], () => failed).failures[id][0].error, /request failed/)
  // Looking at another version does not lose the request, but a version that is gone does.
  const other = { ...p, active: 1 }
  assert.equal(loadComposers([other], () => saved).failures[id][0].job.base, 2)
  const cut = { ...p, active: 1, turns: p.turns.slice(0, 1) }
  assert.deepEqual(loadComposers([cut], () => saved).failures, {})
  const completed = { ...p, turns: [...p.turns, { id: job.id }] }
  assert.deepEqual(loadComposers([completed], () => saved).failures, {})
  assert.equal(saveComposers([completed], {}, {}, { [id]: job }, {}), '{}')
})

test('the interrupted retry keeps its version even when its text is also the draft', () => {
  const p = seed()
  const job = { id: 'run-1', provider: 'codex', query: 'Make it taller', base: 2 }
  const saved = saveComposers([p], {}, {}, { [p.id]: job }, {})
  const notices = loadComposers([p], () => saved).failures[p.id]
  assert.equal(notices[0].separate, false)
  assert.deepEqual(openNotices(notices), notices)
  assert.deepEqual(openNotices(notices, { query: job.query, base: 1 }), notices)
  assert.deepEqual(openNotices(notices, { query: 'Other work', base: 2 }), notices)
  assert.deepEqual(openNotices(notices, { query: job.query, base: 2 }), [])
  assert.deepEqual(openNotices(notices, { resolved: job.id }), [])
})

test('drafts and local provider settings never travel with a shared project', () => {
  const p = seed()
  const imported = unpackProject({
    ...p,
    selection: { provider: 'codex' },
    draft: 'Hidden note',
    pending: {},
  })
  assert.equal(imported.selection, undefined)
  assert.equal(imported.draft, undefined)
  assert.equal(imported.pending, undefined)
  const saved = saveComposers([p], { [p.id]: bindAgent(null, 'codex') }, { [p.id]: 'Keep local' }, {}, {})
  assert.deepEqual(
    loadComposers([imported], () => saved),
    { bindings: {}, drafts: {}, failures: {} },
  )
})

test('bad or missing browser storage cannot introduce a new CLI or arbitrary arguments', () => {
  const p = seed(),
    id = p.id
  const empty = { bindings: {}, drafts: {}, failures: {} }
  for (const read of [
    () => {
      throw Error('blocked')
    },
    () => '{',
    () => null,
    () =>
      JSON.stringify({
        [id]: {
          selection: { provider: 'constructor' },
          draft: 'a'.repeat(4001),
          pending: { provider: 'odd', query: 'x' },
        },
      }),
  ])
    assert.deepEqual(loadComposers([p], read), empty)
  const saved = JSON.stringify({
    [id]: {
      selection: {
        provider: 'claude',
        choices: {
          claude: { model: '--invalid', effort: 42 },
          unknown: { model: 'bad' },
        },
      },
    },
  })
  assert.deepEqual(loadComposers([p], () => saved).bindings[id], {
    provider: 'claude',
    choices: { claude: { model: '', effort: '' } },
  })
})

test('an unfinished repair is kept with the recipe that failed, if it is still valid', () => {
  const p = seed()
  const repair = { recipe: [{ type: 'sphere', radius: 4 }], error: 'Disconnected solids.' }
  const job = { id: 'run-1', provider: 'claude', query: 'Add a ball', base: 2, repair }
  const saved = saveComposers([p], {}, {}, { [p.id]: job }, {})
  assert.deepEqual(loadComposers([p], () => saved).failures[p.id][0].job.repair, repair)
  const bad = saved.replace('"sphere"', '"script"')
  const [notice] = loadComposers([p], () => bad).failures[p.id]
  assert.equal(notice.job.repair, undefined)
  assert.equal(notice.job.query, 'Add a ball')
})

test('a request that is not in the composer stays until it is sent again or dismissed', () => {
  const p = seed()
  const notice = (id, query, separate) => ({ id, separate, error: 'Failed.', job: { id, query, base: 2 } })
  const washer = notice('a', 'Create a washer', true)
  // One whose text went back into the composer is replaced by the next.
  const both = keepNotice(
    keepNotice([washer], notice('b', 'Add ribs', false)),
    notice('c', 'Add feet', false),
  )
  assert.deepEqual(
    both.map((n) => n.id),
    ['a', 'c'],
  )
  assert.deepEqual(openNotices(both), [washer])
  assert.deepEqual(openNotices(both, { resolved: 'a' }), [])
  assert.deepEqual(openNotices(both, { query: 'Create a washer' }), [])
  const many = Array.from({ length: 9 }, (_, i) => notice('n' + i, 'Part ' + i, true)).reduce(keepNotice, [])
  assert.equal(many.length, 5)
  assert.equal(many.at(-1).id, 'n8')

  // All of them come back after a restart, next to a run that was cut short.
  const jobs = [washer, notice('d', 'Add feet', true)].map((n) => ({
    ...n,
    job: { ...n.job, provider: 'codex' },
  }))
  const run = { id: 'e', query: 'Add holes', provider: 'claude', base: 2 }
  const saved = saveComposers([p], {}, { [p.id]: 'My draft' }, { [p.id]: run }, { [p.id]: jobs })
  const restored = loadComposers([p], () => saved)
  assert.deepEqual(
    restored.failures[p.id].map((n) => [n.job.query, n.separate]),
    [
      ['Create a washer', true],
      ['Add feet', true],
      ['Add holes', true],
    ],
  )
})

test('the last agent someone picked is remembered', () => {
  assert.equal(
    loadAgent(() => 'claude'),
    'claude',
  )
  for (const read of [
    () => null,
    () => 'constructor',
    () => {
      throw Error('blocked')
    },
  ])
    assert.equal(loadAgent(read), null)
})
