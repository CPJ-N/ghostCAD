import init from 'replicad-opencascadejs'
import wasmBinary from 'replicad-opencascadejs/src/replicad_single.wasm'
import { setOC } from 'replicad'
import { buildPart, inspect, exportPart } from './engine.mjs'

self.onmessage = async ({ data: { recipe, format } }) => {
  try {
    setOC(await init({ wasmBinary, print: () => {} }))
    const solid = buildPart(recipe)
    if (format) self.postMessage({ blob: exportPart(solid, format) })
    else {
      const part = inspect(solid)
      self.postMessage({ part }, [part.vertices.buffer, part.normals.buffer, part.triangles.buffer])
    }
  } catch (e) {
    self.postMessage({
      error: /^(Operation|Invalid solid|Disconnected|The result)/.test(e?.message)
        ? e.message
        : 'Could not build a solid. Check the dimensions and overlapping features.',
    })
  }
}
