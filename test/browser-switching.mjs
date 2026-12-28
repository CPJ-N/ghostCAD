// Switching agents must never send a request, an answer or a repair to a
// plan that the user did not pick, or lose the text of a request.
import assert from 'node:assert/strict'
import { openApp } from './fixture.mjs'

const plate = (width) => ({
  title: 'Plate',
  summary: 'Made a plate.',
  recipe: [{ type: 'box', size: [width, 20, 5] }],
})
const apart = {
  title: 'Blocks',
  summary: 'Made two blocks.',
  recipe: [
    { type: 'box', size: [10, 10, 10] },
    { type: 'box', size: [10, 10, 10], at: [100, 0, 0] },
  ],
}
const never = () => new Promise(() => {})
const question = { question: 'Which bolt size?' }
const composers = 'ghostcad.composers.v1'

async function scenario(name, reply, check, options) {
  const requests = []
  const app = await openApp(async (data) => {
    requests.push(data)
    return reply(requests.length)
  }, options)
  const { page } = app
  const tools = {
    ...app,
    requests,
    prompt: page.getByRole('textbox', { name: 'Design prompt' }),
    showsAgent: (text) => page.locator('.modelSelect').filter({ hasText: text }).waitFor(),
    versions: () => page.getByRole('button', { name: /Versions/ }).click(),
    dialog: page.getByRole('dialog', { name: 'Try another model' }),
    notice: (text) => page.locator('.errorMessage').filter({ hasText: text }),
    async requested(count) {
      for (let i = 0; i < 100 && requests.length < count; i++) await page.waitForTimeout(50)
      assert.equal(requests.length, count)
      return requests.at(-1)
    },
  }
  try {
    await check(tools)
    assert.deepEqual(app.errors, [])
  } catch (e) {
    e.message = name + ': ' + e.message
    throw e
  } finally {
    await app.close()
  }
}

