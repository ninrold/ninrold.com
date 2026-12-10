import { analyze, supports, validate } from './solver.js'
import { cuts, joints } from './statics.js'

const $ = (id) => document.getElementById(id)
const node = (x, y, fields = {}) => ({ x, y, support: 'libre', fx: 0, fy: 0, m: 0, dx: 0, dy: 0, rz: 0, ...fields })
const member = (a, b, fields = {}) => ({ a, b, type: 'frame', e: 200, area: .02, inertia: .0001,
  qx0: 0, qy0: 0, qx1: 0, qy1: 0, releaseA: false, releaseB: false, ...fields })
const uniform = { qy0: -10, qy1: -10 }
const bases = { support: 'empotrado' }
const examples = {
  beam: { nodes: [node(0, 0, { support: 'articulado' }), node(6, 0, { support: 'movilY' })],
    members: [member(0, 1, uniform)] },
  continuous: { nodes: [node(0, 0, { support: 'articulado' }), node(4, 0, { support: 'movilY' }),
    node(9, 0, { support: 'movilY' })], members: [member(0, 1, uniform), member(1, 2, uniform)] },
  portal: { nodes: [node(0, 0, bases), node(0, 3.5, { fx: 15 }), node(5, 3.5), node(5, 0, bases)],
    members: [member(0, 1), member(1, 2, uniform), member(3, 2)] },
  truss: { nodes: [node(0, 0, { support: 'articulado' }), node(4, 0, { support: 'movilY' }),
    node(2, 2, { fy: -20 })], members: [[0, 1], [0, 2], [1, 2]].map(([a, b]) => member(a, b, { type: 'truss' })) },
  blank: { nodes: [], members: [] },
}

const storageKey = 'ninrold-estructural-2d-v1'
let model = structuredClone(examples.beam)
try {
  const stored = localStorage.getItem(storageKey)
  if (stored) {
    const saved = JSON.parse(stored)
    validate(saved)
    model = saved
  }
} catch { /* The editor is also usable without browser storage. */ }
const past = []
const future = []
let result
let methods
let selection = { kind: 'node', index: model.nodes.length ? 0 : -1 }
let edgeStart = -1
let mode = 'select'
let camera
let W = 1
let H = 1
const canvas = $('drawing')
const ctx = canvas.getContext('2d')
const forms = { node: $('node-form'), member: $('member-form') }
const selects = { node: $('node-select'), member: $('member-select') }
const views = { N: ['Axial N', 'kN', '#805327'], V: ['Cortante V', 'kN', '#21676d'], M: ['Momento M', 'kN·m', '#ad2542'] }
const names = { libre: 'Libre', articulado: 'Articulado', movilY: 'Móvil Y', movilX: 'Móvil X', empotrado: 'Empotrado' }
const textNumber = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 4 })
const fmt = (n) => Math.abs(n) < 1e-9 ? '0' : Math.abs(n) < .0001 || Math.abs(n) >= 1e7 ?
  n.toExponential(3) : textNumber.format(n)
const label = (kind, index) => (kind === 'node' ? 'N' : 'B') + (index + 1)
const arrays = { node: 'nodes', member: 'members' }

function status(message = '', error = false) {
  $('status').textContent = message
  $('status').toggleAttribute('data-error', error)
}

function invalidate() {
  result = undefined
  $('results').hidden = true
  $('print').disabled = true
  $('view').value = 'model'
  for (const option of [...$('view').options].slice(1)) option.disabled = true
}

function restore(modelToUse, pick, shouldFit) {
  model = modelToUse
  selection = pick
  edgeStart = -1
  try { localStorage.setItem(storageKey, JSON.stringify(model)) } catch { /* Saving JSON remains available. */ }
  invalidate()
  $('undo').disabled = !past.length
  $('redo').disabled = !future.length
  if (shouldFit) fit()
  refresh()
}

function edit(next, pick = selection, shouldFit = false) {
  validate(next)
  past.push({ model, selection })
  if (past.length > 60) past.shift()
  future.length = 0
  restore(next, pick, shouldFit)
  status('Modelo actualizado.')
}

function travel(from, to) {
  const entry = from.pop()
  if (!entry) return
  to.push({ model, selection })
  restore(entry.model, entry.selection, true)
  status('Modelo actualizado.')
}

