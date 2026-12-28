// Choosing an agent, a model and a thinking level in the composer.
import assert from 'node:assert/strict'
import { models, openApp } from './fixture.mjs'

const requests = []
let failures = 1
const app = await openApp(
  async (data) => {
    requests.push(data)
    return { title: 'Plate', summary: 'Made a plate.', recipe: [{ type: 'box', size: [30, 20, 5] }] }
  },
  // Antigravity's list fails once, as it does when its CLI is slow or offline.
  { listModels: async (id) => (id === 'antigravity' && failures-- > 0 ? [] : (models[id] ?? [])) },
)
const { page, click, chooseAgent, send, errors } = app
const button = page.getByRole('button', { name: 'Choose model' })
const picker = page.locator('.picker')
const rail = (name) => picker.locator('.pickerRail').getByRole('button', { name, exact: true })
const rows = picker.locator('.modelOptions .item')
const names = async () => (await rows.allInnerTexts()).map((name) => name.split('\n')[0])
const pick = (name) => rows.filter({ hasText: name }).first().click()
const levels = picker.getByRole('group', { name: 'Thinking level' })
const level = (name) => levels.getByRole('button', { name, exact: true })
const search = picker.getByRole('searchbox', { name: 'Search models' })
const label = () => button.innerText()
const answered = (count) =>
  page.waitForFunction((n) => document.querySelectorAll('.agentLine').length === n, count)
