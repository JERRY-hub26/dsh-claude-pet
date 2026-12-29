// Compatibility contract for the client half. No browser is launched here:
// the plugin is evaluated against a small DOM/React stand-in so the real
// service wiring, component output and pointer path in lib/client.js run in
// Node. CSS cascade is checked in a real browser separately.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const Fragment = Symbol('Fragment')

function findNode(node, predicate) {
  if (node === null || typeof node !== 'object') return null
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const hit = findNode(child, predicate)
    if (hit !== null) return hit
  }
  return null
}

function boot({ systemLight = true, providedTheme = undefined } = {}) {
  const mediaListeners = new Set()
  const media = {
    matches: systemLight,
    addEventListener(type, listener) { if (type === 'change') mediaListeners.add(listener) },
    removeEventListener(type, listener) { if (type === 'change') mediaListeners.delete(listener) },
  }
  const systemChange = (matches) => {
    media.matches = matches
    for (const listener of [...mediaListeners]) listener({ matches })
  }

  let loaded
  const React = {
    Fragment,
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useRef(initial) { return { current: initial } },
    useEffect() {},
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
  }
  const require = (id) => {
    if (id === 'react') return React
    throw new Error('unexpected require: ' + id)
  }

  let avoidNodes = []
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    Date,
    Math,
    JSON,
    Uint8Array,
    fetch: async () => ({ ok: true, json: async () => ({ electron: true, electronState: 'ready' }) }),
    Image: class {
      set src(value) { this._src = value }
    },
    window: {
      __ModuleLoader__: { load(definition) { loaded = definition } },
      matchMedia: () => media,
      localStorage: {
        getItem: () => null,
        setItem() {},
        removeItem() {},
      },
      innerWidth: 1280,
      innerHeight: 800,
      visualViewport: null,
      addEventListener() {},
      removeEventListener() {},
      setTimeout,
      clearTimeout,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      __dshClaudePetTrace: undefined,
      __dshClaudePetFailures: undefined,
    },
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      removeEventListener() {},
      querySelectorAll: () => avoidNodes,
      getElementById: () => null,
    },
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(source, sandbox, { filename: 'lib/client.js' })
  const plugin = loaded.factory(require)

  const slots = new Map()
  const disposers = []
  const events = new Map()
  let themeState = providedTheme
  const themeService = themeState === undefined ? undefined : {
    getTheme: () => themeState,
  }
  let themeInjections = 0
  const ctx = {
    slots: {
      inject(name, callback) { return callback() },
      register(meta, component) {
        slots.set(meta.name + ':' + meta.id, { meta, component })
        return () => {}
      },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(names, callback) {
      if (!names.includes('theme') || themeService === undefined) return
      themeInjections += 1
      const dispose = callback({ get: (name) => (name === 'theme' ? themeService : undefined) })
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    on(event, callback) {
      if (!events.has(event)) events.set(event, new Set())
      events.get(event).add(callback)
      return () => events.get(event)?.delete(callback)
    },
  }
  plugin.apply(ctx)
  assert.deepEqual([...sandbox.window.__dshClaudePetFailures], [])

  const render = (slotName) => {
    const registration = slots.get(slotName + ':dsh-claude-pet')
    assert.ok(registration, 'slot registered: ' + slotName)
    return registration.component({})
  }
  const petTree = () => render('shell.overlay')
  const petRoot = () => findNode(
    petTree(),
    (node) => node.type === 'div' && node.props.className === 'dsh-claude-pet',
  )
  const panelRoot = () => findNode(
    render('settings.section'),
    (node) => node.type === 'div' && node.props.className?.startsWith('dsh-claude-pet-panel'),
  )
  const emitTheme = (snapshot) => {
    themeState = snapshot
    for (const listener of [...(events.get('theme/change') ?? [])]) listener(snapshot)
  }

  return {
    plugin, ctx, media, systemChange, petTree, petRoot, panelRoot,
    emitTheme, disposers,
    get themeInjections() { return themeInjections },
    setAvoidNodes(nodes) { avoidNodes = nodes },
  }
}

test('OS preference is the fallback when the shell publishes no theme service', () => {
  const app = boot({ systemLight: true })
  assert.equal(app.themeInjections, 0)
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'light')
  assert.equal(app.panelRoot().props['data-dsh-cp-theme'], 'light')

  app.systemChange(false)
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'dark')
  assert.equal(app.panelRoot().props['data-dsh-cp-theme'], 'dark')

  app.systemChange(true)
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'light')
})

