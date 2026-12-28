import { measure } from '../cad/checks.mjs'
import { parseReply } from '../cad/conversation.mjs'
import { defaultCamera, views } from './render.mjs'
import { paint } from './canvas.mjs'
import { compute } from './kernel.mjs'
import { requestPart } from './bridge.mjs'

// Only the candidate geometry is drawn. Never capture the window or chat.
function contactSheet(part) {
  const sheet = document.createElement('canvas')
  const tile = document.createElement('canvas')
  sheet.width = sheet.height = 896
  tile.width = tile.height = 448
  const ctx = sheet.getContext('2d')
  ctx.font = 'bold 16px sans-serif'
  for (const [i, name] of ['Isometric', 'Top', 'Front', 'Right'].entries()) {
    const [yaw, pitch] = views[name]
    paint(tile, part, { ...defaultCamera, yaw, pitch, zoom: 0.91 }, { mode: 'Shaded' })
    const x = (i % 2) * 448,
      y = Math.floor(i / 2) * 448
    ctx.drawImage(tile, x, y)
    ctx.fillText(name, x + 12, y + 22)
  }
  return sheet.toDataURL('image/jpeg', 0.88).split(',')[1]
}

// The worker owns the solid, the agent only receives bounded tool results.
// At most two additional calls, including retries. Never save a failed draft.
export async function inspectDesign(
  data,
  signal,
  track,
  { ask = requestPart, build = compute, render = contactSheet } = {},
) {
  const call = async (request, onProgress) => {
    signal.throwIfAborted()
    const answer = await ask(request, signal, onProgress)
    signal.throwIfAborted()
    return parseReply(JSON.stringify(answer), request)
  }
  let result = await call({ ...data, inspect: true }, track)
  const checks = result.checks ?? []
  let reviews = 0
  for (let i = 0; i <= 2; i++) {
    if (!result.recipe) return { result }
    track({ phase: 'building' })
    let mesh, report
    try {
      mesh = await build(result.recipe, 'inspect', signal)
    } catch (error) {
      signal.throwIfAborted()
      report = { failures: [error.message.slice(0, 500)] }
    }
    signal.throwIfAborted()
    if (mesh) report = measure(mesh, checks, data.prompt)
    const failure = report.failures.join('. ')
    const finish = () => {
      if (failure)
        throw Object.assign(new Error('Inspection failed. ' + failure), { candidate: result.recipe })
      const inspection = [
        ...(reviews ? [reviews + (reviews === 1 ? ' visual review' : ' visual reviews')] : []),
        ...(i ? [i + (i === 1 ? ' revision' : ' revisions')] : []),
        ...(i === 2 ? ['Final revision checked locally only'] : []),
        ...report.readings,
      ].join(' · ')
      return { result: { ...result, inspection }, mesh }
    }
    if (i === 2) return finish()
    track({ phase: failure ? 'correcting' : 'reviewing' })
    const jpeg = mesh ? render(mesh) : undefined
    if (jpeg) reviews++
    const next = await call(
      { ...data, repair: undefined, review: { recipe: result.recipe, checks, report, jpeg } },
      () => {},
    )
    if (next.accept) {
      return finish()
    }
    result = next
  }
}
