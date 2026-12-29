'use strict'

/**
 * The desktop window.
 *
 * A second, transparent, always-on-top window that lives in a process of its
 * own, so it keeps standing on the desktop while the DSH window is minimised
 * to the tray. It shows one pet and a bubble.
 *
 * The host runs a small private server on a loopback port for this window
 * alone; the port and the token arrive in the environment. Polling it is not
 * elegant, but Electron closes its own stdin as it starts, so a pipe back into
 * the app is not available, and the DSH web server proper is behind an auth
 * gate this `file://` page cannot satisfy.
 *
 * The window is a lot larger than the pet: the sprite sits near the bottom,
 * the bubble grows upwards, and the context menu opens wherever the cursor
 * is. Everything except those three regions is click-through, so a
 * four-hundred-pixel square of glass does not eat the user's desktop clicks.
 */

const { app, BrowserWindow, ipcMain, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const WINDOW_W = 400
const WINDOW_H = 460
const PET_BOTTOM = 96

// Smooth pointer following, mirroring the in-page pet: an over-damped spring
// lets the window trail a fast cursor a little, and a released window keeps
// its residual velocity long enough to glide to a stop.
const DRAG_FRAME_MS = 16
const DRAG_SPRING_K = 200
const DRAG_SPRING_C = 30
const DRAG_INERTIA_FRICTION = 5.5
const DRAG_INERTIA_MIN = 24
const DRAG_MAX_DT = 1 / 30

/** How often the window looks for a change, and how long a request may hang. */
const POLL_MS = 400
const REQUEST_TIMEOUT_MS = 4000
/** Polling that fails this many times in a row means the host is gone. */
const MAX_MISSES = 60

const HOST_PORT = String(process.env.DSH_CLAUDE_PET_PORT || '')
const HOST_TOKEN = String(process.env.DSH_CLAUDE_PET_TOKEN || '')
const HOST_BASE = HOST_PORT === '' ? '' : 'http://127.0.0.1:' + HOST_PORT

const POSITION_FILE = String(process.env.DSH_CLAUDE_PET_WINDOW_FILE || '')

// A transparent layered window on Windows picks up black edges and flickers
// under DWM compositing unless the GPU path is taken out of it. The same is
// true of the GPU sandbox, which also trips on some driver versions.
if (process.platform === 'win32') {
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-gpu-sandbox')
}

app.setName('dsh-claude-pet')

let win = null
let accountWin = null
let interactive = false
let drag = null
let dragTimer = null
let quitting = false

// ---------------------------------------------------------------------------
// The private server
// ---------------------------------------------------------------------------

let stateVersion = -1
let misses = 0
let pollTimer = null

/** Messages that arrived before the page could receive them. */
const pending = []

function deliver(message) {
  if (win === null || win.isDestroyed()) return false
  // A page that is still loading cannot receive; queue instead of dropping,
  // because the version would otherwise advance past the message it never got.
  if (win.webContents.isLoading()) {
    pending.push(message)
    return false
  }
  win.webContents.send('pet:message', message)
  return true
}

function flushPending() {
  if (win === null || win.isDestroyed() || win.webContents.isLoading()) return
  const queued = pending.splice(0)
  for (const message of queued) win.webContents.send('pet:message', message)
}

async function request(pathname, method) {
  const response = await fetch(HOST_BASE + pathname, {
    method: method || 'GET',
    headers: { 'x-pet-token': HOST_TOKEN },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error('HTTP ' + String(response.status))
  return response.json()
}

async function pollState() {
  if (HOST_BASE === '') return
  try {
    const data = await request('/state')
    misses = 0
    if (data !== null && typeof data === 'object' && data.version !== stateVersion) {
      console.log('[dsh-claude-pet] state v' + String(data.version) + ': ' + JSON.stringify(data.pet))
      // Turning the daydream off in Settings should end an already-open one,
      // not merely stop the next double-click. The pet window may be hidden
      // behind the sheet, so `pet:set-visible` alone is not enough here.
      if (accountWin !== null && (data.pet === null || typeof data.pet !== 'object' || data.pet.accountEgg !== true)) {
        closeAccountWindow()
      }
      // Only remember the version once the page has it, or a message sent
      // while the page was loading would be lost for good.
      if (deliver({ type: 'state', pet: data.pet })) stateVersion = data.version
      else stateVersion = -1
    }
  } catch {
    misses += 1
    // The host is gone (quit, reloaded, crashed). Nothing will ever answer
    // again, so the window closes rather than lingering on the desktop.
    if (misses >= MAX_MISSES) {
      console.log('[dsh-claude-pet] host unreachable; quitting')
      quitting = true
      app.quit()
      return
    }
  }
  if (pollTimer !== null) clearTimeout(pollTimer)
  pollTimer = setTimeout(() => {
    pollTimer = null
    pollState()
  }, POLL_MS)
}

async function askBalance() {
  if (HOST_BASE === '') {
    deliver({ type: 'balance', result: { kind: 'failed', message: 'no host' } })
    return
  }
  try {
    deliver({ type: 'balance', result: await request('/balance', 'POST') })
  } catch (error) {
    deliver({
      type: 'balance',
      result: { kind: 'failed', message: error instanceof Error ? error.message : String(error) },
    })
  }
}

function readPosition() {
  try {
    const raw = JSON.parse(fs.readFileSync(POSITION_FILE, 'utf8'))
    if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      return { x: Math.round(raw.x), y: Math.round(raw.y) }
    }
  } catch {
    // First run, or the file was removed: fall through to the default spot.
  }
  const { workArea } = screen.getPrimaryDisplay()
  return {
    x: workArea.x + workArea.width - WINDOW_W - 40,
    y: workArea.y + workArea.height - WINDOW_H - 20,
  }
}

function savePosition(bounds) {
  if (POSITION_FILE === '') return
  try {
    fs.mkdirSync(path.dirname(POSITION_FILE), { recursive: true })
    fs.writeFileSync(POSITION_FILE, JSON.stringify({ x: bounds.x, y: bounds.y }))
  } catch (error) {
    console.error('[dsh-claude-pet] cannot save the window position', error)
  }
}

/** Keeps at least part of the window on a real monitor after a drag. */
function clampToDisplaysRaw(x, y) {
  const displays = screen.getAllDisplays()
  const fits = displays.some((display) => {
    const area = display.workArea
    return (
      x + WINDOW_W > area.x + 24 &&
      x < area.x + area.width - 24 &&
      y + WINDOW_H > area.y + 24 &&
      y < area.y + area.height - 24
    )
  })
  if (fits) return { x, y }
  const { workArea } = screen.getPrimaryDisplay()
  return {
    x: Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - WINDOW_W),
    y: Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - WINDOW_H),
  }
}

