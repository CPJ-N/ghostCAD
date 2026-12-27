// Emscripten's Node entry mixes ES exports with CommonJS filesystem helpers.
// Compile only the installed kernel to CJS and load it with the Node loader.
import { build } from 'esbuild'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setOC } from 'replicad'

export async function initKernel() {
  const entry = import.meta.resolve('replicad-opencascadejs')
  const dir = await mkdtemp(join(tmpdir(), 'ghostcad-kernel-'))
  const outfile = join(dir, 'kernel.cjs')
  try {
    await build({ entryPoints: [fileURLToPath(entry)], format: 'cjs', platform: 'node', outfile })
    const { default: module } = await import(pathToFileURL(outfile).href)
    const wasmBinary = await readFile(new URL('./replicad_single.wasm', entry))
    setOC(await module.default({ wasmBinary, print: () => {} }))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