const sent = () => [requests.at(-1).provider, requests.at(-1).model, requests.at(-1).effort]
try {
  await click('New project')

  // Opening the picker keeps the draft, and so does Enter in its search box.
  const draft = page.getByRole('textbox', { name: 'Design prompt' })
  await draft.fill('Make a plate')
  assert.equal(await label(), 'Codex')
  await button.click()
  await rows.filter({ hasText: 'GPT Big' }).waitFor()
  assert.equal(await search.evaluate((el) => el === document.activeElement), true)
  await search.press('Enter')
  assert.equal(await draft.inputValue(), 'Make a plate')
  assert.equal(requests.length, 0)

  // It lists the agent's models. Choosing one shows its thinking levels.
  assert.deepEqual(await names(), ['Default model', 'GPT Big', 'GPT Small'])
  assert.equal(await level('Ultra').count(), 0)
  await pick('GPT Big')
  await levels.getByText('GPT Big').waitFor()
  await level('Ultra').click()
  assert.equal(await picker.count(), 0)
  assert.equal(await label(), 'GPT Big Ultra')
  assert.equal(await draft.evaluate((el) => el === document.activeElement), true)
  await click('Send prompt')
  await answered(1)
  assert.deepEqual(sent(), ['codex', 'gpt-big', 'ultra'])
  await page.locator('.agentLine').getByText('gpt-big · ultra').waitFor()

  // A model without the chosen level goes back to its default.
  await button.click()
  await pick('GPT Small')
  await page.keyboard.press('Escape')
  assert.equal(await label(), 'GPT Small')
  await send('Make it longer')
  await answered(2)
  assert.deepEqual(sent(), ['codex', 'gpt-small', undefined])

  // Each agent keeps its own choice, and the picker stays open while switching.
  await button.click()
  await rail('Claude Code').click()
  await pick('Sonnet')
  await rail('Codex').click()
  assert.equal(await label(), 'GPT Small')
  await rail('Claude Code').click()
  assert.equal(await label(), 'Sonnet')

  // Antigravity's models have no default level, so one is always chosen.
  // Its list came back empty at first, so opening it asks again.
  await rail('Antigravity').click()
  await rows.filter({ hasText: 'Gemini Helium' }).waitFor()
  assert.deepEqual(await names(), ['Default model', 'Gemini Helium', 'Gemini Hydrogen'])
  assert.equal(await levels.count(), 0)
  await pick('Gemini Helium')
  assert.equal(await label(), 'Gemini Helium Medium')
  assert.deepEqual(await levels.getByRole('button').allInnerTexts(), ['Low', 'Medium', 'High', 'Extra'])
  await level('Extra').click()
  await send('Make it wider')
  await answered(3)
  assert.deepEqual(sent(), ['antigravity', 'gemini-helium', 'xhigh'])

  // Long lists can be searched and used from the keyboard.
  await button.click()
  await rail('OpenCode').click()
  await search.fill('vendor2 model 6')
  assert.deepEqual(await names(), ['Model 6', 'Model 26'])
  await search.press('ArrowDown')
  await search.press('Enter')
  assert.equal(await label(), 'Model 26')
  await button.click()
  await search.fill('no such model')
  await picker.getByText('No matching models').waitFor()
  await search.fill('vendor2 model 6')
  await search.press('Enter')
  assert.equal(await picker.count(), 0)
  await send('Make it taller')
  await answered(4)
  assert.deepEqual(sent(), ['opencode', 'vendor2/model-6', undefined])

  // Starred models from every agent are together under the star.
  await button.click()
  await rail('Favorites').click()
  await picker.getByText('Star a model').waitFor()
  await rail('OpenCode').click()
  await picker.getByRole('button', { name: 'Add Model 3 to favorites' }).click()
  await rail('Codex').click()
  await picker.getByRole('button', { name: 'Add GPT Big to favorites' }).click()
  await rail('Favorites').click()
  assert.deepEqual(await names(), ['Model 3', 'GPT Big'])
  await pick('Model 3')
  assert.equal(await label(), 'Model 3')
  await send('Make it round')
  await answered(5)
  assert.deepEqual(sent(), ['opencode', 'vendor3/model-3', undefined])

  // Only connected agents are listed. The rest are one click away, with how to
  // sign in, and any other model name can be typed there.
  await button.click()
  assert.deepEqual(
    await picker
      .locator('.pickerRail button')
      .evaluateAll((all) => all.map((el) => el.getAttribute('aria-label'))),
    [
      'Favorites',
      'Codex',
      'Claude Code',
      'Antigravity',
      'OpenCode',
      'Other AI chat',
      'Local templates',
      'Connect an agent',
    ],
  )
  await rail('Connect an agent').click()
  const settings = page.getByRole('dialog', { name: 'Agent settings' })
  await settings.getByText('grok login').waitFor()
  await settings.locator('#model-opencode').fill('vendor9/typed@1')
  await click('Done')
  assert.equal(await label(), 'vendor9/typed@1')

  // Choices and favorites survive a reload, and the picker fits a phone.
  await chooseAgent('Antigravity')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.waitForFunction(() =>
    /Gemini Helium Extra/.test(document.querySelector('.modelSelect')?.innerText),
  )
  await button.click()
  await rail('Codex').click()
  assert.equal(await label(), 'GPT Small')
  await rail('Favorites').click()
  assert.deepEqual(await names(), ['Model 3', 'GPT Big'])
  await picker.getByRole('button', { name: 'Remove Model 3 from favorites' }).click()
  assert.deepEqual(await names(), ['GPT Big'])
  await rail('Antigravity').click()
  await levels.waitFor()
  const box = await picker.boundingBox()
  assert(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0, JSON.stringify(box))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)

  // Templates and pasted answers have no model to choose.
  await rail('Local templates').click()
  assert.deepEqual(await names(), ['Local templates'])
  assert.equal(await label(), 'Local templates')
  assert.deepEqual(errors, [])
  console.log('Model selector checks passed.')
} finally {
  await app.close()
}

// Without a connected agent, a reminder leads to the sign-in steps. It goes away
// once an agent is ready.
let claude = 'signin'
const fresh = await openApp(async () => assert.fail('No request was sent'), {
  listProviders: async () => ({
    codex: 'missing',
    claude,
    antigravity: 'missing',
    grok: 'missing',
    opencode: 'missing',
    muse: 'missing',
    copilot: 'missing',
  }),
})
try {
  const { page, click, errors } = fresh
  const reminder = page.getByText('Sign in to Claude Code to use your plan here.')
  await reminder.waitFor()
  await click('Dismiss setup reminder')
  assert.equal(await reminder.count(), 0)
  await page.reload()
  await reminder.waitFor()
  await click('Set up agents')
  const settings = page.getByRole('dialog', { name: 'Agent settings' })
  await settings.getByText('claude auth login').waitFor()
  claude = 'ready'
  await settings.getByRole('button', { name: 'Refresh' }).click()
  await settings.getByText('1 connected').waitFor()
  await click('Done')
  assert.equal(await reminder.count(), 0)
  assert.deepEqual(errors, [])
  console.log('Setup reminder checks passed.')
} finally {
  await fresh.close()
}
