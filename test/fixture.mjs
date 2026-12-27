// Opens the built app in a real browser. All model traffic terminates at the
// in-memory generate function that a test provides.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHandler } from '../server/http.mjs'

export const models = {
  codex: [
    { id: 'gpt-big', name: 'GPT Big', efforts: ['low', 'high', 'ultra'] },
    { id: 'gpt-small', name: 'GPT Small', efforts: ['low', 'high'] },
  ],
  claude: ['Opus', 'Sonnet'].map((name) => ({
    id: name.toLowerCase(),
    name,
    efforts: ['low', 'medium', 'high'],
  })),
  antigravity: ['Helium', 'Hydrogen'].map((name) => ({
    id: 'gemini-' + name.toLowerCase(),
    name: 'Gemini ' + name,
    efforts: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
  })),
  opencode: Array.from({ length: 40 }, (_, i) => ({
    id: 'vendor' + (i % 4) + '/model-' + i,
    name: 'Model ' + i,
    provider: 'vendor' + (i % 4),
    efforts: [],
  })),
}

const signedIn = async () => ({
  codex: 'ready',
  claude: 'ready',
  antigravity: 'ready',
  grok: 'signin',
  opencode: 'ready',
  muse: 'missing',
  copilot: 'missing',
})

export async function openApp(
  generate,
  { listModels = async (id) => models[id] ?? [], listProviders = signedIn } = {},
) {
  const browser = await chromium.launch()
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.on(
    'request',
    createHandler(port, {
      listProviders,
      listModels,
      generate,
    }),
  )
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(Number(process.env.TEST_TIMEOUT) || 20000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await page.goto('http://127.0.0.1:' + port)
  return {
    page,
    errors,
    click,
    async chooseAgent(name) {
      await click('Choose model')
      await page.locator('.pickerRail').getByRole('button', { name, exact: true }).click()
      await page.keyboard.press('Escape')
    },
    async send(prompt) {
      await page.getByRole('textbox', { name: 'Design prompt' }).fill(prompt)
      await click('Send prompt')
    },
    dimensions: (expected) => page.locator('.viewInfo button').filter({ hasText: expected }).waitFor(),
    async close() {
      await browser.close()
      server.closeAllConnections()
      server.close()
    },
  }
}
