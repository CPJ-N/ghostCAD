// Opens the built app in a real browser. All model traffic terminates at the
// in-memory generate function that a test provides.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHandler } from '../server/http.mjs'

export async function openApp(generate) {
  const browser = await chromium.launch()
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.on(
    'request',
    createHandler(port, {
      listProviders: async () => ({ codex: 'ready', claude: 'ready', copilot: 'missing' }),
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
