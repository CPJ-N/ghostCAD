import { build, context } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { initKernel } from '../cad/kernel-node.mjs'
import { inspect, buildPart } from '../cad/engine.mjs'
import { motorMount, starters } from '../cad/examples.mjs'

async function examples() {
  // Make the first view immediate, including when opening dist/index.html offline.
  await initKernel()
  const result = {}
  for (const [name, recipe] of [
    ['original', motorMount({ reinforced: false })],
    ...starters.map((s) => [s.key, s.make()]),
  ]) {
    const part = inspect(buildPart(recipe))
    for (const prop of ['vertices', 'normals', 'triangles'])
      part[prop] = Buffer.from(part[prop].buffer).toString('base64')
    result[name] = part
  }
  await writeFile('dist/samples.js', 'window.ghostSamples=' + JSON.stringify(result))
}

async function kernel() {
  const { outputFiles } = await build({
    entryPoints: ['cad/worker.mjs'],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    loader: { '.wasm': 'binary' },
    external: ['fs', 'path', 'crypto', 'module', 'os', 'url'],
  })
  const source = 'function ghostCadKernel(){' + outputFiles[0].text + '}\n'
  // Local files cannot start external workers. Expose the same bundle as
  // worker source when loaded by a script tag in an offline preview.
  await writeFile(
    'dist/kernel.js',
    source +
      'if(typeof window==="undefined")ghostCadKernel();else window.ghostWorker="("+ghostCadKernel.toString()+")()"',
  )
}

async function standalone() {
  const [html, svg, css, samples, app, engine] = await Promise.all(
    ['index.html', 'ghost.svg', 'app.css', 'samples.js', 'app.js', 'kernel.js'].map((f) =>
      readFile('dist/' + f, 'utf8'),
    ),
  )
  const notices = await readFile('THIRD_PARTY_NOTICES.txt', 'utf8')
  const license = await readFile('LICENSE', 'utf8')
  const credits =
    '<template id="licenses">' +
    (license + '\n' + notices).replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
    '</template>'
  const logo = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
  const inline = (js) => '<script>' + js.replaceAll('</script', '<\\/script') + '</script>'
  const bundle = html
    .replace(/<script defer.*<\/script>/g, '')
    .replace(/<link\s+rel="stylesheet"\s+href="\.\/app\.css"\s*\/?\s*>/, () => '<style>' + css + '</style>')
    .replace('</body>', () => inline(samples) + inline(engine) + inline(app) + credits + '</body>')
    .replaceAll('./ghost.svg', logo)
  if (!bundle.includes('<style>') || /<(?:script|link)\b[^>]*(?:src|href)="\.\//i.test(bundle))
    throw new Error('The standalone build still needs external assets.')
  await writeFile('dist/GhostCAD.html', bundle)
}

export async function buildApp(dev = false) {
  await mkdir('dist', { recursive: true })
  const app = {
    entryPoints: ['src/app.jsx'],
    outfile: 'dist/app.js',
    bundle: true,
    target: 'es2022',
    jsx: 'automatic',
    minify: !dev,
    define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"' },
  }
  const buildUI = async () => (dev ? (await context(app)).watch() : build(app))
  await Promise.all([
    kernel(),
    examples(),
    buildUI(),
    ...['pdf.min.mjs', 'pdf.worker.min.mjs'].map((file) =>
      copyFile('node_modules/pdfjs-dist/build/' + file, 'dist/' + file),
    ),
    ...['index.html', 'ghost.svg'].map((file) => copyFile('public/' + file, 'dist/' + file)),
  ])
  if (!dev) await standalone()
  console.log('Built GhostCAD in dist/')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildApp()
