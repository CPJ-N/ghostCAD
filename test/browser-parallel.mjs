// Several agents at work: switch projects freely, keep drafts, and get each result back.
import assert from 'node:assert/strict'
import { openApp } from './fixture.mjs'

const pending = new Map()
const aborted = []
const block = (title, size) => ({ title, summary: title + '.', recipe: [{ type: 'box', size }] })
const app = await openApp(
  (data, { signal, onProgress }) =>
    new Promise((resolve, reject) => {
      const job = { data, onProgress }
      job.resolve = (reply) => resolve((job.done = reply))
      job.reject = (error) => reject((job.done = error))
      pending.set(data.prompt, job)
      // The connection also closes after an answer. Only count agents cut short.
      signal.addEventListener('abort', () => job.done || aborted.push(data.prompt))
    }),
)
const { page, click, chooseAgent, send, dimensions, errors } = app
const agent = async (prompt) => {
  for (let i = 0; i < 100 && !pending.has(prompt); i++) await page.waitForTimeout(50)
  assert(pending.has(prompt), 'No request for ' + prompt)
  return pending.get(prompt)
}
const row = (name) => page.locator('.projects section').filter({ hasText: name })
try {
  // Parts that finish together are built together.
  const built = await page.evaluate(() =>
    Promise.all(
      Array.from({ length: 4 }, () => {
        const worker = new Worker('./kernel.js')
        return new Promise((resolve) => {
          worker.onmessage = ({ data }) => resolve(data.error || 'built')
          worker.onerror = () => resolve('failed to load')
          worker.postMessage({ recipe: [{ type: 'sphere', radius: 5 }] })
        }).finally(() => worker.terminate())
      }),
    ),
  )
  assert.deepEqual(built, Array(4).fill('built'))

  // A first design starts and reports what the agent is doing.
  await dimensions('146 × 90 × 104 mm')
  await click('New project')
  await send('Make a bracket')
  const bracket = await agent('Make a bracket')
  bracket.onProgress({ phase: 'thinking' })
  await page.getByText('Codex is thinking…').waitFor()
  bracket.onProgress({ phase: 'writing', title: 'Bracket', operations: 3 })
  await page.getByText('Writing Bracket · 3 operations').waitFor()

  // A second one starts with another agent while the first is still working.
  await click('Open projects')
  await page
    .getByRole('dialog', { name: 'Projects' })
    .getByRole('button', { name: 'New project' })
    .last()
    .click()
  await chooseAgent('Claude Code')
  await send('Make a spacer')
  const spacer = await agent('Make a spacer')
  assert.equal(spacer.data.provider, 'claude')
  assert.equal(aborted.length, 0)
  await page.getByRole('button', { name: '1 other agent working' }).click()
  await row('Make a bracket').getByText('Writing Bracket').waitFor()
  await row('Make a spacer').getByText('Starting Claude Code…').waitFor()

  // The first finishes in the background. The open project stays in place.
  await row('Motor mount').locator('.projectName').click()
  await page.getByRole('textbox', { name: 'Design prompt' }).fill('Unsent idea')
  bracket.resolve(block('Bracket', [30, 20, 10]))
  await page.getByRole('alert').getByText('Bracket is ready').waitFor()
  await dimensions('146 × 90 × 104 mm')
  await page.getByRole('alert').getByRole('button', { name: 'Open' }).click()
  await dimensions('30 × 20 × 10 mm')
  assert.equal(await page.locator('.modelSelect').innerText(), 'Codex')
  assert.equal(await page.getByRole('textbox', { name: 'Design prompt' }).inputValue(), '')

  // A failure stays with its own project and gives the prompt back.
  spacer.reject(new Error('Claude Code: Overloaded'))
  await page.getByRole('alert').getByText('Claude Code: Overloaded').waitFor()
  assert.equal(await page.locator('.errorMessage').count(), 0)
  await click('Open projects')
  await row('New project').getByText('Needs attention').waitFor()
  await row('New project').locator('.projectName').click()
  await page.locator('.errorMessage').getByText('Claude Code: Overloaded').waitFor()
  assert.equal(await page.locator('.modelSelect').innerText(), 'Claude Code')
  assert.equal(await page.getByRole('textbox', { name: 'Design prompt' }).inputValue(), 'Make a spacer')

  // Drafts belong to their project. Deleting a project stops its agent.
  await click('Send prompt')
  await page.waitForTimeout(100)
  await click('Open projects')
  await row('Make a spacer').getByRole('button', { name: 'Delete project' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  for (let i = 0; i < 100 && !aborted.length; i++) await page.waitForTimeout(50)
  assert.deepEqual(aborted, ['Make a spacer'])
  await click('Open projects')
  await row('Motor mount').locator('.projectName').click()
  assert.equal(await page.getByRole('textbox', { name: 'Design prompt' }).inputValue(), 'Unsent idea')

  // Stop ends the agent, gives the prompt back and sends nothing by itself.
  await send('Make a lid')
  await agent('Make a lid')
  pending.delete('Make a lid')
  await click('Stop generation')
  await page.getByRole('button', { name: 'Send prompt' }).waitFor()
  await page.waitForTimeout(200)
  assert.deepEqual(aborted, ['Make a spacer', 'Make a lid'])
  assert(!pending.has('Make a lid'), 'Stop sent the prompt again')
  assert.equal(await page.getByRole('textbox', { name: 'Design prompt' }).inputValue(), 'Make a lid')

  // A reload interrupts the agent, but preserves both prompts. Nothing is
  // sent to a subscription until the user explicitly retries.
  await chooseAgent('Claude Code')
  await send('Create a washer')
  const beforeReload = await agent('Create a washer')
  const draft = page.getByRole('textbox', { name: 'Design prompt' })
  await draft.fill('Then add a keyway')
  await page.waitForFunction(() =>
    localStorage.getItem('ghostcad.composers.v1')?.includes('Then add a keyway'),
  )
  await page.reload()
  await page.getByText('Nothing was resent.', { exact: false }).first().waitFor()
  assert.equal(pending.get('Create a washer'), beforeReload)
  assert.equal(await draft.inputValue(), 'Then add a keyway')
  await page.waitForFunction(
    () =>
      !document.querySelector('.modelSelect')?.disabled &&
      !!document.querySelector('.errorMessage .fix:enabled'),
  )
  pending.delete('Create a washer')
  await click('Retry with Claude Code')
  const restarted = await agent('Create a washer')
  assert.equal(restarted.data.provider, 'claude')
  restarted.resolve(block('Washer', [40, 40, 3]))
  await dimensions('40 × 40 × 3 mm')
  assert.equal(await draft.inputValue(), 'Then add a keyway')
  assert.deepEqual(errors, [])
  console.log('Parallel browser checks passed.')
} finally {
  await app.close()
}
