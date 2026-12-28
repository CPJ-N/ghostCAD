import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFile, stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { generate, providerState, invoke } from '../server/providers.mjs'
import { createHandler } from '../server/http.mjs'
import { parseReply, makePrompt } from '../cad/conversation.mjs'
import { seed, newProject, appendTurn, contextFor, templateReply, unpackProject } from '../src/model.mjs'

const result = {
  title: 'Block',
  summary: 'Created a single block.',
  recipe: [{ type: 'box', size: [32, 20, 4] }],
}
const request = { prompt: 'Make a block' }
const codexReady = { code: 0, stderr: 'Logged in using ChatGPT', stdout: '' }
const claudeReady = { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) }
const claudeDone = (text) =>
  JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text })
const claudeDelta = (text) =>
  JSON.stringify({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
  })

test('the provider adapters check login, send the design via stdin and remove temporary files', async () => {
  for (const id of ['codex', 'claude', 'copilot']) {
    let temp
    const run = async (cmd, args, { input, cwd, onLine }) => {
      assert.equal(cmd, id)
      if (!input) return id === 'codex' ? codexReady : claudeReady
      temp = cwd
      assert(input.includes(request.prompt))
      assert(!args.includes(request.prompt))
      if (id === 'codex') {
        assert(args.includes('read-only'))
        assert(args.includes('--ephemeral'))
        await writeFile(args[args.indexOf('-o') + 1], JSON.stringify(result))
        return { code: 0 }
      }
      if (id === 'copilot') {
        assert(args.includes('--silent'))
        assert(args.includes('--disable-builtin-mcps'))
        JSON.stringify(result, null, 2).split('\n').forEach(onLine)
        return { code: 0 }
      }
      assert(args.includes('--no-session-persistence'))
      assert.equal(args[args.indexOf('--tools') + 1], '')
      assert.equal(args[args.indexOf('--setting-sources') + 1], '')
      onLine(claudeDone('```json\n' + JSON.stringify(result) + '\n```'))
      return { code: 0 }
    }
    assert.deepEqual(await generate({ ...request, provider: id }, { run }), result)
    await assert.rejects(stat(temp), { code: 'ENOENT' })
  }
})

test('the login check tells a subscription from an API login', async () => {
  assert.equal(
    await providerState('codex', async () => ({ code: 0, stderr: 'Logged in with API key' })),
    'api',
  )
  assert.equal(
    await providerState('claude', async () => ({
      code: 0,
      stdout: '{"loggedIn":true,"authMethod":"apiKey"}',
    })),
    'api',
  )
  assert.equal(
    await providerState('claude', async () => ({ code: 1, stdout: '{"loggedIn":false}' })),
    'signin',
  )
  assert.equal(
    await providerState('codex', async () => {
      throw Object.assign(new Error(), { code: 'ENOENT' })
    }),
    'missing',
  )
  await assert.rejects(
    generate({ ...request, provider: 'claude' }, { run: async () => ({ code: 1, stdout: '{}' }) }),
    /Claude Code login/,
  )
  await assert.rejects(generate({ ...request, provider: 'other' }), /Choose/)
  await assert.rejects(
    generate(
      { ...request, provider: 'codex' },
      { run: async (cmd, args, o) => (o.input ? { code: 1, stderr: 'usage limit' } : codexReady) },
    ),
    /usage limit/,
  )
})

test('a saved API login needs an explicit paid request before the CLI gets a design', async () => {
  const run = async (command, args, options) => {
    assert.deepEqual(args, ['login', 'status'])
    assert.equal(options.input, undefined)
    return { code: 0, stderr: 'Logged in with API key' }
  }
  for (const allowApi of [undefined, false, 'true', 1])
    await assert.rejects(generate({ ...request, provider: 'codex', allowApi }, { run }), /pay-per-use/)
})

test('a subscription comes first, and Claude Code gets its own API key only without one', async () => {
  const names = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY']
  const before = names.map((name) => process.env[name])
  names.forEach((name) => (process.env[name] = 'secret'))
  try {
    let subscribed = true
    const sent = []
    // Like the real CLI, which prefers a key to a subscription.
    const run = async (cmd, args, { env = {}, input, onLine }) => {
      assert.equal(env.OPENAI_API_KEY, undefined)
      if (!input) {
        const authMethod = env.ANTHROPIC_API_KEY ? 'api_key' : subscribed ? 'claude.ai' : 'none'
        return { code: 0, stdout: JSON.stringify({ loggedIn: authMethod !== 'none', authMethod }) }
      }
      sent.push(env.ANTHROPIC_API_KEY)
      onLine(claudeDone(JSON.stringify(result)))
      return { code: 0 }
    }
    assert.equal(await providerState('claude', run), 'ready')
    await generate({ ...request, provider: 'claude' }, { run })
    subscribed = false
    // The composer still shows the subscription. Do not silently bill the key.
    await assert.rejects(
      generate({ ...request, provider: 'claude', allowApi: false }, { run }),
      /pay-per-use/,
    )
    assert.deepEqual(sent, [undefined])
    assert.equal(await providerState('claude', run), 'api')
    assert.deepEqual(await generate({ ...request, provider: 'claude', allowApi: true }, { run }), result)
    assert.deepEqual(sent, [undefined, 'secret'])
    delete process.env.ANTHROPIC_API_KEY
    assert.equal(await providerState('claude', run), 'signin')
  } finally {
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name]
      else process.env[name] = before[i]
    })
  }
})

