// Verify the exact bundles, including the file-protocol entry point, without
// an installed browser, a local port, or a provider account.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { parseReply } from '../cad/conversation.mjs'

const load = (file) => readFile(new URL('../dist/' + file, import.meta.url), 'utf8')
const bundle = await load('kernel.js')
const html = await load('GhostCAD.html')
const sections = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1])
assert.equal(sections.length, 3)
assert.doesNotMatch(html, /<(?:script|link)\b[^>]*(?:src|href)="\.\//i)
assert(html.includes('<style>' + (await load('app.css')) + '</style>'))
assert(!html.includes('./ghost.svg'))
const window = {}
runInNewContext(sections[0], { window })
runInNewContext(sections[1], { window })
assert.equal(typeof window.ghostWorker, 'string')
assert.equal(Math.round(window.ghostSamples.mount.dimensions[2]), 104)
const example = await readFile(new URL('../docs/cad.md', import.meta.url), 'utf8')
const { recipe } = parseReply(example.split('```json')[1].split('```')[0])

async function run(source, data) {
  let response
  const self = {
    location: { href: 'http://127.0.0.1/kernel.js' },
    postMessage: (value) => {
      response = value
    },
  }
  runInNewContext(source, {
    self,
    importScripts() {},
    console,
    Blob,
    URL,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    performance,
    crypto,
  })
  await self.onmessage({ data })
  assert(response)
  return response
}
for (const source of [bundle, window.ghostWorker]) {
  const result = await run(source, { recipe })
  assert(!result.error, result.error)
  assert.equal(result.part.dimensions.map(Math.round).join(','), '100,100,10')
  const metrics = await run(source, { recipe, format: 'engineering' })
  assert.equal(metrics.report.parts.length, 1)
  const sheet = await run(source, { recipe, format: { view: 0 } })
  assert.equal(sheet.report.views.length, 3)
  const exported = await run(source, { recipe, format: 'step' })
  assert.match(await exported.blob.text(), /^ISO-10303-21;/)
}
assert.match((await run(bundle, { recipe: [{ type: 'sphere', radius: -1 }] })).error, /positive radius/)
console.log('Server and offline worker bundles passed.')
