import { cp, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as icons from 'lucide-react'
import { buildApp } from '../server/build.mjs'
import { starters } from '../cad/examples.mjs'
import { buildPart, exportPart, inspect } from '../cad/engine.mjs'

// The demo uses the same assets as the local app. Keep server code and any
// unrelated files in dist/ out of the Pages artifact.
await buildApp()
const out = 'site-dist'
await mkdir(out + '/demo', { recursive: true })
await cp('site/assets', out + '/assets', { recursive: true })
for (const file of ['app.js', 'app.css', 'samples.js', 'kernel.js', 'ghost.svg']) {
  await copyFile('dist/' + file, out + '/demo/' + file)
}
const demo = await readFile('dist/index.html', 'utf8')
await writeFile(
  out + '/demo/index.html',
  demo
    .replace('<html lang="en">', '<html lang="en" data-demo>')
    .replace('<head>', '<head><meta name="robots" content="noindex">'),
)
const notices = await Promise.all(
  [
    'LICENSE',
    'THIRD_PARTY_NOTICES.txt',
    'site/assets/geist-license.txt',
    'site/assets/barlow-license.txt',
    'site/assets/icons-license.txt',
  ].map((file) => readFile(file, 'utf8')),
)
await writeFile(out + '/THIRD_PARTY_NOTICES.txt', notices.join('\n\n'))
await copyFile('site/style.css', out + '/style.css')
await copyFile('public/ghost.svg', out + '/ghost.svg')
await copyFile('docs/motor-mount.png', out + '/motor-mount.png')
await build({
  entryPoints: ['site/main.mjs'],
  outfile: out + '/main.js',
  bundle: true,
  minify: true,
  target: 'es2022',
})
const cards = []
for (const { key, title, prompt, make } of starters) {
  const part = buildPart(make())
  const size = inspect(part).dimensions.map((v) => +v.toFixed(1))
  const step = exportPart(part, 'step')
  await writeFile(out + '/' + key + '.step', new Uint8Array(await step.arrayBuffer()))
  if (key === 'mount') continue
  cards.push(`<article>
    <div><canvas aria-label="${title}" role="img" data-part="${key}"></canvas></div>
    <h3>${title}</h3><p>“${prompt}”</p>
    <footer><span>${size.join(' × ')} mm</span>
    <a href="./${key}.step" download aria-label="Download ${title} STEP">{{Download}} STEP</a></footer>
  </article>`)
}
// Links to the installers of the version in package.json.
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const release = `https://github.com/CPJ-N/ghostCAD/releases/download/v${version}/GhostCAD-${version}`
const html = (await readFile('site/index.html', 'utf8'))
  .replaceAll('{{release}}', release)
  .replace('<!-- examples -->', cards.join('\n'))
  .replace(/{{(\w+)}}/g, (_, name) =>
    renderToStaticMarkup(createElement(icons[name], { size: 18, strokeWidth: 1.8, 'aria-hidden': true })),
  )
await writeFile(out + '/index.html', html)
console.log('Built the website and template demo in site-dist/')
