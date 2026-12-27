import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addProject, appendTurn, elapsed, finishRun, newProject, runLabel, seed } from '../src/model.mjs'
import { readReply } from '../src/bridge.mjs'

const result = { title: 'Block', summary: 'A block.', recipe: [{ type: 'box', size: [3, 2, 1] }] }
const start = (project, extra = {}) => ({
  id: 'run-' + project.id,
  project: project.id,
  base: project.active,
  query: 'Make a block',
  provider: 'codex',
  ...extra,
})

test('a finished run lands in its own project while another project is open', () => {
  const a = newProject(),
    b = seed()
  const run = start(a, { provider: 'claude', meta: { model: 'opus', effort: 'high' } })
  const next = finishRun({ projects: [a, b], current: b.id }, run, result)
  assert.equal(next.current, b.id)
  assert.equal(next.projects[1], b)
  const [done] = next.projects
  assert.equal(done.title, 'Block')
  assert.equal(done.active, 1)
  const turn = done.turns.at(-1)
  assert.equal(turn.id, run.id)
  assert.equal(turn.provider, 'claude')
  assert.equal(turn.model, 'opus')
})

test('a finished run keeps changes made to the project while the agent worked', () => {
  const project = seed()
  const run = start(project)
  const renamed = { ...project, title: 'Pump mount' }
  const [done] = finishRun({ projects: [renamed], current: project.id }, run, result).projects
  assert.equal(done.title, 'Pump mount')
  assert.equal(done.active, 3)
  assert.equal(done.turns.at(-1).parent, 2)
})

test('a run whose project was deleted changes nothing', () => {
  const kept = seed()
  const workspace = { projects: [kept], current: kept.id }
  assert.deepEqual(finishRun(workspace, start(newProject()), result), workspace)
})

test('starting another project clears unused ones but never a project with work in progress', () => {
  const unused = newProject(),
    working = newProject(),
    used = appendTurn(newProject(), 'Make a block', 'codex', result)
  const added = newProject()
  const next = addProject({ projects: [unused, working, used], current: used.id }, added, [working.id])
  assert.deepEqual(
    next.projects.map((p) => p.id),
    [added.id, working.id, used.id],
  )
  assert.equal(next.current, added.id)
})

test('run labels describe what the agent is doing', () => {
  const label = (progress) => runLabel({ provider: 'claude', progress })
  assert.equal(label(undefined), 'Starting Claude Code…')
  assert.equal(label({ phase: 'thinking' }), 'Claude Code is thinking…')
  assert.equal(label({ phase: 'writing' }), 'Writing the part…')
  assert.equal(label({ phase: 'writing', title: 'Hook', operations: 1 }), 'Writing Hook · 1 operation')
  assert.equal(label({ phase: 'writing', title: 'Hook', operations: 5 }), 'Writing Hook · 5 operations')
  assert.equal(label({ phase: 'building' }), 'Building solid…')
  assert.deepEqual([900, 59999, 65000].map(elapsed), ['0s', '59s', '1m 05s'])
})

test('streamed replies report progress across chunk boundaries and surface errors', async () => {
  const stream = (...chunks) =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk)
          controller.close()
        },
      }),
    )
  const encode = (text) => new TextEncoder().encode(text)
  const text = '{"progress":{"phase":"writing","title":"Ø6 plate"}}\n{"reply":{"title":"Block"}}\n'
  const bytes = encode(text)
  const split = bytes.indexOf(0xc3) + 1 // In the middle of the two-byte Ø.
  const seen = []
  const reply = await readReply(stream(bytes.slice(0, split), bytes.slice(split)), (p) => seen.push(p))
  assert.deepEqual(reply, { title: 'Block' })
  assert.deepEqual(seen, [{ phase: 'writing', title: 'Ø6 plate' }])
  await assert.rejects(readReply(stream(encode('{"error":"No login."}'))), { message: 'No login.' })
  await assert.rejects(readReply(stream(encode('{"progress":{}}\n'))), /connection to the local agent server/)
  await assert.rejects(readReply(stream(encode('<html>'))), /connection to the local agent server/)
})
