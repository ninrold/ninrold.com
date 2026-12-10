const zeros = (size) => Array(size).fill(0)
const square = (size) => Array.from({ length: size }, () => zeros(size))
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0)
const multiply = (matrix, vector) => matrix.map((row) => dot(row, vector))
const transpose = (matrix) => matrix[0].map((_, i) => matrix.map((row) => row[i]))

export const supports = {
  libre: [], articulado: [0, 1], movilY: [1], movilX: [0], empotrado: [0, 1, 2],
}

export function validate(model) {
  const finite = (value) => typeof value === 'number' && Number.isFinite(value)
  const positive = (value) => finite(value) && value > 0
  if (!Array.isArray(model?.nodes) || !Array.isArray(model?.members) ||
      model.nodes.length > 100 || model.members.length > 200) {
    throw Error('El modelo admite hasta 100 nudos y 200 barras.')
  }
  if (model.nodes.some((n) => !n || ![n.x, n.y, n.fx, n.fy, n.m, n.dx, n.dy, n.rz].every(finite) ||
      !Object.hasOwn(supports, n.support))) throw Error('Revisá las coordenadas, apoyos y cargas nodales.')
  if (new Set(model.nodes.map((n) => [n.x, n.y].join(','))).size !== model.nodes.length) {
    throw Error('Hay nudos superpuestos.')
  }
  const pairs = new Set()
  for (const m of model.members) {
    if (!m || !Number.isInteger(m.a) || !Number.isInteger(m.b) || m.a === m.b ||
        !model.nodes[m.a] || !model.nodes[m.b] || !['frame', 'truss'].includes(m.type) ||
        ![m.e, m.area, m.inertia].every(positive) ||
        ![m.qx0, m.qy0, m.qx1, m.qy1].every(finite) ||
        typeof m.releaseA !== 'boolean' || typeof m.releaseB !== 'boolean') {
      throw Error('Revisá la conectividad, propiedades y cargas de las barras.')
    }
    if (m.type === 'truss' && [m.qx0, m.qy0, m.qx1, m.qy1].some(Boolean)) {
      throw Error('Aplicá cargas de cercha en los nudos.')
    }
    const pair = [m.a, m.b].sort((a, b) => a - b).join(',')
    if (pairs.has(pair)) throw Error('Ya existe una barra entre esos nudos.')
    pairs.add(pair)
  }
}

// Scale the free system by its diagonal before the Cholesky factorization.
function solveFree(matrix, force) {
  const scale = matrix.map((row, i) => Math.sqrt(row[i]))
  const lower = square(force.length)
  for (let i = 0; i < force.length; i++) {
    for (let j = 0; j <= i; j++) {
      let pivot = matrix[i][j] / scale[i] / scale[j]
      for (let k = 0; k < j; k++) pivot -= lower[i][k] * lower[j][k]
      if (i === j && !(pivot > 1e-12 && Number.isFinite(pivot))) {
        throw Error('El modelo es inestable o está mal condicionado. Revisá apoyos, uniones y rigideces.')
      }
      lower[i][j] = i === j ? Math.sqrt(pivot) : pivot / lower[j][j]
    }
  }
  const x = force.map((value, i) => value / scale[i])
  for (let i = 0; i < x.length; i++) {
    for (let j = 0; j < i; j++) x[i] -= lower[i][j] * x[j]
    x[i] /= lower[i][i]
  }
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = i + 1; j < x.length; j++) x[i] -= lower[j][i] * x[j]
    x[i] /= lower[i][i]
  }
  return x.map((value, i) => value / scale[i])
}

