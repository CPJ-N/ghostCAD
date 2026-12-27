// Starting an agent CLI the way each system installs it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { findCommand } from '../server/command.mjs'
import { invoke } from '../server/providers.mjs'

const npm = (target, program) =>
  [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    ...(program
      ? [
          'IF EXIST "%dp0%\\node.exe" (',
          '  SET "_prog=%dp0%\\node.exe"',
          ') ELSE (',
          '  SET "_prog=node"',
          ')',
        ]
      : []),
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & ' +
      (program ? '"%_prog%"  ' : '') +
      '"%dp0%\\' +
      target +
      '" %*',
  ].join('\r\n')
const pnpm =
  '@SETLOCAL\r\n@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\store\\cli.js" %*\r\n) ELSE (\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  "%~dp0\\..\\store\\cli.js" %*\r\n)'

test('other systems start a CLI by its name', async () => {
  for (const platform of ['darwin', 'linux'])
    assert.deepEqual(await findCommand('claude', { platform }), { file: 'claude', args: [] })
})

test('Windows starts what an installed script points to, without a command shell', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ghostcad-win-'))
  try {
    const folders = { npm: join(dir, 'npm'), node: join(dir, 'node'), own: join(dir, 'own') }
    for (const folder of Object.values(folders)) await mkdir(folder)
    await writeFile(join(folders.node, 'node.exe'), '')
    await writeFile(join(folders.own, 'agy.exe'), '')
    await writeFile(join(folders.npm, 'codex'), '#!/bin/sh')
    await writeFile(join(folders.npm, 'codex.cmd'), npm('node_modules\\@openai\\codex\\bin\\codex.js', true))
    await writeFile(join(folders.npm, 'claude.cmd'), npm('node_modules\\claude-code\\bin\\claude.exe', false))
    await writeFile(join(folders.npm, 'copilot.cmd'), pnpm)
    await writeFile(join(folders.npm, 'grok.cmd'), npm('node_modules\\grok\\bin\\grok', true))
    await writeFile(join(folders.npm, 'odd.cmd'), '@echo hello')
    await writeFile(
      join(folders.npm, 'shell.cmd'),
      npm('tool\\run', true).replace('_prog=node"', '_prog=sh"'),
    )
    const env = { Path: ['', join(dir, 'missing'), ...Object.values(folders)].join(';') }
    const find = (name) => findCommand(name, { platform: 'win32', env })
    const node = join(folders.node, 'node.exe')
    assert.deepEqual(await find('agy'), { file: join(folders.own, 'agy.exe'), args: [] })
    assert.deepEqual(await find('codex'), {
      file: node,
      args: [join(folders.npm, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')],
    })
    assert.deepEqual(await find('claude'), {
      file: join(folders.npm, 'node_modules', 'claude-code', 'bin', 'claude.exe'),
      args: [],
    })
    assert.deepEqual(await find('copilot'), { file: node, args: [join(dir, 'store', 'cli.js')] })
    // Without a file extension, only the script says that Node.js runs it.
    assert.deepEqual(await find('grok'), {
      file: node,
      args: [join(folders.npm, 'node_modules', 'grok', 'bin', 'grok')],
    })
    for (const name of ['absent', 'odd', 'shell']) await assert.rejects(find(name), { code: 'ENOENT' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('stopping an agent also ends the programs it started', { timeout: 20000 }, async () => {
  // Codex, for one, is a script that starts the real program.
  const child = `setInterval(() => {}, 1000)`
  const parent = `const c = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}]); console.log(c.pid); setInterval(() => {}, 1000)`
  const stop = new AbortController()
  let pid
  const run = invoke(process.execPath, ['-e', parent], {
    signal: stop.signal,
    onLine: (line) => {
      pid = Number(line)
      stop.abort()
    },
  })
  await assert.rejects(run, /stopped/)
  const alive = () => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  for (let i = 0; i < 60 && alive(); i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(alive(), false)
})

test('arguments reach the CLI unchanged', async () => {
  const args = [
    '',
    'a b',
    'model_reasoning_effort="high"',
    '{"deny":["command(*)"]}',
    '%PATH%',
    '&|<>^',
    'é✓',
  ]
  const print = 'console.log(JSON.stringify(process.argv.slice(1)))'
  const { stdout } = await invoke(process.execPath, ['-e', print, '--', ...args])
  assert.deepEqual(JSON.parse(stdout), args)
})
