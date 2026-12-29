// Zero-dependency 3D & robotics exporters: 3MF, binary glTF 2.0 (GLB), OBJ, and URDF.
// Works identically in Web Workers, browsers, and Node.js without external packages.
import { lookupDensity, meshMassProperties } from './materials.mjs'

const encoder = new TextEncoder()
const xmlEscape = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const materialRGBA = {
  Blue: [0.204, 0.447, 0.792, 1],
  Silver: [0.72, 0.74, 0.77, 1],
  Graphite: [0.28, 0.29, 0.31, 1],
  Copper: [0.741, 0.396, 0.22, 1],
  Sage: [0.255, 0.533, 0.482, 1],
  Steel: [0.553, 0.6, 0.651, 1],
  Brass: [0.769, 0.643, 0.282, 1],
  Gold: [0.831, 0.686, 0.216, 1],
  Red: [0.753, 0.224, 0.169, 1],
  Clear: [0.847, 0.925, 0.98, 0.34],
  Smoke: [0.353, 0.388, 0.431, 0.48],
}
const metalNames = new Set(['Silver', 'Steel', 'Copper', 'Brass', 'Gold'])

function parseRGBA(material) {
  if (!material) return { rgba: [0.68, 0.71, 0.75, 1], metallic: 0.3, roughness: 0.45 }
  if (typeof material === 'string') {
    const rgba = materialRGBA[material] ?? [0.68, 0.71, 0.75, 1]
    return {
      rgba,
      metallic: metalNames.has(material) ? 0.85 : material === 'Clear' ? 0.05 : 0.15,
      roughness: material === 'Clear' ? 0.12 : metalNames.has(material) ? 0.28 : 0.48,
    }
  }
  const hex = material.color || '#aeb4bc'
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const a = material.opacity ?? 1
  return { rgba: [r, g, b, a], metallic: 0.2, roughness: a < 0.99 ? 0.15 : 0.45 }
}

const rgbaToHex8 = ([r, g, b, a]) =>
  '#' +
  [r, g, b, a]
    .map((c) => Math.max(0, Math.min(255, Math.round(c * 255))).toString(16).padStart(2, '0').toUpperCase())
    .join('')

