// The exploded and X-ray views, and the videos exported from them.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openApp } from './fixture.mjs'

const app = await openApp(async () => ({
  title: 'Plain plate',
  summary: 'One body with a hole.',
  recipe: [
    { type: 'box', size: [60, 40, 6] },
    { type: 'cylinder', radius: 5, height: 20, cut: true },
  ],
}))
const { page, click, send, dimensions, errors } = app
const button = (name) => page.getByRole('button', { name, exact: true })
const picture = () =>
  page.evaluate(() => {
    const canvas = document.querySelector('canvas.scene')
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    let sum = 0
    for (let i = 0; i < data.length; i += 4) sum += data[i + 2] - data[i]
    return sum / canvas.width / canvas.height
  })
async function changed(from) {
  for (let i = 0; i < 100; i++) {
    const now = await picture()
    if (Math.abs(now - from) > 0.2) return now
    await page.waitForTimeout(50)
  }
  assert.fail('The picture did not change')
}

async function exportVideo(name) {
  await click('Export')
  // A computer with few cores needs up to four minutes for it.
  const timeout = 420000
  const downloaded = page.waitForEvent('download', { timeout })
  const started = Date.now()
  await page.locator('.exports .item').filter({ hasText: name }).click()
  await page.getByText(/Rendering video… \d+%/).waitFor()
  const problem = page.locator('.toast').waitFor({ timeout })
  const file = await Promise.race([
    downloaded,
    problem.then(async () => assert.fail(await page.locator('.toast').innerText())),
  ])
  problem.catch(() => {})
  const bytes = await readFile(await file.path())
  console.log(
    name +
      ': ' +
      ((Date.now() - started) / 1000).toFixed(1) +
      ' s, ' +
      Math.round(bytes.length / 1024) +
      ' KB',
  )
  assert.equal(bytes.subarray(4, 8).toString(), 'ftyp')
  return { name: file.suggestedFilename(), bytes }
}

// Plays the file in a plain page and measures the blue areas at a few moments:
// all of them together, and the second largest, which is a piece on its own.
async function watch(bytes) {
  const tab = await page.context().browser().newPage()
  try {
    return await tab.evaluate(
      async ({ data, times }) => {
        const video = document.createElement('video')
        video.muted = true
        video.src = 'data:video/mp4;base64,' + data
        await new Promise((resolve, reject) => {
          video.onloadeddata = resolve
          video.onerror = () => reject(new Error(video.error.message))
        })
        const canvas = document.createElement('canvas')
        canvas.width = 192
        canvas.height = 108
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        const moments = []
        for (const time of times) {
          await new Promise((resolve) => {
            video.onseeked = resolve
            video.currentTime = time
          })
          ctx.drawImage(video, 0, 0, 192, 108)
          const { data } = ctx.getImageData(0, 0, 192, 108)
          const blue = Array.from({ length: 192 * 108 }, (_, i) => data[i * 4 + 2] - data[i * 4] > 30)
          const areas = []
          for (let i = 0; i < blue.length; i++) {
            if (!blue[i]) continue
            blue[i] = false
            const found = [i]
            for (const p of found)
              for (const q of [p % 192 ? p - 1 : -1, p % 192 < 191 ? p + 1 : -1, p - 192, p + 192])
                if (blue[q]) {
                  blue[q] = false
                  found.push(q)
                }
            areas.push(found.length)
          }
          areas.sort((a, b) => b - a)
          moments.push({ covered: areas.reduce((sum, area) => sum + area, 0), apart: areas[1] ?? 0 })
        }
        return { width: video.videoWidth, height: video.videoHeight, duration: video.duration, moments }
      },
      { data: bytes.toString('base64'), times: [0.02, 4, 7.95] },
    )
  } finally {
    await tab.close()
  }
}

try {
  await dimensions('146 × 90 × 104 mm')

  // The video assertions below track the blue channel independently of the default finish.
  await click('Display style')
  await click('Blue')
  await page.waitForFunction(() => {
    const canvas = document.querySelector('canvas.scene')
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    for (let i = 0; i < data.length; i += 4) if (data[i + 2] - data[i] > 60) return true
    return false
  })

  // X-ray is a display style.
  const shaded = await picture()
  await click('Display style')
  await page.locator('.popover .item').filter({ hasText: 'X-ray' }).click()
  await changed(shaded)
  await click('Display style')
  await page.locator('.popover .item').filter({ hasText: 'Shaded' }).click()

  // Exploding opens a slider at fully apart. The part itself does not change.
  await click('Explode')
  const slider = page.getByRole('slider', { name: 'Explode distance' })
  await slider.waitFor()
  await page.waitForFunction(() => document.querySelector('[aria-label="Explode distance"]').value === '1')
  const apart = await picture()
  await page.getByText('100%', { exact: true }).waitFor()
  await dimensions('146 × 90 × 104 mm')
  assert.equal(await button('Measure distance').isDisabled(), true)
  await slider.press('Home')
  await page.getByText('0%', { exact: true }).waitFor()
  await changed(apart)
  await click('Close exploded view')
  assert.equal(await slider.count(), 0)

  // Both videos are eight seconds of full HD that end where they started.
  const exploded = await exportVideo('Exploded video')
  assert.equal(exploded.name, 'motor_mount_v2_exploded.mp4')
  const xray = await exportVideo('X-ray video')
  assert.equal(xray.name, 'motor_mount_v2_xray.mp4')
  for (const [file, check] of [
    // A piece of about 210 pixels stands on its own in the middle, and none in the X-ray video.
    [exploded, ([start, middle]) => start.apart < 100 && middle.apart > 100],
    [xray, ([start, middle]) => middle.apart < 100 && Math.abs(middle.covered - start.covered) > 50],
  ]) {
    const seen = await watch(file.bytes)
    assert.deepEqual([seen.width, seen.height], [1920, 1080])
    assert(Math.abs(seen.duration - 8) < 0.1, 'duration ' + seen.duration)
    assert(
      seen.moments.every((m) => m.covered > 300),
      JSON.stringify(seen.moments),
    )
    assert(check(seen.moments), file.name + ' ' + JSON.stringify(seen.moments))
    const [start, , end] = seen.moments
    assert(Math.abs(start.covered - end.covered) < start.covered * 0.06, JSON.stringify(seen.moments))
  }

  // A video can be stopped, and the app carries on.
  await click('Export')
  await page.locator('.exports .item').filter({ hasText: 'X-ray video' }).click()
  await click('Cancel video')
  await page.getByText(/Rendering video/).waitFor({ state: 'detached' })

  // A part made of one body has nothing to pull apart, and says so.
  await send('Make a plate with a hole')
  await dimensions('60 × 40 × 6 mm')
  assert.equal(await page.getByRole('button', { name: 'This part is one piece' }).isDisabled(), true)
  await click('Export')
  const item = page.locator('.exports .item').filter({ hasText: 'Exploded video' })
  assert.equal(await item.isDisabled(), true)
  await item.getByText('This part is one piece').waitFor()
  assert.deepEqual(errors, [])
  console.log('Exploded and X-ray checks passed.')
} finally {
  await app.close()
}
