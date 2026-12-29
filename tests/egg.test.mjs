// The desktop helper's Balance entry has two gestures: one click checks the
// real balance, two quick clicks open the local account daydream. This runs
// the real runtime/helper/pet.js and lines.js against a tiny DOM/clock.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const root = new URL('../', import.meta.url)
const read = (path) => fs.readFileSync(new URL(path, root), 'utf8')

class FakeClassList {
  constructor() { this.values = new Set() }
  add(value) { this.values.add(value) }
  remove(value) { this.values.delete(value) }
  contains(value) { return this.values.has(value) }
}

class FakeElement {
  constructor(tag, id = '') {
    this.tagName = tag.toUpperCase()
    this.id = id
    this.listeners = new Map()
    this.children = []
    this.style = { setProperty(name, value) { this[name] = value } }
    this.dataset = {}
    this.classList = new FakeClassList()
    this.hidden = false
    this.title = ''
    this.textContent = ''
    this.parent = null
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(listener)
  }
  dispatch(type, event = {}) {
    const e = { target: this, preventDefault() {}, stopPropagation() {}, ...event }
    for (const listener of this.listeners.get(type) ?? []) listener(e)
    return e
  }
  appendChild(child) { child.parent = this; this.children.push(child); return child }
  closest(selector) {
    if (selector === '#pet' && this.id === 'pet') return this
    if (selector === '#menu' && this.id === 'menu') return this
    return null
  }
  getBoundingClientRect() {
    if (this.id === 'menu') return { left: 0, top: 0, width: 160, height: 96, right: 160, bottom: 96 }
    return { left: 1000, top: 500, width: 134, height: 120, right: 1134, bottom: 620 }
  }
  set textContent(value) { this._text = value; if (value === '') this.children = [] }
  get textContent() { return this._text ?? '' }
}

function boot() {
  const pet = new FakeElement('div', 'pet')
  const figure = new FakeElement('div', 'figure')
  const bubble = new FakeElement('div', 'bubble')
  const bubbleText = new FakeElement('span', 'bubbleText')
  const bubbleSub = new FakeElement('span', 'bubbleSub')
  const menu = new FakeElement('div', 'menu')
  menu.hidden = true
  const elements = { pet, figure, bubble, bubbleText, bubbleSub, menu }
  const document = {
    documentElement: new FakeElement('html'),
    getElementById: (id) => elements[id],
    createElement: (tag) => new FakeElement(tag),
  }
  let now = 1000
  let nextTimer = 1
  const timers = new Map()
  const schedule = (fn, delay = 0) => {
    const id = nextTimer++
    timers.set(id, { fn, due: now + Math.max(0, Number(delay) || 0) })
    return id
  }
  const cancel = (id) => { timers.delete(id) }
  const tick = (ms) => {
    now += ms
    for (const [id, timer] of [...timers].sort((a, b) => a[1].due - b[1].due)) {
      if (timer.due <= now) {
        timers.delete(id)
        timer.fn()
      }
    }
  }
  class FakeDate extends Date {
    static now() { return now }
  }
  const views = []
  const calls = []
  const windowListeners = new Map()
  let receive = null
  const window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, [])
      windowListeners.get(type).push(listener)
    },
    setTimeout: schedule,
    clearTimeout: cancel,
    desktopPet: {
      onMessage(callback) { receive = callback },
      ask(type) { calls.push(type) },
      setVisible(visible) { views.push(visible) },
      interactive() {},
      dragStart() {},
      dragMove() {},
      dragEnd() {},
    },
  }
  const sandbox = {
    window, document, console, Math, JSON, Uint8Array,
    Element: FakeElement, Image: class { set src(_value) {} },
    Date: FakeDate, setTimeout: schedule, clearTimeout: cancel,
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(read('runtime/helper/lines.js'), sandbox, { filename: 'runtime/helper/lines.js' })
  vm.runInNewContext(read('runtime/helper/pet.js'), sandbox, { filename: 'runtime/helper/pet.js' })
  assert.equal(typeof receive, 'function')
  const send = (remote) => receive({ type: 'state', pet: { show: false, lang: 'zh', ...remote } })
  const fire = (type, event) => {
    for (const listener of windowListeners.get(type) ?? []) listener(event)
  }
  return { pet, menu, calls, timers, tick, send, fire }
}

test('helper Balance: an ordinary click checks the real balance', () => {
  const app = boot()
  app.send({ accountEgg: false })
  app.fire('contextmenu', { target: app.pet, clientX: 100, clientY: 120, preventDefault() {} })
  const row = app.menu.children.find((item) => item.textContent === '查看余额')
  assert.ok(row)
  assert.equal(row.title, '')
  row.dispatch('click', { clientX: 20, clientY: 30 })
  assert.equal(app.menu.hidden, true)
  assert.deepEqual(app.calls, ['state', 'balance'])
})

test('helper Balance: with the egg on, one click still checks after 380 ms', () => {
  const app = boot()
  app.send({ accountEgg: true })
  app.fire('contextmenu', { target: app.pet, clientX: 100, clientY: 120, preventDefault() {} })
  const row = app.menu.children.find((item) => item.textContent === '查看余额')
  assert.equal(row.title, '单击查余额，双击查看账号暂停彩蛋')
  row.dispatch('click', { clientX: 20, clientY: 30 })
  assert.equal(app.menu.hidden, false)
  assert.deepEqual(app.calls, ['state'])
  app.tick(379)
  assert.deepEqual(app.calls, ['state'])
  app.tick(1)
  assert.equal(app.menu.hidden, true)
  assert.deepEqual(app.calls, ['state', 'balance'])
})

test('helper Balance: two quick clicks open the local daydream, not a balance query', () => {
  const app = boot()
  app.send({ accountEgg: true })
  app.fire('contextmenu', { target: app.pet, clientX: 100, clientY: 120, preventDefault() {} })
  const row = app.menu.children.find((item) => item.textContent === '查看余额')
  row.dispatch('click', { clientX: 20, clientY: 30 })
  app.tick(120)
  row.dispatch('click', { clientX: 24, clientY: 34 })
  assert.equal(app.menu.hidden, true)
  assert.deepEqual(app.calls, ['state', 'account'])
  assert.equal(app.timers.size, 0)
})

test('helper pet no longer opens the daydream on a double tap of the figure', () => {
  const helper = read('runtime/helper/pet.js')
  assert.ok(!helper.includes('lastEggTap'))
  assert.equal((helper.match(/ask\('account'\)/g) ?? []).length, 1)
  assert.match(helper, /function openAccountDaydream\(\)[\s\S]*ask\('account'\)/)
})
