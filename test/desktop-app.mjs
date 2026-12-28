// Starts the real desktop app with a stand-in Claude Code CLI. Pass the path of a
// packaged executable to test that instead of the source.
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'

const executablePath = process.argv[2]
// Without a slash at the end, which would escape a quote on Windows.
const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const dir = await mkdtemp(join(tmpdir(), 'ghostcad-desktop-'))
const bin = join(dir, 'bin')
await mkdir(bin)
const windows = process.platform === 'win32'
async function script(file, body) {
  await writeFile(file, body)
  await chmod(file, 0o755)
  return file
}
// Only the login shell knows where this CLI is, as with an app opened from the Dock.
const shell = await script(
  join(dir, 'shell'),
  `#!/bin/sh\nPATH="${bin}:/usr/bin:/bin"; export PATH; eval "$2"\n`,
)
await script(
  join(bin, windows ? 'claude.js' : 'claude'),
  `#!${process.execPath}
const { appendFileSync } = require('node:fs')
const log = (line) => appendFileSync(${JSON.stringify(join(dir, 'log'))}, line + '\\n')
const args = process.argv.slice(2)
if (args[0] === 'auth') console.log('{"loggedIn":true,"authMethod":"claude.ai"}')
else {
  log('start ' + args[args.indexOf('--model') + 1])
  let input = ''
  process.stdin.on('data', (d) => (input += d)).on('end', () => {
    console.log('{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"thinking"}}}')
    if (input.includes('take forever')) {
      log('pid ' + process.pid)
      process.on('SIGTERM', () => { log('stopped'); if (!input.includes('ignore')) process.exit() })
      return setInterval(() => {}, 1000)
    }
    const part = { title: 'Desk plate', summary: 'Made it.', recipe: [{ type: 'box', size: [44, 22, 5] }] }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(part) }))
  })
}
`,
)
// Run without a window on the screen. Set GHOSTCAD_HIDDEN=0 to watch.
const env = { GHOSTCAD_HIDDEN: '1', ...process.env }
if (windows) {
  // As npm installs a CLI there.
  await writeFile(
    join(bin, 'claude.cmd'),
    '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\claude.js" %*\r\n',
  )
  for (const name of Object.keys(env)) if (name.toUpperCase() === 'PATH') delete env[name]
  env.PATH = [bin, dirname(process.execPath), join(process.env.SystemRoot, 'System32')].join(';')
} else {
  // The app also looks in the usual folders, so keep every real CLI out of reach.
  for (const name of ['codex', 'agy', 'grok', 'opencode', 'muse', 'copilot'])
    await script(join(bin, name), '#!/bin/sh\nexit 1\n')
  Object.assign(env, { PATH: '/usr/bin:/bin', SHELL: shell })
}
delete env.ELECTRON_RUN_AS_NODE
const errors = []
async function launch() {
  const app = await _electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: [...(executablePath ? [] : [root]), '--user-data-dir=' + join(dir, 'data')],
    env,
    // The first start on a new computer can take a while.
    timeout: Number(process.env.TEST_TIMEOUT) || 20000,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(Number(process.env.TEST_TIMEOUT) || 20000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  return { app, page }
}
const log = () => readFile(join(dir, 'log'), 'utf8')
let app, page
try {
  ;({ app, page } = await launch())
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const size = (text) => page.locator('.viewInfo button').filter({ hasText: text }).waitFor()
  await size('146 × 90 × 104 mm')
  assert.equal(new URL(page.url()).protocol, 'ghostcad:')
  const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
  assert.equal(visible, env.GHOSTCAD_HIDDEN !== '1')

  // The page has no access to Node.
  assert.equal(await page.evaluate(() => typeof require + typeof process), 'undefinedundefined')

  // A part goes from a prompt to the CLI, the CAD worker and the screen.
  await click('New project')
  await page.waitForFunction(() => /Claude/.test(document.querySelector('.modelSelect')?.innerText))
  await click('Choose model')
  await page.locator('.modelOptions .item').filter({ hasText: 'Haiku' }).waitFor()
  // The fourth row, by its shortcut.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+4' : 'Control+4')
  await page.waitForFunction(() => /^Haiku/.test(document.querySelector('.modelSelect')?.innerText))
  const prompt = page.getByRole('textbox', { name: 'Design prompt' })
  // Check that local PDF.js modules load on the desktop's private scheme.
  const pdf = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({})).toString('base64'),
  )
  await page
    .locator('input[accept*=".pdf"]')
    .setInputFiles({ name: 'drawing.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf, 'base64') })
  await page.getByRole('button', { name: 'Remove drawing' }).waitFor()
  await page.locator('.drawingPreview img').waitFor()
  await click('Remove drawing')
  await prompt.fill('Make a desk plate')
  await click('Send prompt')
  await size('44 × 22 × 5 mm')
  assert.equal(await log(), 'start haiku\n')

  // Verify the native STEP handoff without launching another application.
  const handoff = join(dir, 'handoff.step')
  await app.evaluate(({ dialog, shell }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
    shell.openPath = async (file) => (file === path ? '' : 'Wrong path')
  }, handoff)
  await click('Engineering')
  await click('Save and open in CAD')
  await page.getByText('Opened in your default STEP app.').waitFor()
  assert.match(await readFile(handoff, 'utf8'), /^ISO-10303-21;/)
  if (process.env.GHOSTCAD_PYTHON) {
    await click('Simulation')
    await click('Run simulation')
    await page.getByText(/Peak displacement/).waitFor()
  }
  await click('Close')

  // Export writes a file.
  const saved = join(dir, 'part.step')
  await app.evaluate(({ session }, path) => {
    session.defaultSession.once('will-download', (event, item) => item.setSavePath(path))
  }, saved)
  await click('Export')
  await page.locator('.exports .item').filter({ hasText: 'STEP' }).click()
  for (let i = 0; i < 60; i++) {
    if (
      await readFile(saved, 'utf8').then(
        (t) => t.includes('END-ISO'),
        () => false,
      )
    )
      break
    await page.waitForTimeout(100)
  }
  assert.match(await readFile(saved, 'utf8'), /^ISO-10303-21;/)

  // So does a video, drawn by several workers and encoded by the app.
  await click('New project')
  await page.getByText('Shaft flange').click()
  await size('100 × 100')
  const film = join(dir, 'part.mp4')
  await app.evaluate(({ session }, path) => {
    session.defaultSession.once('will-download', (event, item) => {
      item.setSavePath(path)
      item.once('done', (e, state) => (global.film = state))
    })
  }, film)
  await click('Export')
  await page.locator('.exports .item').filter({ hasText: 'Exploded video' }).click()
  // A computer with few cores needs up to four minutes for it.
  for (let i = 0; i < 2100 && !(await app.evaluate(() => global.film)); i++) await page.waitForTimeout(200)
  assert.equal(await app.evaluate(() => global.film), 'completed')
  assert.equal((await readFile(film)).subarray(4, 8).toString(), 'ftyp')
  await click('Open projects')
  await page.locator('.projects section').filter({ hasText: 'Desk plate' }).locator('.projectName').click()
  await size('44 × 22 × 5 mm')

  // Copying is allowed and reading the clipboard is not. Ask, because a real
  // copy would replace what the person running this has on their clipboard.
  const access = (name) =>
    page.evaluate(async (name) => (await navigator.permissions.query({ name })).state, name)
  assert.equal(await access('clipboard-write'), 'granted')
  assert.notEqual(await access('clipboard-read'), 'granted')

  // The page cannot navigate away or open windows.
  await page.evaluate(() => {
    window.open('file:///etc/hosts')
    location.href = 'file:///etc/hosts'
  })
  await page.waitForTimeout(300)
  assert.equal(new URL(page.url()).protocol, 'ghostcad:')
  assert.equal(app.windows().length, 1)

  // Stop reaches the CLI process. Windows ends it without a signal that it could log.
  const agentId = async () =>
    Number(
      (await log())
        .match(/pid (\d+)/g)
        .pop()
        .slice(4),
    )
  const alive = (pid) => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  await click('Chat')
  await prompt.fill('take forever')
  await click('Send prompt')
  await page.getByText('Claude Code is thinking…').waitFor()
  const first = await agentId()
  await click('Stop generation')
  for (let i = 0; i < 40 && alive(first); i++) await page.waitForTimeout(100)
  assert.equal(alive(first), false)
  if (!windows) assert.match(await log(), /stopped/)
  await page.waitForTimeout(200)
  assert.equal((await log()).split('start').length - 1, 2)

  // Quitting asks first when an agent is working, then stops it, even one that
  // does not react to the first signal.
  const stops = async () => (await log()).split('stopped').length - 1
  await prompt.fill('take forever and ignore signals')
  await click('Send prompt')
  await page.getByText('Claude Code is thinking…').waitFor()
  const agent = await agentId()
  await app.evaluate(({ BrowserWindow, dialog }) => {
    dialog.showMessageBoxSync = () => 1
    BrowserWindow.getAllWindows()[0].close()
  })
  await page.waitForTimeout(200)
  assert.equal(app.windows().length, 1)
  assert.equal(await stops(), windows ? 0 : 1)
  assert(alive(agent))
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0
  })
  await app.close()
  if (!windows) assert.equal(await stops(), 2)
  if (alive(agent)) {
    process.kill(agent, 'SIGKILL')
    assert.fail('The agent was still running after the app had quit')
  }

  // Projects are still there the next time.
  ;({ app, page } = await launch())
  await size('44 × 22 × 5 mm')
  assert.deepEqual(
    errors.filter((e) => !/Not allowed to load local resource/.test(e)),
    [],
  )
  console.log('Desktop app checks passed.')
} finally {
  // After a failure an agent may still be working. Do not wait for an answer about it.
  await app?.evaluate(({ dialog }) => (dialog.showMessageBoxSync = () => 0)).catch(() => {})
  await app?.close()
  await rm(dir, { recursive: true, force: true })
}
