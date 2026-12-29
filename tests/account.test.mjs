// The desktop account daydream is deliberately a very small DOM controller:
// this harness gives it just enough DOM to run its real clicks, focus moves
// and Esc handling. It is not a screenshot or a test of the visual design.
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
    this.attrs = new Map()
    this.dataset = {}
    this.classList = new FakeClassList()
    this.hidden = false
    this.textContent = ''
    this.title = ''
    this.parent = null
    this.focusCount = 0
    this.offsetWidth = 1
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(listener)
  }
  dispatch(type, event = {}) {
    const e = { target: this, preventDefault() { this.defaultPrevented = true }, stopPropagation() { this.stopped = true }, ...event }
    for (const listener of this.listeners.get(type) ?? []) listener(e)
    return e
  }
  click() { this.dispatch('click') }
  setAttribute(name, value) { this.attrs.set(name, String(value)) }
  getAttribute(name) { return this.attrs.get(name) ?? null }
  focus() { this.focusCount += 1; this.document.activeElement = this }
  getClientRects() { return this.closest('[hidden]') ? [] : [{ width: 1, height: 1 }] }
  closest(selector) {
    assert.equal(selector, '[hidden]')
    for (let node = this; node !== null; node = node.parent) if (node.hidden) return node
    return null
  }
  querySelectorAll(selector) {
    assert.match(selector, /^button:not/)
    return this.document.focusable.filter((button) => button.closest('[hidden]') === null)
  }
}

