// Running out of one subscription in the middle of a design, and carrying on with another.
import assert from 'node:assert/strict'
import { openApp } from './fixture.mjs'

const requests = []
const limited = new Set()
let hold
const resets = Date.now() + 5 * 60000
const app = await openApp(async (data, { onProgress }) => {
  requests.push(data)
  if (hold) {
    onProgress({ phase: 'retrying', attempt: 3, of: 10 })
    await hold
  }
  if (data.prompt === 'Break') throw new Error('Grok Build: Something went wrong')
  if (data.model === 'opus')
    throw Object.assign(new Error('Claude Code reached its Opus limit.'), {
      limit: { model: 'Opus', resets },
    })
  if (limited.has(data.provider))
    throw Object.assign(new Error('The agent reached its usage limit.'), { limit: { resets } })
  const n = requests.length
  return { title: 'Plate', summary: 'Made a plate.', recipe: [{ type: 'box', size: [30 + n, 20, 5] }] }
})
const { page, click, chooseAgent, send, dimensions, errors } = app
const draft = page.getByRole('textbox', { name: 'Design prompt' })
const banner = page.locator('.errorMessage')
const go = (name) => banner.getByRole('button', { name, exact: true })
const chosen = () => page.getByRole('button', { name: 'Choose model' }).innerText()
try {
  await click('New project')
  await chooseAgent('Claude Code')
  await send('Make a plate')
  await dimensions('31 × 20 × 5 mm')

  // Claude runs out. The message says until when, and one click carries on with
  // the same request, the conversation so far and the current part.
  limited.add('claude')
  await send('Make it longer')
  await banner.getByText('reached its usage limit. It resets at').waitFor()
  assert.equal(await draft.inputValue(), 'Make it longer')
  await go('Continue with Codex').click()
  await dimensions('33 × 20 × 5 mm')
  const { provider, prompt, recipe, history } = requests.at(-1)
  assert.deepEqual([provider, prompt], ['codex', 'Make it longer'])
  assert.deepEqual(recipe, [{ type: 'box', size: [31, 20, 5] }])
  assert.deepEqual(history, [{ request: 'Make a plate', response: 'Made a plate.' }])
  assert.equal(await banner.count(), 0)
  assert.equal(await draft.inputValue(), '')
  assert.equal(await chosen(), 'Codex')

  // The picker marks the used-up agent, which can still be chosen.
  await click('Choose model')
  await page.locator('.pickerRail').getByRole('button', { name: 'Claude Code', exact: true }).click()
  await page.locator('.picker').getByText('Usage limit reached. It resets at').waitFor()
  await page.locator('.pickerRail').getByRole('button', { name: 'Codex', exact: true }).click()
  await page.keyboard.press('Escape')

  // A long retry is visible. When Codex runs out too, Claude is not offered
  // again, and a new draft written in the meantime is kept.
  limited.add('codex')
  let release
  hold = new Promise((resolve) => (release = resolve))
  await send('Make it wider')
  await page.getByText('Codex is busy. Retry 3 of 10…').waitFor()
  await draft.fill('Then add a hole')
  hold = null
  release()
  await go('Continue with Antigravity').waitFor()
  await go('Continue with Antigravity').click()
  await dimensions('35 × 20 × 5 mm')
  assert.deepEqual([requests.at(-1).provider, requests.at(-1).prompt], ['antigravity', 'Make it wider'])
  assert.equal(await draft.inputValue(), 'Then add a hole')

  // Any other failure of an agent offers the same way on.
  await send('Break')
  await banner.getByText('Something went wrong').waitFor()
  await go('Continue with OpenCode').waitFor()

  // With every subscription used up, any other AI chat can take the request.
  limited.add('antigravity').add('opencode')
  await send('Round the corners')
  await go('Continue with OpenCode').click()
  await go('Continue in another AI chat').click()
  await page.getByRole('dialog').waitFor()
  assert.equal(await draft.inputValue(), 'Round the corners')
  await click('Cancel')
  await draft.fill('Make the bevel 2 mm')
  await go('Continue in another AI chat').click()
  const dialog = page.getByRole('dialog')
  const context = JSON.parse((await dialog.locator('pre').textContent()).split('Design input:\n').at(-1))
  assert.equal(context.request, 'Round the corners')
  assert.deepEqual(context.currentRecipe, [{ type: 'box', size: [35, 20, 5] }])
  await dialog.locator('textarea').fill(
    JSON.stringify({
      title: 'Plate',
      summary: 'Rounded.',
      recipe: [{ type: 'box', size: [40, 20, 5], corner: 2 }],
    }),
  )
  await click('Build part')
  await dimensions('40 × 20 × 5 mm')
  assert.equal(await draft.inputValue(), 'Make the bevel 2 mm')
  assert.equal(await page.locator('.request').last().innerText(), 'Round the corners')

  // Plan hints are session-only. A fresh CLI error for one model should
  // leave the agent's other models available, including in favorites.
  limited.clear()
  await page.reload()
  await dimensions('40 × 20 × 5 mm')
  await chooseAgent('Claude Code')
  await click('Choose model')
  await page.locator('.modelRow .item').filter({ hasText: 'Opus' }).click()
  await click('High')
  await send('Drill a hole')
  await go('Try with Sonnet').waitFor()
  await click('Choose model')
  assert.equal(await page.locator('.pickerRail .usedUp').count(), 0)
  assert.equal(await page.locator('.modelLimit').count(), 1)
  await click('Add Opus to favorites')
  await click('Favorites')
  assert.equal(await page.locator('.modelLimit').count(), 1)
  await page.keyboard.press('Escape')
  await draft.fill('Next idea')
  await go('Try with Sonnet').click()
  await page.locator('.agentLine').getByText('sonnet · high').waitFor()
  assert.deepEqual([requests.at(-1).model, requests.at(-1).prompt], ['sonnet', 'Drill a hole'])
  assert.equal(await draft.inputValue(), 'Next idea')
  assert.deepEqual(errors, [])
  console.log('Usage limit checks passed.')
} finally {
  await app.close()
}
