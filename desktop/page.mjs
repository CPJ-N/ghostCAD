import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { createHandler } from '../server/http.mjs'

export const origin = 'ghostcad://app'
const host = 'localhost:0'

// Serves the window through the app's own URL scheme with the same handler as
// the local web server. No port is opened, and saved projects keep one origin.
export function createPage(providers) {
  let running = 0
  const open = new Set()
  const handler = createHandler(0, {
    ...providers,
    async generate(...args) {
      running++
      try {
        return await providers.generate(...args)
      } finally {
        running--
      }
    },
  })

  async function respond(request) {
    const url = new URL(request.url)
    if (url.protocol + '//' + url.host !== origin) return new Response(null, { status: 403 })
    if (request.signal?.aborted) return new Response(null, { status: 499 })
    const from = request.headers.get('origin')
    const req = Object.assign(request.body ? Readable.fromWeb(request.body) : Readable.from([]), {
      method: request.method,
      url: url.pathname + url.search,
      headers: {
        ...Object.fromEntries(request.headers),
        host,
        // Only this app's window can use the scheme, and it may leave out the origin.
        origin: !from || from === origin ? 'http://' + host : from,
      },
    })
    const res = new EventEmitter()
    const headers = new Headers()
    let stream, respondOnce
    function close() {
      if (res.destroyed) return
      res.destroyed = true
      open.delete(abort)
      request.signal?.removeEventListener('abort', abort)
      res.emit('close')
    }
    // A stop can arrive before the CLI emits its first progress event. End
    // both a pending protocol request and a reader already waiting for data.
    function abort() {
      if (res.destroyed) return
      close()
      stream.close()
      respondOnce(new Response(null, { status: 499 }))
    }
    const body = new ReadableStream({ start: (controller) => (stream = controller), cancel: close })
    return new Promise((resolve) => {
      respondOnce = resolve
      open.add(abort)
      request.signal?.addEventListener('abort', abort, { once: true })
      Object.assign(res, {
        destroyed: false,
        setHeader: (name, value) => headers.set(name, value),
        writeHead(status, extra = {}) {
          for (const [name, value] of Object.entries(extra)) headers.set(name, value)
          resolve(new Response(body, { status, headers }))
        },
        write(data) {
          if (!res.destroyed && data.length)
            stream.enqueue(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data))
        },
        end(data = '') {
          if (res.destroyed) return
          res.write(data)
          stream.close()
          close()
        },
      })
      handler(req, res).catch(() => {
        if (res.destroyed) return
        close()
        stream.close()
        resolve(new Response(null, { status: 500 }))
      })
    })
  }

  return {
    respond,
    working: () => running,
    stop: () => [...open].forEach((close) => close()),
  }
}