function element(model, m) {
  const a = model.nodes[m.a]
  const b = model.nodes[m.b]
  const L = Math.hypot(b.x - a.x, b.y - a.y)
  const c = (b.x - a.x) / L
  const s = (b.y - a.y) / L
  const EA = m.e * 1e6 * m.area
  const EI = m.type === 'frame' ? m.e * 1e6 * m.inertia : 0
  const axial = EA / L
  const v = 12 * EI / L ** 3
  const w = 6 * EI / L ** 2
  const r = 4 * EI / L
  const original = [
    [axial, 0, 0, -axial, 0, 0],
    [0, v, w, 0, -v, w],
    [0, w, r, 0, -w, r / 2],
    [-axial, 0, 0, axial, 0, 0],
    [0, -v, -w, 0, v, -w],
    [0, w, r / 2, 0, -w, r],
  ]
  const T = [[c, s, 0, 0, 0, 0], [-s, c, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0],
    [0, 0, 0, c, s, 0], [0, 0, 0, -s, c, 0], [0, 0, 0, 0, 0, 1]]
  const TT = transpose(T)
  const qa = c * m.qx0 + s * m.qy0
  const qb = c * m.qx1 + s * m.qy1
  const pa = -s * m.qx0 + c * m.qy0
  const pb = -s * m.qx1 + c * m.qy1
  // Integrals of the linear load against the axial and Hermite shape functions.
  const load = [L * (2 * qa + qb) / 6, L * (7 * pa + 3 * pb) / 20,
    L ** 2 * (3 * pa + 2 * pb) / 60, L * (qa + 2 * qb) / 6,
    L * (3 * pa + 7 * pb) / 20, -(L ** 2) * (2 * pa + 3 * pb) / 60]
  const released = m.type === 'frame' ? [m.releaseA ? 2 : -1, m.releaseB ? 5 : -1].filter((i) => i >= 0) : []
  const kept = [0, 1, 2, 3, 4, 5].filter((i) => !released.includes(i))
  const k = original.map((row) => row.slice())
  const f = load.slice()
  const recover = (rhs) => solveFree(released.map((i) => released.map((j) => original[i][j])), rhs)
  if (released.length) {
    const rotation = recover(released.map((i) => load[i]))
    for (const i of kept) f[i] -= dot(released.map((j) => original[i][j]), rotation)
    for (const j of kept) {
      const column = recover(released.map((i) => original[i][j]))
      for (const i of kept) k[i][j] -= dot(released.map((h) => original[i][h]), column)
    }
    // Bending stiffness between two released ends is zero after condensation.
    const zeroed = released.length === 2 ? [1, 2, 4, 5] : released
    for (const i of zeroed) {
      if (released.includes(i)) f[i] = 0
      for (let j = 0; j < 6; j++) k[i][j] = k[j][i] = 0
    }
  }
  const kt = k.map((row) => TT.map((column) => dot(row, column)))
  const columns = transpose(kt)
  return {
    a, b, L, c, s, k, f, T, globalK: TT.map((row) => columns.map((col) => dot(row, col))),
    globalF: multiply(TT, f),
    ids: [3 * m.a, 3 * m.a + 1, 3 * m.a + 2, 3 * m.b, 3 * m.b + 1, 3 * m.b + 2],
    finish(u) {
      const d = multiply(T, this.ids.map((id) => u[id]))
      const rotations = recover(released.map((i) => load[i] - dot(original[i],
        d.map((value, j) => released.includes(j) ? 0 : value))))
      released.forEach((i, j) => { d[i] = rotations[j] })
      const p = multiply(original, d).map((value, i) => value - load[i])
      function at(x) {
        const dq = (qb - qa) / L
        const dp = (pb - pa) / L
        const N = -p[0] - qa * x - dq * x ** 2 / 2
        const V = p[1] + pa * x + dp * x ** 2 / 2
        const M = -p[2] + p[1] * x + pa * x ** 2 / 2 + dp * x ** 3 / 6
        const ux = d[0] + (-p[0] * x - qa * x ** 2 / 2 - dq * x ** 3 / 6) / EA
        const uy = EI ? d[1] + d[2] * x + (-p[2] * x ** 2 / 2 + p[1] * x ** 3 / 6 +
          pa * x ** 4 / 24 + dp * x ** 5 / 120) / EI : d[1] + (d[4] - d[1]) * x / L
        return { x, N, V, M, ux, uy }
      }
      return { ...this, d, p, at }
    },
  }
}

export function analyze(model) {
  validate(model)
  if (!model.members.length) throw Error('Agregá al menos una barra para analizar.')
  const size = model.nodes.length * 3
  const K = square(size)
  const F = model.nodes.flatMap((n) => [n.fx, n.fy, n.m])
  const prescribed = model.nodes.flatMap((n) => [n.dx / 1000, n.dy / 1000, n.rz / 1000])
  const fixed = new Set(model.nodes.flatMap((n, i) => supports[n.support].map((d) => 3 * i + d)))
  const free = []
  const inactive = []
  const elements = model.members.map((m) => element(model, m))
  const connected = new Set(model.members.flatMap((m) => [m.a, m.b]))
  if (connected.size !== model.nodes.length) throw Error('Conectá o eliminá los nudos aislados.')
  for (const el of elements) {
    el.ids.forEach((i, a) => {
      F[i] += el.globalF[a]
      el.ids.forEach((j, b) => { K[i][j] += el.globalK[a][b] })
    })
  }
  for (let i = 0; i < size; i++) {
    if (fixed.has(i)) continue
    if (prescribed[i]) throw Error('Un asentamiento requiere un apoyo que restrinja esa dirección.')
    if (i % 3 === 2 && K[i][i] === 0) {
      if (F[i]) throw Error('Hay un momento aplicado a un nudo sin rigidez de giro.')
      inactive.push(i)
    } else free.push(i)
  }
  const reduced = free.map((i) => free.map((j) => K[i][j]))
  const rhs = free.map((i) => F[i] - dot(K[i], prescribed))
  const u = prescribed.slice()
  solveFree(reduced, rhs).forEach((value, i) => { u[free[i]] = value })
  const residual = multiply(K, u).map((value, i) => value - F[i])
  const reactions = residual.map((value, i) => fixed.has(i) ? value : 0)
  const balance = [0, 0, 0]
  const magnitudes = [0, 0, 0]
  model.nodes.forEach((n, i) => {
    const [fx, fy, moment] = F.slice(3 * i, 3 * i + 3).map((value, d) => value + reactions[3 * i + d])
    const terms = [fx, fy, moment + (n.x - model.nodes[0].x) * fy - (n.y - model.nodes[0].y) * fx]
    terms.forEach((value, d) => { balance[d] += value })
    const fxAbs = Math.abs(F[3 * i]) + Math.abs(reactions[3 * i])
    const fyAbs = Math.abs(F[3 * i + 1]) + Math.abs(reactions[3 * i + 1])
    magnitudes[0] += fxAbs
    magnitudes[1] += fyAbs
    magnitudes[2] += Math.abs(F[3 * i + 2]) + Math.abs(reactions[3 * i + 2]) +
      Math.abs(n.x - model.nodes[0].x) * fyAbs + Math.abs(n.y - model.nodes[0].y) * fxAbs
  })
  if (![...u, ...residual, ...F].every(Number.isFinite) ||
      balance.some((value, i) => Math.abs(value) > 1e-7 * Math.max(1, magnitudes[i])) ||
      free.some((i) => Math.abs(residual[i]) > 1e-7 * Math.max(1, Math.abs(F[i]), dot(K[i].map(Math.abs), u.map(Math.abs))))) {
    throw Error('El cálculo no cerró el equilibrio numérico. Revisá unidades y rigideces.')
  }
  return { u, reactions, balance, free, inactive, reduced, rhs, elements: elements.map((el) => el.finish(u)) }
}