function run(action) {
  try { action() } catch (error) { status(error.message, true) }
}

function options(select, values, selected) {
  select.replaceChildren(...values.map(([title, value]) => new Option(title, value)))
  select.value = String(selected)
}

function refresh() {
  const nodeOptions = model.nodes.map((n, i) => [label('node', i), i])
  for (const kind of ['node', 'member']) {
    const list = model[arrays[kind]]
    const index = selection.kind === kind ? selection.index : list.length ? 0 : -1
    options(selects[kind], [[kind === 'node' ? 'Nuevo nudo' : 'Nueva barra', -1],
      ...list.map((_, i) => [label(kind, i), i])], index)
    populate(kind)
  }
  function populate(kind) {
    const form = forms[kind]
    const index = Number(selects[kind].value)
    const value = model[arrays[kind]][index] ?? (kind === 'node' ? node(0, 0) : member(0, 1))
    if (kind === 'member') {
      options(form.elements.a, nodeOptions, value.a)
      options(form.elements.b, nodeOptions, value.b)
    }
    for (const [key, field] of Object.entries(value)) {
      if (['a', 'b'].includes(key)) continue
      const input = form.elements[key]
      if (input.type === 'checkbox') input.checked = field
      else input.value = field
    }
    form.querySelector('[type=submit]').disabled = kind === 'member' && model.nodes.length < 2
    form.querySelector('[data-delete]').disabled = index < 0
  }
  updateMemberFields()
  draw()
}

function updateMemberFields() {
  const form = forms.member
  const truss = form.elements.type.value === 'truss'
  for (const group of form.querySelectorAll('[data-frame]')) group.disabled = group.hidden = truss
  form.elements.inertia.closest('label').hidden = form.elements.inertia.disabled = truss
}

for (const kind of ['node', 'member']) {
  const form = forms[kind]
  selects[kind].addEventListener('change', () => {
    selection = { kind, index: Number(selects[kind].value) }
    setMode('select')
    refresh()
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    run(() => {
      const next = structuredClone(model)
      const list = next[arrays[kind]]
      const index = Number(selects[kind].value) < 0 ? list.length : Number(selects[kind].value)
      if (kind === 'node') {
        list[index] = node(0, 0)
        for (const key of Object.keys(list[index])) {
          const element = form.elements[key]
          list[index][key] = key === 'support' ? element.value : element.valueAsNumber
        }
      } else {
        const fields = form.elements
        const value = member(Number(fields.a.value), Number(fields.b.value), {
          type: fields.type.value, e: fields.e.valueAsNumber, area: fields.area.valueAsNumber,
        })
        if (value.type === 'frame') {
          for (const key of ['inertia', 'qx0', 'qy0', 'qx1', 'qy1']) value[key] = fields[key].valueAsNumber
          value.releaseA = fields.releaseA.checked
          value.releaseB = fields.releaseB.checked
        }
        list[index] = value
      }
      edit(next, { kind, index }, true)
    })
  })
  form.querySelector('[data-delete]').addEventListener('click', () => run(() => {
    const index = Number(selects[kind].value)
    if (index < 0) return
    const next = structuredClone(model)
    next[arrays[kind]].splice(index, 1)
    if (kind === 'node') {
      next.members = next.members.filter((m) => m.a !== index && m.b !== index).map((m) => ({
        ...m, a: m.a > index ? m.a - 1 : m.a, b: m.b > index ? m.b - 1 : m.b,
      }))
    }
    edit(next, { kind, index: Math.min(index, next[arrays[kind]].length - 1) })
  }))
}
forms.member.elements.type.addEventListener('change', updateMemberFields)
$('undo').addEventListener('click', () => travel(past, future))
$('redo').addEventListener('click', () => travel(future, past))

