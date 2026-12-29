// Parameter references live with their feature so reordering or deleting a
// step never shifts a reference to a different feature. Only numeric paths.
const dimension =
  /^(?:size\.[012]|at\.[012]|repeat\.(?:center|step)\.[012]|module|bore|length|height|radius|thickness|width|pitch|offset|wall|bend|corner|bevel|round|angle)$/
export const parameterName = /^[a-zA-Z][a-zA-Z0-9 _-]{0,39}$/
export const precise = (value) => Number(value.toPrecision(12))

export function parameters(recipe) {
  const groups = new Map()
  for (const [index, op] of recipe.entries()) {
    if (op.links === undefined) continue
    if (!op.links || typeof op.links !== 'object' || Array.isArray(op.links))
      throw new Error('Invalid dimension links.')
    for (const [path, link] of Object.entries(op.links)) {
      const fail = () => {
        throw new Error('Operation ' + (index + 1) + ': invalid link for ' + path.slice(0, 40))
      }
      if (!dimension.test(path) || !Array.isArray(link) || link.length < 2 || link.length > 3) fail()
      const [name, scale, offset = 0] = link
      if (
        typeof name !== 'string' ||
        !parameterName.test(name) ||
        name !== name.trim() ||
        !Number.isFinite(scale) ||
        Math.abs(scale) < 0.0001 ||
        Math.abs(scale) > 10000 ||
        !Number.isFinite(offset) ||
        Math.abs(offset) > 10000
      )
        fail()
      const keys = path.split('.')
      const n = keys.reduce((obj, key) => obj?.[key], op)
      if (!Number.isFinite(n)) fail()
      const value = precise((n - offset) / scale)
      const group = groups.get(name) ?? { name, value, targets: [] }
      if (Math.abs(n - (group.value * scale + offset)) > 1e-6)
        throw new Error('Operation ' + (index + 1) + ': inconsistent values for ' + name)
      group.targets.push({ index, keys, scale, offset })
      groups.set(name, group)
    }
  }
  return [...groups.values()]
}
