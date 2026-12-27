import { createServer } from 'node:http'
import { createHandler } from './http.mjs'
import { existsSync } from 'node:fs'

const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT || 3210)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.')
if (dev || !existsSync(new URL('../dist/index.html', import.meta.url))) {
  const { buildApp } = await import('./build.mjs')
  await buildApp(dev)
}
const server = createServer(createHandler(port))
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? 'Port in use. Set PORT to another number.' : e.message)
  process.exit(1)
})
server.listen(port, '127.0.0.1', () => console.log('GhostCAD → http://127.0.0.1:' + port))