$('example').addEventListener('change', ({ target }) => {
  const example = examples[target.value]
  if (example) edit(structuredClone(example), { kind: 'node', index: example.nodes.length ? 0 : -1 }, true)
  target.value = ''
})
$('open-model').addEventListener('click', () => $('file').click())
$('file').addEventListener('change', async ({ target }) => {
  const file = target.files[0]
  target.value = ''
  if (!file) return
  try {
    if (file.size > 1000000) throw Error('El archivo JSON supera 1 MB.')
    const data = JSON.parse(await file.text())
    if (data?.version !== 1) throw Error('Elegí un JSON creado con WEB ESTRUCTURAL 2D.')
    validate(data.model)
    const { nodes, members } = data.model
    const known = (value, template) => Object.fromEntries(Object.keys(template).map((key) => [key, value[key]]))
    edit({ nodes: nodes.map((n) => known(n, node())), members: members.map((m) => known(m, member())) },
      { kind: 'node', index: nodes.length ? 0 : -1 }, true)
  } catch (error) { status('No se pudo abrir el modelo. ' + error.message, true) }
})
$('save').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, model }, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'estructura-2d.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})

function setMode(value) {
  mode = value
  edgeStart = -1
  if (mode !== 'select') $('view').value = 'model'
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode))
  }
  $('hint').textContent = {
    select: 'Seleccioná un nudo o una barra en el dibujo o en el panel de edición.',
    node: 'Hacé clic en la grilla para crear un nudo.',
    member: 'Elegí el nudo inicial y el final de la barra.',
  }[mode]
  draw()
}
for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => setMode(button.dataset.mode))
$('view').addEventListener('change', () => setMode('select'))
$('grid').addEventListener('input', draw)
$('fit').addEventListener('click', () => { fit(); draw() })

function fit() {
  const xs = model.nodes.map((n) => n.x)
  const ys = model.nodes.map((n) => n.y)
  const a = xs.length ? Math.min(...xs) : -2
  const b = xs.length ? Math.max(...xs) : 6
  const c = ys.length ? Math.min(...ys) : -2
  const d = ys.length ? Math.max(...ys) : 4
  camera = { x: a / 2 + b / 2, y: c / 2 + d / 2, spanX: Math.max(2, b - a), spanY: Math.max(2, d - c) }
}
function scale() { return Math.min(W * .74 / camera.spanX, H * .62 / camera.spanY) }
function screen(x, y) { const z = scale(); return [W / 2 + (x - camera.x) * z, H / 2 - (y - camera.y) * z] }
function world(x, y) { const z = scale(); return [camera.x + (x - W / 2) / z, camera.y - (y - H / 2) / z] }
function gridStep() { return Math.max(.01, $('grid').valueAsNumber || .5) }
function pointer(event) {
  const rect = canvas.getBoundingClientRect()
  return [event.clientX - rect.left, event.clientY - rect.top]
}

canvas.addEventListener('pointermove', (event) => {
  const [x, y] = world(...pointer(event))
  $('coordinates').textContent = 'X ' + fmt(x) + ' · Y ' + fmt(y) + ' m'
})
canvas.addEventListener('pointerleave', () => { $('coordinates').textContent = '' })
canvas.addEventListener('click', (event) => run(() => {
  const [px, py] = pointer(event)
  const nearest = model.nodes.findIndex((n) => {
    const [x, y] = screen(n.x, n.y)
    return Math.hypot(x - px, y - py) <= 12
  })
  if (mode === 'node') {
    const [x, y] = world(px, py).map((value) => Number((Math.round(value / gridStep()) * gridStep()).toPrecision(12)))
    edit({ ...model, nodes: [...model.nodes, node(x, y)] }, { kind: 'node', index: model.nodes.length })
    return
  }
  if (mode === 'member') {
    if (nearest < 0) return
    if (edgeStart < 0 || nearest === edgeStart) {
      edgeStart = nearest
      $('hint').textContent = label('node', nearest) + ' seleccionado. Elegí el nudo final.'
      draw()
      return
    }
    edit({ ...model, members: [...model.members, member(edgeStart, nearest)] },
      { kind: 'member', index: model.members.length })
    $('hint').textContent = 'Elegí el nudo inicial y el final de la siguiente barra.'
    return
  }
  if (nearest >= 0) selection = { kind: 'node', index: nearest }
  else {
    const index = model.members.findIndex((m) => {
      const [ax, ay] = screen(model.nodes[m.a].x, model.nodes[m.a].y)
      const [bx, by] = screen(model.nodes[m.b].x, model.nodes[m.b].y)
      const length = Math.hypot(bx - ax, by - ay)
      if (!length) return false
      const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length ** 2))
      return Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)) < 10
    })
    if (index >= 0) selection = { kind: 'member', index }
  }
  refresh()
}))

