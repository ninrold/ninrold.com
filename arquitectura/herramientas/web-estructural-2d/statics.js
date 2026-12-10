import { supports } from './solver.js'

function equilibrium(columns, rhs) {
  if (columns.length !== rhs.length) return null
  const rows = rhs.map((value, i) => [...columns.map((column) => column[i]), value])
  const size = rows.length
  for (let i = 0; i < size; i++) {
    let best = i
    for (let j = i + 1; j < size; j++) {
      if (Math.abs(rows[j][i]) > Math.abs(rows[best][i])) best = j
    }
    if (Math.abs(rows[best][i]) < 1e-10) return null
    ;[rows[i], rows[best]] = [rows[best], rows[i]]
    for (let j = i + 1; j < size; j++) {
      const ratio = rows[j][i] / rows[i][i]
      for (let k = i; k <= size; k++) rows[j][k] -= ratio * rows[i][k]
    }
  }
  const values = Array(size).fill(0)
  for (let i = size - 1; i >= 0; i--) {
    let force = rows[i][size]
    for (let j = i + 1; j < size; j++) force -= rows[i][j] * values[j]
    values[i] = force / rows[i][i]
  }
  return values
}

export function joints(model, analysis) {
  if (!model.members.every((m) => m.type === 'truss') || model.nodes.some((n) => n.m)) return null
  const size = 2 * model.nodes.length
  const columns = []
  const labels = []
  const expected = []
  for (const [i, m] of model.members.entries()) {
    const column = Array(size).fill(0)
    const { c, s } = analysis.elements[i]
    column[2 * m.a] = c
    column[2 * m.a + 1] = s
    column[2 * m.b] = -c
    column[2 * m.b + 1] = -s
    columns.push(column)
    labels.push('B' + (i + 1))
    expected.push(analysis.elements[i].at(0).N)
  }
  for (const [i, n] of model.nodes.entries()) {
    for (const d of supports[n.support].filter((id) => id < 2)) {
      const column = Array(size).fill(0)
      column[2 * i + d] = 1
      columns.push(column)
      labels.push('R' + ['x', 'y'][d] + ' N' + (i + 1))
      expected.push(analysis.reactions[3 * i + d])
    }
  }
  const rhs = model.nodes.flatMap((n) => [-n.fx, -n.fy])
  const values = equilibrium(columns, rhs)
  if (!values || values.some((value, i) => Math.abs(value - expected[i]) > 1e-6 * Math.max(1, Math.abs(value)))) return null
  return { columns, labels, rhs, values }
}

export function cuts(model, analysis) {
  if (model.members.length !== 1) return null
  const [m] = model.members
  if (m.type !== 'frame' || m.releaseA || m.releaseB) return null
  const [el] = analysis.elements
  const { a, b, L, c, s } = el
  const columns = []
  const labels = []
  const locations = []
  for (const [i, n] of model.nodes.entries()) {
    for (const d of supports[n.support]) {
      columns.push([[1, 0, -(n.y - a.y)], [0, 1, n.x - a.x], [0, 0, 1]][d])
      labels.push('R' + ['x', 'y', 'Mz'][d] + ' N' + (i + 1))
      locations.push(3 * i + d)
    }
  }
  const qx = L * (m.qx0 + m.qx1) / 2
  const qy = L * (m.qy0 + m.qy1) / 2
  const moment = L ** 2 * (c * (m.qy0 + 2 * m.qy1) - s * (m.qx0 + 2 * m.qx1)) / 6
  const rhs = [-(a.fx + b.fx + qx), -(a.fy + b.fy + qy),
    -(a.m + b.m + L * (c * b.fy - s * b.fx) + moment)]
  const values = equilibrium(columns, rhs)
  if (!values || values.some((value, i) => Math.abs(value - analysis.reactions[locations[i]]) > 1e-6 * Math.max(1, Math.abs(value)))) return null
  const initial = [a.fx, a.fy, a.m].map((value, d) => {
    const i = locations.indexOf(3 * m.a + d)
    return value + (i < 0 ? 0 : values[i])
  })
  const Q0 = c * m.qx0 + s * m.qy0
  const P0 = -s * m.qx0 + c * m.qy0
  const dQ = (c * m.qx1 + s * m.qy1 - Q0) / L
  const dP = (-s * m.qx1 + c * m.qy1 - P0) / L
  const X = c * initial[0] + s * initial[1]
  const Y = -s * initial[0] + c * initial[1]
  return { columns, labels, rhs, values, X, Y, M: initial[2], Q0, P0, dQ, dP, L }
}
