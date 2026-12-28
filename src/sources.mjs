// STEP geometry belongs to the project, never to the agent's recipe. Keep
// large files out of localStorage and embed them only in a portable export.
export async function stepSource(id, value) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('ghostcad.geometry', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('sources')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('sources', value === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('sources')
      const request =
        value === undefined ? store.get(id) : value === null ? store.delete(id) : store.put(value, id)
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function portableProject(project) {
  if (!project.stepInfo) return project
  const file = await stepSource(project.id)
  if (!file) throw new Error('The original STEP file is unavailable.')
  const stepData = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
  return { ...project, stepData }
}

export function decodeSTEP(data) {
  if (typeof data !== 'string' || data.length > 26666668) throw new Error('Invalid STEP source.')
  return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))])
}

// Rasterize a single page locally. Only the preview, never the document or
// its metadata, goes to the selected CLI.
export async function prepareReference(file, pageNumber = 1) {
  if (file.size > 20000000) throw new Error('Choose a file under 20 MB.')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { alpha: false })
  const fit = (width, height, limit = 1) => {
    const scale = Math.min(limit, 1800 / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return scale
  }
  let pages = 1
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
    const url = new URL('./pdf.min.mjs', location.href).href
    const pdf = await import(url)
    pdf.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', location.href).href
    const task = pdf.getDocument({
      data: await file.arrayBuffer(),
      useWasm: false,
      maxImageSize: 32000000,
      isEvalSupported: false,
    })
    try {
      const doc = await task.promise
      pages = doc.numPages
      const page = await doc.getPage(pageNumber)
      const { width, height } = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: fit(width, height, 4) })
      await page.render({ canvasContext: ctx, viewport }).promise
    } finally {
      await task.destroy()
    }
  } else {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      throw new Error('Choose a PNG, JPEG, WebP or PDF.')
    const image = await createImageBitmap(file)
    fit(image.width, image.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    image.close()
  }
  for (const quality of [0.93, 0.82, 0.65, 0.45]) {
    const jpeg = canvas.toDataURL('image/jpeg', quality).split(',')[1]
    if (jpeg && jpeg.length <= 2000000) return { file, jpeg, pages, pageNumber }
  }
  throw new Error('The drawing is too detailed. Crop it and try again.')
}
