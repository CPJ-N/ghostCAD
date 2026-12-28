// One entry per agent CLI: how to check its sign-in, list its models and ask
// it for a part without tools, personal instructions or a saved session.
//
//   login    the vendor's sign-in command, for messages
//   check    arguments that report sign-in, read by state({ code, stdout, output })
//   keys     variables that sign in without a plan, used if there is no other login
//   models   arguments that list models, read by parseModels(stdout)
//   effort   'model' if the CLI takes the effort as part of the model's name
//   prompt   'stdin', or 'file' for a CLI that only reads one
//   args     arguments for one request, given { model, effort, out }
//   env      variables for the request
const option = (flag, value) => (value ? [flag, value] : [])
const lines = (text) => text.split('\n').map((line) => line.trim())
const standard = ['low', 'medium', 'high', 'xhigh', 'max']
const models = (ids, efforts = []) => ids.map((id) => ({ id, name: id, efforts }))

export const requestFile = 'request.txt'

export const adapters = {
  codex: {
    name: 'Codex',
    command: 'codex',
    check: ['login', 'status'],
    state({ code, output }) {
      if (code === 0 && /logged in using ChatGPT/i.test(output)) return 'ready'
      return /api key/i.test(output) ? 'api' : 'signin'
    },
    models: ['debug', 'models'],
    parseModels: (stdout) =>
      JSON.parse(stdout)
        .models.filter((m) => m.visibility === 'list')
        .sort((a, b) => a.priority - b.priority)
        .map((m) => ({
          id: m.slug,
          name: m.display_name || m.slug,
          efforts: (m.supported_reasoning_levels ?? []).map((level) => level.effort),
        })),
    args: ({ model, effort, out, image }) => [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--ephemeral',
      '--ignore-user-config',
      '--sandbox',
      'read-only',
      '-c',
      'features.shell_tool=false',
      '--no-subagents',
      '-c',
      'features.apps=false',
      '-c',
      'features.plugins=false',
      '-c',
      'web_search="disabled"',
      ...option('-m', model),
      ...option('-c', effort && 'model_reasoning_effort="' + effort + '"'),
      ...(image ?? []).flatMap((file) => ['--image', file]),
      '-o',
      out,
      '-',
    ],
  },

  claude: {
    name: 'Claude Code',
    command: 'claude',
    check: ['auth', 'status', '--json'],
    keys: /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN$)/,
    state({ stdout }) {
      const auth = JSON.parse(stdout || '{}')
      if (!auth.loggedIn) return 'signin'
      return auth.authMethod === 'claude.ai' ? 'ready' : 'api'
    },
    // Claude Code has no list command. These aliases follow the latest models.
    parseModels: () =>
      ['Opus', 'Sonnet', 'Haiku', 'Fable'].map((name) => ({
        id: name.toLowerCase(),
        name,
        efforts: standard,
      })),
    args: ({ model, effort, image }) => [
      '-p',
      ...(image ? ['--input-format', 'stream-json'] : []),
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--tools',
      '',
      // Personal instructions, hooks and plugins do not belong in a part
      // request, and they use up the plan's allowance.
      '--setting-sources',
      '',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--disable-slash-commands',
      ...option('--model', model),
      ...option('--effort', effort),
    ],
  },

  antigravity: {
    name: 'Antigravity',
    command: 'agy',
    login: 'agy login',
    check: ['login', '--status'],
    state({ code, output }) {
      if (/api key/i.test(output)) return 'api'
      return code === 0 ? 'ready' : 'signin'
    },
    effort: 'model',
    models: ['models'],
    // Lists each effort as a model of its own: "slug-high<tab or spaces>Name (High)".
    parseModels(stdout) {
      const found = new Map()
      for (const line of lines(stdout)) {
        const [, slug, title] = line.match(/^([a-z0-9][\w./-]*)(?:\t|\s{2,})(.+)$/) ?? []
        if (!slug) continue
        const [, name, level] = title.match(/^(.+) \((\w+)\)$/) ?? []
        const effort = standard.find((e) => e === level?.toLowerCase() && slug.endsWith('-' + e))
        const id = effort ? slug.slice(0, -effort.length - 1) : slug
        const efforts = [...(found.get(id)?.efforts ?? []), ...(effort ? [effort] : [])]
        found.set(id, { id, name: effort ? name : title, efforts })
      }
      return [...found.values()].map((model) => {
        const efforts = standard.filter((e) => model.efforts.includes(e))
        if (!efforts.length) return model
        return { ...model, efforts, defaultEffort: efforts.includes('medium') ? 'medium' : efforts[0] }
      })
    },
    input: (prompt) => JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n',
    args: ({ model, effort }) => [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--settings',
      JSON.stringify({
        permissions: {
          deny: ['command', 'read_file', 'write_file', 'read_url', 'execute_url', 'mcp'].map(
            (a) => a + '(*)',
          ),
        },
      }),
      ...option('--model', [model, effort].filter(Boolean).join('-')),
    ],
  },

  grok: {
    name: 'Grok Build',
    command: 'grok',
    login: 'grok login',
    check: ['models'],
    state({ code, output }) {
      if (/not (authenticated|signed in|logged in)/i.test(output)) return 'signin'
      if (/XAI_API_KEY|api key|deployment key/i.test(output)) return 'api'
      return code === 0 ? 'ready' : 'signin'
    },
    models: ['models'],
    parseModels: (stdout) =>
      models(
        lines(stdout)
          .map((line) => line.match(/^[*-] (\S+)/)?.[1])
          .filter(Boolean),
        standard,
      ),
    prompt: 'file',
    args: ({ model, effort }) => [
      '--prompt-file',
      requestFile,
      '--output-format',
      'streaming-json',
      // By default Grok runs shell commands without asking, and it ignores an
      // empty --tools list. Allowing one tool and then removing it leaves none,
      // including any that a later version adds.
      '--tools',
      'todo_write',
      '--disallowed-tools',
      'todo_write,search_tool,use_tool',
      '--permission-mode',
      'dontAsk',
      '--no-subagents',
      '--no-plan',
      '--disable-web-search',
      ...option('--model', model),
      ...option('--effort', effort),
    ],
    env: {
      GROK_DISABLE_AUTOUPDATER: '1',
      GROK_MEMORY: '0',
      // Grok also loads what it finds in other agents' settings.
      ...Object.fromEntries(
        ['CLAUDE', 'CODEX', 'CURSOR'].flatMap((agent) =>
          ['AGENTS', 'HOOKS', 'MCPS', 'RULES', 'SKILLS'].map((kind) => [
            'GROK_' + agent + '_' + kind + '_ENABLED',
            '0',
          ]),
        ),
      ),
    },
  },

  opencode: {
    name: 'OpenCode',
    command: 'opencode',
    login: 'opencode auth login',
    check: ['auth', 'list'],
    state({ code, output }) {
      const count = output.match(/(\d+) credentials?/)?.[1]
      if (code !== 0 || !count) return 'unknown'
      // OpenCode has free models that need no login.
      return count === '0' ? 'installed' : 'ready'
    },
    models: ['models', '--verbose'],
    parseModels: (stdout) =>
      [...stdout.matchAll(/^(\S+\/\S+)\n(\{\n[\s\S]*?\n\})/gm)].map(([, id, details]) => {
        const { name, variants } = JSON.parse(details)
        return { id, name: name || id, provider: id.split('/')[0], efforts: Object.keys(variants ?? {}) }
      }),
    args: ({ model, effort }) => [
      'run',
      '--pure',
      '--format',
      'json',
      // OpenCode reports some failures only in its log.
      '--print-logs',
      '--log-level',
      'ERROR',
      '--title',
      'GhostCAD part',
      ...option('--model', model),
      ...option('--variant', effort),
    ],
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        permission: { '*': 'deny' },
        share: 'disabled',
        autoupdate: false,
      }),
      OPENCODE_DB: ':memory:',
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
    },
  },

  muse: {
    name: 'Muse Code',
    command: 'muse',
    login: 'muse login',
    check: ['usage', '--json'],
    state: ({ code }) => (code === 0 ? 'ready' : 'signin'),
    models: ['exec', '--list-models'],
    parseModels: (stdout) =>
      models(
        lines(stdout)
          .map((line) => line.match(/^(?:[*-] )?(muse-[\w.-]+)/)?.[1])
          .filter(Boolean),
        standard,
      ),
    published: models(['muse-spark-1.3', 'muse-spark-1.2'], standard),
    prompt: 'file',
    args: ({ model, effort }) => [
      'exec',
      '--json',
      '--prompt-file',
      requestFile,
      '--preset',
      'empty',
      '--no-session-log',
      '--no-foreign-personal-context',
      '--disable-web-tools',
      '--disable-reminders',
      '--disable-request-user-input',
      ...option('--model', model),
      ...option('--effort', effort),
    ],
  },

  copilot: {
    name: 'GitHub Copilot',
    command: 'copilot',
    login: 'copilot login',
    check: ['--version', '--no-auto-update'],
    // Copilot has no sign-in check. It reports a missing login when it runs.
    state: ({ code }) => (code === 0 ? 'installed' : 'unknown'),
    models: ['help', 'config'],
    parseModels(stdout) {
      const section = stdout.match(/^ *`model`:.*\n((?: *- .*\n?)+)/m)?.[1] ?? ''
      const ids = [...section.matchAll(/"([^"]+)"/g)].map(([, id]) => id)
      return ids.length ? models(['auto', ...ids], standard) : []
    },
    args: ({ model, effort }) => [
      '--silent',
      '--no-auto-update',
      '--no-custom-instructions',
      '--disable-builtin-mcps',
      '--available-tools=ask_user',
      '--no-ask-user',
      '--sync-session=off',
      ...option('--model', model),
      ...option('--reasoning-effort', effort),
    ],
  },
}
