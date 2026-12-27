// The model selector: what it offers, remembers and sends.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agents,
  appendTurn,
  choiceFor,
  choiceLabel,
  effortsFor,
  firstAgent,
  levelName,
  loadFavorites,
  loadPrefs,
  newProject,
  searchModels,
  toggleFavorite,
  unpackProject,
} from '../src/model.mjs'

const models = [
  { id: 'big', name: 'Big Model', efforts: ['low', 'medium', 'high', 'ultra'] },
  { id: 'small', name: 'Small Model', efforts: ['low', 'medium'] },
  { id: 'plain', name: 'Plain', efforts: [] },
]

test('efforts follow the model, and the default offers only what every model accepts', () => {
  assert.deepEqual(effortsFor(models, 'big'), ['low', 'medium', 'high', 'ultra'])
  assert.deepEqual(effortsFor(models, 'plain'), [])
  assert.deepEqual(effortsFor(models, ''), ['low', 'medium'])
  assert.deepEqual(effortsFor(models, 'typed-by-hand'), ['low', 'medium'])
  assert.deepEqual(effortsFor([], ''), [])
  assert.deepEqual(effortsFor(undefined, ''), [])
})

test('a saved effort is dropped when the chosen model lacks it, but kept until the list has loaded', () => {
  const pref = { model: 'small', effort: 'ultra' }
  assert.deepEqual(choiceFor(models, pref), { model: 'small', effort: '' })
  assert.deepEqual(choiceFor(models, { model: 'big', effort: 'ultra' }), { model: 'big', effort: 'ultra' })
  assert.deepEqual(choiceFor(undefined, pref), pref)
  assert.deepEqual(choiceFor(models, undefined), { model: '', effort: '' })
  assert.deepEqual(choiceFor(models, { model: '--yolo', effort: 'low' }), { model: '', effort: 'low' })
})

test('the selector names the choice', () => {
  assert.equal(choiceLabel('codex', models, { model: '', effort: '' }), 'Codex')
  assert.equal(choiceLabel('codex', models, { model: 'big', effort: '' }), 'Big Model')
  assert.equal(choiceLabel('codex', models, { model: 'big', effort: 'high' }), 'Big Model High')
  assert.equal(choiceLabel('codex', models, { model: 'typed', effort: '' }), 'typed')
  assert.equal(choiceLabel('codex', undefined, { model: '', effort: 'xhigh' }), 'Codex Extra')
  assert.deepEqual(['low', 'xhigh', 'max'].map(levelName), ['Low', 'Extra', 'Max'])
})

test('a model without a default of its own always gets a thinking level', () => {
  const list = [{ id: 'helium', name: 'Helium', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }]
  assert.deepEqual(choiceFor(list, { model: 'helium', effort: '' }), { model: 'helium', effort: 'medium' })
  assert.deepEqual(choiceFor(list, { model: 'helium', effort: 'ultra' }), {
    model: 'helium',
    effort: 'medium',
  })
  assert.deepEqual(choiceFor(list, { model: 'helium', effort: 'high' }), { model: 'helium', effort: 'high' })
  // The level is part of the model's name, so it means nothing without one.
  assert.deepEqual(effortsFor(list, ''), [])
  assert.deepEqual(choiceFor(list, { model: '', effort: 'high' }), { model: '', effort: '' })
})

test('favorite models are kept per agent and damaged ones are skipped', () => {
  const one = { agent: 'codex', model: 'big', name: 'Big Model' }
  const two = { agent: 'claude', model: 'big', name: 'Big Claude' }
  const both = toggleFavorite(toggleFavorite([], one), two)
  assert.deepEqual(both, [one, two])
  assert.deepEqual(toggleFavorite(both, { ...one, name: 'Renamed' }), [two])

  const load = (value) => {
    globalThis.localStorage = { getItem: () => value }
    try {
      return loadFavorites()
    } finally {
      delete globalThis.localStorage
    }
  }
  const bad = [null, { ...one, model: '-m' }, { ...one, agent: 'nobody' }, { ...one, name: 5 }]
  assert.deepEqual(load(JSON.stringify([one, ...bad, two])), [one, two])
  for (const value of ['{', 'null', '{"a":1}', null]) assert.deepEqual(load(value), [])
})

test('a long model list can be searched by name, id or provider', () => {
  const list = [...models, { id: 'vendor/x-1', name: 'X One', provider: 'vendor', efforts: [] }]
  const ids = (query) => searchModels(list, query).map((m) => m.id)
  assert.deepEqual(ids(''), ['big', 'small', 'plain', 'vendor/x-1'])
  assert.deepEqual(ids('MODEL'), ['big', 'small'])
  assert.deepEqual(ids('vendor one'), ['vendor/x-1'])
  assert.deepEqual(ids('nothing'), [])
})

test('preferences load for every agent and skip values that are not usable', () => {
  const saved = {
    codex: { model: 'gpt-6.3-astra', effort: 'ultra' },
    opencode: { model: 'vendor/x@1', effort: 'high' },
    grok: { model: '-m', effort: 'a"b' },
    unknown: { model: 'x', effort: '' },
  }
  globalThis.localStorage = { getItem: () => JSON.stringify(saved) }
  try {
    const prefs = loadPrefs()
    assert.deepEqual(prefs.codex, saved.codex)
    assert.deepEqual(prefs.opencode, saved.opencode)
    assert.deepEqual(prefs.grok, { model: '', effort: '' })
    assert.deepEqual(prefs.muse, { model: '', effort: '' })
    assert.equal(prefs.unknown, undefined)
  } finally {
    delete globalThis.localStorage
  }
})

test('the first connected agent is the default, then an installed one, then paste', () => {
  assert.equal(
    firstAgent({ codex: 'signin', claude: 'missing', grok: 'ready', copilot: 'installed' }),
    'grok',
  )
  assert.equal(firstAgent({ codex: 'signin', copilot: 'installed' }), 'copilot')
  // An API login can cost extra, so it is never chosen over a plan.
  assert.equal(firstAgent({ codex: 'api', copilot: 'installed' }), 'copilot')
  assert.equal(firstAgent({ codex: 'api', claude: 'signin' }), 'codex')
  assert.equal(firstAgent({ codex: 'missing' }), 'paste')
})

test('projects made with the added agents and newer efforts can be exported and imported', () => {
  const result = { title: 'Block', summary: 'S', recipe: [{ type: 'box', size: [3, 2, 1] }] }
  for (const id of ['antigravity', 'grok', 'opencode', 'muse']) {
    assert(agents[id].name)
    const project = appendTurn(newProject(), 'Make it', id, result, { model: 'vendor/x@1', effort: 'ultra' })
    const turn = unpackProject(JSON.parse(JSON.stringify(project))).turns[0]
    assert.deepEqual([turn.provider, turn.model, turn.effort], [id, 'vendor/x@1', 'ultra'])
  }
})