function boot() {
  const ids = ['accountRoot', 'topbar', 'userChip', 'avatar', 'userName', 'signOut', 'viewSuspended', 'viewExited', 'exitTitle', 'nameSpan', 'titleTail', 'when', 'reviewButton', 'downloadButton', 'deleteButton', 'backButton', 'replayButton', 'toast']
  const elements = Object.fromEntries(ids.map((id) => [id, new FakeElement('div', id)]))
  for (const child of ['userChip', 'signOut']) elements[child].parent = elements.topbar
  for (const child of ['reviewButton', 'downloadButton', 'deleteButton']) elements[child].parent = elements.viewSuspended
  for (const child of ['backButton', 'replayButton']) elements[child].parent = elements.viewExited
  elements.userChip.hidden = true
  elements.viewExited.hidden = true
  elements.root = elements.accountRoot
  elements.accountRoot.setAttribute('aria-labelledby', 'dsh-claude-pet-account-title')
  const document = {
    activeElement: null,
    getElementById: (id) => {
      assert.ok(id in elements, 'known id ' + id)
      return elements[id]
    },
    focusable: [elements.signOut, elements.reviewButton, elements.downloadButton, elements.deleteButton, elements.backButton, elements.replayButton],
  }
  for (const element of Object.values(elements)) element.document = document

  const windowListeners = new Map()
  let savedProfile = null
  let detaches = 0
  let closes = 0
  const window = {
    desktopAccount: {
      onProfile(callback) { savedProfile = callback; return () => { detaches += 1 } },
      close() { closes += 1 },
    },
    addEventListener(type, listener) { windowListeners.set(type, listener) },
  }
  const timers = new Map()
  let nextTimer = 1
  const sandbox = {
    document,
    window,
    Date,
    Math,
    Array,
    setTimeout(callback) { const id = nextTimer++; timers.set(id, callback); return id },
    clearTimeout(id) { timers.delete(id) },
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(read('runtime/helper/account.js'), sandbox, { filename: 'account.js' })
  return {
    elements,
    document,
    profile: (value) => savedProfile(value),
    timers,
    pagehide: () => windowListeners.get('pagehide')(),
    get closes() { return closes },
    get detaches() { return detaches },
  }
}

test('account sheet starts on Sign out, with its controls and date really rendered', () => {
  const app = boot()
  const { elements: e } = app
  assert.equal(app.document.activeElement, e.signOut)
  assert.equal(e.signOut.focusCount, 1)
  assert.equal(e.viewSuspended.hidden, false)
  assert.equal(e.viewExited.hidden, true)
  assert.match(e.when.textContent, /^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M$/)
  assert.equal(e.userChip.hidden, true)
  assert.equal(e.nameSpan.hidden, true)
  assert.equal(e.titleTail.textContent, 'Your account has been suspended')
})

test('profile labels are plain text, bounded, and keep an empty profile impersonal', () => {
  const app = boot()
  const { elements: e } = app
  app.profile('  Mira\n\tChen <b>demo</b>  ')
  assert.equal(e.userName.textContent, 'Mira Chen <b>demo</b>')
  assert.equal(e.nameSpan.textContent, 'Mira Chen <b>demo</b>')
  assert.equal(e.avatar.textContent, 'M')
  assert.equal(e.userChip.title, 'Mira Chen <b>demo</b>')
  assert.equal(e.userChip.hidden, false)
  assert.equal(e.nameSpan.hidden, false)
  assert.equal(e.titleTail.textContent, ', your account has been suspended')
  app.profile('x'.repeat(100))
  assert.equal(e.nameSpan.textContent.length, 64)
  app.profile('   ')
  assert.equal(e.titleTail.textContent, 'Your account has been suspended')
  assert.equal(e.userChip.hidden, true)
})

test('the non-exit controls only explain that they are fiction and never close the sheet', () => {
  const app = boot()
  const { elements: e } = app
  for (const [id, phrase] of [['reviewButton', 'nothing was sent'], ['downloadButton', 'Nothing was downloaded'], ['deleteButton', 'Nothing was deleted']]) {
    e[id].click()
    assert.equal(e.toast.classList.contains('is-visible'), true)
    assert.match(e.toast.textContent, new RegExp(phrase, 'i'))
    assert.equal(e.viewSuspended.hidden, false)
    assert.equal(app.closes, 0)
  }
})

test('Sign out reaches the recovery view; View it again resets toast and focus', () => {
  const app = boot()
  const { elements: e } = app
  e.reviewButton.click()
  e.signOut.click()
  assert.equal(e.accountRoot.dataset.view, 'exited')
  assert.equal(e.topbar.hidden, true)
  assert.equal(e.viewSuspended.hidden, true)
  assert.equal(e.viewExited.hidden, false)
  assert.equal(app.document.activeElement, e.replayButton)
  assert.equal(e.toast.classList.contains('is-visible'), false)
  assert.equal(e.toast.textContent, '')
  assert.equal(e.accountRoot.getAttribute('aria-labelledby'), 'exitTitle')
  e.replayButton.click()
  assert.equal(e.viewSuspended.hidden, false)
  assert.equal(e.accountRoot.getAttribute('aria-labelledby'), 'dsh-claude-pet-account-title')
  assert.equal(app.document.activeElement, e.signOut)
})

test('Esc stages recovery, Esc again closes; Back to desktop closes; focus is trapped', () => {
  const app = boot()
  const { elements: e } = app
  e.deleteButton.focus()
  let event = e.accountRoot.dispatch('keydown', { key: 'Tab' })
  assert.equal(event.defaultPrevented, true)
  assert.equal(app.document.activeElement, e.signOut)
  event = e.accountRoot.dispatch('keydown', { key: 'Tab', shiftKey: true })
  assert.equal(event.defaultPrevented, true)
  assert.equal(app.document.activeElement, e.deleteButton)
  event = e.accountRoot.dispatch('keydown', { key: 'Escape' })
  assert.equal(event.defaultPrevented, true)
  assert.equal(event.stopped, true)
  assert.equal(e.viewExited.hidden, false)
  assert.equal(app.document.activeElement, e.replayButton)
  event = e.accountRoot.dispatch('keydown', { key: 'Tab' })
  assert.equal(app.document.activeElement, e.backButton)
  assert.equal(app.closes, 0)
  event = e.accountRoot.dispatch('keydown', { key: 'Escape' })
  assert.equal(app.closes, 1)
  e.backButton.click()
  assert.equal(app.closes, 2)
  app.pagehide()
  assert.equal(app.detaches, 1)
  assert.equal(app.timers.size, 0)
})

test('desktop account assets are local-only, packaged, and share the official Claude starburst', () => {
  const html = read('runtime/helper/account.html')
  const css = read('runtime/helper/account.css')
  const script = read('runtime/helper/account.js')
  const client = read('lib/client.js')
  const pkg = JSON.parse(read('package.json'))
  const inline = client.match(/const CLAUDE_MARK_PATH = '([^']+)'/)[1]
  const native = html.match(/<symbol id="claude-mark"[^>]*><path d="([^"]+)"/)[1]
  assert.equal(native, inline)
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'"/)
  for (const asset of ['runtime/helper/account.css', 'runtime/helper/account.html', 'runtime/helper/account.js']) {
    assert.ok(pkg.files.includes(asset), 'packed: ' + asset)
  }
  for (const source of [html, css, script]) {
    assert.doesNotMatch(source, /https?:\/\/|@import|@font-face|fetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|eval\(/)
  }
  assert.match(html, /A tiny daydream from dsh-claude-pet\. No real account is suspended\./)
  assert.match(html, /You're back\. Nothing changed\./)
})

test('the account daydream opts out of the host dialog width and height caps', () => {
  const root = read('lib/client.js').match(/^\.dsh-claude-pet-account \{[\s\S]*?^\}/m)
  assert.ok(root, 'base account rule exists')
  assert.match(root[0], /box-sizing: border-box;/)
  assert.match(root[0], /max-width: none !important;/)
  assert.match(root[0], /max-height: none !important;/)
})
