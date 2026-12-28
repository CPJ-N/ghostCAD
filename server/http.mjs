import { simulate, validateSTEP } from './engineering.mjs'
import { readFile } from 'node:fs/promises'
import { generate, listModels, listProviders } from './providers.mjs'

const routes = {
  '/pdf.min.mjs': ['pdf.min.mjs', 'text/javascript; charset=utf-8'],
  '/pdf.worker.min.mjs': ['pdf.worker.min.mjs', 'text/javascript; charset=utf-8'],
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/kernel.js': ['kernel.js', 'text/javascript; charset=utf-8'],
  '/samples.js': ['samples.js', 'text/javascript; charset=utf-8'],
  '/ghost.svg': ['ghost.svg', 'image/svg+xml'],
}

export function createHandler(port, providers = { generate, listModels, listProviders }) {
  const hosts = new Set(['localhost:' + port, '127.0.0.1:' + port])
  return async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    )
    function send(status, body) {
      if (res.destroyed) return
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    const { host, origin } = req.headers
    if (!hosts.has(host) || (origin && origin !== 'http://' + host))
      return send(403, { error: 'Local access only.' })
    const [path, query] = req.url.split('?')
    if (req.method === 'GET' && Object.hasOwn(routes, path)) {
      const [file, type] = routes[path]
      // Embind creates named bindings at runtime. Isolate that capability
      // in the kernel worker, which has no access to the DOM or network.
      if (path === '/kernel.js') {
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'",
        )
      }
      try {
        const data = await readFile(new URL('../dist/' + file, import.meta.url))
        res.writeHead(200, { 'Content-Type': type })
        res.end(data)
      } catch {
        send(404, { error: 'Run npm run build first.' })
      }
      return
    }
    if (req.headers['x-ghostcad'] !== '1') return send(403, { error: 'Open GhostCAD locally.' })
    if (req.method === 'GET' && path === '/api/providers') return send(200, await providers.listProviders())
    if (req.method === 'GET' && path === '/api/models') {
      try {
        return send(200, await providers.listModels(new URLSearchParams(query).get('agent')))
      } catch (e) {
        return send(400, { error: e.message })
      }
    }
    if (
      req.method !== 'POST' ||
      !['/api/generate', '/api/inspect', '/api/simulate', '/api/open-cad'].includes(path)
    )
      return send(404, { error: 'Not found.' })
    if (origin !== 'http://' + host || req.headers['content-type'] !== 'application/json')
      return send(403, { error: 'Expected a local JSON request.' })
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    // One JSON object per line: any number of progress updates, then a reply or an error.
    let streaming = false
    function stream(event) {
      if (res.destroyed) return
      if (!streaming) res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
      streaming = true
      res.write(JSON.stringify(event) + '\n')
    }
    function finish(failure) {
      if (!streaming) return send(400, failure)
      stream(failure)
      res.end('')
    }
    try {
      const engineering = path === '/api/simulate' || path === '/api/open-cad'
      const limit = engineering ? 24000000 : path === '/api/inspect' ? 2728000 : 128000
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > limit) return send(413, { error: 'Request is too large.' })
      }
      if (controller.signal.aborted) return
      if (path === '/api/simulate') return send(200, await simulate(JSON.parse(body), controller.signal))
      if (path === '/api/open-cad') {
        if (!providers.openCAD) return send(404, { error: 'Open this project in GhostCAD desktop.' })
        return send(200, await providers.openCAD(validateSTEP(JSON.parse(body))))
      }
      const reply = await providers.generate(JSON.parse(body), {
        signal: controller.signal,
        onProgress: (progress) => stream({ progress }),
      })
      stream({ reply })
      res.end('')
    } catch (e) {
      finish({
        error:
          e instanceof SyntaxError
            ? 'Invalid request.'
            : e.code
              ? path === '/api/open-cad'
                ? 'Could not save the STEP file.'
                : 'Agent bridge failed. Check the CLI installation.'
              : e.message,
        limit: e.limit,
      })
    }
  }
}
