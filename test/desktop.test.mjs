// The desktop app's own parts, without Electron: the page bridge and the CLI search path.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createPage } from '../desktop/page.mjs'
import { agentPath } from '../desktop/path.mjs'

const post = (body, { signal, headers } = {}) =>
  new Request('ghostcad://app/api/generate', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
    headers: { 'Content-Type': 'application/json', 'X-GhostCAD': '1', ...headers },
  })

test('the window gets the same pages, headers and API as the local server', async () => {
  const { respond } = createPage({ listProviders: async () => ({ codex: 'ready' }) })
  const api = await respond(
    new Request('ghostcad://app/api/providers', { headers: { 'X-GhostCAD': '1', Origin: 'ghostcad://app' } }),
  )
  assert.deepEqual(await api.json(), { codex: 'ready' })
  assert.match(api.headers.get('content-security-policy'), /default-src 'self'/)
  assert.equal((await respond(new Request('ghostcad://app/../package.json'))).status, 403)
  assert.equal((await respond(new Request('ghostcad://other/'))).status, 403)
  const foreign = { 'X-GhostCAD': '1', Origin: 'https://external.invalid' }
  assert.equal((await respond(new Request('ghostcad://app/api/providers', { headers: foreign }))).status, 403)
})

test('progress reaches the window while the agent is still working', async () => {
  let finish
  const page = createPage({
    generate: async (data, { onProgress }) => {
      onProgress({ phase: 'thinking' })
      await new Promise((resolve) => (finish = resolve))
      return { question: data.prompt + '?' }
    },
  })
  const reader = (await page.respond(post({ prompt: 'Ø' }))).body.getReader()
  const read = async () => new TextDecoder().decode((await reader.read()).value)
  assert.equal(await read(), '{"progress":{"phase":"thinking"}}\n')
  assert.equal(page.working(), 1)
  finish()
  assert.equal(await read(), '{"reply":{"question":"Ø?"}}\n')
  assert.equal((await reader.read()).done, true)
  assert.equal(page.working(), 0)
})

test('stopping a request in the window stops its agent', async () => {
  for (const how of ['cancel', 'abort']) {
    let stopped
    const page = createPage({
      generate: (data, { onProgress, signal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            stopped = true
            reject(new Error('Generation stopped.'))
          })
          onProgress({ phase: 'thinking' })
        }),
    })
    const stop = new AbortController()
    const response = await page.respond(post({ prompt: 'x' }, { signal: stop.signal }))
    if (how === 'cancel') await response.body.cancel()
    else stop.abort()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(stopped, true, how)
    assert.equal(page.working(), 0, how)
  }
})

test('agent CLIs are found on the PATH of the login shell', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ghostcad-shell-'))
  async function shell(name, body) {
    const file = join(dir, name)
    await writeFile(file, '#!/bin/sh\n' + body)
    await chmod(file, 0o755)
    return file
  }
  const env = { PATH: '/usr/bin:/bin', HOME: '/home/someone' }
  try {
    // A profile can print anything around the value.
    const noisy = await shell(
      'noisy',
      'echo Welcome; PATH=/opt/tools:/usr/bin; export PATH; eval "$2"; echo bye',
    )
    const found = (await agentPath({ env, shell: noisy })).split(':')
    assert.deepEqual(found.slice(0, 3), ['/opt/tools', '/usr/bin', '/bin'])
    assert(found.includes('/home/someone/.local/bin'))
    assert.equal(new Set(found).size, found.length)

    // A broken, slow or missing shell must not keep the app from starting.
    const slow = await shell('slow', 'sleep 20')
    for (const bad of [await shell('broken', 'exit 3'), slow, join(dir, 'missing')]) {
      const started = Date.now()
      const path = (await agentPath({ env, shell: bad, timeout: 300 })).split(':')
      assert(Date.now() - started < 3000)
      assert.deepEqual(path.slice(0, 2), ['/usr/bin', '/bin'])
      assert(path.includes('/opt/homebrew/bin'))
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
