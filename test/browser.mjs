// Optional real-browser tests. All model traffic terminates at this in-memory fixture.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createHandler } from '../server/http.mjs'

const browser = await chromium.launch()
const requests = []
const errors = []
const server = createServer()
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.on(
    'request',
    createHandler(port, {
      listProviders: async () => ({ codex: 'ready', claude: 'ready', copilot: 'missing' }),
      generate: async (data) => {
        requests.push(data)
        return {
          title: 'Test plate',
          summary: 'Generated a test plate.',
          recipe: [
            { type: 'box', size: [70, 40, 8] },
            ...(data.provider === 'claude' ? [{ type: 'cylinder', radius: 10, height: 12, cut: true }] : []),
          ],
        }
      },
    }),
  )
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const send = async (prompt) => {
    await page.getByRole('textbox', { name: 'Design prompt' }).fill(prompt)
    await click('Send prompt')
  }
  const scene = page.locator('canvas.scene')
  const dimensions = async (expected) =>
    page.locator('.viewInfo button').filter({ hasText: expected }).waitFor()
  await page.goto('http://127.0.0.1:' + port)
  await dimensions('146 × 90 × 104 mm')
  await page.getByRole('button', { name: /Versions/ }).click()
  await click('Compare with v2')
  await page.getByRole('slider').press('ArrowRight')
  assert.equal(await page.getByRole('slider').getAttribute('aria-valuenow'), '53')
  await page.locator('.compareDelta').waitFor()
  await click('Recipe')
  await page.locator('.recipeOp.added').first().waitFor()
  await click('End comparison')
  await click('JSON')
  await page.locator('.recipeJson').waitFor()
  await page.getByRole('button', { name: /Versions/ }).click()
  await page.locator('.timeline .attachment').last().click()
  await click('Chat')
  await send('Make a new plate, 70 by 40 by 8')
  await dimensions('70 × 40 × 8 mm')
  assert.equal(requests[0].history.length, 1)
  await click('Choose agent')
  await page.locator('.agentList .item').filter({ hasText: 'Claude Code' }).click()
  await click('Agent settings')
  const settingsDialog = page.getByRole('dialog', { name: 'Agent settings' })
  await settingsDialog.getByLabel('Model', { exact: true }).nth(1).fill('sonnet')
  await settingsDialog.getByLabel('Effort', { exact: true }).nth(1).selectOption('high')
  await click('Done')
  await send('Drill a 20 mm center bore')
  await page.getByText('motor_mount_v4.step', { exact: false }).waitFor()
  assert.equal(requests[1].provider, 'claude')
  assert.equal(requests[1].model, 'sonnet')
  assert.equal(requests[1].effort, 'high')
  assert.deepEqual(requests[1].recipe[0].size, [70, 40, 8])
  await click('Cross-section plane')
  await page.getByRole('group', { name: 'Cross-section plane' }).waitFor()
  await page.getByRole('button', { name: 'Z', exact: true }).click()
  await page.getByRole('button', { name: 'Close section view' }).click()
  await page.reload()
  await dimensions('70 × 40 × 8 mm')
  await click('Camera view')
  await click('Top')
  await scene.press('ArrowLeft')
  await scene.press('f')
  await click('Export')
  const downloaded = page.waitForEvent('download')
  await page.locator('.exports .item').filter({ hasText: 'STEP' }).click()
  const file = await downloaded
  assert.match(await readFile(await file.path(), 'utf8'), /^ISO-10303-21;/)
  await page.setViewportSize({ width: 390, height: 844 })
  await click('New project')
  await click('Choose agent')
  await page.locator('.agentList .item').filter({ hasText: 'Local templates' }).click()
  await send('Plate 100 x 80 x 6 with 4 mm holes')
  await scene.waitFor()
  await click('Expand viewport')
  await dimensions('100 × 80 × 6 mm')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.deepEqual(errors, [])
  console.log('Browser checks passed.')
} finally {
  await browser.close()
  server.close()
}
