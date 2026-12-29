// Engineering material catalog (densities in g/cm³, elastic properties in MPa)
// plus exact closed-mesh mass, center-of-mass, and inertia tensor calculation.
export const engineeringMaterials = {
  al6061: { name: 'Aluminum 6061-T6', density: 2.7, young: 68900, poisson: 0.33 },
  steel304: { name: 'Stainless Steel 304', density: 8.0, young: 193000, poisson: 0.29 },
  steel1018: { name: 'Mild Steel 1018', density: 7.87, young: 205000, poisson: 0.29 },
  brass: { name: 'Brass C360', density: 8.5, young: 97000, poisson: 0.31 },
  copper: { name: 'Copper C110', density: 8.96, young: 117000, poisson: 0.34 },
  ti64: { name: 'Titanium Ti-6Al-4V', density: 4.43, young: 113800, poisson: 0.34 },
  pla: { name: 'PLA', density: 1.24, young: 3500, poisson: 0.36 },
  petg: { name: 'PETG', density: 1.27, young: 2100, poisson: 0.38 },
  abs: { name: 'ABS', density: 1.04, young: 2300, poisson: 0.35 },
  pc: { name: 'Polycarbonate (PC)', density: 1.2, young: 2400, poisson: 0.37 },
  nylon: { name: 'Nylon PA12', density: 1.01, young: 1700, poisson: 0.39 },
  pom: { name: 'Delrin (POM)', density: 1.41, young: 3100, poisson: 0.35 },
}

export function lookupDensity(material) {
  if (!material) return engineeringMaterials.al6061.density
  if (typeof material === 'number' && Number.isFinite(material) && material > 0) return material
  const key = String(material).trim().toLowerCase()
  if (engineeringMaterials[key]) return engineeringMaterials[key].density
  for (const m of Object.values(engineeringMaterials)) {
    if (m.name.toLowerCase().includes(key)) return m.density
  }
  // Map visual material names to sensible physical defaults.
  const visualMap = {
    steel: 7.87,
    silver: 2.7,
    graphite: 1.85,
    brass: 8.5,
    gold: 19.3,
    copper: 8.96,
    clear: 1.2,
    smoke: 1.2,
  }
  return visualMap[key] ?? engineeringMaterials.al6061.density
}

// Compute exact volume (mm³), center of mass (mm), mass (g / kg), and inertia tensor
// about the center of mass (kg·m²) from a closed triangle mesh in mm coordinates.
// Uses the exact signed-tetrahedron canonical formulas (Tonon / Blow & Binstock).
export function meshMassProperties({ vertices: v, triangles: t }, densityGcm3 = 2.7) {
  let vol6 = 0
  let cx = 0,
    cy = 0,
    cz = 0
  let xx = 0,
    yy = 0,
    zz = 0,
    xy = 0,
    xz = 0,
    yz = 0

  for (let i = 0; i < t.length; i += 3) {
    const ia = t[i] * 3,
      ib = t[i + 1] * 3,
      ic = t[i + 2] * 3
    const ax = v[ia],
      ay = v[ia + 1],
      az = v[ia + 2]
    const bx = v[ib],
      by = v[ib + 1],
      bz = v[ib + 2]
    const cx0 = v[ic],
      cy0 = v[ic + 1],
      cz0 = v[ic + 2]

    const det =
      ax * (by * cz0 - bz * cy0) -
      ay * (bx * cz0 - bz * cx0) +
      az * (bx * cy0 - by * cx0)
    vol6 += det
    cx += det * (ax + bx + cx0)
    cy += det * (ay + by + cy0)
    cz += det * (az + bz + cz0)

    xx += det * (ax * ax + bx * bx + cx0 * cx0 + ax * bx + ax * cx0 + bx * cx0)
    yy += det * (ay * ay + by * by + cy0 * cy0 + ay * by + ay * cy0 + by * cy0)
    zz += det * (az * az + bz * bz + cz0 * cz0 + az * bz + az * cz0 + bz * cz0)
    xy +=
      det *
      (2 * ax * ay +
        2 * bx * by +
        2 * cx0 * cy0 +
        ax * by +
        bx * ay +
        ax * cy0 +
        cx0 * ay +
        bx * cy0 +
        cx0 * by)
    xz +=
      det *
      (2 * ax * az +
        2 * bx * bz +
        2 * cx0 * cz0 +
        ax * bz +
        bx * az +
        ax * cz0 +
        cx0 * az +
        bx * cz0 +
        cx0 * bz)
    yz +=
      det *
      (2 * ay * az +
        2 * by * bz +
        2 * cy0 * cz0 +
        ay * bz +
        by * az +
        ay * cz0 +
        cy0 * az +
        by * cz0 +
        cy0 * bz)
  }

  const sign = vol6 < 0 ? -1 : 1
  const volumeMm3 = Math.abs(vol6) / 6
  if (volumeMm3 <= 1e-12) {
    return {
      volumeMm3: 0,
      densityGcm3,
      massG: 0,
      massKg: 0,
      centerOfMass: [0, 0, 0],
      inertiaKgM2: { ixx: 0, iyy: 0, izz: 0, ixy: 0, ixz: 0, iyz: 0 },
    }
  }
  const comX = cx / (4 * vol6)
  const comY = cy / (4 * vol6)
  const comZ = cz / (4 * vol6)

  // Second moments in mm^5 about origin (unit density) -> shift to CoM via parallel axis theorem.
  const cXX = (sign * xx) / 60 - volumeMm3 * comX * comX
  const cYY = (sign * yy) / 60 - volumeMm3 * comY * comY
  const cZZ = (sign * zz) / 60 - volumeMm3 * comZ * comZ
  const cXY = (sign * xy) / 120 - volumeMm3 * comX * comY
  const cXZ = (sign * xz) / 120 - volumeMm3 * comX * comZ
  const cYZ = (sign * yz) / 120 - volumeMm3 * comY * comZ

  // Density: 1 g/cm³ = 1e-3 g/mm³ = 1e-6 kg/mm³; mm² to m² = 1e-6 -> total factor = densityGcm3 * 1e-12 kg·m² / mm^5
  const factor = densityGcm3 * 1e-12
  const massG = volumeMm3 * densityGcm3 * 1e-3
  const round = (n, p = 6) => Number(n.toPrecision(p)) || 0

  return {
    volumeMm3: Number(volumeMm3.toFixed(3)),
    densityGcm3,
    massG: Number(massG.toFixed(3)),
    massKg: Number((massG / 1000).toFixed(6)),
    centerOfMass: [Number(comX.toFixed(4)), Number(comY.toFixed(4)), Number(comZ.toFixed(4))],
    inertiaKgM2: {
      ixx: round((cYY + cZZ) * factor),
      iyy: round((cXX + cZZ) * factor),
      izz: round((cXX + cYY) * factor),
      ixy: round(-cXY * factor),
      ixz: round(-cXZ * factor),
      iyz: round(-cYZ * factor),
    },
  }
}
