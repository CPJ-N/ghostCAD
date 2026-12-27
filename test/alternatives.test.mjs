import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  seed,
  designRequest,
  finishRun,
  newProject,
  appendTurn,
  unpackProject,
  contextFor,
  openQuestion,
} from '../src/model.mjs'
import { saveComposers, loadComposers } from '../src/session.mjs'

const block = { title: 'Block', summary: 'A block', recipe: [{ type: 'box', size: [40, 20, 10] }] }
function retry(project, alternative, result = block) {
  const { base, data } = designRequest(project, 'Unsent draft', alternative)
  return finishRun(
    { projects: [project], current: project.id },
    {
      id: crypto.randomUUID(),
      project: project.id,
      query: data.prompt,
      alternative,
      base,
      provider: 'claude',
      meta: { model: 'opus' },
    },
    result,
  ).projects[0]
}

test('alternatives use the original parent and request and leave every version intact', () => {
  const p = seed()
  const later = appendTurn(p, 'Secret later request', 'codex', block)
  const request = designRequest(later, 'New draft', 2)
  assert.deepEqual(request, { base: 1, data: contextFor({ ...p, active: 1 }, p.turns[1].request) })
  const branched = retry(later, 2)
  assert.equal(branched.active, 4)
  assert.deepEqual(branched.turns.slice(0, 3), later.turns)
  assert.equal(branched.turns[3].alternative, 2)
  assert.equal(branched.turns[3].parent, 1)
  assert.deepEqual(
    contextFor(branched, 'Continue').history.map((t) => t.request),
    [p.turns[0].request, p.turns[1].request],
  )
  assert.deepEqual(designRequest(branched, '', 4), request)
  assert.deepEqual(designRequest(branched, '', 1), {
    base: null,
    data: { prompt: p.turns[0].request, recipe: undefined, history: [] },
  })
  assert.throws(() => designRequest(p, '', 99), /unavailable/)
})

test('interleaved questions on the same parent do not leak into another model’s branch', () => {
  const first = appendTurn(newProject(), 'Design a block', 'codex', { question: 'Which dimensions?' })
  const p = appendTurn(first, '40 x 20 x 10 mm', 'codex', block)
  const later = appendTurn({ ...p, active: null }, 'A private change', 'codex', { question: 'What shape?' })
  const expected = contextFor(first, '40 x 20 x 10 mm')
  assert.deepEqual(designRequest(later, '', 1).data, expected)
  const alternative = retry(later, 1)
  assert.deepEqual(designRequest(alternative, '', 2).data, expected)
  assert.deepEqual(
    contextFor(alternative, 'Continue').history.map((t) => t.request),
    ['Design a block', '40 x 20 x 10 mm'],
  )
  const question = retry(later, 1, { question: 'Should it have feet?' })
  const imported = unpackProject(JSON.parse(JSON.stringify(question)))
  assert.equal(imported.active, null)
  assert.deepEqual(
    contextFor(imported, 'Yes').history.map((t) => t.response),
    ['Which dimensions?', 'Should it have feet?'],
  )
})

test('only a matching earlier version can be the source of an imported alternative', () => {
  const p = retry(seed(), 2)
  const copy = unpackProject(p)
  assert.equal(copy.turns.at(-1).alternative, 2)
  assert.deepEqual(designRequest(copy, '', 3), designRequest(p, '', 2))
  for (const bad of [
    { alternative: 3 },
    { alternative: 1 },
    { parent: null },
    { request: 'Different request' },
  ]) {
    const tampered = structuredClone(p)
    Object.assign(tampered.turns.at(-1), bad)
    assert.equal(unpackProject(tampered).turns.at(-1).alternative, undefined)
  }
})

test('a retry after a reload remembers which version to start from and preserves draft text', () => {
  const p = seed()
  const run = { id: 'a', base: 1, query: p.turns[1].request, provider: 'claude', alternative: 2 }
  const stored = saveComposers([p], {}, { [p.id]: 'Unsent' }, { [p.id]: run }, {})
  const saved = loadComposers([p], () => stored)
  assert.equal(saved.drafts[p.id], 'Unsent')
  assert.equal(saved.failures[p.id][0].job.alternative, 2)
  assert.deepEqual(loadComposers([p], () => stored.replace('"base":1', '"base":2')).failures, {})
})

const ask = { question: 'Which bolt size?' }
function answer(project, text, result) {
  const asked = openQuestion(project)
  const { base, data } = designRequest({ ...project, active: asked.parent ?? null }, text)
  const run = {
    id: crypto.randomUUID(),
    project: project.id,
    query: text,
    alternative: asked.alternative,
    reply: true,
    base,
    provider: asked.provider,
    meta: { model: asked.model },
  }
  return { data, project: finishRun({ projects: [project], current: project.id }, run, result).projects[0] }
}

test('a question about an alternative keeps the part that was on screen', () => {
  const p = seed()
  for (const version of [1, 2]) {
    const asked = retry(p, version, ask)
    assert.equal(asked.active, 2)
    assert.equal(openQuestion(asked).model, 'opus')
  }
  assert.equal(openQuestion(p), null)
  // An ordinary question is answered by whichever agent is chosen.
  assert.equal(openQuestion(appendTurn(p, 'Add holes', 'codex', ask)), null)
})

test('the answer to a question continues that alternative with the whole exchange', () => {
  const p = seed()
  const original = p.turns[1].request
  const once = answer(retry(p, 2, ask), 'M6', { question: 'How deep?' })
  assert.deepEqual(
    once.data.history.map((t) => t.request),
    [p.turns[0].request, original],
  )
  assert.equal(once.data.recipe, p.turns[0].recipe)
  assert.equal(once.project.active, 2)
  const twice = answer(once.project, '8 mm', block)
  const done = twice.project
  assert.deepEqual([done.active, done.turns.at(-1).alternative, done.turns.at(-1).parent], [3, 2, 1])
  assert.equal(openQuestion(done), null)

  const exchange = [p.turns[0].request, original, 'M6', '8 mm']
  for (const project of [done, unpackProject(JSON.parse(JSON.stringify(done)))]) {
    assert.deepEqual(
      contextFor(project, 'Continue').history.map((t) => t.request),
      exchange,
    )
    // Another try at the answered version repeats the original request, not "8 mm".
    assert.deepEqual(designRequest(project, '', 3), designRequest(p, '', 2))
    const again = retry(project, 3)
    assert.equal(unpackProject(again).turns.at(-1).alternative, 3)
  }

  // A file cannot claim to answer a question that is not there.
  const tampered = structuredClone(done)
  tampered.turns.splice(-3, 2)
  assert.equal(unpackProject(tampered).turns.at(-1).reply, undefined)
})

test('an interrupted answer is only offered while its question is open', () => {
  const p = retry(seed(), 2, ask)
  const run = { id: 'a', base: 1, query: 'M6', provider: 'claude', alternative: 2, reply: true }
  const stored = saveComposers([p], {}, {}, { [p.id]: run }, {})
  const saved = loadComposers([p], () => stored)
  assert.equal(saved.drafts[p.id], 'M6')
  assert.equal(saved.failures[p.id][0].job.reply, true)
  const moved = appendTurn(p, 'Something else', 'codex', block)
  assert.deepEqual(loadComposers([moved], () => stored).failures, {})
})
