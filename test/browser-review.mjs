// Real web worker, model rendering and local review bridge. No provider usage.
import assert from 'node:assert/strict'
import { openApp } from './fixture.mjs'

const draft = (distance) => ({
  title: 'Mount',
  summary: 'Made a plate.',
  checks: [{ axis: 'Z', diameter: 6.5, count: 2, spacing: 52, through: true }],
  recipe: [
    { type: 'box', size: [76, 38, 5] },
    {
      type: 'cylinder',
      radius: 3.25,
      height: 7,
      at: [-distance / 2, 0, 0],
      cut: true,
      repeat: { count: 2, step: [distance, 0, 0] },
      links: { 'at.0': ['Spacing', -0.5], 'repeat.step.0': ['Spacing', 1] },
    },
  ],
})
const calls = []
const app = await openApp(async (data) => {
  calls.push(data)
  if (!data.review) return draft(50)
  return data.review.report.failures.length ? draft(52) : { accept: true }
})
const { page, click, send, dimensions, errors } = app
try {
  await dimensions('146 × 90 × 104 mm')
  const check = page.getByRole('checkbox', { name: /Review/ })
  await check.check()
  await send('Plate with two 6.5 mm holes 52 mm apart')
  await dimensions('76 × 38 × 5 mm')
  await page.locator('.inspection').filter({ hasText: 'Hole spacing 52 mm' }).waitFor()
  assert.equal(calls.length, 3)
  assert(calls[0].inspect)
  assert.match(calls[1].review.jpeg, /^\/9j\//)
  assert.match(calls[1].review.report.failures[0], /50 mm, expected 52 mm/)
  assert.deepEqual(calls[2].review.report.failures, [])
  assert.equal(await check.isChecked(), false)
  await click('Recipe')
  await page.getByLabel('Spacing in mm').fill('54')
  await click('Apply changes')
  await page.getByText('v4', { exact: true }).first().waitFor()
  await page.reload()
  await dimensions('76 × 38 × 5 mm')
  await click('Recipe')
  assert.equal(await page.getByLabel('Spacing in mm').inputValue(), '54')
  await click('JSON')
  const hole = JSON.parse(await page.locator('.recipeJson').innerText())[1]
  assert.equal(hole.at[0], -27)
  assert.equal(hole.repeat.step[0], 54)
  assert.equal(calls.length, 3)
  assert.deepEqual(errors, [])
  console.log('Visual review, correction and persistent dimension links passed.')
} finally {
  await app.close()
}
