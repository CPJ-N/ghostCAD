import { stepSource } from './sources.mjs'
let kernelLoading
export function loadKernel() {
  if (location.protocol !== 'file:' && !window.ghostWorker) return './kernel.js'
  if (!kernelLoading)
    kernelLoading = new Promise((resolve, reject) => {
      const ready = () =>
        resolve(URL.createObjectURL(new Blob([window.ghostWorker], { type: 'text/javascript' })))
      if (window.ghostWorker) return ready()
      const node = document.createElement('script')
      node.src = './kernel.js'
      node.onload = ready
      node.onerror = () => {
        kernelLoading = null
        reject(new Error('CAD engine unavailable. Rebuild GhostCAD and reload.'))
      }
      document.head.append(node)
    })
  return kernelLoading
}

export async function compute(recipe, format, signal, projectId, file) {
  const source =
    file ?? (projectId && recipe?.some((op) => op.type === 'step') ? await stepSource(projectId) : undefined)
  const url = await loadKernel()
  return new Promise((resolve, reject) => {
    const worker = new Worker(url)
    const stop = () => done(null, 'Stopped.')
    const timer = setTimeout(() => done(null, 'CAD operation timed out. Try a simpler part.'), 45000)
    function done(value, error) {
      clearTimeout(timer)
      worker.terminate()
      signal?.removeEventListener('abort', stop)
      if (error) reject(new Error(error))
      else resolve(value)
    }
    if (signal?.aborted) return stop()
    signal?.addEventListener('abort', stop, { once: true })
    worker.onmessage = ({ data }) => done(data.report || data.blob || data.pieces || data.part, data.error)
    worker.onerror = () => done(null, 'CAD engine failed. Reload the app and try again.')
    worker.postMessage({ recipe, format, source })
  })
}

export function fromSample(key) {
  const part = window.ghostSamples[key]
  if (!part) return null
  if (typeof part.vertices === 'string') {
    for (const field of ['vertices', 'normals', 'triangles']) {
      const data = Uint8Array.from(atob(part[field]), (c) => c.charCodeAt(0))
      part[field] = field === 'triangles' ? new Uint32Array(data.buffer) : new Float32Array(data.buffer)
    }
  }
  return part
}
