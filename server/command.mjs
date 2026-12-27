// Finds the program behind the name of an agent CLI.
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  )

// On Windows, npm installs a CLI as a .cmd script. Node does not start those
// without a command shell, which could read part of an argument as a command.
// So find what the script starts, and start that.
export async function findCommand(name, { platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32' || /[\\/]/.test(name)) return { file: name, args: [] }
  const path = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? ''
  const folders = path
    .split(';')
    .map((folder) => folder.replaceAll('"', ''))
    .filter(Boolean)
  for (const folder of folders) {
    const program = join(folder, name + '.exe')
    if (await exists(program)) return { file: program, args: [] }
    const script = await readFile(join(folder, name + '.cmd'), 'utf8').catch(() => '')
    // The last command in the script, with a path relative to its folder:
    //   "%_prog%"  "%dp0%\...\cli.js" %*
    const commands = script.matchAll(/(?:("?[^\s"]+"?)[ \t]+)?"%(?:~dp0|dp0%)\\?([^"%]+)"[ \t]+%\*/gi)
    const [, runner = '', target = ''] = [...commands].at(-1) ?? []
    const file = join(folder, ...target.split(/[\\/]/))
    if (/\.exe$/i.test(target)) return { file, args: [] }
    const usesNode =
      /\.[cm]?js$/i.test(target) ||
      (target && (/node(\.exe)?"?$/i.test(runner) || (/_prog/i.test(runner) && /_prog=node"/i.test(script))))
    if (!usesNode) continue
    for (const place of [folder, ...folders]) {
      const node = join(place, 'node.exe')
      if (await exists(node)) return { file: node, args: [file] }
    }
  }
  throw Object.assign(new Error(name + ' was not found.'), { code: 'ENOENT' })
}
