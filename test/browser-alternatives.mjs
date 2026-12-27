// A second model should get the same inputs without replacing the current
// conversation, the active provider, or a draft written for the next turn.
import assert from 'node:assert/strict'
import { openApp } from './fixture.mjs'
import { seed } from '../src/model.mjs'

const requests = []
const part = (n) => ({
  title: 'Plate',
  summary: 'Made a plate.',
  recipe: [{ type: 'box', size: [n, 20, 5] }],
})
let fail = false
const app = await openApp(async (data, { onProgress }) => {
  requests.push(data)
  onProgress({ phase: 'thinking' })
  if (fail) throw Object.assign(new Error('Usage limit'), { limit: { resets: Date.now() + 60000 } })
  return part(31)
})
const { page, click, dimensions, errors } = app
const draft = page.getByRole('textbox', { name: 'Design prompt' })
const versions = () => page.getByRole('button', { name: /Versions/ }).click()
const dialog = page.getByRole('dialog', { name: 'Try another model' })
const again = () => click('Try another model')
const compared = async (before, after) => {
  await page
    .locator('.compareTitle')
    .filter({ hasText: 'v' + before })
    .filter({ hasText: 'v' + after })
    .waitFor()
  assert.equal(await page.locator('.modelSelect').innerText(), 'Codex')
  assert.equal(await draft.inputValue(), 'My unfinished idea')
  await click('End comparison')
}
try {
  await dimensions('146 × 90 × 104 mm')
  await draft.fill('My unfinished idea')
  await versions()
  await again()
  await dialog.getByText(seed().turns[1].request).waitFor()
  await click('Cancel')
  assert.equal(requests.length, 0)
  await again()
  await dialog.getByLabel('Model', { exact: true }).selectOption('sonnet')
  await dialog.getByLabel('Thinking level').selectOption('high')
  await click('Run with Claude Code')
  await compared(2, 3)
  const [request] = requests
  assert.deepEqual([request.provider, request.model, request.effort], ['claude', 'sonnet', 'high'])
  assert.equal(request.prompt, seed().turns[1].request)
  assert.deepEqual(request.recipe, seed().turns[0].recipe)
  assert.equal(request.history.length, 1)
  await dimensions('31 × 20 × 5 mm')
  await click('Compare with v2')
  await click('Compare properties')
  const row = page.getByRole('row', { name: /X \(mm\)/ })
  assert.deepEqual(await row.getByRole('cell').allInnerTexts(), ['146', '31', '-115'])
  await click('Use v3')
  await dimensions('31 × 20 × 5 mm')

  // Trying the initial request starts from scratch, even with a later
  // version selected. A manual handoff should not invoke another CLI.
  await versions()
  await page.getByRole('button', { name: 'Try another model' }).last().click()
  await dialog.getByLabel('Agent', { exact: true }).selectOption('paste')
  await click('Review prompt')
  const context = JSON.parse((await page.locator('dialog pre').textContent()).split('Design input:\n').at(-1))
  assert.deepEqual([context.history, context.currentRecipe], [[], null])
  await page.locator('dialog textarea').fill(JSON.stringify(part(42)))
  await click('Build part')
  await compared(1, 4)
  assert.equal(requests.length, 1)

  // Retry an alternative through a different subscription after a limit.
  await page.setViewportSize({ width: 390, height: 844 })
  await versions()
  await again()
  fail = true
  await click('Run with Codex')
  await page.getByText('Usage limit', { exact: false }).first().waitFor()
  fail = false
  await click('Continue with Claude Code')
  await compared(4, 5)
  assert.equal(requests.at(-1).recipe, undefined)
  assert.equal(requests.at(-1).prompt, seed().turns[0].request)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.deepEqual(errors, [])
  console.log('Alternative version checks passed.')
} finally {
  await app.close()
}