test('Claude Code progress moves from thinking to the named part and its operation count', async () => {
  const seen = []
  const run = async (cmd, args, { input, onLine }) => {
    if (!input) return claudeReady
    assert(args.includes('stream-json') && args.includes('--include-partial-messages'))
    onLine(JSON.stringify({ type: 'system', subtype: 'init' }))
    onLine('not json')
    onLine(
      JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'thinking' } },
      }),
    )
    onLine(claudeDelta('{"title":"Wall \\"L\\" brac'))
    onLine(claudeDelta('ket","summary":"S","recipe":[{"type":"box","size":[3,2,1]}'))
    onLine(claudeDelta(',{"type":"cylinder"'))
    onLine(claudeDone(JSON.stringify(result)))
    return { code: 0 }
  }
  const options = { run, onProgress: (p) => seen.push(p) }
  assert.deepEqual(await generate({ ...request, provider: 'claude' }, options), result)
  assert.deepEqual(seen, [
    { phase: 'thinking' },
    { phase: 'writing' },
    { phase: 'writing', title: 'Wall "L" bracket', operations: 1 },
    { phase: 'writing', title: 'Wall "L" bracket', operations: 2 },
  ])
})

test('Codex progress comes from its turn events', async () => {
  const seen = []
  const run = async (cmd, args, { input, onLine }) => {
    if (!input) return codexReady
    assert(args.includes('--json'))
    onLine('{"type":"thread.started","thread_id":"1"}')
    onLine('{"type":"turn.started"}')
    onLine(
      JSON.stringify({
        type: 'item.completed',
        item: { type: 'agent_message', text: JSON.stringify(result) },
      }),
    )
    await writeFile(args[args.indexOf('-o') + 1], JSON.stringify(result))
    return { code: 0 }
  }
  await generate({ ...request, provider: 'codex' }, { run, onProgress: (p) => seen.push(p) })
  assert.deepEqual(seen, [{ phase: 'thinking' }, { phase: 'writing', title: 'Block', operations: 1 }])
})

test('a failed run reports the reason the CLI gave', async () => {
  const failing =
    (ready, lines) =>
    async (cmd, args, { input, onLine }) => {
      if (!input) return ready
      lines.forEach((line) => onLine(JSON.stringify(line)))
      return { code: 1, stderr: '' }
    }
  await assert.rejects(
    generate(
      { ...request, provider: 'codex' },
      {
        run: failing(codexReady, [
          { type: 'error', message: 'The model is not supported.' },
          { type: 'turn.failed', error: { message: 'The model is not supported.' } },
        ]),
      },
    ),
    { message: 'Codex: The model is not supported.' },
  )
  // Claude Code sends a rate_limit_event with every request, including healthy ones.
  const usage = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }
  const ended = (text) => ({ type: 'result', subtype: 'success', is_error: true, result: text })
  await assert.rejects(
    generate(
      { ...request, provider: 'claude' },
      { run: failing(claudeReady, [usage, ended('No such model')]) },
    ),
    { message: 'Claude Code: No such model' },
  )
  await assert.rejects(
    generate(
      { ...request, provider: 'claude' },
      { run: failing(claudeReady, [usage, ended("You've hit your session limit")]) },
    ),
    /reached its usage limit/,
  )
  const quiet = async (cmd, args, { input, onLine }) => {
    if (!input) return claudeReady
    onLine(JSON.stringify(ended('Overloaded')))
    return { code: 0 }
  }
  await assert.rejects(generate({ ...request, provider: 'claude' }, { run: quiet }), {
    message: 'Claude Code: Overloaded',
  })
})

test('process output is delivered as whole lines while the agent is still running', async () => {
  const lines = []
  const script = "process.stdout.write('one\\ntw'); setTimeout(() => process.stdout.write('o\\nthree'), 60)"
  await invoke(process.execPath, ['-e', script], { onLine: (line) => lines.push(line) })
  assert.deepEqual(lines, ['one', 'two', 'three'])
})

