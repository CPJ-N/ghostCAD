// Draws the frames of a video on several cores and encodes them in order.
import {
  BufferTarget,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  VideoSample,
  VideoSampleSource,
} from 'mediabunny'
import { fps, frames } from './film.mjs'
import { loadKernel } from './kernel.mjs'

const width = 1920
const height = 1080

export async function makeVideo(scene, { signal, onProgress }) {
  const codec =
    typeof VideoEncoder !== 'undefined' &&
    (await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height }))
  if (!codec) throw new Error('This browser cannot make videos. Use the desktop app or Chrome.')
  const url = await loadKernel()
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new BufferTarget(),
  })
  const source = new VideoSampleSource({ codec, quality: QUALITY_HIGH })
  output.addVideoTrack(source, { frameRate: fps })
  await output.start()

  // Leave room for the encoder and the app, but a small computer needs every worker.
  const cores = navigator.hardwareConcurrency || 4
  const count = Math.max(1, Math.min(6, cores - (cores > 4 ? 2 : 1)))
  const workers = Array.from({ length: count }, () => new Worker(url))
  const drawn = new Map()
  let wake = () => {},
    failure
  const fail = (message) => {
    failure ??= new Error(message)
    wake()
  }
  const stop = () => fail('Stopped.')
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()
  try {
    let next = 0,
      encoded = 0
    const idle = []
    // Stay a little ahead of the encoder, not a whole video of raw frames.
    const assign = () => {
      while (idle.length && next < frames && next < encoded + count * 3)
        idle.pop().postMessage({ frame: next++ })
    }
    for (const worker of workers) {
      worker.onmessage = ({ data }) => {
        if (data.error) return fail(data.error)
        drawn.set(data.frame, data.bitmap)
        idle.push(worker)
        assign()
        wake()
      }
      worker.onerror = () => fail('Could not draw the video.')
      worker.postMessage({ scene, width, height })
      idle.push(worker)
    }
    assign()
    for (; encoded < frames; encoded++) {
      while (!failure && !drawn.has(encoded)) await new Promise((resolve) => (wake = resolve))
      if (failure) throw failure
      const bitmap = drawn.get(encoded)
      drawn.delete(encoded)
      const sample = new VideoSample(bitmap, { timestamp: encoded / fps, duration: 1 / fps })
      await source.add(sample)
      sample.close()
      bitmap.close()
      onProgress((encoded + 1) / frames)
      assign()
    }
    await output.finalize()
    return new Blob([output.target.buffer], { type: 'video/mp4' })
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {})
    throw e
  } finally {
    signal.removeEventListener('abort', stop)
    workers.forEach((worker) => worker.terminate())
    drawn.forEach((bitmap) => bitmap.close())
  }
}
