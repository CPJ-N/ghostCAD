import init from 'replicad-opencascadejs'
import wasmBinary from 'replicad-opencascadejs/src/replicad_single.wasm'
import { setOC } from 'replicad'
import { runCAD } from './assembly.mjs'
import { paint } from '../src/canvas.mjs'
import { filmFrame, frames, prepareFilm } from '../src/film.mjs'

const buffers = (part) => [
  part.vertices.buffer,
  part.normals.buffer,
  part.triangles.buffer,
  ...(part.meshes ? part.meshes.flatMap((m) => [m.vertices.buffer, m.normals.buffer, m.triangles.buffer]) : []),
]

// Draws video frames larger than needed and scales them down for smooth edges.
let film, large, small
function drawFrame({ scene, width, height, frame }) {
  if (scene) {
    const scale = 1.5
    large = new OffscreenCanvas(width * scale, height * scale)
    small = new OffscreenCanvas(width, height)
    film = prepareFilm(scene, width, height)
    return
  }
  const { part, camera, options } = filmFrame(film, frame / frames)
  paint(large, part, camera, { ...options, ratio: large.width / small.width })
  const ctx = small.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(large, 0, 0, small.width, small.height)
  const bitmap = small.transferToImageBitmap()
  self.postMessage({ frame, bitmap }, [bitmap])
}

self.onmessage = async ({ data }) => {
  const { recipe, format, scene, frame } = data
  try {
    if (scene || frame !== undefined) return drawFrame(data)
    setOC(await init({ wasmBinary, print: () => {} }))
    const result = await runCAD(recipe, format, data.source)
    self.postMessage(
      result,
      result.pieces ? result.pieces.flatMap(buffers) : result.part ? buffers(result.part) : [],
    )
  } catch (e) {
    self.postMessage({
      error:
        format?.view !== undefined
          ? 'Could not project this geometry. Try an individual component.'
          : /^(STEP|Operation|Invalid solid|Disconnected|The result)/.test(e?.message)
            ? e.message
            : scene || frame !== undefined
              ? 'Could not draw the video.'
              : 'Could not build a solid. Check the dimensions and overlapping features.',
    })
  }
}