function clampToDisplays(x, y) {
  const point = clampToDisplaysRaw(x, y)
  return { x: Math.round(point.x), y: Math.round(point.y) }
}

function stopDragFrame() {
  if (dragTimer !== null) {
    clearTimeout(dragTimer)
    dragTimer = null
  }
}

function dragTick() {
  dragTimer = null
  if (win === null || win.isDestroyed() || drag === null) return
  const now = Date.now()
  const dt = Math.min((now - drag.lastTime) / 1000, DRAG_MAX_DT)
  drag.lastTime = now
  if (drag.moved) {
    if (drag.released) {
      const decay = Math.exp(-DRAG_INERTIA_FRICTION * dt)
      drag.vx *= decay
      drag.vy *= decay
      drag.x += drag.vx * dt
      drag.y += drag.vy * dt
    } else {
      drag.vx += ((drag.targetX - drag.x) * DRAG_SPRING_K - drag.vx * DRAG_SPRING_C) * dt
      drag.vy += ((drag.targetY - drag.y) * DRAG_SPRING_K - drag.vy * DRAG_SPRING_C) * dt
      drag.x += drag.vx * dt
      drag.y += drag.vy * dt
    }
    drag.ticked = true
    const point = clampToDisplaysRaw(drag.x, drag.y)
    if (Math.abs(point.x - drag.x) > 0.01) drag.vx = 0
    if (Math.abs(point.y - drag.y) > 0.01) drag.vy = 0
    drag.x = point.x
    drag.y = point.y
    win.setPosition(Math.round(point.x), Math.round(point.y))
  }
  if (drag.released && Math.hypot(drag.vx, drag.vy) < DRAG_INERTIA_MIN) {
    drag = null
    savePosition(win.getBounds())
    return
  }
  if (drag !== null) dragTimer = setTimeout(dragTick, DRAG_FRAME_MS)
}