test('real child process pipe, timeout and cancellation', async () => {
  const result = await invoke(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], {
    input: 'test',
  })
  assert.equal(result.stdout, 'test')
  const sleep = ['-e', 'setTimeout(()=>{},20000)']
  await assert.rejects(invoke(process.execPath, sleep, { timeout: 100 }), /timed out/)
  await assert.rejects(invoke(process.execPath, sleep, { signal: AbortSignal.timeout(100) }), /stopped/)
})

test('local bridge rejects foreign origins, unexpected hosts and oversized requests', async () => {
  let calls = 0
  const handler = createHandler(3210, {
    listProviders: async () => ({ codex: 'ready' }),
    listModels: async (id) => {
      if (id !== 'codex') throw new Error('Unknown agent.')
      return [{ id: 'gpt-a', name: 'GPT A', efforts: [] }]
    },
    generate: async (data, { onProgress }) => {
      calls++
      if (data.prompt === 'quiet failure') throw new Error('No login.')
      onProgress({ phase: 'thinking' })
      if (data.prompt === 'late failure') throw new Error('Stopped early.')
      return result
    },
  })
  async function post(
    overrides = {},
    body = JSON.stringify(request),
    method = 'POST',
    url = '/api/generate',
  ) {
    const req = Object.assign(Readable.from([body]), {
      url,
      method,
      headers: {
        host: 'localhost:3210',
        origin: 'http://localhost:3210',
        'x-ghostcad': '1',
        'content-type': 'application/json',
        ...overrides,
      },
    })
    const res = Object.assign(new EventEmitter(), {
      setHeader() {},
      writeHead(code) {
        this.status = code
      },
      chunks: '',
      write(data) {
        this.chunks += data
      },
      end(data) {
        this.lines = (this.chunks + data).trim().split('\n').map(JSON.parse)
        this.data = this.lines.at(-1)
      },
    })
    await handler(req, res)
    return res
  }
  for (const headers of [
    { origin: 'https://external.invalid' },
    { host: 'external.invalid:3210' },
    { origin: undefined },
    { 'x-ghostcad': undefined },
    { 'content-type': 'text/plain' },
  ])
    assert.equal((await post(headers)).status, 403)
  assert.equal((await post({}, 'x'.repeat(129000))).status, 413)
  assert.equal((await post({}, '{')).status, 400)
  assert.equal((await post({}, '', 'GET', '/../package.json')).status, 404)
  assert.equal(calls, 0)
  const ok = await post()
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.lines, [{ progress: { phase: 'thinking' } }, { reply: result }])
  assert.equal(calls, 1)
  const early = await post({}, JSON.stringify({ prompt: 'quiet failure' }))
  assert.equal(early.status, 400)
  assert.deepEqual(early.lines, [{ error: 'No login.' }])
  const late = await post({}, JSON.stringify({ prompt: 'late failure' }))
  assert.deepEqual(late.lines, [{ progress: { phase: 'thinking' } }, { error: 'Stopped early.' }])
  assert.deepEqual((await post({}, '', 'GET', '/api/providers')).data, { codex: 'ready' })
  const list = await post({}, '', 'GET', '/api/models?agent=codex')
  assert.deepEqual([list.status, list.data], [200, [{ id: 'gpt-a', name: 'GPT A', efforts: [] }]])
  assert.equal((await post({}, '', 'GET', '/api/models?agent=other')).status, 400)
  assert.equal((await post({ 'x-ghostcad': undefined }, '', 'GET', '/api/models?agent=codex')).status, 403)
})

test('conversation handoff uses the selected branch, including questions but no future versions', () => {
  const start = seed()
  const restored = { ...start, active: 1 }
  const q = appendTurn(restored, 'change this', 'claude', { question: 'How thick?' })
  const context = contextFor(q, '4 mm')
  assert.deepEqual(context.recipe, start.turns[0].recipe)
  assert.deepEqual(
    context.history.map((t) => t.request),
    [start.turns[0].request, 'change this'],
  )
  const next = appendTurn(q, '4 mm', 'codex', result)
  assert.equal(next.active, 3)
  assert.equal(next.turns.at(-1).parent, 1)
  const data = contextFor(next, 'Make it larger')
  assert.equal(data.history.length, 3)
  assert(!makePrompt(data).includes(start.turns[1].request))
  const copy = unpackProject(JSON.parse(JSON.stringify(next)))
  assert.notEqual(copy.id, next.id)
  assert.deepEqual(contextFor(copy, 'Make it larger'), data)
})