test('the app theme wins over the OS and updates both shell roots live', () => {
  // A deliberately opposite pair: dark in DSH, light in Windows.
  const app = boot({ systemLight: true, providedTheme: { active: { colorScheme: 'dark' } } })
  assert.equal(app.themeInjections, 1)
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'dark')
  assert.equal(app.panelRoot().props['data-dsh-cp-theme'], 'dark')

  app.emitTheme({ active: { colorScheme: 'light' } })
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'light')
  assert.equal(app.panelRoot().props['data-dsh-cp-theme'], 'light')

  // The OS changing underneath must not override an explicit app theme.
  app.systemChange(false)
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'light')
  assert.equal(app.panelRoot().props['data-dsh-cp-theme'], 'light')

  app.emitTheme({ active: { colorScheme: 'dark' } })
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'dark')
  assert.equal(app.panelRoot().props['data-dsh-cp-theme'], 'dark')
})

test('leaving a shell with a theme restores the system preference', () => {
  const app = boot({ systemLight: false, providedTheme: { active: { colorScheme: 'light' } } })
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'light')
  // Plugin disposal runs every returned disposer, including the injection's.
  for (const dispose of app.disposers) dispose()
  assert.equal(app.petRoot().props['data-dsh-cp-theme'], 'dark')
})

test('light rules key on the app-theme marker, not a light OS media query', () => {
  const app = boot({ systemLight: false, providedTheme: { active: { colorScheme: 'light' } } })
  const style = findNode(app.petTree(), (node) => node.type === 'style')
  const css = style.children.join('')
  assert.ok(css.includes(":where([data-dsh-cp-theme='light']) .dsh-claude-pet-hero"))
  assert.ok(css.includes(":where([data-dsh-cp-theme='light']) .dsh-claude-pet__bubble"))
  assert.ok(!css.includes('prefers-color-scheme: light'))
  // Balance the blocks whose condition was replaced.
  assert.equal((css.match(/@media \(prefers-color-scheme/g) ?? []).length, 0)
})

function dragDropAtBottomCenter(app) {
  const initial = app.petRoot()
  assert.equal(initial.props['data-free'], 'false')
  // Default bottom-right dock at 100%: 1280 - 120 - 24 = 1136; 800 - 134 - 104 = 562.
  const rect = { left: 1136, top: 562, width: 120, height: 134, right: 1256, bottom: 696 }
  const dataset = {}
  const root = {
    ...initial.props,
    dataset,
    getBoundingClientRect: () => rect,
    setPointerCapture() {},
  }
  const pointer = {
    button: 0,
    pointerId: 1,
    pointerType: 'mouse',
    currentTarget: root,
    target: root,
    preventDefault() {},
  }
  // Grab at (1150, 580), 14 px in from the left and 18 px down. Move it so the
  // relaxed drop is at (600, 700), near the bottom centre of a 1280x800 frame.
  root.onPointerDown({ ...pointer, clientX: 1150, clientY: 580 })
  root.onPointerMove({ ...pointer, clientX: 614, clientY: 718 })
  root.onPointerUp({ ...pointer, clientX: 614, clientY: 718 })
  const landed = app.petRoot()
  assert.equal(landed.props['data-free'], 'true')
  return { x: parseInt(landed.props.style.left, 10), y: parseInt(landed.props.style.top, 10) }
}

test('a drop on the DSH 0.3 composer is lifted above its reserved box', () => {
  const app = boot({ systemLight: true })
  app.setAvoidNodes([
    { getBoundingClientRect: () => ({ left: 400, top: 650, width: 480, height: 140 }) },
  ])
  const { x, y } = dragDropAtBottomCenter(app)
  assert.equal(x, 600)
  // Box top 650 - her height 134 - edge margin 4 = 512. Without avoidance the
  // viewport clamp alone would have left her at 800 - 134 - 4 = 662.
  assert.equal(y, 512)
})

test('with no composer on screen the same drop still clamps to the viewport', () => {
  const app = boot({ systemLight: true })
  app.setAvoidNodes([])
  const { x, y } = dragDropAtBottomCenter(app)
  assert.equal(x, 600)
  assert.equal(y, 662)
})

test('reservedBoxes reads the 0.3 data markers as well as the legacy class', () => {
  // querySelectorAll is only called by reservedBoxes during the drag path.
  const sourceFunction = source.match(/function reservedBoxes\(\) \{[\s\S]*?\n    \}/)[0]
  assert.ok(sourceFunction.includes('.dsh-composer'))
  for (const marker of ['[data-composer-seat]', '[data-composer-card]', '[data-composer-dock]', '[data-composer-input]']) {
    assert.ok(sourceFunction.includes(marker), 'missing ' + marker)
  }
})
