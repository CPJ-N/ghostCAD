import { makeProjectedEdges, measureVolume, ProjectionCamera } from 'replicad'
import { envelope, measureBores } from './engine.mjs'

export function partData({ name, shape }) {
  const box = envelope(shape)
  return { name, ...box, volume: measureVolume(shape), bores: measureBores(shape, box) }
}

// Third-angle views. The local Y basis is the viewing normal crossed with X.
// Use the kernel's hidden-line algorithm before sampling projected curves.
export function projections(shape) {
  const box = envelope(shape)
  let count = 0
  function trace(edge) {
    const curve = edge.curve
    const samples = curve.curveType === 'LINE' ? 1 : 96
    count += samples + 1
    if (count > 400000) throw new Error('Drawing too complex.')
    const points = Array.from({ length: samples + 1 }, (_, i) => {
      const p = curve.pointAt(i / samples)
      const xy = p.toTuple().slice(0, 2)
      p.delete()
      if (!xy.every(Number.isFinite)) throw new Error('Invalid projection.')
      return xy
    })
    curve.delete()
    return points
  }
  const views = [
    [
      [0, 0, 1],
      [1, 0, 0],
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
    ],
    [
      [1, 0, 0],
      [0, 1, 0],
    ],
  ].map(([normal, right]) => {
    const { visible, hidden } = makeProjectedEdges(shape, new ProjectionCamera([0, 0, 0], normal, right))
    if (!visible.length) throw new Error('Empty projection.')
    return { visible: visible.map(trace), hidden: hidden.map(trace) }
  })
  return { ...box, views }
}
