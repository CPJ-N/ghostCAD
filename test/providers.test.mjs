// Antigravity, Grok Build, OpenCode and Muse Code adapters, and every agent's
// model list. The CLI output here is trimmed from real runs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { generate, invoke, listModels, listProviders, providerState } from '../server/providers.mjs'

const part = { title: 'Block', summary: 'Created a block.', recipe: [{ type: 'box', size: [32, 20, 4] }] }
const answer = JSON.stringify(part)
const [first, second] = [answer.slice(0, 40), answer.slice(40)]
const request = { prompt: 'Make a block' }
const json = (...events) => events.map((e) => JSON.stringify(e))
const agy = (step) => ({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', ...step } })
const muse = (payload_type, payload) => ({ schema_version: 1, payload_type, payload })

const cli = {
  antigravity: {
    command: 'agy',
    ready: { code: 0, stdout: 'Signed in as someone@example.com (Google OAuth).' },
    lines: json(
      { event: 'init', init: { model: 'gemini-4-hydrogen-low', tools: ['run_command'] } },
      agy({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
      agy({ step_type: 'agent_response', text_delta: first }),
      agy({ step_type: 'agent_response', text_delta: second }),
      { event: 'result', result: { status: 'SUCCESS', response: answer + '\n', num_turns: 1 } },
    ),
  },
  grok: {
    command: 'grok',
    ready: { code: 0, stdout: 'You are logged in with grok.com.\n\nDefault model: grok-4.6' },
    lines: json(
      { type: 'available_commands', tools: [], commands: ['compact'] },
      { type: 'thought', data: 'A block' },
      { type: 'text', data: first },
      { type: 'text', data: second },
      { type: 'usage', usage: { input_tokens: 1 } },
      { type: 'end', stopReason: 'end_turn', num_turns: 1 },
    ),
  },
  opencode: {
    command: 'opencode',
    ready: { code: 0, stdout: '┌  Credentials ~/.local/share/opencode/auth.json\n│\n└  2 credentials' },
    lines: json(
      { type: 'step_start', part: { type: 'step-start' } },
      { type: 'text', part: { type: 'text', text: answer } },
      { type: 'step_finish', part: { type: 'step-finish', reason: 'stop' } },
    ),
  },
  muse: {
    command: 'muse',
    ready: { code: 0, stdout: '{"plan":"included"}' },
    lines: json(
      muse('run.lifecycle.started', { kind: 'run_started' }),
      muse('run.output.delta', { kind: 'run_output_delta', text: first }),
      muse('run.output.delta', { kind: 'run_output_delta', text: second }),
      muse('run.terminal.completed', { terminal: 'completed', text: answer, reason: null }),
    ),
  },
}
const added = Object.keys(cli)

// Stands in for a signed-in CLI. Only a part request reads output by line.
function fake(id, { lines = cli[id].lines, errors = [], code = 0, stderr = '' } = {}) {
  const calls = []
  async function run(command, args, options) {
    if (!options.onLine) return cli[id].ready
    const file = args.indexOf('--prompt-file')
    const prompt = file < 0 ? options.input : await readFile(join(options.cwd, args[file + 1]), 'utf8')
    calls.push({ command, args, prompt, env: options.env ?? {}, cwd: options.cwd })
    lines.forEach(options.onLine)
    errors.forEach((line) => options.onErrorLine(line))
    if (options.signal.aborted) throw new Error('Generation stopped.')
    return { code, stdout: '', stderr }
  }
  return { run, calls, only: () => calls[0] }
}
const value = (args, flag) => args[args.indexOf(flag) + 1]

test('each added agent gets the design outside its arguments and leaves no files behind', async () => {
  for (const id of added) {
    const { run, only } = fake(id)
    assert.deepEqual(await generate({ ...request, provider: id }, { run }), part, id)
    const { command, args, prompt, cwd } = only()
    assert.equal(command, cli[id].command)
    assert(prompt.includes(request.prompt), id)
    assert(!args.some((arg) => arg.includes(request.prompt)), id)
    await assert.rejects(stat(cwd), { code: 'ENOENT' })
  }
})

test('the added agents run without tools, and without saving a session where the CLI allows it', async () => {
  const seen = {}
  for (const id of added) {
    const { run, only } = fake(id)
    await generate({ ...request, provider: id }, { run })
    seen[id] = only()
  }
  const { deny } = JSON.parse(value(seen.antigravity.args, '--settings')).permissions
  for (const action of ['command', 'read_file', 'write_file', 'read_url', 'execute_url', 'mcp'])
    assert(deny.includes(action + '(*)'), action)
  assert(seen.antigravity.args.includes('--disable-slash-commands'))

  // Grok ignores an empty --tools list, so allow one tool and then remove it.
  const removed = value(seen.grok.args, '--disallowed-tools').split(',')
  assert(value(seen.grok.args, '--tools'))
  for (const tool of [value(seen.grok.args, '--tools'), 'search_tool', 'use_tool'])
    assert(removed.includes(tool), tool)
  assert.equal(value(seen.grok.args, '--permission-mode'), 'dontAsk')
  assert.equal(seen.grok.env.GROK_CLAUDE_RULES_ENABLED, '0')

  const config = JSON.parse(seen.opencode.env.OPENCODE_CONFIG_CONTENT)
  assert.deepEqual(config.permission, { '*': 'deny' })
  assert.equal(config.share, 'disabled')
  assert.equal(seen.opencode.env.OPENCODE_DB, ':memory:')
  assert.equal(seen.opencode.env.OPENCODE_DISABLE_CLAUDE_CODE, '1')

  assert.equal(value(seen.muse.args, '--preset'), 'empty')
  for (const flag of ['--no-session-log', '--no-foreign-personal-context', '--disable-web-tools'])
    assert(seen.muse.args.includes(flag), flag)
})

test('the added agents report progress from thinking to the named part', async () => {
  for (const id of added) {
    const seen = []
    await generate({ ...request, provider: id }, { run: fake(id).run, onProgress: (p) => seen.push(p) })
    assert.deepEqual(seen[0], { phase: 'thinking' }, id)
    assert.deepEqual(seen.at(-1), { phase: 'writing', title: 'Block', operations: 1 }, id)
  }
})

test('sign-in state comes from each CLI', async () => {
  const state = (id, result) => providerState(id, async () => result)
  for (const id of added) assert.equal(await state(id, cli[id].ready), 'ready', id)
  assert.equal(await state('antigravity', { code: 1, stdout: 'Not signed in.' }), 'signin')
  assert.equal(await state('antigravity', { code: 0, stdout: 'Using a Gemini API key.' }), 'api')
  // Grok lists its models and exits normally when it is signed out.
  assert.equal(await state('grok', { code: 0, stdout: 'You are not authenticated.' }), 'signin')
  assert.equal(await state('grok', { code: 0, stdout: 'You are using XAI_API_KEY.' }), 'api')
  assert.equal(await state('muse', { code: 1, stderr: 'muse usage: not logged in' }), 'signin')
  // OpenCode has free models that need no login.
  assert.equal(await state('opencode', { code: 0, stdout: '└  0 credentials' }), 'installed')
  assert.equal(await state('opencode', { code: 1, stdout: '' }), 'unknown')
})

test('a failure shows the reason the CLI gave, in one line', async () => {
  const fail = (id, options) => generate({ ...request, provider: id }, { run: fake(id, options).run })
  const error = 'model nope is not recognized\nAvailable models:\n  Gemini Helium (High)'
  await assert.rejects(
    fail('antigravity', {
      code: 1,
      lines: json({ event: 'result', result: { status: 'ERROR', response: '', error } }),
    }),
    { message: 'Antigravity: model nope is not recognized' },
  )
  await assert.rejects(
    fail('grok', { code: 1, lines: json({ type: 'error', message: "Couldn't set model 'nope'" }) }),
    { message: "Grok Build: Couldn't set model 'nope'" },
  )
  await assert.rejects(
    fail('grok', { code: 1, lines: json({ type: 'error', message: 'rate_limit: Usage limit reached' }) }),
    /usage limit. Try another/,
  )
  // The event only says to check the logs. The log line has the reason.
  await assert.rejects(
    fail('opencode', {
      code: 1,
      lines: json({ type: 'error', error: { data: { message: 'Unexpected server error. Check logs.' } } }),
      errors: [
        'timestamp=1 level=ERROR message=failed error="ProviderModelNotFoundError: Model not found: a/b." cause="ProviderModelNotFoundError: Model not found"',
      ],
    }),
    { message: 'OpenCode: Model not found: a/b.' },
  )
  await assert.rejects(
    fail('muse', {
      code: 1,
      lines: json(muse('run.terminal.failed', { terminal: 'failed', text: '', reason: 'Invalid model' })),
    }),
    { message: 'Muse Code: Invalid model' },
  )
  await assert.rejects(
    fail('muse', { code: 1, lines: [], stderr: 'missing meta credentials: run `muse login`' }),
    { message: 'Sign in to Muse Code with muse login in a terminal and retry.' },
  )
})

test('an agent that silently retries a usage limit is stopped', async () => {
  const limit =
    'level=ERROR message="stream error" providerID=opencode error.error="AI_APICallError: Free usage limit reached. Subscribe to keep going."'
  await assert.rejects(
    generate(
      { ...request, provider: 'opencode' },
      { run: fake('opencode', { lines: [], errors: [limit] }).run },
    ),
    /usage limit. Try another/,
  )
  const retry = (attempt) =>
    muse('task.lifecycle.status', {
      event: {
        details: {
          phase: 'retry_scheduled',
          facets: [{ kind: 'external_attempt', attempt, error_kind: 'rate_limited' }],
        },
      },
    })
  await assert.rejects(
    generate(
      { ...request, provider: 'muse' },
      { run: fake('muse', { lines: json(retry(1), retry(2), retry(3)) }).run },
    ),
    /usage limit. Try another/,
  )
  // A short wait that then succeeds is not a failure.
  const lines = [...json(retry(1)), ...cli.muse.lines]
  assert.deepEqual(
    await generate({ ...request, provider: 'muse' }, { run: fake('muse', { lines }).run }),
    part,
  )
})

test('OpenCode may recover from an error, but does not retry one without end', async () => {
  const error = 'level=ERROR message="stream error" error.error="AI_APICallError: Connection reset"'
  const run = (count, answered) => async (command, args, options) => {
    if (!options.onLine) return cli.opencode.ready
    for (let i = 0; i < count; i++) options.onErrorLine(error)
    if (options.signal.aborted) throw new Error('Generation stopped.')
    if (answered) cli.opencode.lines.forEach(options.onLine)
    return { code: 0, stdout: '', stderr: '' }
  }
  const opencode = { ...request, provider: 'opencode' }
  assert.deepEqual(await generate(opencode, { run: run(2, true) }), part)
  await assert.rejects(generate(opencode, { run: run(5, false) }), { message: 'OpenCode: Connection reset' })
})

test('the user can still stop an added agent', async () => {
  const stop = new AbortController()
  const run = async (command, args, options) => {
    if (!options.onLine) return cli.grok.ready
    stop.abort()
    assert(options.signal.aborted)
    throw new Error('Generation stopped.')
  }
  await assert.rejects(generate({ ...request, provider: 'grok' }, { run, signal: stop.signal }), {
    message: 'Generation stopped.',
  })
})

test('the chosen model and effort reach each CLI under its own flag', async () => {
  const flags = {
    antigravity: ['--model'],
    grok: ['--model', '--effort'],
    opencode: ['--model', '--variant'],
    muse: ['--model', '--effort'],
  }
  for (const id of added) {
    const [model, effort] = flags[id]
    const chosen = fake(id)
    await generate(
      { ...request, provider: id, model: 'vendor/model-1', ...(effort ? { effort: 'low' } : {}) },
      { run: chosen.run },
    )
    assert.equal(value(chosen.only().args, model), 'vendor/model-1', id)
    if (effort) assert.equal(value(chosen.only().args, effort), 'low', id)
    const standard = fake(id)
    await generate({ ...request, provider: id }, { run: standard.run })
    for (const flag of flags[id]) assert(!standard.only().args.includes(flag), id + ' ' + flag)
  }
  // Antigravity's effort is part of the model name, so it needs a model.
  const joined = fake('antigravity')
  await generate(
    { ...request, provider: 'antigravity', model: 'gemini-helium', effort: 'xhigh' },
    { run: joined.run },
  )
  assert.equal(value(joined.only().args, '--model'), 'gemini-helium-xhigh')
  await assert.rejects(
    generate({ ...request, provider: 'antigravity', effort: 'low' }, { run: fake('antigravity').run }),
    /Invalid reasoning effort/,
  )
  for (const model of ['--yolo', '-m', 'a b', 'a;b'])
    await assert.rejects(
      generate({ ...request, provider: 'grok', model }, { run: fake('grok').run }),
      /Invalid model/,
    )
})

test('model lists come from the installed CLIs', async () => {
  const models = (id, stdout) => {
    const calls = []
    const run = async (command, args) => {
      calls.push([command, ...args].join(' '))
      return { code: 0, stdout }
    }
    return listModels(id, run).then((list) => ({ list, calls }))
  }
  const codex = await models(
    'codex',
    JSON.stringify({
      models: [
        {
          slug: 'gpt-b',
          display_name: 'GPT B',
          priority: 2,
          visibility: 'list',
          supported_reasoning_levels: [{ effort: 'low' }, { effort: 'ultra' }],
        },
        { slug: 'gpt-hidden', display_name: 'Hidden', priority: 0, visibility: 'hide' },
        { slug: 'gpt-a', display_name: 'GPT A', priority: 1, visibility: 'list' },
      ],
    }),
  )
  assert.deepEqual(codex, {
    list: [
      { id: 'gpt-a', name: 'GPT A', efforts: [] },
      { id: 'gpt-b', name: 'GPT B', efforts: ['low', 'ultra'] },
    ],
    calls: ['codex debug models'],
  })
  const claude = await models('claude', '')
  assert.deepEqual(claude.calls, [])
  assert.deepEqual(
    claude.list.map((m) => m.id),
    ['opus', 'sonnet', 'haiku', 'fable'],
  )
  assert.deepEqual(
    (
      await models(
        'antigravity',
        'Fetching available models...\ngemini-helium-high\tGemini Helium (High)\ngemini-helium-xhigh\tGemini Helium (XHigh)\ngemini-helium-medium\tGemini Helium (Medium)\ngemini-helium-low\tGemini Helium (Low)\ngemini-4-hydrogen-low   Gemini Hydrogen (Low)\nother-pro\tOther Pro (Preview)',
      )
    ).list,
    [
      {
        id: 'gemini-helium',
        name: 'Gemini Helium',
        efforts: ['low', 'medium', 'high', 'xhigh'],
        defaultEffort: 'medium',
      },
      { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', efforts: ['low'], defaultEffort: 'low' },
      { id: 'other-pro', name: 'Other Pro (Preview)', efforts: [] },
    ],
  )
  const grok = await models(
    'grok',
    'You are logged in with grok.com.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5',
  )
  assert.deepEqual(
    grok.list.map((m) => m.id),
    ['grok-4.6', 'grok-4.5'],
  )
  const opencode = await models(
    'opencode',
    'opencode/one\n{\n  "id": "one",\n  "name": "One Free",\n  "variants": {\n    "low": {},\n    "high": {}\n  }\n}\nanthropic/two\n{\n  "id": "two",\n  "name": "Two"\n}',
  )
  assert.deepEqual(opencode.list, [
    { id: 'opencode/one', name: 'One Free', provider: 'opencode', efforts: ['low', 'high'] },
    { id: 'anthropic/two', name: 'Two', provider: 'anthropic', efforts: [] },
  ])
  const copilot = await models(
    'copilot',
    '  `logLevel`: level\n    - "none"\n  `model`: AI model to use.\n    - "claude-sonnet-5.5"\n    - "gpt-6.3-astra"\n\n  `mouse`: whether\n    - "off"',
  )
  assert.deepEqual(
    copilot.list.map((m) => m.id),
    ['auto', 'claude-sonnet-5.5', 'gpt-6.3-astra'],
  )
})

test('a model list that cannot be read is empty, except for the published Muse models', async () => {
  const broken = async () => {
    throw Object.assign(new Error(), { code: 'ENOENT' })
  }
  for (const id of ['codex', 'antigravity', 'grok', 'opencode', 'copilot'])
    assert.deepEqual(await listModels(id, broken), [], id)
  assert.deepEqual(await listModels('codex', async () => ({ code: 0, stdout: 'not json' })), [])
  const published = await listModels('muse', async () => ({ code: 1, stdout: '' }))
  assert.deepEqual(
    published.map((m) => m.id),
    ['muse-spark-1.3', 'muse-spark-1.2'],
  )
  await assert.rejects(listModels('other', broken), /Unknown agent/)
})

test('API keys in the server environment never reach an agent', async () => {
  const names = ['XAI_API_KEY', 'GEMINI_API_KEY', 'META_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_BASE_URL']
  const before = names.map((name) => process.env[name])
  names.forEach((name) => (process.env[name] = 'secret'))
  try {
    const { stdout } = await invoke(process.execPath, ['-e', 'console.log(JSON.stringify(process.env))'], {
      env: { GHOSTCAD_TEST: 'yes' },
    })
    const env = JSON.parse(stdout)
    for (const name of names) assert.equal(env[name], undefined, name)
    assert.equal(env.GHOSTCAD_TEST, 'yes')
    assert(env.PATH)
  } finally {
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name]
      else process.env[name] = before[i]
    })
  }
})

test('every agent has a status', async () => {
  const states = await listProviders(async () => {
    throw Object.assign(new Error(), { code: 'ENOENT' })
  })
  assert.deepEqual(states, {
    codex: 'missing',
    claude: 'missing',
    antigravity: 'missing',
    grok: 'missing',
    opencode: 'missing',
    muse: 'missing',
    copilot: 'missing',
  })
})