function line(points, color, width = 1, fill) {
  ctx.beginPath()
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
  if (fill) { ctx.closePath(); ctx.fillStyle = fill; ctx.fill() }
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.stroke()
}
function circle(x, y, radius, color, fill = color) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.stroke()
}
function text(value, x, y, color = '#262521', place = 'left') {
  ctx.textAlign = place
  ctx.font = '12px Arial, sans-serif'
  ctx.lineWidth = 3
  ctx.strokeStyle = '#fcfbf7'
  ctx.strokeText(value, x, y)
  ctx.fillStyle = color
  ctx.fillText(value, x, y)
}
function arrow(from, tip, color) {
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0])
  const head = (offset) => [tip[0] - 7 * Math.cos(angle + offset), tip[1] - 7 * Math.sin(angle + offset)]
  line([from, tip], color, 1.5)
  line([head(.46), tip, head(-.46)], color, 1.5)
}
function vectorAt(point, fx, fy, size, color, reaction = false) {
  const norm = Math.hypot(fx, fy)
  if (norm < 1e-9 || size <= 0) return null
  const delta = [fx / norm, -fy / norm]
  const tip = reaction ? point.map((v, i) => v + delta[i] * size) : point
  const from = reaction ? point : point.map((v, i) => v - delta[i] * size)
  arrow(from, tip, color)
  return reaction ? tip : from
}
function momentAt([x, y], m, color) {
  if (Math.abs(m) < 1e-9) return
  const start = m > 0 ? Math.PI / 2 : -Math.PI
  const sweep = Math.sign(m) * -Math.PI * 1.4
  const points = Array.from({ length: 22 }, (_, i) => {
    const angle = start + sweep * i / 21
    return [x + 15 * Math.cos(angle), y + 15 * Math.sin(angle)]
  })
  line(points, color, 1.5)
  arrow(points.at(-3), points.at(-1), color)
  text(fmt(m) + ' kN·m', x + 17, y - 18, color)
}

function drawGrid() {
  const size = gridStep() * scale()
  if (size < 12) return
  const [ox, oy] = screen(0, 0)
  if (!Number.isFinite(ox + oy + size)) return
  for (let x = ((ox % size) + size) % size; x < W; x += size) line([[x, 0], [x, H]], '#eee9df')
  for (let y = ((oy % size) + size) % size; y < H; y += size) line([[0, y], [W, y]], '#eee9df')
  if (ox >= 0 && ox <= W) line([[ox, 0], [ox, H]], '#d9d1c5')
  if (oy >= 0 && oy <= H) line([[0, oy], [W, oy]], '#d9d1c5')
}

function drawSupport(x, y, support) {
  if (support === 'libre') return
  const color = '#4b4a43'
  if (support === 'empotrado') {
    line([[x - 11, y + 7], [x + 11, y + 7]], color, 2)
    for (let i = -10; i <= 10; i += 5) line([[x + i, y + 8], [x + i - 4, y + 13]], color)
    return
  }
  ctx.save()
  ctx.translate(x, y)
  if (support === 'movilX') ctx.rotate(Math.PI / 2)
  line([[0, 3], [8, 14], [-8, 14], [0, 3]], color, 1, '#eee9df')
  if (support.startsWith('movil')) {
    circle(-4, 17, 2, color, 'white')
    circle(4, 17, 2, color, 'white')
  }
  ctx.restore()
}

