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
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(base)
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark')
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
      // Each example is drawn when it comes near the screen.
      for (const key of ['flange', 'plate', 'enclosure']) {
        const example = page.locator('[data-part="' + key + '"]')
        await example.scrollIntoViewIfNeeded()
        await page.waitForFunction((c) => c.width !== 300, await example.elementHandle(), { timeout: 5000 })
      }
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
  // The part follows the text, in both directions.
  const hash = () =>
    page.evaluate(() => {
      const c = document.querySelector('#stage')
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height)
      return data.reduce((sum, v, i) => (sum * 31 + v * (i % 7)) % 1000003, 0)
    })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const pictures = []
  for (const [index, label] of [
    [0, 'Version 1'],
    [1, 'Version 2'],
    [2, 'Version 2, X-ray'],
    [3, 'Version 2, 146 × 90 × 104 mm'],
    [0, 'Version 1'],
  ]) {
    await page
      .locator('[data-stage="' + index + '"]')
      .evaluate((step) => step.scrollIntoView({ block: 'center' }))
    await page.waitForFunction((text) => document.querySelector('#state').textContent === text, label)
    const { top, bottom } = await page.locator('#stage').evaluate((c) => c.getBoundingClientRect().toJSON())
    assert(top >= 0 && bottom <= 900, 'The part is out of view at step ' + index)
    pictures.push(await hash())
  }
  assert.equal(new Set(pictures).size, 4)
  assert.equal(pictures[0], pictures[4])
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: null })
  const files = await page.locator('a[download]').evaluateAll((links) => links.map((l) => l.href))
  assert.equal(files.length, 4)
  for (const href of files) {
    assert(href.startsWith(base))
    assert.match(await readFile('site-dist/' + href.slice(base.length), 'utf8'), /^ISO-10303-21;/)
  }
  await page.getByRole('link', { name: 'Download', exact: true }).click()
  assert.equal(new URL(page.url()).hash, '#install')
  assert.match(await page.locator('.terminal code').textContent(), /npm run desktop$/)
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  const start = `https://github.com/CPJ-N/ghostCAD/releases/download/v${version}/GhostCAD-${version}-`
  assert.deepEqual(
    await page.locator('.downloads a').evaluateAll((links) => links.map((l) => l.href)),
    ['mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe', 'linux-amd64.deb', 'linux-x86_64.AppImage'].map(
      (file) => start + file,
    ),
  )
  await page.click('[data-command="dev"]')
  assert.match(await page.locator('.terminal code').textContent(), /npm run dev$/)
  await page.getByRole('link', { name: 'template demo' }).click()
  const dimensions = (expected) => page.locator('.viewInfo button').filter({ hasText: expected }).waitFor()
  await dimensions('146 × 90 × 104 mm')
  const setup = page.getByRole('link', { name: 'Run locally to use AI agents' })
  await setup.waitFor()
  await page.getByRole('button', { name: 'Agent settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Agent settings' })
  await settings.getByText(/can’t connect to Claude Code, Codex/).waitFor()
  await page.keyboard.press('Escape')
  const chooseTheme = async (name) => {
    await page.getByRole('button', { name: 'Theme', exact: true }).click()
    await page.getByRole('button', { name, exact: true }).click()
  }
  // Check the actual canvas, which draws its own background independently of CSS.
  const checkTheme = (expected) =>
    page.waitForFunction((theme) => {
      const canvas = document.querySelector('canvas.scene')
      if (!canvas || getComputedStyle(document.documentElement).colorScheme !== theme) return false
      const [red, , , alpha] = canvas.getContext('2d').getImageData(0, 0, 1, 1).data
      return alpha === 255 && (theme === 'dark' ? red < 60 : red > 200)
    }, expected)
  await checkTheme('light')
  await chooseTheme('Dark')
  await checkTheme('dark')
  await page.reload()
  await checkTheme('dark')
  await page.emulateMedia({ colorScheme: 'dark' })
  await chooseTheme('Light')
  await checkTheme('light')
  await chooseTheme('System')
  await checkTheme('dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await checkTheme('light')
  await page.getByRole('textbox', { name: 'Design prompt' }).fill('120 × 80 × 8 mm plate with 6 mm holes')
  await page.getByRole('button', { name: 'Send prompt' }).click()
  await dimensions('120 × 80 × 8 mm')
  await setup.click()
  assert.equal(new URL(page.url()).hash, '#install')
  await page.locator('#install').waitFor()
  assert.deepEqual(errors, [])
  console.log('Landing page, STEP downloads and offline demo passed.')
} finally {
  await browser.close()
}
