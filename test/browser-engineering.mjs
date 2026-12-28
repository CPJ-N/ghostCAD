import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openApp } from './fixture.mjs'

const app = await openApp(async () => ({
  title: 'Bar',
  summary: 'Test bar',
  recipe: [{ type: 'box', size: [50, 10, 10] }],
}))
const { click, page, dimensions, errors } = app
async function file(button) {
  const event = page.waitForEvent('download')
  await click(button)
  return readFile(await (await event).path(), 'utf8')
}
try {
  await dimensions('146 × 90 × 104 mm')
  await click('Engineering')
  await page.locator('.engSheet img').waitFor()
  await page.locator('.engSheet img').evaluate((i) => i.decode())
  assert.match(await file('Drawing SVG'), /Motor mount/)
  assert.match(await file('Bores CSV'), /Diameter/)
  await page.getByLabel('DXF view').selectOption('1')
  assert.match(await file('View DXF'), /LWPOLYLINE/)
  await click('Checks')
  await page.getByLabel('Min bore Ø (mm)').fill('100')
  assert.match(await file('Checks CSV'), /below the minimum/)
  await click('Bill of materials')
  await page.getByLabel('Material for P1').fill('Aluminum')
  assert.match(await file('BOM CSV'), /Aluminum/)
  await page.setViewportSize({ width: 390, height: 780 })
  await click('Simulation')
  assert(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
  await click('Close')
  await page.setViewportSize({ width: 1366, height: 840 })
  await click('New project')
  await app.send('Make the bar')
  await dimensions('50 × 10 × 10 mm')
  await click('Engineering')
  await click('Simulation')
  await page.getByLabel('Load axis').selectOption('0')
  await page.getByLabel('Total force (N)').fill('1000')
  await page.getByLabel('Young’s modulus (MPa)').fill('100000')
  await page.getByLabel('Poisson’s ratio').fill('0')
  if (process.env.GHOSTCAD_PYTHON) {
    await click('Run simulation')
    const result = JSON.parse(await file('Study JSON')).result
    assert(Math.abs(result.displacement - 0.005) < 1e-8)
    await page.getByLabel('Total force (N)').fill('500')
    assert.equal(await page.getByText('Study JSON').count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log('Engineering workflow passed.')
} finally {
  await app.close()
}
