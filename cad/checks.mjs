import { MAX_COMPONENTS } from './recipe.mjs'

// Targets are fixed before the first build. A revision cannot relax its own tests.
const validLength = (n) => Number.isFinite(n) && n > 0 && n <= 20000
const axes = 'XYZ'
export function validateChecks(checks) {
  if (!Array.isArray(checks) || checks.length > 16) throw new Error('Expected up to 16 dimension checks.')
  return checks.map(
    ({ axis, size, diameter, count, spacing, through, centers, between, minGap, component, volume, area, tolerance }) => {
      if (between !== undefined) {
        if (
          !Array.isArray(between) ||
          between.length !== 2 ||
          between[0] === between[1] ||
          !between.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_COMPONENTS) ||
          !validLength(minGap)
        )
          throw new Error('Expected two part numbers and a positive gap.')
        return { between, minGap }
      }
      if (
        component !== undefined &&
        (!Number.isInteger(component) || component < 1 || component > MAX_COMPONENTS)
      )
        throw new Error('Invalid component number.')
      const scope = component ? { component } : {}
      if (volume !== undefined || area !== undefined) {
        const target = volume ?? area
        if (!Number.isFinite(target) || target <= 0 || target > 1e12)
          throw new Error('Expected a positive volume or area target.')
        if (tolerance !== undefined && (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1))
          throw new Error('Expected a relative tolerance in (0, 1].')
        return { ...(volume !== undefined ? { volume } : { area }), ...(tolerance ? { tolerance } : {}), ...scope }
      }
      if (typeof axis !== 'string' || !/^[XYZ]$/.test(axis)) throw new Error('Invalid measurement axis.')
      if (validLength(size)) return { axis, size, ...scope }
      if (
        !validLength(diameter) ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > 100 ||
        (spacing !== undefined && (!validLength(spacing) || count !== 2)) ||
        (through !== undefined && typeof through !== 'boolean')
      )
        throw new Error('Expected a bore diameter and count. Spacing requires two bores.')
      if (
        centers !== undefined &&
        (!Array.isArray(centers) ||
          centers.length !== count ||
          !centers.every(
            (pair) =>
              Array.isArray(pair) &&
              pair.length === 2 &&
              pair.every((n) => Number.isFinite(n) && Math.abs(n) <= 20000),
          ))
      )
        throw new Error('Expected one coordinate pair per bore.')
      return {
        axis,
        diameter,
        count,
        ...scope,
        ...(centers ? { centers } : {}),
        ...(spacing ? { spacing } : {}),
        ...(through ? { through } : {}),
      }
    },
  )
}

const round = (n) => Number(n.toFixed(4))
const same = (x, y) => Math.abs(x - y) <= 0.001
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Only recognize explicit, unambiguous two-hole spacing in mm. Other targets
// (including implicitly calculated offsets) come from the agent's initial brief.
export function pairSpacing(prompt) {
  const match = prompt.match(
    /\b(?:two|2)\s+(?:[Ø⌀]?\s*\d+(?:\.\d+)?\s*mm\s+)?(?:through[- ]|mounting )?(?:holes|bores)\s*,?\s*(?:spaced\s+)?(\d+(?:\.\d+)?)\s*mm\s*(?:apart|on cent(?:er|re)s|cent(?:er|re)[- ]to[- ]cent(?:er|re))\b/i,
  )
  if (match && validLength(+match[1])) return +match[1]
}

export function measure(part, checks, prompt) {
  const { dimensions, bores } = part
  const failures = [],
    readings = []
  const record = (label, value, target, unit = ' mm') => {
    const text = label + ' ' + round(value) + unit
    readings.push(text)
    if (!same(value, target)) failures.push(text + ', expected ' + target + unit)
  }
  const explicit = checks.filter((c) => c.count === 2).length <= 1 ? pairSpacing(prompt) : undefined
  let measuredPair = false
  for (const {
    axis,
    size,
    diameter,
    count,
    spacing,
    through,
    centers,
    between,
    minGap,
    component,
    volume,
    area,
    tolerance,
  } of checks) {
    if (between) {
      const pair = part.pairs?.find((p) => between.includes(p.i + 1) && between.includes(p.j + 1))
      const label = 'Gap ' + between.join('–')
      if (!pair || pair.unknown) failures.push(label + ' could not be measured')
      else {
        readings.push(label + ' ' + round(pair.gap) + ' mm')
        if (pair.gap + 0.001 < minGap)
          failures.push(label + ' ' + round(pair.gap) + ' mm, minimum ' + minGap + ' mm')
      }
      continue
    }
    if (component && !part.envelopes?.[component - 1]) {
      failures.push('Missing component ' + component)
      continue
    }
    const prefix = component ? 'Part ' + component + ' ' : ''

    if (volume !== undefined || area !== undefined) {
      const isVol = volume !== undefined
      const actual = isVol ? part.volume : part.area
      const target = isVol ? volume : area
      const unit = isVol ? ' mm³' : ' mm²'
      const tol = tolerance ?? 0.005
      const text = prefix + (isVol ? 'Volume ' : 'Area ') + round(actual) + unit
      readings.push(text)
      if (!Number.isFinite(actual) || Math.abs(actual - target) > Math.max(0.01, target * tol))
        failures.push(text + ', expected ' + target + unit)
      continue
    }

    if (size) {
      record(
        prefix + axis,
        (component ? part.envelopes[component - 1].dimensions : dimensions)[axes.indexOf(axis)],
        size,
      )
      continue
    }
    const matches = bores.filter(
      (b) =>
        (!component || component === b.component) &&
        b.axis === axis &&
        same(b.diameter, diameter) &&
        (!through || b.through),
    )
    const label = prefix + axis + ' Ø' + diameter + ' mm' + (through ? ' through' : '') + ' bores'
    record(label, matches.length, count, '')
    if (centers && matches.length === count) {
      const unused = matches.slice()
      for (const target of centers) {
        const at = unused.findIndex((b) => same(distance(target, b.center), 0))
        if (at < 0) failures.push('Missing ' + axis + ' bore at (' + target.join(', ') + ') mm')
        else unused.splice(at, 1)
      }
      if (!unused.length) readings.push(count + (count === 1 ? ' center matched' : ' centers matched'))
    }
    if (count === 2 && matches.length === 2) {
      measuredPair = true
      const actual = distance(matches[0].center, matches[1].center)
      record('Hole spacing', actual, explicit ?? spacing ?? actual)
    }
  }
  if (explicit && !measuredPair) {
    if (bores.length === 2 && bores[0].axis === bores[1].axis)
      record('Hole spacing', distance(bores[0].center, bores[1].center), explicit)
    else
      failures.push('Cannot verify the requested ' + explicit + ' mm spacing. Identify two parallel bores.')
  }
  if (!checks.length) readings.unshift('XYZ ' + dimensions.map(round).join(' × ') + ' mm')
  if (part.pairs) {
    for (const pair of part.pairs) {
      const label = 'Parts ' + (pair.i + 1) + ' and ' + (pair.j + 1)
      if (pair.overlap) failures.push(label + ' overlap by ' + round(pair.overlap) + ' mm³')
      if (pair.unknown) readings.push(label + ' clearance unavailable')
    }
    readings.push(part.components.length + ' components')
  }
  return {
    dimensions: dimensions.map(round),
    bores,
    readings,
    failures,
    components: part.components,
    envelopes: part.envelopes,
    pairs: part.pairs,
  }
}