const scenarios = [
  () =>
    scenario(
      'an answer goes back to the model that asked',
      (n) => (n === 1 ? question : plate(31)),
      async ({ page, click, send, versions, dialog, requested, dimensions, showsAgent, prompt }) => {
        await dimensions('146 × 90 × 104 mm')
        await versions()
        await click('Try another model')
        await dialog.getByLabel('Model', { exact: true }).selectOption('sonnet')
        await click('Run with Claude Code')
        await page.getByText('Answering Claude Code').waitFor()
        await showsAgent('Codex')
        // The part on screen stays, so it can still be exported.
        await dimensions('146 × 90 × 104 mm')
        await send('M6')
        const answer = await requested(2)
        assert.deepEqual([answer.provider, answer.model, answer.prompt], ['claude', 'sonnet', 'M6'])
        assert.equal(answer.history.at(-1).response, question.question)
        await page.locator('.compareTitle').filter({ hasText: 'v2' }).filter({ hasText: 'v3' }).waitFor()
        await click('End comparison')
        await dimensions('31 × 20 × 5 mm')
        assert.equal(await prompt.inputValue(), '')
        assert.equal(await page.getByText('Answering Claude Code').count(), 0)
        await showsAgent('Codex')
      },
    ),
  () =>
    scenario(
      'a question about the first version leaves the part on screen, and can be left unanswered',
      (n) => (n === 1 ? question : plate(31)),
      async ({ page, click, send, versions, dialog, requested, dimensions }) => {
        await dimensions('146 × 90 × 104 mm')
        await versions()
        await page.getByRole('button', { name: 'Try another model' }).last().click()
        await dialog.getByLabel('Agent', { exact: true }).selectOption('claude')
        await click('Run with Claude Code')
        await page.getByText('Answering Claude Code').waitFor()
        await dimensions('146 × 90 × 104 mm')
        assert(await page.getByRole('button', { name: 'Export', exact: true }).isEnabled())
        await click('Cancel answer')
        await send('Add a rib')
        assert.equal((await requested(2)).provider, 'codex')
      },
    ),
  () =>
    scenario(
      'an interrupted request survives other work until it is retried',
      (n) => (n === 2 ? plate(31) : n === 3 ? plate(42) : never()),
      async ({ page, click, send, versions, notice, prompt, requested, dimensions }) => {
        await send('Create a washer')
        await requested(1)
        await prompt.fill('Then add a keyway')
        await page.waitForFunction(
          (key) => localStorage.getItem(key)?.includes('Then add a keyway'),
          composers,
        )
        await page.reload()
        await notice('Create a washer').waitFor()
        // Looking at another version and sending the draft both keep it.
        await versions()
        await page.locator('.attachment').last().click()
        await notice('Create a washer').waitFor()
        await click('Send prompt')
        await requested(2)
        await dimensions('31 × 20 × 5 mm')
        await notice('Create a washer').waitFor()
        await page.reload()
        await notice('Create a washer').waitFor()
        await page.locator('.errorMessage .fix:enabled').first().waitFor()
        await page.getByRole('button', { name: /^Retry with/ }).click()
        const again = await requested(3)
        assert.equal(again.prompt, 'Create a washer')
        // It starts from the version it was written for, not the one on screen.
        assert.equal(again.history.length, 2)
        await dimensions('42 × 20 × 5 mm')
        assert.equal(await notice('Create a washer').count(), 0)
      },
    ),
  () =>
    scenario(
      'a retried request changes the version it was written for',
      (n) => (n === 1 ? plate(31) : n === 2 ? plate(42) : never()),
      async ({ page, click, send, versions, notice, prompt, requested, dimensions, chooseAgent }) => {
        await send('A plate')
        await dimensions('31 × 20 × 5 mm')
        await send('Make it longer')
        await dimensions('42 × 20 × 5 mm')
        await send('Scale to 200%')
        await requested(3)
        await prompt.fill('Then add a keyway')
        await click('Stop generation')
        await notice('Scale to 200%').waitFor()
        await versions()
        await page.locator('.attachment').filter({ hasText: 'Version 3' }).click()
        await dimensions('31 × 20 × 5 mm')
        await click('Chat')
        await chooseAgent('Local templates')
        await page.getByRole('button', { name: /^Retry with/ }).click()
        await dimensions('84 × 40 × 10 mm')
      },
    ),
  () =>
    scenario(
      'a stopped repair is retried as a repair',
      (n) => (n === 1 ? apart : n === 4 ? plate(31) : never()),
      async ({ page, click, send, prompt, requested, dimensions }) => {
        await send('Two blocks')
        await click('Ask Codex to fix')
        const repair = await requested(2)
        assert.deepEqual(repair.repair.recipe, apart.recipe)
        await prompt.fill('Then add a hole')
        await click('Stop generation')
        await page.getByRole('button', { name: /^Retry with/ }).click()
        assert.deepEqual((await requested(3)).repair, repair.repair)
        // The same after closing the app.
        await page.reload()
        await page.locator('.errorMessage .fix:enabled').first().waitFor()
        await page.getByRole('button', { name: /^Retry with/ }).click()
        assert.deepEqual((await requested(4)).repair, repair.repair)
        await dimensions('31 × 20 × 5 mm')
        assert.equal(await prompt.inputValue(), 'Then add a hole')
      },
    ),
  () =>
    scenario(
      'an agent picked in one project is used for older projects too',
      () => plate(31),
      async ({ page, click, send, chooseAgent, dimensions, showsAgent }) => {
        await click('New project')
        await send('A plate')
        await dimensions('31 × 20 × 5 mm')
        // Projects from before agents were saved with each project.
        await page.evaluate((key) => {
          addEventListener('pagehide', () => localStorage.removeItem(key))
        }, composers)
        await page.reload()
        await dimensions('31 × 20 × 5 mm')
        await showsAgent('Codex')
        await chooseAgent('Claude Code')
        await click('Open projects')
        await page
          .locator('.projects section')
          .filter({ hasText: 'Motor mount' })
          .locator('.projectName')
          .click()
        await dimensions('146 × 90 × 104 mm')
        await showsAgent('Claude Code')
      },
    ),
  () =>
    scenario(
      'typing while the server is away does not choose an agent',
      () => plate(31),
      async ({ page, prompt, showsAgent }) => {
        const away = (route) => route.abort()
        await page.route('**/api/**', away)
        await page.reload()
        await showsAgent('Local templates')
        await prompt.pressSequentially('Add ribs')
        await page.waitForFunction((key) => localStorage.getItem(key)?.includes('Add ribs'), composers)
        await page.unroute('**/api/**', away)
        await page.reload()
        await showsAgent('Codex')
        assert.equal(await prompt.inputValue(), 'Add ribs')
      },
    ),
  () =>
    scenario(
      'an API login works, comes after a subscription and says that it may cost extra',
      () => plate(31),
      async ({ page, click, send, chooseAgent, requested, showsAgent, dimensions }) => {
        await showsAgent('Claude Code')
        assert.equal(await page.locator('.modelSelect').getByText('Pay per use').count(), 0)
        await chooseAgent('Codex')
        await page.locator('.modelSelect').getByText('Pay per use').waitFor()
        await click('Agent settings')
        await page.getByText('API login', { exact: false }).first().waitFor()
        await click('Use Codex')
        await send('A plate')
        const paid = await requested(1)
        assert.equal(paid.provider, 'codex')
        assert.equal(paid.allowApi, true)
        await dimensions('31 × 20 × 5 mm')
        await chooseAgent('Claude Code')
        await send('Widen the plate')
        const plan = await requested(2)
        assert.equal(plan.provider, 'claude')
        assert.equal(plan.allowApi, false)
      },
      { listProviders: async () => ({ codex: 'api', claude: 'ready' }) },
    ),
  () =>
    scenario(
      'switching versions keeps a recovered retry even without a follow-up draft',
      (n) => (n === 1 ? never() : plate(31)),
      async ({ page, click, send, versions, notice, prompt, requested, dimensions, showsAgent }) => {
        await showsAgent('Codex')
        await send('Add a tab')
        const original = await requested(1)
        await page.reload()
        await notice('Add a tab').waitFor()
        assert.equal(await prompt.inputValue(), 'Add a tab')
        await versions()
        await page.locator('.timeline .attachment').last().click()
        await page.reload()
        await showsAgent('Codex')
        await notice('From v2 · Add a tab').waitFor()
        await click('Retry with Codex')
        const retry = await requested(2)
        assert.deepEqual(retry.recipe, original.recipe)
        assert.deepEqual(retry.history, original.history)
        await dimensions('31 × 20 × 5 mm')
        assert.equal(await notice('Add a tab').count(), 0)
      },
    ),
]

const only = process.argv[2]
const results = await Promise.allSettled(
  scenarios.filter((_, i) => !only || only === String(i + 1)).map((run) => run()),
)
const failed = results.filter((r) => r.status === 'rejected')
for (const { reason } of failed) console.error(reason.message.split('\n').slice(0, 6).join('\n') + '\n')
if (failed.length) process.exit(1)
console.log('Agent switching checks passed.')
