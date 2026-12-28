// Changing the steps of a part by hand, and what the next agent gets.
import assert from 'node:assert/strict'
import { openApp } from './fixture.mjs'

const requests = []
const app = await openApp(async (data) => {
  requests.push(data)
  return {
    title: 'Plate',
    summary: 'Made a plate.',
    recipe: [
      { type: 'box', name: 'Plate', size: [31, 20, 5] },
      {
        type: 'cylinder',
        name: 'Holes',
        radius: 1,
        height: 8,
        at: [7, 0, 0],
        cut: true,
        repeat: { count: 4, axis: 'Z' },
      },
    ],
  }
})
const { page, click, send, dimensions, errors } = app
const step = (name) =>
  page.locator('.step').filter({ has: page.getByRole('button', { name: new RegExp('^' + name + '\\b') }) })
const open = (name) => step(name).locator('.stepHead').click()
const value = (label) => page.locator('.stepForm').getByLabel(label, { exact: true })
const bar = page.locator('.editBar')
const saved = () =>
  page.evaluate(() => JSON.parse(localStorage.getItem('ghostcad.workspace.v1')).projects[0].turns)
const versions = (n) =>
  page
    .locator('.tabs .count')
    .filter({ hasText: String(n) })
    .waitFor()
try {
  await dimensions('146 × 90 × 104 mm')
  await click('Recipe')
  assert.equal(await page.locator('.step').count(), 27)
  assert.equal(await bar.count(), 0)

  // One change for all six bolt holes, sent with Enter. The step is outlined.
  await open('Bolt hole 1')
  await page.locator('.stepOutline path').first().waitFor()
  assert.equal(await value('Diameter').inputValue(), '7')
  // Two circles and four lines for each hole that will change.
  const lines = async () =>
    (await page.locator('.stepOutline path').first().getAttribute('d')).split('M').length - 1
  assert.equal(await lines(), 6)
  await page.getByLabel('Also change 5 identical steps').check()
  assert.equal(await lines(), 36)
  await value('Diameter').fill('8')
  await bar.getByText('Bolt hole 1, Bolt hole 2 and 4 more: diameter 7 → 8 mm').waitFor()
  await value('Diameter').press('Enter')
  await versions(3)
  let turns = await saved()
  const holes = (turn) => turn.recipe.filter((op) => op.name.startsWith('Bolt hole')).map((op) => op.radius)
  assert.deepEqual(holes(turns[1]), Array(6).fill(3.5))
  assert.deepEqual(holes(turns[2]), Array(6).fill(4))
  assert.equal(await bar.count(), 0)
  // The same step stays open in the new version.
  assert.equal(await value('Diameter').inputValue(), '8')

  // An unfinished change stays while looking around, and is not left out silently.
  await open('Base plate')
  await value('Width').fill('')
  assert.equal(await value('Width').getAttribute('aria-invalid'), 'true')
  assert.equal(await bar.count(), 0)
  await value('Width').fill('160')
  await click('Chat')
  await page.locator('.log, .transcript').getByText('diameter 7 → 8 mm').waitFor()
  await page.locator('.agentLine').getByText('Edited by hand').waitFor()
  await send('Add feet')
  await page.locator('.toast').getByText('Apply or discard').waitFor()
  assert.equal(requests.length, 0)
  await page.getByRole('button', { name: /Versions/ }).click()
  await page.locator('.timeline .attachment').last().click()
  assert.equal(await bar.count(), 0)
  await page.locator('.timeline .attachment').first().click()
  await click('Apply changes')
  await dimensions('160 × 90 × 104 mm')
  await versions(4)

  // The agent gets the edited part and what was changed.
  await click('Send prompt')
  await dimensions('31 × 20 × 5 mm')
  assert.equal(requests[0].recipe[0].size[0], 160)
  assert.match(requests[0].history.at(-1).request, /Base plate: width 146 → 160 mm/)
  assert.match(requests[0].history.at(-2).request, /Bolt hole 1/)

  // Turning off, deleting, moving and renaming, then taking all of it back.
  await page.getByRole('button', { name: /Versions/ }).click()
  await page.locator('.timeline .attachment').filter({ hasText: 'Version 4' }).click()
  await click('Recipe')
  await open('Left rib')
  await click('Turn off')
  await step('Left rib').getByText('Off', { exact: true }).waitFor()
  await open('Right rib')
  await click('Delete step')
  assert.equal(await page.locator('.step').count(), 26)
  await open('Hub')
  await click('Move up')
  await value('Name').fill('Boss')
  for (const text of ['Turned off Left rib', 'Deleted Right rib', 'Renamed Hub to Boss', 'Changed the order'])
    assert((await bar.innerText()).includes(text), text)
  assert.match(await page.locator('.step').nth(1).innerText(), /Boss/)
  await click('Discard')
  assert.equal(await page.locator('.step').count(), 27)
  assert.equal(await bar.count(), 0)

  // A change that cannot be built names the step and keeps the change.
  await open('Center bore')
  await value('Position X').fill('500')
  await click('Apply changes')
  await bar.getByText('Center bore').first().waitFor()
  await bar.getByText('The cut missed the part.').waitFor()
  assert.equal(await step('Center bore').evaluate((el) => el.classList.contains('failed')), true)
  assert.equal((await saved()).length, 5)
  await value('Position X').fill('0')
  assert.equal(await bar.count(), 0)

  // Another model cannot repeat an edit by hand, but it can be compared.
  await page.getByRole('button', { name: /Versions/ }).click()
  const edited = page.locator('.timeline section').filter({ hasText: 'width 146 → 160 mm' })
  assert.equal(await edited.getByRole('button', { name: 'Try another model' }).count(), 0)
  await page
    .locator('.timeline section')
    .filter({ hasText: 'Version 2' })
    .getByText('Compare with v4')
    .click()
  await click('Recipe')
  await page.locator('.recipeOp.added').filter({ hasText: 'Base plate' }).waitFor()
  await click('End comparison')

  await page.reload()
  await dimensions('160 × 90 × 104 mm')
  // Exercise real keystrokes. Pasting whole values would bypass the intermediate space and 1.
  await page.getByRole('button', { name: /Versions/ }).click()
  await page.locator('.timeline .attachment').first().click()
  await dimensions('31 × 20 × 5 mm')
  await click('Recipe')
  await open('Holes')
  await value('Name').fill('')
  await value('Name').pressSequentially('Bolt circle')
  assert.equal(await value('Name').inputValue(), 'Bolt circle')
  await value('Copies').fill('')
  await value('Copies').pressSequentially('12')
  assert.equal(await value('Copies').inputValue(), '12')
  await value('Copies').press('Enter')
  await versions(6)
  const pattern = (await saved()).at(-1).recipe[1]
  assert.equal(pattern.name, 'Bolt circle')
  assert.deepEqual(pattern.repeat, { count: 12, axis: 'Z' })
  await value('Copies').fill('1')
  await click('JSON')
  assert.equal(JSON.parse(await page.locator('.recipeJson').innerText())[1].repeat, undefined)
  await click('Apply changes')
  await versions(7)
  assert.equal((await saved()).at(-1).recipe[1].repeat, undefined)
  assert.deepEqual(errors, [])
  console.log('Step editing checks passed.')
} finally {
  await app.close()
}