function dataPoints(el) {
  return Array.from({ length: 81 }, (_, i) => el.at(el.L * i / 80))
}
function drawResults(view) {
  const data = result.elements.map(dataPoints)
  if (view === 'reactions') {
    model.nodes.forEach((n, i) => {
      const [fx, fy, m] = result.reactions.slice(3 * i, 3 * i + 3)
      const center = screen(n.x, n.y)
      const color = '#21676d'
      const tipX = vectorAt(center, fx, 0, 38, color, true)
      const tipY = vectorAt(center, 0, fy, 39, color, true)
      if (tipX) text(fmt(fx) + ' kN', tipX[0], tipX[1] - 7, color, 'center')
      if (tipY) text(fmt(fy) + ' kN', tipY[0] + 6, tipY[1], color)
      momentAt(center, m, color)
    })
    return
  }
  if (view === 'deflection') {
    let max = 0
    data.forEach((samples) => samples.forEach((p) => { max = Math.max(max, Math.hypot(p.ux, p.uy)) }))
    const gain = max > 1e-12 ? Math.min(1e6, H * .15 / (max * scale())) : 1
    result.elements.forEach((el, i) => {
      line(data[i].map((p) => screen(el.a.x + el.c * (p.x + gain * p.ux) - el.s * gain * p.uy,
        el.a.y + el.s * (p.x + gain * p.ux) + el.c * gain * p.uy)), '#1857a0', 2)
    })
    text('Deformada ×' + fmt(gain), 12, 19, '#1857a0')
    text('Desplazamiento máximo muestreado ' + fmt(max * 1000) + ' mm', 12, 36, '#1857a0')
    return
  }
  const [title, unit, color] = views[view]
  const max = data.reduce((outer, samples) => Math.max(outer, ...samples.map((p) => Math.abs(p[view]))), 0)
  result.elements.forEach((el, i) => {
    const samples = data[i]
    const gain = max > 1e-9 ? H * .15 / max / scale() : 0
    const point = (p) => screen(el.a.x + el.c * p.x - el.s * gain * p[view],
      el.a.y + el.s * p.x + el.c * gain * p[view])
    const points = samples.map(point)
    line([screen(el.a.x, el.a.y), ...points, screen(el.b.x, el.b.y)], color, 1.4, color + '21')
    const extreme = samples.reduce((a, b) => Math.abs(a[view]) > Math.abs(b[view]) ? a : b)
    const [x, y] = point(extreme)
    if (Math.abs(extreme[view]) > 1e-9) text(fmt(extreme[view]), x, y - 8, color, 'center')
  })
  text(title + ' (' + unit + ')', 12, 19, color)
}

function draw() {
  if (!camera || !ctx) return
  ctx.fillStyle = '#fcfbf7'
  ctx.fillRect(0, 0, W, H)
  drawGrid()
  const view = $('view').value
  const editing = view === 'model'
  model.members.forEach((m, i) => {
    const a = model.nodes[m.a]
    const b = model.nodes[m.b]
    const [x1, y1] = screen(a.x, a.y)
    const [x2, y2] = screen(b.x, b.y)
    const chosen = editing && selection.kind === 'member' && selection.index === i
    const color = chosen ? '#ae2424' : editing ? '#252421' : '#9a948b'
    if (m.type === 'truss') ctx.setLineDash([5, 3])
    line([[x1, y1], [x2, y2]], color, chosen ? 4 : 2)
    ctx.setLineDash([])
    const length = Math.hypot(x2 - x1, y2 - y1)
    if (length > 14 && m.type === 'frame') {
      const delta = [7 * (x2 - x1) / length, 7 * (y2 - y1) / length]
      if (m.releaseA) circle(x1 + delta[0], y1 + delta[1], 4, color, '#fcfbf7')
      if (m.releaseB) circle(x2 - delta[0], y2 - delta[1], 4, color, '#fcfbf7')
    }
    if (editing) {
      text(label('member', i), (x1 + x2) / 2 + 6, (y1 + y2) / 2 + 15, color)
      const max = Math.max(Math.hypot(m.qx0, m.qy0), Math.hypot(m.qx1, m.qy1))
      if (max > 0) {
        const arrows = Math.max(2, Math.min(14, Math.floor(length / 32)))
        const loadColor = '#ad2525'
        for (let j = 0; j <= arrows; j++) {
          const t = .06 + .88 * j / arrows
          const fx = (1 - t) * m.qx0 + t * m.qx1
          const fy = (1 - t) * m.qy0 + t * m.qy1
          vectorAt([x1 + t * (x2 - x1), y1 + t * (y2 - y1)], fx, fy, 28 * Math.hypot(fx, fy) / max, loadColor)
        }
        text('q ' + fmt(max) + ' kN/m máx.', (x1 + x2) / 2, (y1 + y2) / 2 - 35, loadColor, 'center')
      }
    }
  })
  model.nodes.forEach((n, i) => {
    const [x, y] = screen(n.x, n.y)
    const chosen = editing && ((selection.kind === 'node' && selection.index === i) || edgeStart === i)
    drawSupport(x, y, n.support)
    circle(x, y, chosen ? 5 : 3, chosen ? '#ad2525' : '#24231e', chosen ? '#ad2525' : '#fcfbf7')
    text(label('node', i), x + 7, y - 6)
    if (editing) {
      const tail = vectorAt([x, y], n.fx, n.fy, 38, '#ad2525')
      if (tail) text(fmt(Math.hypot(n.fx, n.fy)) + ' kN', tail[0], tail[1] - 6, '#ad2525', 'center')
      momentAt([x, y], n.m, '#ad2525')
    }
  })
  if (!model.nodes.length) text('Agregá un nudo para empezar.', W / 2, H / 2, '#4b4a43', 'center')
  if (result && !editing) drawResults(view)
}

