import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openApp } from './fixture.mjs'
const requests = []
const app = await openApp(async (data) => {
  requests.push(data)
  if (data.review) return { accept: true }
  return {
    title: 'Block',
    summary: 'Built block',
    recipe: data.recipe
      ? [...data.recipe, { type: 'cylinder', cut: true, height: 10, radius: 2, at: [8, 0, 0] }]
      : [{ type: 'box', size: [40, 20, 5] }],
  }
})
const { page, click, send, dimensions, errors } = app
const upload = (name, buffer) =>
  page.locator('input[accept*=".step"]').setInputFiles({ name, buffer, mimeType: 'application/octet-stream' })
const exportFile = async (name) => {
  const event = page.waitForEvent('download')
  await click('Export')
  await page.locator('.exports .item').filter({ hasText: name }).first().click()
  return readFile(await (await event).path())
}
const library = async (kind) => {
  await click('Component library')
  await page.getByLabel('Part or operation').selectOption(kind)
}
try {
  await dimensions('146 × 90 × 104 mm')
  await click('New project')
  // Create a two-page drawing locally. Only page two should reach the agent.
  const drawing = await page.context().browser().newPage()
  await drawing.setContent('<div style="page-break-after:always">Side</div><div>Plate 40 x 20 x 5 mm</div>')
  const pdf = await drawing.pdf()
  await drawing.close()
  await click('More options')
  const choose = page.waitForEvent('filechooser')
  await page.getByText('Attach drawing').click()
  await (await choose).setFiles({ name: 'plate.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.getByText('1 / 2').waitFor()
  const preview = page.locator('.drawingPreview img')
  await click('Enlarge drawing')
  await page.getByRole('dialog', { name: 'Drawing preview' }).waitFor()
  await click('Close')
  const first = await preview.getAttribute('src')
  await click('Next')
  await page.getByText('2 / 2').waitFor()
  const second = await preview.getAttribute('src')
  assert.notEqual(first, second)
  await page.getByRole('checkbox', { name: /Review/ }).check()
  await send('Build the plate')
  await dimensions('40 × 20 × 5 mm')
  assert.equal(requests[0].reference, second.split(',')[1])
  assert.equal(requests[0].reference, requests[1].reference)
  assert(requests[1].review.jpeg)
  assert.equal(await preview.count(), 0)
  const step = await exportFile('STEP')
  await upload('fixture.stp', step)
  await page.getByText('Imported fixture.stp', { exact: true }).waitFor()
  await send('Add a hole')
  await page.getByText('fixture_v2.step', { exact: false }).waitFor()
  assert(requests[2].stepInfo)
  assert(!JSON.stringify(requests[2]).includes('ISO-10303'))
  assert.equal(requests[2].reference, undefined)
  await click('Recipe')
  await library('drill')
  await click('Cut hole')
  await page.getByText('v3', { exact: true }).first().waitFor()
  await library('shaft')
  await page.getByLabel('Diameter (mm)').fill('5')
  await click('Add component')
  await page.getByText('Gap 0.5 mm').waitFor()
  await page.getByLabel('Minimum gap (mm)').fill('0.6')
  await page.getByText(/1 to check/).waitFor()
  const download = page.waitForEvent('download')
  await click('Export part 2 as STEP')
  assert.match(await readFile(await (await download).path(), 'utf8'), /^ISO-10303-21;/)
  const portable = await exportFile('GhostCAD project')
  assert(JSON.parse(portable).stepData)
  await page.reload()
  await dimensions('40 × 20 × 20 mm')
  await click('Recipe')
  await page.getByText('Gap 0.5 mm').waitFor()
  const assembly = await exportFile('STEP')
  await upload('parts.step', assembly)
  await page.getByText('Imported parts.step').waitFor()
  await click('Recipe')
  await page.getByText('Gap 0.5 mm').waitFor()
  await upload('fixture.ghostcad.json', portable)
  await page.getByText('Imported fixture.stp').waitFor()
  await click('Recipe')
  await page.getByText('Gap 0.5 mm').waitFor()
  await page.locator('.stepHead').filter({ hasText: 'Component' }).last().click()
  await page.getByLabel('Position X', { exact: true }).fill('2')
  await click('Apply changes')
  await page.locator('.assembly .problem').filter({ hasText: 'Overlap' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Drawing, STEP modification, assembly, gap and interference checks passed.')
} catch (e) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1200))
  throw e
} finally {
  await app.close()
}
