import { writeFile } from 'node:fs/promises'
import { app, BrowserWindow, dialog, Menu, protocol, session, shell } from 'electron'
import * as providers from '../server/providers.mjs'
import { createPage, origin } from './page.mjs'
import { shellEnv } from './path.mjs'

const mac = process.platform === 'darwin'
let win

// Tests run the app out of sight, so that it does not take over the screen.
const hidden = process.env.GHOSTCAD_HIDDEN === '1'
if (hidden && mac) app.setActivationPolicy('prohibited')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ghostcad',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
])

const located = shellEnv().then((env) => Object.assign(process.env, env))
const afterLocating =
  (action) =>
  async (...args) => {
    await located
    return action(...args)
  }
const page = createPage({
  listProviders: afterLocating(() => providers.listProviders()),
  listModels: afterLocating((id) => providers.listModels(id)),
  generate: afterLocating(providers.generate),
  async openCAD(step) {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save STEP and open in the default CAD app',
      defaultPath: 'GhostCAD.step',
      filters: [{ name: 'STEP', extensions: ['step', 'stp'] }],
    })
    if (canceled) return { canceled }
    if (!/\.ste?p$/i.test(filePath)) throw new Error('Choose a .step or .stp file.')
    await writeFile(filePath, step)
    if (await shell.openPath(filePath))
      throw new Error('Saved STEP. Set a default CAD app for STEP files to open it automatically.')
    return { opened: true }
  },
})

function openWindow() {
  win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#ffffff',
    // The window buttons sit in the app's own header.
    ...(mac ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 18, y: 23 } } : {}),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !hidden,
    },
  })
  if (!hidden) win.once('ready-to-show', () => win.show())
  win.on('close', (e) => {
    const count = page.working()
    if (!count) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Quit', 'Keep Working'],
      defaultId: 1,
      cancelId: 1,
      message: count === 1 ? 'An agent is still working.' : count + ' agents are still working.',
      detail: 'Quitting stops them. The usage so far still counts toward your plan.',
    })
    if (choice === 1) e.preventDefault()
  })
  win.loadURL(origin + '/')
}

function buildMenu() {
  const view = [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }]
  if (!app.isPackaged) view.push({ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: 'appMenu' }] : [{ label: 'File', submenu: [{ role: 'quit' }] }]),
      { role: 'editMenu' },
      { label: 'View', submenu: [...view, { role: 'togglefullscreen' }] },
      { role: 'windowMenu' },
    ]),
  )
}

// The window only ever shows GhostCAD. Web links open in the browser.
app.on('web-contents-created', (event, contents) => {
  contents.on('will-navigate', (e) => {
    if (new URL(e.url).origin !== new URL(origin).origin || !e.url.startsWith(origin + '/'))
      e.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
})

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  // Stay until every agent has ended. One that ignores the first signal is
  // killed shortly after, which needs this process.
  let deadline
  app.on('will-quit', (e) => {
    page.stop()
    deadline ??= Date.now() + 4000
    if (!page.working() || Date.now() > deadline) return
    e.preventDefault()
    setTimeout(() => app.quit(), 50)
  })
  app.whenReady().then(() => {
    const allowed = (permission) => permission === 'clipboard-sanitized-write'
    session.defaultSession.setPermissionRequestHandler((contents, name, done) => done(allowed(name)))
    session.defaultSession.setPermissionCheckHandler((contents, name) => allowed(name))
    protocol.handle('ghostcad', page.respond)
    buildMenu()
    openWindow()
  })
}