// Standard CRC-32 for uncompressed Store ZIP archives (3MF).
const crcTable = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  crcTable[i] = c >>> 0
}
function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function buildZip(entries) {
  const parts = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBytes = encoder.encode(name)
    const body = typeof data === 'string' ? encoder.encode(data) : data
    const crc = crc32(body)
    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(8, 0, true) // Store (method 0)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, body.length, true)
    lv.setUint32(22, body.length, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    parts.push(local, body)

    const cd = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(cd.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, body.length, true)
    cv.setUint32(24, body.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    cd.set(nameBytes, 46)
    central.push(cd)
    offset += local.length + body.length
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  return new Blob([...parts, ...central, eocd], { type: 'model/3mf' })
}

// 1. Wavefront OBJ (mm, Z-up, named component groups)
export function exportOBJ(meshes) {
  const out = ['# Exported by GhostCAD (units: mm)']
  let vBase = 1
  for (const [idx, m] of meshes.entries()) {
    const label = (m.name || 'Part_' + (idx + 1)).replace(/[^a-zA-Z0-9._-]/g, '_')
    out.push('o ' + label)
    const { vertices: v, normals: n, triangles: t } = m
    for (let i = 0; i < v.length; i += 3)
      out.push('v ' + v[i].toFixed(4) + ' ' + v[i + 1].toFixed(4) + ' ' + v[i + 2].toFixed(4))
    for (let i = 0; i < n.length; i += 3)
      out.push('vn ' + n[i].toFixed(5) + ' ' + n[i + 1].toFixed(5) + ' ' + n[i + 2].toFixed(5))
    for (let i = 0; i < t.length; i += 3) {
      const a = t[i] + vBase,
        b = t[i + 1] + vBase,
        c = t[i + 2] + vBase
      out.push('f ' + a + '//' + a + ' ' + b + '//' + b + ' ' + c + '//' + c)
    }
    vBase += v.length / 3
  }
  return new Blob([out.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' })
}

// 2. 3MF (multi-part, millimeter units, per-component colors for 3D slicers)
export function export3MF(meshes) {
  const colorEntries = []
  const colorMap = new Map()
  const colorIndex = (mat) => {
    const hex = rgbaToHex8(parseRGBA(mat).rgba)
    if (!colorMap.has(hex)) {
      colorMap.set(hex, colorEntries.length)
      colorEntries.push(hex)
    }
    return colorMap.get(hex)
  }

  const objectsXml = []
  const itemsXml = []
  for (const [idx, m] of meshes.entries()) {
    const id = idx + 2
    const cid = colorIndex(m.material)
    const { vertices: v, triangles: t } = m
    const verts = []
    for (let i = 0; i < v.length; i += 3)
      verts.push(`<vertex x="${v[i].toFixed(4)}" y="${v[i + 1].toFixed(4)}" z="${v[i + 2].toFixed(4)}"/>`)
    const tris = []
    for (let i = 0; i < t.length; i += 3)
      tris.push(`<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}" pid="1" p1="${cid}"/>`)
    objectsXml.push(
      `<object id="${id}" name="${xmlEscape(m.name || 'Part ' + (idx + 1))}" type="model" pid="1" pindex="${cid}">` +
        `<mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh>` +
        `</object>`,
    )
    itemsXml.push(`<item objectid="${id}"/>`)
  }

  const colorsXml = colorEntries.map((c) => `<m:color color="${c}"/>`).join('')
  const modelXml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" ' +
    'xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">\n' +
    '  <metadata name="Application">GhostCAD</metadata>\n' +
    '  <resources>\n' +
    `    <m:colorgroup id="1">${colorsXml}</m:colorgroup>\n` +
    objectsXml.map((o) => '    ' + o).join('\n') +
    '\n  </resources>\n' +
    `  <build>${itemsXml.join('')}</build>\n` +
    '</model>\n'

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
    '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
    '</Types>\n'

  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
    '  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n' +
    '</Relationships>\n'

  return buildZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: '3D/3dmodel.model', data: modelXml },
  ])
}

// 3. Binary glTF 2.0 (GLB): Y-up meters, per-component PBR materials + alpha translucency.
export function exportGLB(meshes) {
  const binChunks = []
  const bufferViews = []
  const accessors = []
  const gltfMeshes = []
  const nodes = []
  const materials = []
  let byteOffset = 0

  const appendBuffer = (typed, target) => {
    const raw = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)
    const pad = (4 - (raw.byteLength % 4)) % 4
    const viewIndex = bufferViews.length
    bufferViews.push({ buffer: 0, byteOffset, byteLength: raw.byteLength, target })
    binChunks.push(raw)
    if (pad) binChunks.push(new Uint8Array(pad))
    byteOffset += raw.byteLength + pad
    return viewIndex
  }

  for (const [idx, m] of meshes.entries()) {
    const vCount = m.vertices.length / 3
    // Convert GhostCAD Z-up mm -> glTF Y-up meters: (x, y, z) -> (x/1000, z/1000, -y/1000)
    const pos = new Float32Array(m.vertices.length)
    const norm = new Float32Array(m.normals.length)
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity
    for (let i = 0; i < m.vertices.length; i += 3) {
      const gx = m.vertices[i] * 0.001
      const gy = m.vertices[i + 2] * 0.001
      const gz = -m.vertices[i + 1] * 0.001
      pos[i] = gx
      pos[i + 1] = gy
      pos[i + 2] = gz
      if (gx < minX) minX = gx
      if (gy < minY) minY = gy
      if (gz < minZ) minZ = gz
      if (gx > maxX) maxX = gx
      if (gy > maxY) maxY = gy
      if (gz > maxZ) maxZ = gz

      const nx = m.normals[i],
        ny = m.normals[i + 2],
        nz = -m.normals[i + 1]
      const l = Math.hypot(nx, ny, nz) || 1
      norm[i] = nx / l
      norm[i + 1] = ny / l
      norm[i + 2] = nz / l
    }
    const indices = m.triangles instanceof Uint32Array ? m.triangles : new Uint32Array(m.triangles)

    const posView = appendBuffer(pos, 34962)
    const normView = appendBuffer(norm, 34962)
    const idxView = appendBuffer(indices, 34963)

    const posAcc = accessors.length
    accessors.push({
      bufferView: posView,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    })
    const normAcc = accessors.length
    accessors.push({ bufferView: normView, componentType: 5126, count: vCount, type: 'VEC3' })
    const idxAcc = accessors.length
    accessors.push({ bufferView: idxView, componentType: 5125, count: indices.length, type: 'SCALAR' })

    const matSpec = parseRGBA(m.material)
    const matIdx = materials.length
    materials.push({
      name: typeof m.material === 'string' ? m.material : 'Material_' + (idx + 1),
      pbrMetallicRoughness: {
        baseColorFactor: matSpec.rgba,
        metallicFactor: matSpec.metallic,
        roughnessFactor: matSpec.roughness,
      },
      ...(matSpec.rgba[3] < 0.99 ? { alphaMode: 'BLEND', doubleSided: true } : {}),
    })

    gltfMeshes.push({
      name: m.name || 'Part ' + (idx + 1),
      primitives: [{ attributes: { POSITION: posAcc, NORMAL: normAcc }, indices: idxAcc, material: matIdx }],
    })
    nodes.push({ name: m.name || 'Part ' + (idx + 1), mesh: idx })
  }

  const gltf = {
    asset: { version: '2.0', generator: 'GhostCAD' },
    scene: 0,
    scenes: [{ name: 'GhostCAD Scene', nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: gltfMeshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  }

  const jsonRaw = encoder.encode(JSON.stringify(gltf))
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4
  const jsonLen = jsonRaw.byteLength + jsonPad
  const totalLen = 12 + 8 + jsonLen + 8 + byteOffset

  const header = new Uint8Array(12)
  const hv = new DataView(header.buffer)
  hv.setUint32(0, 0x46546c67, true) // 'glTF'
  hv.setUint32(4, 2, true)
  hv.setUint32(8, totalLen, true)

  const jsonHdr = new Uint8Array(8)
  const jv = new DataView(jsonHdr.buffer)
  jv.setUint32(0, jsonLen, true)
  jv.setUint32(4, 0x4e4f534a, true) // 'JSON'

  const jsonPadBytes = new Uint8Array(jsonPad).fill(0x20)

  const binHdr = new Uint8Array(8)
  const bv = new DataView(binHdr.buffer)
  bv.setUint32(0, byteOffset, true)
  bv.setUint32(4, 0x004e4942, true) // 'BIN\0'

  return new Blob([header, jsonHdr, jsonRaw, jsonPadBytes, binHdr, ...binChunks], {
    type: 'model/gltf-binary',
  })
}

// 4. URDF XML for robotics (ROS / Gazebo / Isaac Sim) with real mass, CoM, and inertia tensors.
export function exportURDF(meshes, robotName = 'ghostcad_assembly') {
  const safeRobot = robotName.replace(/[^a-zA-Z0-9_]/g, '_') || 'ghostcad_assembly'
  const links = ['  <link name="base_link"/>']
  const joints = []

  for (const [idx, m] of meshes.entries()) {
    const slug = ((m.name || 'part_' + (idx + 1)).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'part') + '_' + (idx + 1)
    const density = lookupDensity(m.material)
    const props = meshMassProperties(m, density)
    const [cx, cy, cz] = props.centerOfMass.map((v) => (v * 0.001).toFixed(6))
    const { ixx, iyy, izz, ixy, ixz, iyz } = props.inertiaKgM2
    const rgba = parseRGBA(m.material).rgba.map((v) => v.toFixed(3)).join(' ')
    links.push(
      `  <link name="${xmlEscape(slug)}">\n` +
        `    <inertial>\n` +
        `      <origin xyz="${cx} ${cy} ${cz}" rpy="0 0 0"/>\n` +
        `      <mass value="${Math.max(1e-6, props.massKg).toFixed(6)}"/>\n` +
        `      <inertia ixx="${ixx}" ixy="${ixy}" ixz="${ixz}" iyy="${iyy}" iyz="${iyz}" izz="${izz}"/>\n` +
        `    </inertial>\n` +
        `    <visual>\n` +
        `      <origin xyz="0 0 0" rpy="0 0 0"/>\n` +
        `      <geometry><mesh filename="meshes/${xmlEscape(slug)}.stl" scale="0.001 0.001 0.001"/></geometry>\n` +
        `      <material name="${xmlEscape(slug)}_mat"><color rgba="${rgba}"/></material>\n` +
        `    </visual>\n` +
        `    <collision>\n` +
        `      <origin xyz="0 0 0" rpy="0 0 0"/>\n` +
        `      <geometry><mesh filename="meshes/${xmlEscape(slug)}.stl" scale="0.001 0.001 0.001"/></geometry>\n` +
        `    </collision>\n` +
        `  </link>`,
    )
    joints.push(
      `  <joint name="base_to_${xmlEscape(slug)}" type="fixed">\n` +
        `    <parent link="base_link"/>\n` +
        `    <child link="${xmlEscape(slug)}"/>\n` +
        `    <origin xyz="0 0 0" rpy="0 0 0"/>\n` +
        `  </joint>`,
    )
  }

  const xml =
    '<?xml version="1.0"?>\n' +
    `<!-- Generated by GhostCAD · SI units (meters, kg, kg*m^2) -->\n` +
    `<robot name="${xmlEscape(safeRobot)}">\n` +
    links.join('\n') +
    '\n' +
    joints.join('\n') +
    '\n</robot>\n'
  return new Blob([xml], { type: 'application/xml;charset=utf-8' })
}
