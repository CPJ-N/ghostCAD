import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

// Exercise project-relative URLs under the same prefix as GitHub Pages.
const base = 'https://cpj-n.github.io/ghostCAD/'
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    if (!url.startsWith(base)) {
      errors.push('Unexpected request ' + url)
      return route.abort()
    }
    const path = url.slice(base.length) || 'index.html'
    await route.fulfill({ path: 'site-dist/' + path })
  })
  await page.goto(base)
  await page.waitForFunction(() => document.querySelector('#model').width > 300)
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    assert(
      await page.evaluate(() => {
        const rect = document.querySelector('#model').getBoundingClientRect()
        return (
          document.documentElement.scrollWidth <= innerWidth && rect.left >= 0 && rect.right <= innerWidth
        )
      }),
      'Overflow at ' + width,
    )
    if (width === 390) {
      await page.click('#menu')
      await page.click('nav a[href="#examples"]')
      await page.waitForFunction(() =>
        [...document.querySelectorAll('[data-part]')].every((c) => c.width !== 300),
      )
      await page.click('footer .brand')
    }
  }
  const scene = page.locator('#model')
  await scene.press('ArrowLeft')
  await page.click('#reset')
  for (const mode of ['Drawing', 'X-ray', 'Shaded']) {
    await page.click('[data-mode="' + mode + '"]')
    assert.equal(await page.locator('.controls [aria-pressed=true]').getAttribute('data-mode'), mode)
  }
  const files = await page.locator('a[download]').evaluateAll((links) => links.map((l) => l.href))
  assert.equal(files.length, 4)
  for (const href of files) {
    assert(href.startsWith(base))
    assert.match(await readFile('site-dist/' + href.slice(base.length), 'utf8'), /^ISO-10303-21;/)
  }
  await page.click('[data-command="dev"]')
  assert.match(await page.locator('code').textContent(), /npm run dev$/)
  await page.click('.actions a[href*="demo"]')
  const dimensions = (expected) => page.locator('.viewInfo button').filter({ hasText: expected }).waitFor()
  await dimensions('146 × 90 × 104 mm')
  await page.getByRole('textbox', { name: 'Design prompt' }).fill('120 × 80 × 8 mm plate with 6 mm holes')
  await page.getByRole('button', { name: 'Send prompt' }).click()
  await dimensions('120 × 80 × 8 mm')
  assert.deepEqual(errors, [])
  console.log('Landing page, STEP downloads and offline demo passed.')
} finally {
  await browser.close()
}