function element(tag, value) {
  const el = document.createElement(tag)
  if (value !== undefined) el.textContent = value
  return el
}

function table(target, title, headings, rows) {
  const header = element('tr')
  header.append(...headings.map((heading) => {
    const th = element('th', heading)
    th.scope = 'col'
    return th
  }))
  const thead = element('thead')
  thead.append(header)
  const body = element('tbody')
  for (const row of rows) {
    const tr = element('tr')
    tr.append(...row.map((value, i) => {
      const cell = element(i === 0 ? 'th' : 'td', typeof value === 'number' ? fmt(value) : value)
      if (i === 0) cell.scope = 'row'
      return cell
    }))
    body.append(tr)
  }
  target.replaceChildren(element('caption', title), thead, body)
  return target
}

function showResults() {
  const { u, reactions, balance, elements } = result
  $('balance').textContent = 'Equilibrio global respecto de N1 · ΣFx ' + fmt(balance[0]) + ' kN · ΣFy ' +
    fmt(balance[1]) + ' kN · ΣM ' + fmt(balance[2]) + ' kN·m'
  table($('node-results'), 'Reacciones y desplazamientos nodales',
    ['Nudo', 'Rx (kN)', 'Ry (kN)', 'Mz (kN·m)', 'ΔX (mm)', 'ΔY (mm)', 'Giro (mrad)'],
    model.nodes.map((n, i) => {
      const fixed = supports[n.support]
      const offset = 3 * i
      return [label('node', i), ...[0, 1, 2].map((d) => fixed.includes(d) ? reactions[offset + d] : '—'),
        ...[0, 1, 2].map((d) => result.inactive.includes(offset + d) ? '—' : u[offset + d] * 1000)]
    }))
  table($('member-results'), 'Esfuerzos en los extremos',
    ['Barra', 'N inicio (kN)', 'N final (kN)', 'V inicio (kN)', 'V final (kN)', 'M inicio (kN·m)', 'M final (kN·m)'],
    elements.map((el, i) => {
      const a = el.at(0)
      const b = el.at(el.L)
      return [label('member', i), a.N, b.N, a.V, b.V, a.M, b.M]
    }))
  options($('probe-member'), elements.map((el, i) => [label('member', i) + ' · ' + fmt(el.L) + ' m', i]), 0)
  $('probe-x').value = '0'
  $('probe-result').textContent = ''
  $('probe-x').max = elements[0].L
  methods = { cuts: cuts(model, result), joints: joints(model, result) }
  options($('method'), [['Rigidez matricial', 'matrix'],
    ...(methods.cuts ? [['Método de cortes', 'cuts']] : []),
    ...(methods.joints ? [['Método de los nudos', 'joints']] : [])], 'matrix')
  buildReport()
  $('results').hidden = false
  $('print').disabled = false
  for (const option of $('view').options) option.disabled = false
  $('view').value = 'M'
  setMode('select')
}
$('probe-member').addEventListener('change', () => {
  $('probe-x').max = result.elements[Number($('probe-member').value)].L
  $('probe-result').textContent = ''
})
$('probe').addEventListener('submit', (event) => {
  event.preventDefault()
  const el = result.elements[Number($('probe-member').value)]
  const p = el.at($('probe-x').valueAsNumber)
  $('probe-result').textContent = 'N ' + fmt(p.N) + ' kN · V ' + fmt(p.V) + ' kN · M ' + fmt(p.M) +
    ' kN·m · Desplazamiento axial ' + fmt(p.ux * 1000) + ' mm · Transversal ' + fmt(p.uy * 1000) + ' mm'
})