function ensureDragFrame() {
  if (dragTimer === null && drag !== null) {
    drag.lastTime = Date.now()
    dragTimer = setTimeout(dragTick, DRAG_FRAME_MS)
  }
}

/**
 * Click-through is one flag, and Electron has no getter for it, so the value
 * is mirrored here. `forward` is what keeps pointer movement arriving while
 * the window is transparent to the mouse, which is the only way the page can
 * tell when the cursor has come back over the pet.
 */
function setInteractive(next) {
  if (win === null || win.isDestroyed() || interactive === next) return
  interactive = next
  win.setIgnoreMouseEvents(!next, { forward: true })
}

function keepOnTop() {
  if (win === null || win.isDestroyed()) return
  win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver')
}

function createWindow() {
  const position = clampToDisplays(readPosition().x, readPosition().y)

  win = new BrowserWindow({
    width: WINDOW_W,
    height: WINDOW_H,
    x: position.x,
    y: position.y,
    show: false,
    useContentSize: true,
    enableLargerThanScreen: true,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: true,
    title: 'Claude Pet',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  })

  win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.webContents.setBackgroundThrottling(false)
  // The menu is ours; a native one would draw stock chrome over a custom pet.
  win.webContents.on('context-menu', (event) => event.preventDefault())

  win.loadFile(path.join(__dirname, 'index.html'))
  win.webContents.on('did-finish-load', () => {
    // A state may already have arrived while the page was loading; polling
    // again here is what makes the first frame show the right thing.
    flushPending()
    pollState()
  })

  win.once('ready-to-show', () => {
    // Not shown here: the page decides. It asks the host whether she belongs
    // on the desktop at all, and only then calls `pet:set-visible` —showing
    // first and hiding a frame later would flash her over the user's window.
    setInteractive(false)
  })

  win.on('closed', () => {
    stopDragFrame()
    drag = null
    win = null
  })

  // Two watchdogs, because the compositor demotes an always-on-top window on
  // its own schedule (a game going full screen, a workspace switch, a shell
  // restart), and a pet that has sunk behind the desktop is simply gone.
  const topTimer = setInterval(keepOnTop, 1000)
  const taskbarTimer = setInterval(() => {
    if (win === null || win.isDestroyed()) return
    if (process.platform === 'win32') win.setSkipTaskbar(true)
  }, 3000)
  win.on('closed', () => {
    clearInterval(topTimer)
    clearInterval(taskbarTimer)
  })
}

function closeAccountWindow() {
  if (accountWin === null || accountWin.isDestroyed()) {
    accountWin = null
    return
  }
  const closing = accountWin
  accountWin = null
  closing.close()
}

/**
 * The desktop pet's daydream, opened by double-clicking Balance in its menu.
 * This is a separate, opaque sheet rather than a resized transparent pet
 * window: a full page needs ordinary mouse handling, scrollbars and a real
 * focused window. Nothing here talks to an account service; only the display
 * name comes from the local host.
 */