test('free-text replies, malformed input and unknown actions stay outside CAD', () => {
  assert.deepEqual(parseReply('{"question":"What size?"}'), { question: 'What size?' })
  assert.throws(() => parseReply('a design'))
  assert.throws(() => parseReply('{"title":"A","summary":"B","recipe":[{"type":"exec"}]}'))
  assert.throws(() => makePrompt({ prompt: 'a'.repeat(4001) }))
  assert.throws(() => unpackProject({ title: 'Bad', turns: [{}] }))
  assert.equal(appendTurn(newProject(), 'prompt', 'claude', result).title, 'Block')
})

test('offline templates build dimensioned recipes and apply scaling without mutating earlier versions', () => {
  const plate = templateReply('plate 120 x 90 x 10 with 8 mm holes')
  assert.deepEqual(plate.recipe[0].size, [120, 90, 10])
  assert.equal(plate.recipe[1].radius, 4)
  const next = templateReply('scale to 125%', plate)
  assert.deepEqual(next.recipe[0].size, [150, 112.5, 12.5])
  assert.equal(plate.recipe[1].radius, 4)
  assert.equal(next.recipe[1].radius, 5)
  const flange = templateReply('flange with 8 bolts and a 40 mm bore')
  assert.equal(flange.recipe.length, 19)
  assert.equal(flange.recipe[2].radius, 20)
  assert.throws(() => templateReply('whatever'))
})

test('optional model and effort flags are validated and forwarded only when set', async () => {
  const seen = []
  const run = async (cmd, args, { input, onLine }) => {
    if (!input) return cmd === 'codex' ? codexReady : claudeReady
    seen.push({ cmd, args })
    if (cmd === 'codex') await writeFile(args[args.indexOf('-o') + 1], JSON.stringify(result))
    else onLine(claudeDone(JSON.stringify(result)))
    return { code: 0 }
  }
  await generate({ ...request, provider: 'codex', model: 'o4-mini', effort: 'high' }, { run })
  await generate({ ...request, provider: 'claude', model: 'sonnet', effort: 'max' }, { run })
  assert.equal(seen[0].args[seen[0].args.indexOf('-m') + 1], 'o4-mini')
  assert(seen[0].args.includes('model_reasoning_effort="high"'))
  assert.equal(seen[1].args[seen[1].args.indexOf('--model') + 1], 'sonnet')
  assert.equal(seen[1].args[seen[1].args.indexOf('--effort') + 1], 'max')
  await assert.rejects(
    generate({ ...request, provider: 'codex', model: 'bad;rm -rf /' }, { run }),
    /Invalid model/,
  )
  // Efforts differ by model, so the CLI judges the level. Only its shape is checked here.
  await generate({ ...request, provider: 'codex', effort: 'ultra' }, { run })
  assert(seen[2].args.includes('model_reasoning_effort="ultra"'))
  for (const effort of ['high" evil="1', '--yolo', 'x'.repeat(40)])
    await assert.rejects(
      generate({ ...request, provider: 'claude', effort }, { run }),
      /Invalid reasoning effort/,
    )
})

test('imported projects sanitize invalid parent references and preserve model metadata', () => {
  const base = seed()
  const next = appendTurn(base, 'widen bore', 'claude', result, { model: 'sonnet', effort: 'high' })
  const raw = JSON.parse(JSON.stringify(next))
  raw.turns[0].parent = 99
  raw.turns[1].parent = 2
  const imported = unpackProject(raw)
  assert.equal(imported.turns[0].parent, null)
  assert.equal(imported.turns[1].parent, null)
  assert.equal(imported.turns.at(-1).model, 'sonnet')
  assert.equal(imported.turns.at(-1).effort, 'high')
})

test('scaled motor mount preserves recess offset when changing the bore', () => {
  const mount = templateReply('motor mount')
  const scaled = templateReply('scale to 150%', mount)
  const updated = templateReply('change the bore to 45 mm', scaled)
  assert.equal(updated.recipe[3].radius, 22.5)
  assert.equal(updated.recipe[4].radius, 22.5 + 3.75)
})

test('an explicit repair includes the failed recipe without altering the last good revision', () => {
  const data = contextFor(seed(), 'change the bore')
  const request = makePrompt({ ...data, repair: { recipe: result.recipe, error: 'Disconnected solids' } })
  assert.match(request, /failedAttempt/)
  assert.match(request, /Disconnected solids/)
  assert.equal(data.recipe[3].radius, 20)
  assert(!makePrompt(data).includes('failedAttempt'))
})

test('an agent stopped during sign-in checking never receives the design', async () => {
  const ctl = new AbortController()
  const calls = []
  await assert.rejects(
    generate(
      { ...request, provider: 'codex' },
      {
        signal: ctl.signal,
        run: async (cmd, args, { signal }) => {
          calls.push(args)
          assert.equal(signal, ctl.signal)
          ctl.abort()
          return codexReady
        },
      },
    ),
    { name: 'AbortError' },
  )
  assert.deepEqual(calls, [['login', 'status']])
})