const heading = (title) => element('h3', title)
const paragraph = (value) => element('p', value)
const block = (value) => element('pre', value)
const vector = (values) => '[ ' + values.map(fmt).join(' | ') + ' ]'
const matrix = (rows) => rows.map(vector).join('\n')
function buildReport() {
  const steps = $('steps')
  const method = $('method').value
  if (method !== 'matrix') {
    buildEquilibriumReport(steps, method)
    return
  }
  const dof = (id) => label('node', Math.floor(id / 3)) + ' ' + ['Ux', 'Uy', 'θ'][id % 3]
  steps.replaceChildren(heading('1. Modelo y condiciones de borde'),
    paragraph(model.nodes.length + ' nudos · ' + model.members.length + ' barras. Sistema interno en kN, m y rad.'),
    table(element('table'), 'Nudos', ['Nudo', 'X (m)', 'Y (m)', 'Apoyo', 'Fx (kN)', 'Fy (kN)', 'Mz (kN·m)', 'ΔX (mm)', 'ΔY (mm)', 'θ (mrad)'],
      model.nodes.map((n, i) => [label('node', i), n.x, n.y, names[n.support], n.fx, n.fy, n.m, n.dx, n.dy, n.rz])),
    heading('2. Rigidez y cargas equivalentes por barra'),
    paragraph('Cada barra se calcula en ejes locales y se lleva a ejes globales con Kₑ = Tᵀ kₑ T y Fₑ = Tᵀ fₑ. Las rotaciones liberadas se condensan antes del ensamblaje. Orden local uA, vA, θA, uB, vB, θB.'))
  for (const [i, el] of result.elements.entries()) {
    const m = model.members[i]
    steps.append(heading(label('member', i) + ' · ' + label('node', m.a) + '–' + label('node', m.b)),
      paragraph('L ' + fmt(el.L) + ' m · E ' + fmt(m.e) + ' GPa · A ' + fmt(m.area) + ' m²' +
      (m.type === 'frame' ? ' · I ' + fmt(m.inertia) + ' m⁴' : ' · Cercha axial') +
      ' · cos ' + fmt(el.c) + ' · sen ' + fmt(el.s)),
      block('kₑ\n' + matrix(el.k) + '\n\nfₑ = ' + vector(el.f)))
  }
  steps.append(heading('3. Ensamblaje y solución'),
    paragraph('Se suman los aportes de las barras y las cargas nodales. Se resuelve Kₗₗ uₗ = Fₗ − Kₗᵣ uᵣ para los grados libres. Los movimientos impuestos entran en uᵣ.'),
    paragraph(result.free.length ? 'Grados libres · ' + result.free.map(dof).join(' · ') : 'Todos los grados activos están restringidos.'))
  if (result.free.length && result.free.length <= 12) {
    steps.append(block('Kₗₗ\n' + matrix(result.reduced) + '\n\nFₗ − Kₗᵣ uᵣ = ' + vector(result.rhs) +
      '\nuₗ = ' + vector(result.free.map((id) => result.u[id]))))
  } else if (result.free.length > 12) {
    steps.append(paragraph('El sistema tiene ' + result.free.length + ' grados libres. Sus desplazamientos figuran en la tabla de resultados.'))
  }
  steps.append(heading('4. Recuperación de fuerzas y comprobación'),
    paragraph('Las reacciones en los grados restringidos salen de R = K u − F. Las fuerzas de extremo locales salen de p = k u − f, recuperando primero los giros de las rótulas. Los diagramas se calculan por equilibrio seccional integrando las cargas distribuidas.'),
    paragraph($('balance').textContent))
}