async function openAccountWindow() {
  if (accountWin !== null && !accountWin.isDestroyed()) {
    accountWin.show()
    accountWin.focus()
    return
  }
  let target = screen.getPrimaryDisplay()
  if (win !== null && !win.isDestroyed()) {
    try {
      target = screen.getDisplayMatching(win.getBounds())
    } catch {
      // A display list can change between a drag and this call.
    }
  }
  const area = target.bounds
  const sheet = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    show: false,
    useContentSize: true,
    frame: false,
    transparent: false,
    backgroundColor: '#f8f5ef',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: true,
    title: 'Claude Account Center',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  })
  accountWin = sheet
  sheet.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver')
  sheet.webContents.on('context-menu', (event) => event.preventDefault())
  sheet.on('closed', () => {
    if (accountWin === sheet) accountWin = null
  })
  let pageReady = false
  let pendingName = null
  const deliverProfile = (value) => {
    if (accountWin !== sheet || sheet.isDestroyed()) return
    const name = typeof value === 'string' ? value : ''
    if (!pageReady) {
      pendingName = name
      return
    }
    sheet.webContents.send('account:profile', name)
  }
  request('/profile', 'GET')
    .then((data) => deliverProfile(data && typeof data.name === 'string' ? data.name : ''))
    .catch(() => deliverProfile(''))
  try {
    // Never hold the sheet hostage to a slow profile lookup: the impersonal
    // title is a complete first frame, and a late name can arrive after it.
    await sheet.loadFile(path.join(__dirname, 'account.html'))
    if (accountWin !== sheet || sheet.isDestroyed()) return
    pageReady = true
    sheet.webContents.send('account:profile', pendingName === null ? '' : pendingName)
    sheet.show()
    sheet.focus()
  } catch (error) {
    if (accountWin === sheet) closeAccountWindow()
    console.error('[dsh-claude-pet] account daydream could not open', error)
  }
}

ipcMain.on('pet:interactive', (_event, next) => {
  setInteractive(next === true)
})

ipcMain.on('pet:drag-start', () => {
  if (win === null || win.isDestroyed()) return
  stopDragFrame()
  const bounds = win.getBounds()
  drag = {
    cursor: screen.getCursorScreenPoint(),
    bounds,
    x: bounds.x,
    y: bounds.y,
    targetX: bounds.x,
    targetY: bounds.y,
    vx: 0,
    vy: 0,
    moved: false,
    released: false,
    ticked: false,
    lastTime: 0,
  }
})

ipcMain.on('pet:drag-move', () => {
  if (win === null || win.isDestroyed() || drag === null || drag.released) return
  const cursor = screen.getCursorScreenPoint()
  const next = clampToDisplaysRaw(
    drag.bounds.x + (cursor.x - drag.cursor.x),
    drag.bounds.y + (cursor.y - drag.cursor.y),
  )
  drag.targetX = next.x
  drag.targetY = next.y
  drag.moved = true
  ensureDragFrame()
})

ipcMain.on('pet:drag-end', () => {
  if (win === null || win.isDestroyed() || drag === null || drag.released) return
  if (!drag.moved) {
    drag = null
    stopDragFrame()
    savePosition(win.getBounds())
    return
  }
  if (!drag.ticked) {
    // The press was released before even one animation frame ran: land on
    // the pointer's final target instead of leaving her at the start.
    win.setPosition(Math.round(drag.targetX), Math.round(drag.targetY))
    drag = null
    stopDragFrame()
    savePosition(win.getBounds())
    return
  }
  drag.released = true
  ensureDragFrame()
})

ipcMain.on('pet:set-visible', (_event, next) => {
  if (win === null || win.isDestroyed()) return
  if (next === true) {
    keepOnTop()
    win.showInactive()
    console.log('[dsh-claude-pet] shown at ' + JSON.stringify(win.getBounds()))
  } else {
    closeAccountWindow()
    setInteractive(false)
    win.hide()
    console.log('[dsh-claude-pet] hidden')
  }
})

ipcMain.on('pet:ask', (_event, what) => {
  if (what === 'balance') askBalance()
  else if (what === 'account') openAccountWindow()
  else pollState()
})

ipcMain.on('account:close', () => {
  closeAccountWindow()
})

ipcMain.on('pet:quit', () => {
  quitting = true
  app.quit()
})

ipcMain.on('pet:log', (_event, message) => {
  console.log('[dsh-claude-pet] ' + String(message))
})

const primary = app.requestSingleInstanceLock()
if (!primary) {
  console.log('[dsh-claude-pet] another desktop window is already running; leaving it alone')
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win !== null && !win.isDestroyed()) keepOnTop()
  })

  app.whenReady().then(() => {
    console.log('[dsh-claude-pet] electron ready')
    createWindow()
  })

  app.on('window-all-closed', () => {
    console.log('[dsh-claude-pet] all windows closed')
    if (!quitting) app.quit()
  })
}