function buildEquilibriumReport(steps, method) {
  const { columns, labels, rhs, values } = methods[method]
  const rowLabels = method === 'cuts' ? ['ΣFx', 'ΣFy', 'ΣMz respecto del inicio'] :
    model.nodes.flatMap((_, i) => ['ΣFx', 'ΣFy'].map((eq) => label('node', i) + ' ' + eq))
  const equations = rhs.map((value, i) => {
    const terms = columns.flatMap((column, j) => Math.abs(column[i]) < 1e-12 ? [] : [fmt(column[i]) + '·' + labels[j]])
    return rowLabels[i] + ' | ' + terms.join(' + ').replaceAll(' + -', ' − ') + ' = ' + fmt(value)
  })
  steps.replaceChildren(heading(method === 'cuts' ? '1. Equilibrio del cuerpo libre' : '1. Equilibrio de cada nudo'),
    paragraph(method === 'cuts' ? 'Se integran las cargas distribuidas y se toman momentos respecto del extremo inicial de la barra.' :
      'Se supone tracción positiva. La fuerza de cada barra se descompone en X e Y en sus dos nudos.'),
    block(equations.join('\n')), heading('2. Resolución de las incógnitas'),
    table(element('table'), 'Resultados de equilibrio', ['Incógnita', 'Valor', 'Unidad'],
      values.map((value, i) => [labels[i], value, labels[i].startsWith('RMz') ? 'kN·m' : 'kN'])))
  if (method === 'cuts') {
    const { X, Y, M, Q0, P0, dQ, dP, L } = methods.cuts
    steps.append(heading('3. Equilibrio de la sección a distancia x'),
      paragraph('En ejes locales y para 0 ≤ x ≤ ' + fmt(L) + ' m, Xₐ, Yₐ y Mₐ incluyen las cargas y reacciones en el extremo inicial.'),
      block('Xₐ = ' + fmt(X) + ' kN | Yₐ = ' + fmt(Y) + ' kN | Mₐ = ' + fmt(M) + ' kN·m\n' +
        'qₓ(0) = ' + fmt(Q0) + ' kN/m | qᵧ(0) = ' + fmt(P0) + ' kN/m\n' +
        'Δqₓ/L = ' + fmt(dQ) + ' kN/m² | Δqᵧ/L = ' + fmt(dP) + ' kN/m²\n\n' +
        'N(x) = −Xₐ − qₓ(0)x − (Δqₓ/L)x²/2\n' +
        'V(x) = Yₐ + qᵧ(0)x + (Δqᵧ/L)x²/2\n' +
        'M(x) = −Mₐ + Yₐx + qᵧ(0)x²/2 + (Δqᵧ/L)x³/6'))
  }
  steps.append(paragraph('Las incógnitas de equilibrio coinciden con el análisis matricial. Los desplazamientos del informe se obtienen por rigidez matricial.'))
}

$('method').addEventListener('change', buildReport)

function printReport() {
  const details = $('report')
  const previous = { open: details.open, view: $('view').value }
  details.open = true
  const figures = element('div')
  figures.className = 'print-figures'
  for (const name of ['reactions', 'N', 'V', 'M', 'deflection']) {
    $('view').value = name
    draw()
    const figure = element('figure')
    const img = element('img')
    img.alt = name === 'reactions' ? 'Reacciones' : name === 'deflection' ? 'Deformada' : views[name][0]
    img.src = canvas.toDataURL()
    figure.append(element('figcaption', img.alt), img)
    figures.append(figure)
  }
  $('view').value = 'model'
  draw()
  $('results').before(figures)
  try { window.print() } finally {
    figures.remove()
    details.open = previous.open
    $('view').value = previous.view
    draw()
  }
}
$('print').addEventListener('click', printReport)
$('analyze').addEventListener('click', () => run(() => {
  invalidate()
  draw()
  result = analyze(model)
  showResults()
  status('Análisis completado. Podés cambiar el diagrama en Vista o abrir la memoria de cálculo.')
}))

fit()
refresh()
new ResizeObserver(() => {
  W = canvas.clientWidth
  H = canvas.clientHeight
  if (!W || !H) return
  const ratio = Math.min(window.devicePixelRatio || 1, 3)
  canvas.width = Math.round(W * ratio)
  canvas.height = Math.round(H * ratio)
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  draw()
}).observe(canvas)
