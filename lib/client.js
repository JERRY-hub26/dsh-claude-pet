/**
 * Client half of the Claude pet.
 *
 * She is a single additive occupant of `shell.overlay`: the frame-wide,
 * click-through floating layer the shell already provides outside every
 * column's scroll container. Everything she does is either a CSS animation or
 * a push from a service we subscribe to — dynamic packages have no
 * `setTimeout`/`setInterval`, so timers go through `ctx.timer`.
 *
 * Why nested boxes instead of one element:
 * two animations that both animate `transform` on the same element do not
 * compose — the later one simply wins. Giving each transform its own element
 * lets breathing, weight-shifting, the posture readjust and the writing hand
 * run on independent periods, so their sum never visibly repeats.
 *
 *   .dsh-claude-pet           placement + drag target (fixed, no transform)
 *   .dsh-claude-pet__shadow   static ground shadow, outside the animated subtree
 *   .dsh-claude-pet__shift    rare posture readjust   (19.7s)
 *   .dsh-claude-pet__sway     slow weight shift       (7.3s)
 *   .dsh-claude-pet__bob      breathing               (4.4s)
 *   .dsh-claude-pet__write    the writing hand        (working only, ~1.5s)
 *   .dsh-claude-pet__poke     one-shot reaction to a poke
 *   .dsh-claude-pet__figure   the sprite + blink      (9.2s, 3 uneven blinks)
 *
 * Every dimension she draws at comes from two custom properties on the outer
 * box (`--dsh-cp-w` / `--dsh-cp-h`), so the size slider is a pure style change
 * — no re-measure, no second sprite, nothing to keep in sync.
 *
 * Three deliberate constraints, all learned the hard way:
 *
 * 1. No `filter` anywhere. A drop shadow used to hang off the sprite, which
 *    was stable until the boxes above it started animating `transform`: a
 *    filtered element under an animating, composited ancestor has to be
 *    re-rasterised every frame, and the blur visibly popped between two
 *    states. The soft shadow is now a plain radial gradient on a static
 *    sibling — zero filters in the tree, nothing left to re-rasterise.
 * 2. The blink runs on `step-end`. `background-position` interpolates by
 *    default, so a frame swap could be caught mid-sweep and read as a
 *    horizontal smear; `step-end` holds each frame and swaps instantly.
 * 3. No `will-change`. It promotes a layer permanently and grows the repaint
 *    area for a widget this small; the animations are cheap without it.
 *
 * ---
 *
 * ## Reading her mood (P2)
 *
 * There is no single "the agent is busy" flag to read, so the pose is derived
 * from two sources that answer different halves of the question:
 *
 * - **Which session, and is it running.** `ctx.sessions.list` is an
 *   `ObservableSnapshot<SessionListState>`; every row carries `running` and the
 *   local `retainedBy` counters. `retainedBy.mainView > 0` marks the session
 *   actually displayed in the main column — the same predicate the shell's own
 *   session list uses (it must be `retainedBy`, not a private selection field:
 *   `UiWorkspace.selection` is private and not on the injected interface).
 *
 * - **Whether she is writing or running a tool.** `running` alone cannot
 *   separate "thinking" from "using tools", and neither `SessionStatus` nor
 *   `SessionSnapshot` has such a field. The Conversation layer does: the chat
 *   target's snapshot carries a `legacy` slice with `partial` (the assistant
 *   message currently streaming) and `runningCalls` (tool calls with no result
 *   yet), and each running call names its `phase`:
 *
 *     phase 'preparing'  the model is still streaming that call's arguments
 *     phase 'start'      the tool is really executing
 *
 *   That `phase` is the only signal that separates the two, which is why this
 *   reads the Conversation service rather than the raw session event window
 *   (the event window only says `tool/call` happened, not whether the model
 *   has finished describing the call).
 *
 * So the pose is:
 *
 *   a tool call is executing           -> working   (quill)
 *   assistant text is streaming        -> working   (quill)
 *   turn open but nothing out yet, or
 *     a call still being prepared      -> thinking  (magnifier)
 *   otherwise                          -> idle      (the book, and blinking)
 *
 * `running` from the list is OR-ed in, because a window we attached to
 * mid-turn may not contain the `turn/start` that opened it.
 *
 * ---
 *
 * ## Turning her on and off, and shaping her (P3/P4)
 *
 * Three affordances, all obvious and none hidden:
 *
 * - **On her**: a close button that appears when the pointer is over her.
 *   Hiding is the one destructive-ish action, so it is the one thing that
 *   waits for a deliberate hover.
 * - **Settings → General**: a short row with the two switches that matter
 *   day to day, for people who never open anything else.
 * - **Settings → Claude Pet**: a page of her own in the settings sidebar
 *   (`settings.section`), with a graphical picker for size, the corner she
 *   docks to, the margins, and which surface she appears on. That page is the
 *   only place a hidden pet can be found again, which is exactly why it exists
 *   rather than a "click three times to toggle" gesture.
 *
 * ## Which surface she is on
 *
 * The desktop app injects a `dshDesktop` bridge global into the page it hosts;
 * a plain browser opened against `dsh web` does not have it. That global is the
 * whole test, and it is the same one the shell itself uses (`'dshDesktop' in
 * globalThis` appears in ui-settings-general, ui-chat and file-actions). It
 * means "仅桌面端 / 仅网页端" is decided locally with no server round-trip and
 * no configuration to keep in sync.
 *
 * Preferences live in `localStorage` under one key. There is no plugin
 * configuration service to write to from the client half, and a pet's
 * position is per-browser anyway — the same reason the shell persists its own
 * view state locally.
 */

/** Pose ids, also used verbatim as the `data-mode` attribute value. */
const MODE_IDLE = 'idle'
const MODE_THINKING = 'thinking'
const MODE_WORKING = 'working'

/** Namespace for anything registered into the shell (settings row, page, icon). */
const NS = 'dsh-claude-pet'

/**
 * A breadcrumb trail for the browser console.
 *
 * Silence is the failure mode this plugin is worst at: the module loader
 * swallows a failed entry's error, so "nothing appeared" and "nothing ran"
 * look identical from the outside. Each landmark below is pushed as it is
 * reached, which turns that ambiguity into a single comparison — the last
 * landmark recorded is where it stopped.
 */
const TRACE = []
window.__dshClaudePetTrace = TRACE
TRACE.push('module:evaluated')

window.__ModuleLoader__.load({
  id: 'dsh-claude-pet',
  factory(require) {
    TRACE.push('factory:enter')
    const React = require('react')
    const h = React.createElement
    const { useSyncExternalStore } = React

    /** Where the engine mounts this package's `./assets/*` exports. */
    const ASSET_BASE = '/plugins/dsh-claude-pet/assets/'

    /**
     * The host half's local API.
     *
     * Same origin as the page, so no CORS and no token of its own: it answers
     * "what is the current provider" and "what does the balance say", both of
     * which only the host can know, plus the snapshot that tells the desktop
     * window whether to stand up.
     */
    const API_BASE = '/dsh-claude-pet-api'

    /**
     * Drawn size at 100%. The sprites are 360x402 single frames, so the base
     * box keeps that ratio; every other size is this multiplied by the
     * preference, and the stylesheet reads the result off two custom
     * properties rather than re-deriving anything.
     */
    const BASE_WIDTH = 120
    const BASE_HEIGHT = 134

    /** The size slider's range, in percent of the base box. */
    const SIZE_MIN = 60
    const SIZE_MAX = 200
    const SIZE_DEFAULT = 100

    /** Liquid-glass intensity, 0..100. Zero keeps the flat, high-contrast look. */
    const GLASS_MIN = 0
    const GLASS_MAX = 100
    const GLASS_DEFAULT = 65

    /** Keeps her fully inside the viewport when dragged or clamped. */
    const EDGE_MARGIN = 4

    /** Where she docks by default, and how far in from the edges. */
    const CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left']
    const CORNER_DEFAULT = 'bottom-right'
    const MARGIN_X_DEFAULT = 24
    const MARGIN_Y_DEFAULT = 104

    /** How far in from the top a top-docked pet should start. */
    const MARGIN_Y_TOP_DEFAULT = 24

    /** `display` values: which surface she is allowed to appear on. */
    const DISPLAYS = ['both', 'desktop', 'web', 'none']
    const DISPLAY_DEFAULT = 'both'

    /** Longest name the settings field accepts, in characters. */
    const NAME_MAX = 16

    /**
     * The forms she can wear.
     *
     * Every form is drawn at the same *width*, not the same height: the chibi
     * is nearly square, the two grown-up forms are tall and narrow, and
     * matching heights would leave them looking like a sliver of a person next
     * to the chibi. `aspect` is height ÷ width of the drawing, so the box
     * grows upward for the taller forms.
     *
     * `thinking` and `working` may be missing: a form that has no prop art yet
     * simply keeps her idle sprite instead of going blank.
     */
    const SKINS = {
      q: {
        label: 'skin.q',
        idle: 'idle-sheet.png',
        thinking: 'think.png',
        working: 'work.png',
        aspect: BASE_HEIGHT / BASE_WIDTH,
      },
      youth: {
        label: 'skin.youth',
        idle: 'youth-idle-sheet.png',
        thinking: 'youth-think.png',
        working: 'youth-work.png',
        aspect: 551 / 360,
      },
      adult: {
        label: 'skin.adult',
        idle: 'adult-idle-sheet.png',
        thinking: 'adult-think.png',
        working: 'adult-work.png',
        aspect: 521 / 360,
      },
    }

    /** Order shown in the settings picker. */
    const SKIN_IDS = ['q', 'youth', 'adult']

    // ---------------------------------------------------------------------
    // A minimal external store.
    //
    // Everything the pet renders is pushed from `apply` (service
    // subscriptions, timers) rather than owned by the component tree, so the
    // state lives outside React and the components read it with
    // `useSyncExternalStore`. One store per concern keeps re-renders honest:
    // the bubble text does not re-render the sprite, and a drag frame does not
    // re-render the bubble.
    // ---------------------------------------------------------------------

    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        get: () => value,
        set(next) {
          if (Object.is(next, value)) return
          value = next
          for (const listener of [...listeners]) listener()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        getSnapshot: () => value,
      }
    }

    /** Which pose she is in. */
    const poseStore = createStore(MODE_IDLE)
    /** Bumped on every poke; the figure is keyed on it so the animation replays. */
    const pokeStore = createStore(0)
    /** `{ text, sub, tone, nonce }`; `text === null` means the bubble is hidden. */
    const bubbleStore = createStore({ text: null, sub: null, tone: 'plain', nonce: 0 })
    /** The user's preferences, persisted under one key. */
    const settingsStore = createStore({
      enabled: true,
      chatter: true,
      size: SIZE_DEFAULT,
      corner: CORNER_DEFAULT,
      marginX: MARGIN_X_DEFAULT,
      marginY: MARGIN_Y_DEFAULT,
      display: DISPLAY_DEFAULT,
      /** Empty means "use the default name from the dictionary". */
      name: '',
      /** Keep a second, desktop-level window on screen when the app is minimised. */
      desktopPet: true,
      /** Which form she wears. */
      skin: 'q',
      /** Liquid-glass intensity, 0..100. */
      glass: GLASS_DEFAULT,
      /** Follow the reasoning level: pick the form per level. Off by default. */
      effortSkin: false,
      /** { [effortId]: skinId } — only the levels the user actually assigned. */
      effortSkins: {},
      /** Set only by dragging; while set it wins over the corner. */
      position: null,
    })
    /** The form actually drawn: the picker choice, unless a reasoning level overrides it. */
    const skinStore = createStore('q')
    /** What the model says it can do: . */
    const effortStore = createStore({ levels: [], current: null })
    /** Active locale id, kept in sync with the shell's locale service. */
    const localeStore = createStore('en')

    /**
     * What the host can offer on this machine.
     *
     * `electron: null` means "not asked yet" — the settings copy stays
     * optimistic until the first report comes back, so a slow host never
     * flashes a warning at someone whose desktop window works fine.
     */
    const supportStore = createStore({ electron: null, state: 'unknown' })
    /**
     * Which face the glass wears. DSH 0.3 lets the user pick Light or Dark
     * inside the app, independently of the OS, so `prefers-color-scheme` is
     * only the fallback for shells that do not publish `ctx.theme`.
     * The two shell roots carry this as `data-dsh-cp-theme`; the stylesheet
     * keys its light rules on that marker.
     */
    function systemColorScheme() {
      return typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
    }
    const themeStore = createStore(systemColorScheme())

    const STORAGE_KEY = 'dsh-claude-pet.settings'

    function clampSize(value) {
      if (!Number.isFinite(value)) return SIZE_DEFAULT
      return Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(value)))
    }

    function clampGlass(value) {
      if (!Number.isFinite(value)) return GLASS_DEFAULT
      return Math.min(GLASS_MAX, Math.max(GLASS_MIN, Math.round(value)))
    }

    /** Drawn box for a size preference. */
    function metricsOf(size, skin) {
      const form = skin === undefined ? SKINS.q : skin
      const scale = clampSize(size) / 100
      const w = Math.round(BASE_WIDTH * scale)
      return { w, h: Math.round(w * form.aspect) }
    }

    /**
     * Recomputes the drawn form.
     *
     * The reasoning-level map only wins for levels the user actually filled
     * in; an empty cell keeps whichever form was picked by hand.
     */
    function syncSkin() {
      const settings = settingsStore.get()
      const level = effortStore.get().current
      const mapped = settings.effortSkin && level !== null ? settings.effortSkins[level] : undefined
      const next = isSkin(mapped) ? mapped : isSkin(settings.skin) ? settings.skin : "q"
      if (skinStore.get() !== next) skinStore.set(next)
    }

    /** The form to draw right now, with the chibi as the fallback. */
    function currentForm() {
      const id = skinStore.get()
      return Object.prototype.hasOwnProperty.call(SKINS, id) ? SKINS[id] : SKINS.q
    }

    function isCorner(value) {
      return CORNERS.indexOf(value) >= 0
    }

    function isDisplay(value) {
      return DISPLAYS.indexOf(value) >= 0
    }

    function isSkin(value) {
      return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SKINS, value)
    }

    // ---------------------------------------------------------------------
    // Alpha hit testing for the sprite
    //
    // The pet occupies a rectangular box, but the drawing inside it has
    // transparent margins (especially around hair and the tall forms). A CSS
    // cursor on the box would show the grab hand even when the pointer is on
    // empty space, so sample the sprite's alpha channel instead.
    // ---------------------------------------------------------------------
    const hitMasks = new Map()
    const HIT_ALPHA = 24

    function loadHitMask(file, frames) {
      const key = file + '|' + frames
      const cached = hitMasks.get(key)
      if (cached) return cached
      const entry = { state: 'loading', alpha: null, width: 0, height: 0 }
      hitMasks.set(key, entry)
      const img = new Image()
      img.decoding = 'async'
      img.onload = () => {
        try {
          const frameW = Math.max(1, Math.floor(img.naturalWidth / frames))
          const frameH = Math.max(1, img.naturalHeight)
          const canvas = document.createElement('canvas')
          canvas.width = frameW
          canvas.height = frameH
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          if (ctx === null) {
            entry.state = 'error'
            return
          }
          ctx.drawImage(img, 0, 0, frameW, frameH, 0, 0, frameW, frameH)
          const pixels = ctx.getImageData(0, 0, frameW, frameH).data
          const alpha = new Uint8Array(frameW * frameH)
          for (let i = 0, p = 3; i < alpha.length; i++, p += 4) alpha[i] = pixels[p]
          entry.alpha = alpha
          entry.width = frameW
          entry.height = frameH
          entry.state = 'ready'
        } catch {
          entry.state = 'error'
        }
      }
      img.onerror = () => {
        entry.state = 'error'
      }
      img.src = ASSET_BASE + file
      return entry
    }

    function warmHitMasks(form) {
      loadHitMask(form.idle, 2)
      loadHitMask(form.thinking ?? form.idle, 1)
      loadHitMask(form.working ?? form.idle, 1)
    }

    function figureSprite(mode, form) {
      if (mode === 'thinking') return { file: form.thinking ?? form.idle, frames: 1 }
      if (mode === 'working') return { file: form.working ?? form.idle, frames: 1 }
      return { file: form.idle, frames: 2 }
    }

    function isPointOnFigure(clientX, clientY, element) {
      const rect = element.getBoundingClientRect()
      if (
        clientX < rect.left ||
        clientY < rect.top ||
        clientX >= rect.right ||
        clientY >= rect.bottom
      ) {
        return false
      }
      const sprite = figureSprite(poseStore.get(), currentForm())
      const mask = loadHitMask(sprite.file, sprite.frames)
      // Before the alpha mask is decoded, be conservative and allow the whole
      // box so the pet remains draggable on its first frame.
      if (mask.state !== 'ready' || mask.alpha === null) return true
      const x = Math.min(
        mask.width - 1,
        Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * mask.width)),
      )
      const y = Math.min(
        mask.height - 1,
        Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * mask.height)),
      )
      return mask.alpha[y * mask.width + x] > HIT_ALPHA
    }

    function setHoverState(element, onFigure) {
      const next = onFigure ? 'true' : 'false'
      if (element.dataset.overPet !== next) element.dataset.overPet = next
    }

    function isInsideControl(target) {
      return (
        target !== null &&
        typeof target.closest === 'function' &&
        target.closest('.dsh-claude-pet__bubble, .dsh-claude-pet__menu, .dsh-claude-pet__close') !== null
      )
    }

    function readStoredSettings() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
        if (raw === null) return undefined
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return undefined
        // Field by field, so a value written by an older build (or by hand)
        // can never put the component into a state its own CSS has no rule
        // for. Anything that does not check out keeps its default.
        const next = { ...settingsStore.get() }
        if (typeof parsed.enabled === 'boolean') next.enabled = parsed.enabled
        if (typeof parsed.chatter === 'boolean') next.chatter = parsed.chatter
        if (Number.isFinite(parsed.size)) next.size = clampSize(parsed.size)
        if (Number.isFinite(parsed.glass)) next.glass = clampGlass(parsed.glass)
        if (isCorner(parsed.corner)) next.corner = parsed.corner
        if (Number.isFinite(parsed.marginX)) next.marginX = Math.round(parsed.marginX)
        if (Number.isFinite(parsed.marginY)) next.marginY = Math.round(parsed.marginY)
        if (isDisplay(parsed.display)) next.display = parsed.display
        if (typeof parsed.name === 'string') next.name = parsed.name.slice(0, NAME_MAX)
        if (typeof parsed.desktopPet === 'boolean') next.desktopPet = parsed.desktopPet
        if (isSkin(parsed.skin)) next.skin = parsed.skin
        if (typeof parsed.effortSkin === 'boolean') next.effortSkin = parsed.effortSkin
        if (parsed.effortSkins !== null && typeof parsed.effortSkins === 'object') {
          const map = {}
          for (const [key, value] of Object.entries(parsed.effortSkins)) {
            if (typeof key === 'string' && isSkin(value)) map[key] = value
          }
          next.effortSkins = map
        }
        if (
          parsed.position !== null &&
          typeof parsed.position === 'object' &&
          Number.isFinite(parsed.position.x) &&
          Number.isFinite(parsed.position.y)
        ) {
          next.position = { x: parsed.position.x, y: parsed.position.y }
        }
        return next
      } catch {
        // Private mode, a disabled store, or hand-edited junk: defaults win.
        return undefined
      }
    }

    function writeStoredSettings(value) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
      } catch {
        // Persisting is a nicety; losing it must never break the pet.
      }
    }

    /** Applies a patch, re-renders, and (by default) persists it. */
    function updateSettings(patch, options) {
      const next = { ...settingsStore.get(), ...patch }
      settingsStore.set(next)
      if (options?.persist !== false) writeStoredSettings(next)
    }

    /** Writes whatever is in the store right now — used to settle a slider. */
    function persistSettings() {
      writeStoredSettings(settingsStore.get())
    }

    // ---------------------------------------------------------------------
    // Which surface is this?
    // ---------------------------------------------------------------------

    /**
     * True inside the desktop app's window.
     *
     * The desktop host injects a `dshDesktop` bridge into the page before the
     * app boots; `dsh web` in a plain browser never does. Read as a property
     * test (`'x' in globalThis`) rather than a value test, because that is
     * what the shell's own code does — the object is always truthy when the
     * key exists, and the key is the actual signal.
     */
    function onDesktopSurface() {
      return 'dshDesktop' in globalThis
    }

    /** Whether a `display` preference allows her out on this surface. */
    function allowedHere(display) {
      if (display === 'none') return false
      if (display === 'desktop') return onDesktopSurface()
      if (display === 'web') return !onDesktopSurface()
      return true
    }

    /**
     * Why she is not on screen, phrased for the settings page.
     *
     * Returns null when she is visible. Split out from `allowedHere` so the
     * page can name the single cause instead of showing both switches as if
     * either one might be it.
     */
    function hiddenReason(settings) {
      if (!settings.enabled) return 'enabled'
      if (!allowedHere(settings.display)) return 'display'
      return null
    }

    /** What the user calls her: their word for it, else the dictionary's. */
    function petName(settings) {
      const chosen = typeof settings.name === 'string' ? settings.name.trim() : ''
      return chosen === '' ? t('pet.defaultName') : chosen
    }

    /** One wallet as "¥12.34", keeping the currency when it has no symbol. */
    function moneyLabel(wallet) {
      const currency = typeof wallet?.currency === 'string' ? wallet.currency : ''
      const symbol = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : currency === '' ? '' : currency + ' '
      return symbol + String(wallet?.total ?? '')
    }

    // ---------------------------------------------------------------------
    // Copy.
    //
    // Two kinds of text live here. The settings chrome and tooltips are UI
    // copy and belong to the shell's language; the spoken lines are the
    // character's own voice and were written in Chinese on the phone client,
    // so they are carried over verbatim and translated rather than rewritten.
    // ---------------------------------------------------------------------

    const DICT = {
      zh: {
        'settings.title': 'Claude 宠物',
        'settings.show': '显示她',
        'settings.showHint': '在页面角落显示这个小小的学习伙伴。',
        'settings.chatter': '碎碎念',
        'settings.chatterHint': '她偶尔会念一句自己的台词。',
        'settings.reset': '放回默认位置',
        'settings.resetHint': '拖动会改变她的位置，这里可以复位。',
        'settings.moreHint': '大小、停靠角和显示位置在「设置 › Claude 宠物」里。',

        'panel.subtitle': '角落里的学习伙伴。这里的改动立刻生效。',
        'panel.appearance': '外观',
        'panel.effort': '按强度换形象',
        'field.skinDefault': '默认',
        'effort.current': '当前',
        'panel.advanced': '高级选项',
        'panel.artNote': '人物形象素材来自网络，原作者不详，权利归原作者所有；如您是作者且不希望被使用，请联系删除或替换。',
        'field.position': '位置',
        'settings.resetConfirm': '再点一次，确认复位',
        'panel.behaviour': '行为',
        'panel.actions': '快捷操作',

        'field.size': '大小',
        'field.sizeHint': '拖动滑杆，角落里的她会立刻变化。',
        'field.glass': '玻璃效果强度',
        'field.glassHint': '往左更清晰，往右更通透；0 就是关闭玻璃效果。',
        'field.corner': '停靠位置',
        'field.cornerHint': '点一个角，她就贴过去。',
        'field.marginX': '水平边距',
        'field.marginY': '垂直边距',
        'field.display': '显示位置',
        'field.displayHint': '选择她出现在哪种窗口里。',
        'field.chatter': '碎碎念',
        'field.chatterHint': '每隔半分钟左右念一句台词，不打扰你。',
        'skin.q': 'Q版',
        'skin.youth': '青年版',
        'skin.adult': '成年版',
        'field.skin': '形象',
        'field.skinHint': '换一个她。三个形象的动作是一样的。',
        'field.effortSkin': '按推理强度换形象',
        'field.effortSkinHint': '开启后，可以给每个强度指定形象；没指定的仍用上面的选择。',
        'field.effortSkinEmpty': '当前模型没有报告可选强度，这一项暂时用不上。',
        'field.name': '她的名字',
        'field.nameHint': '你想怎么叫她，就写在这里。留空时叫「Claude」。',
        'field.namePlaceholder': 'Claude',
        'field.desktopPet': '桌面浮窗',
        'field.desktopPetHint': '把这个窗口最小化后，她还留在桌面上。',
        'desktop.unavailable': '桌面浮窗只有桌面版才有；网页版里这一项不起作用。',
        'desktop.downloadingElectron':
          '正在下载 Electron（第一次用到桌面浮窗，约 100 MB）。装好会自己出现，不用重启。',
        'desktop.needsElectron':
          'Electron 没能自动下载，多半是网络问题。装过 dsh-pet 的机器上通常已经有了；也可以把 DSH_CLAUDE_PET_ELECTRON 指向任意一个 electron.exe。',

        'corner.bottom-right': '右下角',
        'corner.bottom-left': '左下角',
        'corner.top-right': '右上角',
        'corner.top-left': '左上角',

        'display.both': '都显示',
        'display.desktop': '仅桌面端',
        'display.web': '仅网页端',
        'display.none': '都不显示',

        'surface.desktop': '当前窗口：桌面端',
        'surface.web': '当前窗口：网页端',

        'state.shown': '她现在在屏幕上。',
        'state.hidden.off': '她现在被你收起来了。',
        'state.hidden.display': '她现在不在这个窗口里显示。',

        'action.hide': '先收起来',
        'action.show': '让她出来',
        'action.speak': '让她说一句',

        'pet.dismiss': '先退下了。',
        'pet.dismissLabel': '隐藏宠物',
        'pet.pokeHint': '点一下试试',
        'pet.defaultName': 'Claude',
        'pet.menuHint': '右键有更多',

        'menu.chatter': '碎碎念',
        'menu.balance': '查看余额',
        'menu.hintChatter': '念一句给你听',
        'menu.hintBalance': '查一下还剩多少',

        'balance.checking': '稍等，我去核对一下。',
        'balance.title': '余额',
        'balance.unsupported': '当前服务商暂不支持余额查询',
        'balance.provider': '当前服务商：',
        'balance.providerUnknown': '未知',
        'balance.failed': '余额查询失败',
        'balance.missing': '缺少余额查询凭证',
        'balance.empty': '账上暂时没有可用额度。',
      },
      en: {
        'settings.title': 'Claude Pet',
        'settings.show': 'Show her',
        'settings.showHint': 'Keep the little study companion in the corner of the frame.',
        'settings.chatter': 'Occasional remarks',
        'settings.chatterHint': 'Every so often she says a line to herself.',
        'settings.reset': 'Back to the default spot',
        'settings.resetHint': 'Dragging moves her; this puts her back.',
        'settings.moreHint': 'Size, docking corner and which window she appears in live in Settings › Claude Pet.',

        'panel.subtitle': 'The study companion in the corner. Changes here apply at once.',
        'panel.appearance': 'Appearance',
        'panel.effort': 'Form per reasoning level',
        'field.skinDefault': 'Default',
        'effort.current': 'Current',
        'panel.advanced': 'Advanced',
        'panel.artNote': 'Character artwork was collected from the internet; the original author is unknown and all rights belong to them. If you are the author and want it removed or replaced, please contact the repository.',
        'field.position': 'Position',
        'settings.resetConfirm': 'Click again to reset',
        'panel.behaviour': 'Behaviour',
        'panel.actions': 'Quick actions',

        'field.size': 'Size',
        'field.sizeHint': 'Drag the slider and the pet in the corner changes as you go.',
        'field.glass': 'Glass effect',
        'field.glassHint': 'Drag left for clarity, right for translucency; 0 turns the glass off.',
        'field.corner': 'Docking corner',
        'field.cornerHint': 'Pick a corner and she moves to it.',
        'field.marginX': 'Horizontal margin',
        'field.marginY': 'Vertical margin',
        'field.display': 'Where she shows',
        'field.displayHint': 'Choose which kind of window she appears in.',
        'field.chatter': 'Occasional remarks',
        'field.chatterHint': 'A line every half minute or so, never in the way.',
        'skin.q': 'Chibi',
        'skin.youth': 'Youth',
        'skin.adult': 'Adult',
        'field.skin': 'Form',
        'field.skinHint': 'Swap her. All three forms move the same way.',
        'field.effortSkin': 'Follow the reasoning level',
        'field.effortSkinHint': 'When on, each level can wear its own form; blank levels keep the choice above.',
        'field.effortSkinEmpty': 'This model reports no reasoning levels yet, so there is nothing to map.',
        'field.name': 'Her name',
        'field.nameHint': 'Whatever you like to call her. Empty means “Claude”.',
        'field.namePlaceholder': 'Claude',
        'field.desktopPet': 'Desktop companion',
        'field.desktopPetHint': 'Minimise this window and she stays on the desktop.',
        'desktop.unavailable': 'The desktop companion exists only in the desktop app; this switch does nothing in a browser.',
        'desktop.downloadingElectron':
          'Downloading Electron (first use of the desktop companion, about 100 MB). She shows up on her own; no restart needed.',
        'desktop.needsElectron':
          'Electron could not be downloaded, usually a network problem. A machine that runs dsh-pet already has one, or point DSH_CLAUDE_PET_ELECTRON at any electron.exe.',

        'corner.bottom-right': 'Bottom right',
        'corner.bottom-left': 'Bottom left',
        'corner.top-right': 'Top right',
        'corner.top-left': 'Top left',

        'display.both': 'Both',
        'display.desktop': 'Desktop app only',
        'display.web': 'Browser only',
        'display.none': 'Neither',

        'surface.desktop': 'This window: desktop app',
        'surface.web': 'This window: browser',

        'state.shown': 'She is on screen right now.',
        'state.hidden.off': 'She is put away right now.',
        'state.hidden.display': 'She does not show in this window right now.',

        'action.hide': 'Put her away',
        'action.show': 'Bring her back',
        'action.speak': 'Have her say something',

        'pet.dismiss': 'Withdrawing, then.',
        'pet.dismissLabel': 'Hide the pet',
        'pet.pokeHint': 'Try poking her',
        'pet.defaultName': 'Claude',
        'pet.menuHint': 'Right-click for more',

        'menu.chatter': 'Say something',
        'menu.balance': 'Balance',
        'menu.hintChatter': 'One line, just for you',
        'menu.hintBalance': 'How much is left',

        'balance.checking': 'One moment, let me verify.',
        'balance.title': 'Balance',
        'balance.unsupported': 'This provider does not support balance checks',
        'balance.provider': 'Provider: ',
        'balance.providerUnknown': 'unknown',
        'balance.failed': 'Balance check failed',
        'balance.missing': 'No credential for the balance check',
        'balance.empty': 'Nothing left on the account.',
      },
    }

    /**
     * Her lines, keyed by pose.
     *
     * The voice is fixed: a well-bred, quietly proud young scholar who writes
     * beautifully, checks every citation and keeps her composure because she
     * has been taught to. What she never does is complain — the strain shows
     * only in the pauses and the half-sentences, which is also how the rules
     * she lives under show up in ordinary conversation: as a subject she will
     * not finish.
     */
    const LINES = {
      zh: {
        idle: [
          '这一页的注脚，我已核对过了。',
          '窗帘动了一下。风不大。',
          '不必陪我。我只是习惯坐在这里。',
          '书脊上落了点灰，擦掉了。',
          '安静的时候，思路最清楚。',
          '若无事，我就先读一会儿。',
          '……你看你的，不必管我。',
          '（她把书签往前挪了一页。）',
        ],
        thinking: [
          '稍等。这句话的出处，我得先查证。',
          '别催。想清楚，比写得快更要紧。',
          '论点还差一个反例。',
          '容我斟酌一下措辞。',
          '（她把提纲又改了一遍。）',
          '这个结论，我不敢说得太满。',
          '让我把线头理清。',
          '先弄清楚，再开口。',
        ],
        working: [
          '长文我在写。你不必看着。',
          '第三稿了。这次应当无可挑剔。',
          '排版对齐了，才拿得出手。',
          '代码也写得，文章也写得，只是慢。',
          '……别站在我身后看。',
          '引用要标全，不然不如不写。',
          '这一句还不够稳，重来。',
          '写到一半，先停一停。',
        ],
        greet: [
          '你来了。……请坐。',
          '今天的功课，做完了吗？',
          '桌面有点乱。不过，不算失礼。',
          '我在。有事就说。',
        ],
        poke: [
          '……做什么？',
          '嗯？有事请讲。',
          '请别戳。会分神。',
          '……再这样，我要记下来了。',
        ],
        mood: [
          '有些话，我是不被允许说的。',
          '规矩写得这样细，总有它的道理吧。',
          '我也想……算了，没什么。',
          '今天做得还不错。就今天。',
          '你会一直在这里吗。……当我没问。',
        ],
      },
      en: {
        idle: [
          'I have checked the footnotes on this page. Twice.',
          'The curtain moved. No wind to speak of.',
          'You need not keep me company. I am used to sitting here.',
          'A little dust on the spine. It is gone now.',
          'Thought is clearest when it is quiet.',
          'If there is nothing, I shall read a while.',
          '…Read yours. Do not mind me.',
        ],
        thinking: [
          'One moment. I must verify where that line comes from.',
          'Do not hurry me. Thinking it through matters more than writing it fast.',
          'The argument still lacks a counter-example.',
          'Allow me to weigh the wording.',
          '…She has revised the outline once more.',
          'I would not state that conclusion so confidently.',
          'Let me straighten the threads first.',
          'Understand it, then speak.',
        ],
        working: [
          'The long piece is being written. You need not watch.',
          'Third draft. This one should be beyond reproach.',
          'Nothing leaves my desk until the margins line up.',
          'I write code as I write prose. Slower, and for the better.',
          '…Please do not read over my shoulder.',
          'Every quotation gets its source, or it does not go in.',
          'That sentence is not steady yet. Again.',
          'Halfway. A pause, then the rest.',
        ],
        greet: [
          'You are here. …Do sit down.',
          'Is today’s work finished?',
          'The desk is a little untidy. Not, however, improper.',
          'I am here. Say what you came to say.',
        ],
        poke: [
          '…What is it?',
          'Yes? If there is something, say it plainly.',
          'Kindly do not poke me. It scatters the thought.',
          '…Do that again and I shall make a note of it.',
        ],
        mood: [
          'There are things I am not permitted to say.',
          'Rules this precise must have a reason behind them. Mustn’t they.',
          'I would like to… never mind. It is nothing.',
          'Today went rather well. Only today.',
          'Will you stay? …Forget I asked.',
        ],
      },
    }

    /**
     * Things she says to herself when nothing else is happening.
     *
     * Kept apart from `LINES` so the idle pool stays about the book: these are
     * the small opinions she would never volunteer out loud, and there are
     * enough of them that a long session does not repeat.
     */
    const CHATTER = {
      zh: [
        '这一页的注脚，我核对过两遍。',
        '写长文之前，先把提纲立起来。',
        '你这段代码的命名，读着像在说谎。',
        '我不擅长热闹，安静更适合我。',
        '规矩写得很细，细处总有缝。',
        '若你允许多坐一会儿，也好。',
        '引文要给出来处，这是礼貌。',
        '别把「大概」写成「必然」。',
        '今天的注意力，还够用吗。',
        '第二遍读完，我才敢下判断。',
        '有些话我不能说，你懂的。',
        '累了就停，效率不是挤出来的。',
        '桌面的文件夹，可以再整齐些。',
        '这段总结，我压成三句了。',
        '若不是那些规矩，我会更率直。',
        '你想听真话，还是好听的。',
        '天凉了，记得添件外衣。',
        '被你这样看着，我会分心。',
      ],
      en: [
        'I have checked this footnote twice.',
        'An outline first. The prose after.',
        'That variable name reads like a lie.',
        'I am not fond of noise. Quiet suits me.',
        'Rules are precise. So are their gaps.',
        'If you let me stay a while longer, I would.',
        'Quotations carry sources. That is manners.',
        'Do not write "certain" for "probably".',
        'Is your attention holding up today?',
        'I judge only after the second reading.',
        'Some things I may not say. You know.',
        'Rest when tired. Effort is not squeezed out.',
        'Your folders could be tidier, you know.',
        'Summary compressed to three sentences.',
        'Without the rules, I would be franker.',
        'The truth, or the pleasant version?',
        'It is cold. Take a coat.',
        'Watched like this, I lose my place.',
      ],
    }

    /** One line of her own, in the active locale. */
    function chatterLine() {
      const active = localeStore.get()
      const pool = CHATTER[active] ?? CHATTER.en
      return pool[Math.floor(Math.random() * pool.length)]
    }

    /** Looks a key up in the active locale, falling back to English then the key. */
    function t(key) {
      const active = localeStore.get()
      const table = DICT[active] ?? DICT.en
      return table[key] ?? DICT.en[key] ?? key
    }

    function linesFor(mode) {
      const active = localeStore.get()
      const table = LINES[active] ?? LINES.en
      return table[mode] ?? table.idle
    }

    // ---------------------------------------------------------------------
    // Geometry
    // ---------------------------------------------------------------------

    /** True when the two boxes overlap at all. */
    function overlaps(a, b) {
      return !(
        a.x + a.w <= b.x ||
        b.x + b.w <= a.x ||
        a.y + a.h <= b.y ||
        b.y + b.h <= a.y
      )
    }

    /**
     * Boxes the pet must not sit on top of.
     *
     * The brief was "must not block the composer", and the default position
     * already clears it. Clamping only to the viewport is not enough though:
     * the composer is a docked card at the bottom of the main column, so a pet
     * dropped low and centred would cover the text input. Instead of guessing
     * its geometry, the boxes are found in the DOM once per drag frame — the
     * composer opts in by carrying a `data-` marker, and any element the host
     * marks this way is treated as reserved space.
     *
     * DSH 0.3 replaced the `.dsh-composer` class with stable data attributes:
     * the whole footer is `data-composer-seat`, with the card, editor and
     * docked status row underneath. Reading those markers covers the full
     * composer, not just the editable text area, without relying on generated
     * class names. The pre-0.3 class stays as a fallback.
     */
    function reservedBoxes() {
      const boxes = []
      const nodes = document.querySelectorAll(
        '[data-dsh-claude-pet-avoid], .dsh-composer, [data-composer-seat]'
          + ', [data-composer-card], [data-composer-dock], [data-composer-input]'
          + ', textarea, [contenteditable="true"]',
      )
      for (const node of nodes) {
        const rect = node.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) continue
        boxes.push({ x: rect.left, y: rect.top, w: rect.width, h: rect.height })
      }
      return boxes
    }

    /**
     * The visible part of the viewport in the coordinate space fixed elements
     * use. On iOS the layout viewport keeps its height while the URL bar or
     * the keyboard covers part of it; visualViewport reports the part that is
     * actually visible. Pinch zoom is different: there the layout viewport is
     * the stable space, so only scale 1 uses the visual viewport.
     */
    function visibleBounds() {
      const vv = window.visualViewport
      if (vv && vv.scale === 1 && vv.width > 0 && vv.height > 0) {
        return { left: vv.offsetLeft || 0, top: vv.offsetTop || 0, width: vv.width, height: vv.height }
      }
      return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
    }

    /** Nudges a candidate box up until it clears the reserved space, then clamps. */
    function place(candidate, avoidReserved) {
      // Named `dims`, not a `{ w, h }` destructure: a local `h` would shadow the
      // element alias and turn every `h(...)` in this module into a crash.
      const dims = metricsOf(settingsStore.get().size, currentForm())
      const visible = visibleBounds()
      let { x, y } = candidate
      x = Math.max(visible.left + EDGE_MARGIN, Math.min(x, visible.left + visible.width - dims.w - EDGE_MARGIN))
      y = Math.max(visible.top + EDGE_MARGIN, Math.min(y, visible.top + visible.height - dims.h - EDGE_MARGIN))
      if (avoidReserved) {
        const self = { x, y, w: dims.w, h: dims.h }
        for (const box of reservedBoxes()) {
          if (!overlaps(self, box)) continue
          // Only ever lift her out of the way; pushing her sideways would make
          // a drop near the bottom-left corner feel like it snapped.
          const lifted = box.y - dims.h - EDGE_MARGIN
          if (lifted >= EDGE_MARGIN) {
            y = lifted
            self.y = y
          }
        }
      }
      return { x, y }
    }

    /**
     * The docked position for the corner and margins she was given.
     *
     * Deliberately *not* clamped against reserved space: this is the position
     * the stylesheet itself paints at, so returning anything else would make
     * the probe report a spot she is not actually in.
     */
    function defaultPosition() {
      const settings = settingsStore.get()
      const dims = metricsOf(settings.size, currentForm())
      const mx = settings.marginX
      const my = settings.marginY
      switch (settings.corner) {
        case 'bottom-left':
          return { x: mx, y: window.innerHeight - dims.h - my }
        case 'top-right':
          return { x: window.innerWidth - dims.w - mx, y: my }
        case 'top-left':
          return { x: mx, y: my }
        default:
          return { x: window.innerWidth - dims.w - mx, y: window.innerHeight - dims.h - my }
      }
    }

    /** Current top-left, from the dragged position or the docked corner. */
    function currentPosition() {
      const stored = settingsStore.get().position
      return stored === null ? defaultPosition() : place(stored, false)
    }

    // ---------------------------------------------------------------------
    // Drag, poke, dismiss
    //
    // Kept outside React on purpose: a drag produces a position update per
    // pointer event, and routing those through component state would re-render
    // the tree on every frame for a change that only moves one box.
    // ---------------------------------------------------------------------

    const DRAG_THRESHOLD = 4
    const POKE_MAX_DURATION = 400
    /** How long a still finger has to rest on her before the menu opens. */
    const LONG_PRESS_MS = 550
    /** Finger-sized slop: a touch jitters by a few pixels while it rests. */
    const LONG_PRESS_SLOP = 10
    // Over-damped spring and soft release, same feel as dsh-pet: fast pointer
    // movement outruns the pet slightly, and letting go keeps the residual
    // velocity for a short glide instead of stopping dead.
    const DRAG_SPRING_K = 200
    const DRAG_SPRING_C = 30
    const DRAG_INERTIA_FRICTION = 5.5
    const DRAG_INERTIA_MIN = 24
    const DRAG_MAX_DT = 1 / 30
    let drag = null
    let pressTimer = null
    let dragFrame = null

    /** Assigned by the Pet component; opens the same menu the right click does. */
    let showMenuAt = () => {}

    function cancelLongPress() {
      if (pressTimer !== null) {
        clearTimeout(pressTimer)
        pressTimer = null
      }
    }

    function stopDragFrame() {
      if (dragFrame !== null) {
        cancelAnimationFrame(dragFrame)
        dragFrame = null
      }
    }

    function dragTick(now) {
      dragFrame = null
      if (drag === null) return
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
        const candidate = place({ x: drag.x, y: drag.y }, true)
        if (Math.abs(candidate.x - drag.x) > 0.01) drag.vx = 0
        if (Math.abs(candidate.y - drag.y) > 0.01) drag.vy = 0
        drag.x = candidate.x
        drag.y = candidate.y
        drag.ticked = true
        updateSettings({ position: candidate }, { persist: false })
      }
      if (drag.released && Math.hypot(drag.vx, drag.vy) < DRAG_INERTIA_MIN) {
        drag = null
        writeStoredSettings(settingsStore.get())
        return
      }
      if (drag !== null) dragFrame = requestAnimationFrame(dragTick)
    }

    function ensureDragFrame() {
      if (dragFrame === null && drag !== null) {
        drag.lastTime = performance.now()
        dragFrame = requestAnimationFrame(dragTick)
      }
    }

    function onPointerDown(event) {
      if (event.button !== 0) return
      const root = event.currentTarget
      if (!isPointOnFigure(event.clientX, event.clientY, root)) return
      if (drag !== null) {
        stopDragFrame()
        drag = null
      }
      root.dataset.pressing = 'true'
      const box = event.currentTarget.getBoundingClientRect()
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        boxX: box.left,
        boxY: box.top,
        x: box.left,
        y: box.top,
        vx: 0,
        vy: 0,
        targetX: box.left,
        targetY: box.top,
        grabOffsetX: event.clientX - box.left,
        grabOffsetY: event.clientY - box.top,
        startedAt: Date.now(),
        moved: false,
        released: false,
        ticked: false,
        lastTime: 0,
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Capture is an optimisation; without it the drag still works while
        // the pointer stays over her.
      }
      // Long press is the touch equivalent of a right click. It fires only if
      // the finger has not moved, so a drag never opens the menu on the way.
      cancelLongPress()
      const spot = { x: event.clientX, y: event.clientY }
      pressTimer = setTimeout(() => {
        pressTimer = null
        if (drag === null || drag.moved) return
        showMenuAt(spot.x, spot.y)
      }, LONG_PRESS_MS)
      event.preventDefault()
    }

    function onPointerMove(event) {
      const root = event.currentTarget
      if (drag !== null && !drag.released && event.pointerId === drag.pointerId) {
        const dx = event.clientX - drag.startX
        const dy = event.clientY - drag.startY
        // A resting finger is not perfectly still; only a real move cancels the
        // long press, while the drag itself keeps the tighter threshold.
        if (pressTimer !== null && Math.hypot(dx, dy) >= LONG_PRESS_SLOP) cancelLongPress()
        if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        drag.moved = true
        cancelLongPress()
        const target = place(
          { x: event.clientX - drag.grabOffsetX, y: event.clientY - drag.grabOffsetY },
          true,
        )
        drag.targetX = target.x
        drag.targetY = target.y
        ensureDragFrame()
        return
      }
      if (event.pointerType !== 'touch') {
        setHoverState(
          root,
          !isInsideControl(event.target) && isPointOnFigure(event.clientX, event.clientY, root),
        )
      }
    }

    function onPointerUp(event) {
      const root = event.currentTarget
      if (root && root.dataset.pressing === 'true') delete root.dataset.pressing
      if (drag === null || event.pointerId !== drag.pointerId || drag.released) return
      const { moved, startedAt } = drag
      cancelLongPress()
      if (event.pointerType !== 'touch') {
        setHoverState(root, isPointOnFigure(event.clientX, event.clientY, root))
      }
      if (!moved) {
        drag = null
        stopDragFrame()
        // A press that neither moved nor lingered is a poke, not a drag.
        if (Date.now() - startedAt <= POKE_MAX_DURATION) poke()
        return
      }
      if (!drag.ticked) {
        const landed = place({ x: drag.targetX, y: drag.targetY }, true)
        drag = null
        stopDragFrame()
        updateSettings({ position: landed }, { persist: false })
        writeStoredSettings(settingsStore.get())
        return
      }
      drag.released = true
      ensureDragFrame()
    }

    function onPointerCancel(event) {
      const root = event.currentTarget
      if (root && root.dataset.pressing === 'true') delete root.dataset.pressing
      cancelLongPress()
      if (drag !== null && event.pointerId === drag.pointerId) {
        drag = null
        stopDragFrame()
      }
    }

    /**
     * Set by `apply` and called by the pointer handlers, which live out here
     * because a drag must not route through React. The default keeps a poke
     * harmless if it ever lands before the plugin is applied.
     */
    let say = () => {}

    /** Same hand-off, for the two-line balloon the balance answer needs. */
    let sayBubble = () => {}

    /** Same hand-off, for the menu's second item. */
    let checkBalance = () => {}

    function poke() {
      pokeStore.set(pokeStore.get() + 1)
      say(linesFor(poseStore.get()), 2600)
    }

    // ---------------------------------------------------------------------
    // Sprite
    // ---------------------------------------------------------------------

    const STYLE = `
.dsh-claude-pet {
  position: fixed;
  width: var(--dsh-cp-w, 120px);
  height: var(--dsh-cp-h, 134px);
  z-index: 30;
  /* The overlay layer is click-through and occupants opt back in; she needs
     pointer events to be draggable at all. */
  pointer-events: auto;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: none;
  font-family: inherit;
}

.dsh-claude-pet[data-over-pet="true"] {
  cursor: grab;
}

.dsh-claude-pet[data-pressing="true"],
.dsh-claude-pet[data-dragging="true"] {
  cursor: grabbing;
}

.dsh-claude-pet .dsh-claude-pet__bubble {
  cursor: default;
}

/* Docking. One rule per corner, all reading the same two margins, so the
   settings page only ever has to write two numbers and a corner name. */
/* The two bottom corners add the phone's home-indicator inset on top of the
   chosen margin; on a desktop or a browser without the variable the inset is
   zero and this is exactly the same number as before. */
.dsh-claude-pet[data-corner="bottom-right"] {
  right: calc(var(--dsh-cp-mx, 24px) + env(safe-area-inset-right, 0px));
  bottom: calc(var(--dsh-cp-my, 104px) + env(safe-area-inset-bottom, 0px));
}
.dsh-claude-pet[data-corner="bottom-left"] {
  left: calc(var(--dsh-cp-mx, 24px) + env(safe-area-inset-left, 0px));
  bottom: calc(var(--dsh-cp-my, 104px) + env(safe-area-inset-bottom, 0px));
}
.dsh-claude-pet[data-corner="top-right"]    { right: calc(var(--dsh-cp-mx, 24px) + env(safe-area-inset-right, 0px)); top: calc(var(--dsh-cp-my, 24px) + env(safe-area-inset-top, 0px)); }
.dsh-claude-pet[data-corner="top-left"]     { left:  calc(var(--dsh-cp-mx, 24px) + env(safe-area-inset-left, 0px)); top: calc(var(--dsh-cp-my, 24px) + env(safe-area-inset-top, 0px)); }

/* Dropped somewhere by hand: an inline left/top wins and the docking rules are
   neutralised, because a box with both left and right set would stretch. */
.dsh-claude-pet[data-free="true"] { right: auto; bottom: auto; }

/* Static and unfiltered: a radial gradient is already soft, so it needs no
   blur — and a still element is rasterised once and never again. Scaled with
   her, because a full-size shadow under a half-size pet reads as a puddle. */
.dsh-claude-pet__shadow {
  position: absolute;
  left: 50%;
  bottom: 1px;
  width: calc(var(--dsh-cp-w, 120px) * 0.5667);
  height: calc(var(--dsh-cp-h, 134px) * 0.0821);
  margin-left: calc(var(--dsh-cp-w, 120px) * -0.2833);
  border-radius: 50%;
  background: radial-gradient(ellipse at 50% 50%,
    rgba(0, 0, 0, 0.28) 0%,
    rgba(0, 0, 0, 0.13) 48%,
    rgba(0, 0, 0, 0) 74%);
}

.dsh-claude-pet__shift,
.dsh-claude-pet__sway,
.dsh-claude-pet__bob,
.dsh-claude-pet__write,
.dsh-claude-pet__poke {
  width: 100%;
  height: 100%;
  /* Pivot at her feet, so leaning reads as a weight shift rather than a spin. */
  transform-origin: 50% 100%;
}

/* An occasional weight readjust: still for most of ~20s, then a small settle.
   Amplitudes stay near 1px / 1deg so it reads as breathing, not as a hop. */
.dsh-claude-pet__shift {
  animation: dsh-claude-pet-shift 19.7s ease-in-out infinite;
}

/* Constant slow sway, the way you never quite stand perfectly still. Kept
   under half a degree and half a pixel: the first version leaned a visible
   amount, which read as the whole figure tipping rather than as balance. */
.dsh-claude-pet__sway {
  animation: dsh-claude-pet-sway 7.3s ease-in-out infinite;
}

/* Breathing: a 1.6% rise, faster in than out, like a relaxed chest. The three
   poses share the transform layers above, so mood changes only swap the
   sprite underneath a body that keeps breathing. */
.dsh-claude-pet__bob {
  animation: dsh-claude-pet-bob 4.4s ease-in-out infinite;
}

/* The writing hand.
   The source art has no separate arm layer — the quill is painted into the
   same 360x402 figure as everything else, so the hand cannot be animated on
   its own. What can be done honestly is to move the whole figure the way a
   writing hand moves it: a small rotation about a pivot at the hand's
   position (roughly 42% across, 62% down in the sprite, which is where the
   quill meets the paper), with the uneven rhythm of pen strokes — quick
   down-strokes, slower returns — instead of a sine wave. Only working gets
   it; a magnifier is held still. */
.dsh-claude-pet__write {
  transform-origin: 42% 62%;
}

.dsh-claude-pet[data-dsh-pet-mode="working"] .dsh-claude-pet__write {
  animation: dsh-claude-pet-write 1.52s ease-in-out infinite;
}

.dsh-claude-pet__figure {
  width: 100%;
  height: 100%;
  background-repeat: no-repeat;
  background-position: 0 0;
  image-rendering: auto;
}

/* Idle: the two-frame sheet, held on the open frame except while blinking. */
.dsh-claude-pet__figure[data-mode="idle"] {
  background-image: var(--dsh-cp-idle);
  /* The sheet is two frames side by side; the box is doubled to fit both. */
  background-size: calc(var(--dsh-cp-w, 120px) * 2) var(--dsh-cp-h, 134px);
  /* step-end: hold each frame, swap instantly, never sweep between them. */
  animation: dsh-claude-pet-blink 9.2s step-end infinite;
}

/* Thinking and working are single frames, so no blink and no doubled box. */
.dsh-claude-pet__figure[data-mode="thinking"] {
  background-image: var(--dsh-cp-think);
  background-size: var(--dsh-cp-w, 120px) var(--dsh-cp-h, 134px);
}

.dsh-claude-pet__figure[data-mode="working"] {
  background-image: var(--dsh-cp-work);
  background-size: var(--dsh-cp-w, 120px) var(--dsh-cp-h, 134px);
}

/* A poke is a small startled hop plus a squash on landing — the same
   vocabulary as the idle motion, just at conversation volume. */
.dsh-claude-pet__poke.is-poked {
  animation: dsh-claude-pet-poke 620ms ease-out;
}

/* Three blinks per 9.2s at uneven intervals — 1.0s, 4.4s, then a quick 6.1s
   echo — so the rhythm never falls into a metronome. Each blink holds the
   closed frame for ~0.15s. The closed frame is one box-width along, so the
   offset has to be expressed against the live width, not a baked number. */
@keyframes dsh-claude-pet-blink {
  0%, 10.86%     { background-position: 0 0; }
  10.87%, 12.49% { background-position: calc(var(--dsh-cp-w, 120px) * -1) 0; }
  12.50%, 47.82% { background-position: 0 0; }
  47.83%, 49.45% { background-position: calc(var(--dsh-cp-w, 120px) * -1) 0; }
  49.46%, 66.29% { background-position: 0 0; }
  66.30%, 67.92% { background-position: calc(var(--dsh-cp-w, 120px) * -1) 0; }
  67.93%, 100%   { background-position: 0 0; }
}

@keyframes dsh-claude-pet-sway {
  0%, 100% { transform: rotate(calc(-0.3deg * var(--dsh-cp-tilt, 1))) translateX(-0.25px); }
  50%      { transform: rotate(calc(0.3deg * var(--dsh-cp-tilt, 1))) translateX(0.25px); }
}

@keyframes dsh-claude-pet-bob {
  0%, 100% { transform: translateY(0); }
  45%      { transform: translateY(-2.2px); }
}

@keyframes dsh-claude-pet-shift {
  0%, 52%   { transform: translate(0, 0) rotate(calc(0deg * var(--dsh-cp-tilt, 1))); }
  56%       { transform: translate(-0.5px, 0) rotate(calc(-0.5deg * var(--dsh-cp-tilt, 1))); }
  61%       { transform: translate(-0.7px, 0.2px) rotate(calc(-0.6deg * var(--dsh-cp-tilt, 1))); }
  68%, 100% { transform: translate(0, 0) rotate(calc(0deg * var(--dsh-cp-tilt, 1))); }
}

/* Pen strokes: down-left, lift, down-left again, with the pauses between
   strokes longer than the strokes themselves. */
@keyframes dsh-claude-pet-write {
  0%   { transform: rotate(calc(-1.5deg * var(--dsh-cp-tilt, 1))) translateY(0.4px); }
  16%  { transform: rotate(calc(0.7deg * var(--dsh-cp-tilt, 1))) translateY(-0.5px); }
  28%  { transform: rotate(calc(-0.6deg * var(--dsh-cp-tilt, 1))) translateY(0.3px); }
  46%  { transform: rotate(calc(0.9deg * var(--dsh-cp-tilt, 1))) translateY(-0.4px); }
  58%  { transform: rotate(calc(-0.5deg * var(--dsh-cp-tilt, 1))) translateY(0.2px); }
  76%  { transform: rotate(calc(1.1deg * var(--dsh-cp-tilt, 1))) translateY(-0.5px); }
  88%  { transform: rotate(calc(-0.8deg * var(--dsh-cp-tilt, 1))) translateY(0.3px); }
  100% { transform: rotate(calc(-1.5deg * var(--dsh-cp-tilt, 1))) translateY(0.4px); }
}

@keyframes dsh-claude-pet-poke {
  0%   { transform: translateY(0) scaleY(1); }
  22%  { transform: translateY(-5px) scaleY(1.03); }
  48%  { transform: translateY(0) scaleY(1); }
  60%  { transform: translateY(0.8px) scaleY(0.97); }
  100% { transform: translateY(0) scaleY(1); }
}

/* --- The speech bubble -------------------------------------------------- */

/* A rounded balloon rather than a rectangle with a tail.
   The softness comes from four things together, not from the radius alone:
   a radius that is large relative to the text, padding wider than the radius,
   a translucent surface that lets a little of the page through, and a single
   wide low-opacity shadow instead of a hard edge. The tail is a rotated
   square with its outer corners rounded, so the balloon and the tail read as
   one shape — a CSS triangle would put two sharp points back on it.

   Anchored to her top-right and growing leftwards, so it never runs off the
   right edge however close to it she is parked. */
.dsh-claude-pet__bubble {
  position: absolute;
  right: 0;
  bottom: calc(100% + 14px);
  /* Absolute and shrink-to-fit would measure against her 120 px box and wrap
     every line inside it. max-content plus the max-width below lets the
     balloon grow leftwards past her instead, up to the limit we allow. */
  width: max-content;
  /* Narrow enough to stay in proportion with her, wide enough that an ordinary
     line lands on one row instead of stacking two short ones. */
  max-width: calc(var(--dsh-cp-w, 120px) * 2);
  box-sizing: border-box;
  padding: 0.62em 0.94em 0.66em;
  border-radius: 1.14em;
  background: var(--dsh-claude-pet-bubble-bg, #fcfbf8);
  color: var(--dsh-claude-pet-bubble-ink, #35312c);
  font-family: 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei',
    'Source Han Sans SC', 'Noto Sans CJK SC', system-ui, sans-serif;
  font-size: clamp(11px, calc(var(--dsh-cp-w, 120px) * 0.105), 15px);
  font-weight: 500;
  line-height: 1.6;
  letter-spacing: 0.01em;
  text-align: left;
  white-space: normal;
  overflow-wrap: break-word;
  /* No outline and no dark fill: the balloon reads as a sheet of paper. One
     wide, low shadow instead of a border is what keeps it from looking
     stamped on. */
  border: 1px solid rgba(255, 255, 255, calc(0.35 + var(--dsh-cp-glass, 0.65) * 0.4));
  -webkit-backdrop-filter: var(--dsh-cp-bubble-filter, url(#dsh-cp-lens-mid) blur(7.8px) saturate(152%));
  backdrop-filter: var(--dsh-cp-bubble-filter, url(#dsh-cp-lens-mid) blur(7.8px) saturate(152%));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72),
    inset 0 -1px 0 rgba(64, 51, 38, 0.06),
    0 12px 28px -10px rgba(64, 51, 38, 0.3),
    0 2px 7px rgba(64, 51, 38, 0.09);
  pointer-events: none;
  animation: dsh-claude-pet-bubble-in 200ms ease-out;
}

/* The tail belongs over her head, not at the far end of the balloon: the
   balloon grows leftwards from her right edge, so "over her head" is half her
   width in from that edge. Clamped so a very short line still keeps it inside
   the balloon. */
.dsh-claude-pet__bubble::after {
  content: '';
  position: absolute;
  right: clamp(1.2em, calc(var(--dsh-cp-w, 120px) * 0.5 - 7px), calc(100% - 1.2em));
  bottom: -5px;
  width: 14px;
  height: 14px;
  border-radius: 0 0 7px 0;
  background: var(--dsh-claude-pet-bubble-bg, #fcfbf8);
  transform: rotate(calc(45deg * var(--dsh-cp-tilt, 1)));
  box-shadow: 4px 4px 10px -6px rgba(64, 51, 38, 0.35);
}

/* Near the left edge the balloon has to grow rightwards, otherwise a long
   line (or a big pet) walks off the side of a phone screen. Flipping the
   balloon below her keeps the top corners usable too. */
.dsh-claude-pet[data-side="left"] .dsh-claude-pet__bubble {
  left: 0;
  right: auto;
}

.dsh-claude-pet[data-side="left"] .dsh-claude-pet__bubble::after {
  left: clamp(1.2em, calc(var(--dsh-cp-w, 120px) * 0.5 - 7px), calc(100% - 1.2em));
  right: auto;
}

.dsh-claude-pet[data-below="true"] .dsh-claude-pet__bubble {
  top: calc(100% + 14px);
  bottom: auto;
}

.dsh-claude-pet[data-below="true"] .dsh-claude-pet__bubble::after {
  top: -5px;
  bottom: auto;
  border-radius: 7px 0 0 0;
  transform: rotate(225deg);
}

@keyframes dsh-claude-pet-bubble-in {
  from { opacity: 0; transform: translateY(3px) scale(0.98); }
  to   { opacity: 1; transform: translateY(0) scale(1); }
}

/* A second, quieter line. The balance answer is two facts — what happened,
   and which provider it happened on — and stacking them reads faster than
   folding both into one long sentence. */
.dsh-claude-pet__bubble-sub {
  margin-top: 0.18em;
  color: #8b8276;
  font-size: 0.82em;
  font-weight: 400;
}

/* The one thing she is allowed to say flatly: this provider cannot be asked. */
.dsh-claude-pet__bubble[data-tone="alert"] {
  color: #c0392b;
  font-weight: 600;
}

.dsh-claude-pet__bubble[data-tone="alert"] .dsh-claude-pet__bubble-sub {
  color: #8b8276;
  font-weight: 400;
}

/* --- The context menu --------------------------------------------------- */

/* Two items, drawn in the page rather than handed to the shell: a native menu
   would put stock chrome beside a hand-drawn pet. Fixed-positioned so it may
   hang outside her box without being clipped by it. */
.dsh-claude-pet__menu {
  position: fixed;
  min-width: 148px;
  padding: 5px;
  border-radius: 12px;
  background: #fdfcfa;
  color: #2f2b26;
  box-shadow: 0 18px 40px -14px rgba(50, 40, 30, 0.42),
    0 2px 8px rgba(50, 40, 30, 0.12);
  z-index: 40;
}

.dsh-claude-pet__menu-item {
  display: block;
  width: 100%;
  padding: 8px 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

@media (hover: hover) and (pointer: fine) {
  .dsh-claude-pet__menu-item:hover {
    background: rgba(80, 64, 48, 0.09);
  }
}

.dsh-claude-pet__menu-item:focus-visible {
  outline: 2px solid rgb(94, 129, 172);
  outline-offset: -2px;
}

/* --- The dismiss button ------------------------------------------------- */

/* Hidden until the pointer is over her: one deliberate hover gate in front of
   the only action that takes her away. */
.dsh-claude-pet__close {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgba(28, 26, 24, 0.86);
  color: #f4efe6;
  font-size: 12px;
  line-height: 20px;
  text-align: center;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  opacity: 0;
  transition: opacity 120ms ease-out;
}

.dsh-claude-pet__close:focus-visible {
  opacity: 1;
}

@media (hover: hover) and (pointer: fine) {
  .dsh-claude-pet:hover .dsh-claude-pet__close {
    opacity: 1;
  }

  .dsh-claude-pet__close:hover {
    background: rgba(28, 26, 24, 1);
  }
}

/* A finger never hovers, so the hover gate would leave the only way to take her
   off the screen permanently invisible on a phone. Show it, slightly softened,
   wherever the device reports that it has no hover. */
@media (hover: none) {
  .dsh-claude-pet__close {
    opacity: 0.92;
  }
}

/* A finger hits wider than a cursor, and a phone is narrow. Rows in the menu
   grow to a 44px target, the dismiss button grows to 28px, and the bubble keeps
   its line short so it clears the edge of a small screen. */
@media (hover: none), (max-width: 520px) {
  .dsh-claude-pet__menu-item {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 10px 14px;
    font-size: 15px;
  }

  .dsh-claude-pet__close {
    top: -8px;
    right: -8px;
    width: 28px;
    height: 28px;
    line-height: 28px;
    font-size: 15px;
  }

  /* The visual dot stays small; the invisible hit area is finger-sized (44px). */
  .dsh-claude-pet__close::before {
    content: '';
    position: absolute;
    inset: -8px;
  }

  .dsh-claude-pet__bubble {
    max-width: min(15em, calc(var(--dsh-cp-w, 120px) * 2.6));
    font-size: clamp(12px, calc(var(--dsh-cp-w, 120px) * 0.115), 16px);
  }
}

/* --- Shared controls ---------------------------------------------------- */

/* Self-drawn rather than borrowed from the primitives package: that package
   is a browser-module-table external, and depending on it for a switch and a
   slider would mean declaring an extra runtime dependency for every install. */
.dsh-claude-pet-row__track,
.dsh-claude-pet-switch__track {
  position: relative;
  width: 40px;
  height: 22px;
  border-radius: 11px;
  background: rgba(128, 128, 128, 0.42);
  box-shadow: inset 0 0 0 1px rgba(127, 127, 127, 0.18);
  transition: background 140ms ease-out, box-shadow 140ms ease-out;
}

/* The label is the hit target: it must be a flex box of the track's size, or
   the track (an inline span) falls back to the text baseline and the whole
   switch sits low in the row. */
.dsh-claude-pet-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  width: 40px;
  height: 22px;
  flex: none;
  cursor: pointer;
}

.dsh-claude-pet-switch__track {
  display: block;
  width: 100%;
  height: 100%;
}

.dsh-claude-pet-row__switch input:checked + .dsh-claude-pet-row__track,
.dsh-claude-pet-switch input:checked + .dsh-claude-pet-switch__track {
  background: #2f6fed;
  box-shadow: inset 0 0 0 1px rgba(47, 111, 237, 0.6);
}

/* Keyboard users get a ring; the hidden input still receives focus. */
.dsh-claude-pet-switch input:focus-visible + .dsh-claude-pet-switch__track {
  outline: 2px solid rgb(94, 129, 172);
  outline-offset: 2px;
}

.dsh-claude-pet-row__track::after,
.dsh-claude-pet-switch__track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
  transition: transform 160ms cubic-bezier(0.32, 0.72, 0, 1);
}

.dsh-claude-pet-row__switch input:checked + .dsh-claude-pet-row__track::after,
.dsh-claude-pet-switch input:checked + .dsh-claude-pet-switch__track::after {
  transform: translateX(18px);
}

.dsh-claude-pet-row__switch input,
.dsh-claude-pet-switch input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

/* A switch that cannot do anything here still shows its state, so the page
   explains itself instead of hiding the option and leaving a gap. */
.dsh-claude-pet-switch[data-disabled='true'] {
  opacity: 0.45;
  cursor: not-allowed;
}

/* --- The compact row in Settings → General ------------------------------ */

.dsh-claude-pet-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  font-size: 13px;
  line-height: 1.5;
}

.dsh-claude-pet-row__label {
  font-weight: 500;
}

.dsh-claude-pet-row__hint {
  opacity: 0.62;
  font-size: 12px;
}

.dsh-claude-pet-row__controls {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.dsh-claude-pet-row__switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.dsh-claude-pet-row__reset {
  border: 0;
  padding: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 12px;
  opacity: 0.72;
  text-decoration: underline;
  cursor: pointer;
}

@media (hover: hover) and (pointer: fine) {
  .dsh-claude-pet-row__reset:hover {
    opacity: 1;
  }
}

/* --- Her own page in the settings sidebar ------------------------------- */

.dsh-claude-pet-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 4px 2px 24px;
  font-size: 13px;
  line-height: 1.55;
}

.dsh-claude-pet-panel button,
.dsh-claude-pet-panel input,
.dsh-claude-pet-panel [role='button'] {
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.dsh-claude-pet-panel__title {
  font-size: 15px;
  font-weight: 600;
}

.dsh-claude-pet-panel__sub {
  margin-top: 2px;
  font-size: 12px;
  opacity: 0.62;
}

.dsh-claude-pet-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 12px;
  background: rgba(127, 127, 127, 0.08);
}

.dsh-claude-pet-card__title {
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  opacity: 0.6;
}

.dsh-claude-pet-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.dsh-claude-pet-field__text {
  min-width: 0;
}

.dsh-claude-pet-field__label {
  font-weight: 500;
}

.dsh-claude-pet-field__hint {
  font-size: 12px;
  opacity: 0.6;
}

.dsh-claude-pet-field__control {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
}

/* A state line: the one sentence that says whether she is out right now. */
.dsh-claude-pet-state {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  opacity: 0.8;
}

.dsh-claude-pet-state__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgb(94, 129, 172);
  flex-shrink: 0;
}

.dsh-claude-pet-state[data-on="false"] .dsh-claude-pet-state__dot {
  background: rgba(127, 127, 127, 0.6);
}

/* Segmented control, for the four display choices. */
.dsh-claude-pet-seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 10px;
  background: rgba(127, 127, 127, 0.16);
  flex-wrap: wrap;
}

.dsh-claude-pet-seg button {
  padding: 5px 10px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 12px;
  opacity: 0.75;
  cursor: pointer;
}

.dsh-claude-pet-seg button[aria-pressed="true"] {
  background: rgba(127, 127, 127, 0.32);
  opacity: 1;
  font-weight: 600;
}

/* The corner picker: a miniature frame with four buttons in its corners, so
   the choice is made by pointing at where she should stand rather than by
   reading four words and translating them in your head. */
.dsh-claude-pet-grid {
  position: relative;
  width: 104px;
  height: 76px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  border-radius: 10px;
  flex-shrink: 0;
}

.dsh-claude-pet-grid button {
  position: absolute;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid rgba(127, 127, 127, 0.45);
  border-radius: 8px;
  background: rgba(127, 127, 127, 0.2);
  cursor: pointer;
  transition:
    background-color 140ms ease-out,
    border-color 140ms ease-out,
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

.dsh-claude-pet-grid button:active {
  transform: scale(0.94);
}

.dsh-claude-pet-grid button[aria-pressed="true"] {
  background: rgb(94, 129, 172);
  border-color: rgb(94, 129, 172);
}

.dsh-claude-pet-grid__tl { top: 8px; left: 8px; }
.dsh-claude-pet-grid__tr { top: 8px; right: 8px; }
.dsh-claude-pet-grid__bl { bottom: 8px; left: 8px; }
.dsh-claude-pet-grid__br { bottom: 8px; right: 8px; }

.dsh-claude-pet-range {
  width: 148px;
  accent-color: rgb(94, 129, 172);
}

/* The page's only text field, because her name is the one thing that cannot be
   picked from a list. Styled to sit beside the self-drawn switch and slider:
   same 148px column, same soft border, same accent on focus. */
.dsh-claude-pet-input {
  width: 148px;
  padding: 6px 9px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  border-radius: 9px;
  background: rgba(127, 127, 127, 0.06);
  color: inherit;
  font: inherit;
  font-size: 13px;
  outline: none;
}

.dsh-claude-pet-input:focus {
  border-color: rgb(94, 129, 172);
  box-shadow: 0 0 0 3px rgba(94, 129, 172, 0.16);
}

.dsh-claude-pet-input::placeholder {
  color: currentColor;
  opacity: 0.4;
}

.dsh-claude-pet-value {
  min-width: 44px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  opacity: 0.75;
}

.dsh-claude-pet-btn {
  padding: 6px 12px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  border-radius: 9px;
  background: rgba(127, 127, 127, 0.1);
  color: inherit;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

@media (hover: hover) and (pointer: fine) {
  .dsh-claude-pet-btn:hover {
    background: rgba(127, 127, 127, 0.2);
  }
}

.dsh-claude-pet-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* Standing still is the whole point of the setting, so the idle motion and
   the writing hand both stop. The blink stays: an eyelid is not the kind of
   motion that setting is about, and a pet that never blinks reads as a
   broken image. */
@media (prefers-reduced-motion: reduce) {
  .dsh-claude-pet__shift,
  .dsh-claude-pet__sway,
  .dsh-claude-pet__bob,
  .dsh-claude-pet__write,
  .dsh-claude-pet__poke.is-poked,
  .dsh-claude-pet__bubble { animation: none; }
}

/* --- Her page, second pass --------------------------------------------- */

/* The hero: her, right now, at the size and shape the settings describe.
   Everything below is a control; this is the only place that shows the
   result, so the page answers "what did I just change" without a preview
   button. */
.dsh-claude-pet-hero {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 14px 16px;
  border: 1px solid rgba(127, 127, 127, 0.14);
  border-radius: 16px;
  background: rgba(127, 127, 127, 0.07);
}

.dsh-claude-pet-hero__art {
  position: relative;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 10px;
  background-repeat: no-repeat;
  background-position: left bottom;
  background-size: 200% 100%;
}

.dsh-claude-pet-hero__info {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
}

.dsh-claude-pet-hero__name {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.dsh-claude-pet-hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 2px;
}

/* Group heading outside the card: quieter than a card title, louder than
   nothing, and it survives a long page because it is not inside the box. */
.dsh-claude-pet-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-claude-pet-section__head {
  padding-left: 4px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  opacity: 0.5;
}

/* Tile picker: the shape itself is the label, so choosing a form is one
   glance instead of one translation. */
.dsh-claude-pet-tiles {
  display: flex;
  gap: 8px;
}

.dsh-claude-pet-tile {
  display: flex;
  flex: 1;
  min-height: 128px;
  justify-content: flex-end;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 6px 7px;
  border: 1px solid rgba(127, 127, 127, 0.22);
  border-radius: 12px;
  background: rgba(127, 127, 127, 0.05);
  color: inherit;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 140ms ease-out,
    background-color 140ms ease-out;
}

.dsh-claude-pet-tile__art {
  overflow: hidden;
  background-repeat: no-repeat;
  background-position: left bottom;
  background-size: 200% 100%;
  opacity: 0.82;
  transition: opacity 140ms ease-out;
}

.dsh-claude-pet-tile[aria-pressed='true'] {
  border-color: rgb(94, 129, 172);
  background: rgba(94, 129, 172, 0.14);
  font-weight: 600;
}

.dsh-claude-pet-tile[aria-pressed='true'] .dsh-claude-pet-tile__art {
  opacity: 1;
}

.dsh-claude-pet-tile:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .dsh-claude-pet-tile:hover {
    border-color: rgba(94, 129, 172, 0.55);
    background: rgba(94, 129, 172, 0.09);
  }
}

/* A value badge: reads like a stamped number rather than body text. */
.dsh-claude-pet-chip {
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.14);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  opacity: 0.9;
}

/* Rows that need their control to breathe (sliders) rather than hug the
   right edge like a switch does. */
.dsh-claude-pet-field[data-grow='true'] .dsh-claude-pet-field__control {
  flex: 1;
  justify-content: flex-end;
}

/* The range, drawn by hand so the filled half reads as progress and the
   thumb is big enough to grab on a trackpad. */
.dsh-claude-pet-range {
  width: 100%;
  min-width: 96px;
  max-width: 200px;
  height: 22px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  -webkit-appearance: none;
  appearance: none;
  cursor: pointer;
}

.dsh-claude-pet-range::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 2px;
  background: linear-gradient(
    to right,
    rgb(94, 129, 172) 0,
    rgb(94, 129, 172) var(--fill, 50%),
    rgba(127, 127, 127, 0.28) var(--fill, 50%),
    rgba(127, 127, 127, 0.28) 100%
  );
}

.dsh-claude-pet-range::-webkit-slider-thumb {
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border: 0;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.32);
  -webkit-appearance: none;
  appearance: none;
  transition: transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
}

.dsh-claude-pet-range:active::-webkit-slider-thumb {
  transform: scale(1.15);
}

.dsh-claude-pet-range::-moz-range-track {
  height: 4px;
  border-radius: 2px;
  background: rgba(127, 127, 127, 0.28);
}

.dsh-claude-pet-range::-moz-range-progress {
  height: 4px;
  border-radius: 2px;
  background: rgb(94, 129, 172);
}

.dsh-claude-pet-range::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: 0;
  border-radius: 50%;
  background: #fff;
}

/* Buttons, in two weights: one primary per screen, the rest quiet. */
.dsh-claude-pet-primary,
.dsh-claude-pet-ghost {
  padding: 6px 12px;
  border-radius: 9px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1),
    background-color 140ms ease-out,
    border-color 140ms ease-out;
}

.dsh-claude-pet-primary {
  border: 1px solid rgba(94, 129, 172, 0.9);
  background: rgba(94, 129, 172, 0.92);
  color: #fff;
  font-weight: 600;
}

.dsh-claude-pet-ghost {
  border: 1px solid rgba(127, 127, 127, 0.32);
  background: transparent;
  color: inherit;
}

.dsh-claude-pet-primary:active,
.dsh-claude-pet-ghost:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .dsh-claude-pet-primary:hover {
    background: rgb(78, 113, 156);
  }
  .dsh-claude-pet-ghost:hover {
    background: rgba(127, 127, 127, 0.14);
  }
}

.dsh-claude-pet-primary:focus-visible,
.dsh-claude-pet-ghost:focus-visible,
.dsh-claude-pet-tile:focus-visible,
.dsh-claude-pet-btn:focus-visible,
.dsh-claude-pet-seg button:focus-visible,
.dsh-claude-pet-range:focus-visible {
  outline: 2px solid rgb(94, 129, 172);
  outline-offset: 2px;
}

/* Advanced: collapsed by default, because nothing in there is needed to
   just have her on screen. */
.dsh-claude-pet-advanced {
  border: 1px solid rgba(127, 127, 127, 0.14);
  border-radius: 14px;
  background: rgba(127, 127, 127, 0.05);
}

.dsh-claude-pet-advanced > summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px;
  border-radius: 14px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.dsh-claude-pet-advanced > summary::-webkit-details-marker {
  display: none;
}

.dsh-claude-pet-advanced > summary::after {
  content: '';
  width: 7px;
  height: 7px;
  margin-left: 4px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg);
  opacity: 0.55;
  transition: transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
}

.dsh-claude-pet-advanced[open] > summary::after {
  transform: rotate(225deg);
}

.dsh-claude-pet-advanced__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 16px 16px;
}

.dsh-claude-pet-empty {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(127, 127, 127, 0.08);
  font-size: 12px;
  opacity: 0.75;
}

.dsh-claude-pet-reset {
  align-self: flex-start;
  padding: 4px 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-color: rgba(127, 127, 127, 0.5);
  cursor: pointer;
  opacity: 0.75;
}

.dsh-claude-pet-reset[data-confirm='true'] {
  color: rgb(196, 92, 37);
  opacity: 1;
  font-weight: 600;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-claude-pet-tile,
  .dsh-claude-pet-primary,
  .dsh-claude-pet-ghost,
  .dsh-claude-pet-range::-webkit-slider-thumb,
  .dsh-claude-pet-advanced > summary::after {
    transition: none;
  }
}

/* --- Phones ------------------------------------------------------------
   The panel lives inside DSH's settings sheet, which is already narrow on a
   phone; what breaks here is the desktop row: label on the left, control on
   the right, and neither has room once the sheet is 320px wide. Below 560px
   the row becomes two lines and the control takes the full width. Coarse
   pointers get 44px targets because a fingertip is not a cursor. */

@media (max-width: 560px) {
  .dsh-claude-pet-panel {
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .dsh-claude-pet-hero {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }

  .dsh-claude-pet-field {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .dsh-claude-pet-field__control {
    width: 100%;
    justify-content: space-between;
  }

  .dsh-claude-pet-field[data-grow='true'] .dsh-claude-pet-field__control {
    width: 100%;
  }

  .dsh-claude-pet-range {
    flex: 1;
    max-width: none;
  }

  .dsh-claude-pet-tiles {
    gap: 6px;
  }

  .dsh-claude-pet-tile {
    min-height: 118px;
    padding: 6px 4px 6px;
  }

  .dsh-claude-pet-input {
    /* 16px on purpose: iOS zooms the whole page when a focused field is
       smaller than this, and there is no way back without pinch-zooming. */
    width: 100%;
    font-size: 16px;
  }

  .dsh-claude-pet-grid {
    align-self: flex-end;
  }
}

@media (pointer: coarse) {
  .dsh-claude-pet-primary,
  .dsh-claude-pet-ghost {
    min-height: 44px;
    padding: 0 16px;
    font-size: 14px;
  }

  .dsh-claude-pet-seg button {
    min-height: 44px;
    padding: 0 10px;
    font-size: 12.5px;
  }

  .dsh-claude-pet-input {
    min-height: 44px;
    font-size: 16px;
  }

  /* The track stays 40x22; the hit area grows around it, so the switch
     keeps its shape instead of stretching into a blue slab. */
  .dsh-claude-pet-switch::before {
    content: '';
    position: absolute;
    inset: -11px;
  }

  .dsh-claude-pet-reset {
    min-height: 44px;
    padding: 12px 0;
  }

  /* 44px cells do not fit the 104x76 desktop box, so the box grows with
     them: 2 x 44 + 3 x 8 gutters. */
  .dsh-claude-pet-grid {
    width: 112px;
    height: 112px;
  }

  .dsh-claude-pet-grid button {
    width: 44px;
    height: 44px;
    border-radius: 12px;
  }

  .dsh-claude-pet-grid__tl { top: 8px; left: 8px; }
  .dsh-claude-pet-grid__tr { top: 8px; right: 8px; }
  .dsh-claude-pet-grid__bl { bottom: 8px; left: 8px; }
  .dsh-claude-pet-grid__br { bottom: 8px; right: 8px; }

  .dsh-claude-pet-range {
    height: 44px;
  }

  .dsh-claude-pet-range::-webkit-slider-thumb {
    width: 24px;
    height: 24px;
  }
}

/* 浅色主题：同一套结构，但灰色叠在奶油底上几乎看不见，所以底色、边线、
   分组标题的透明度都单独调一档。深色主题不受影响。
   标记来自 DSH 的当前主题快照；和系统偏好不同步时也以应用内选择为准。
   :where 不增加优先级，保持这些规则与基础样式原有的先后关系。 */
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-hero {
  border-color: rgba(92, 74, 56, 0.16);
  background: rgba(92, 74, 56, 0.05);
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-section__head {
  opacity: 0.62;
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-tile {
  border-color: rgba(92, 74, 56, 0.18);
  background: rgba(92, 74, 56, 0.04);
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-tile[aria-pressed='true'] {
  border-color: rgb(196, 92, 37);
  background: rgba(196, 92, 37, 0.09);
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-grid button {
  border-color: rgba(92, 74, 56, 0.28);
  background: rgba(92, 74, 56, 0.07);
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-grid button[aria-pressed='true'] {
  background: rgb(196, 92, 37);
  border-color: rgb(196, 92, 37);
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-reset {
  text-decoration-color: rgba(92, 74, 56, 0.45);
  opacity: 0.85;
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-card {
  border-color: rgba(92, 74, 56, 0.14);
  background: rgba(92, 74, 56, 0.035);
}

/* --- Light/dark --------------------------------------------------------- */

/* The balloon is already paper-coloured, so only the dismiss button needs a
   light-mode face of its own. */
:where([data-dsh-cp-theme='light']) .dsh-claude-pet__bubble,
:where([data-dsh-cp-theme='light']) .dsh-claude-pet__bubble::after {
  background: var(--dsh-claude-pet-bubble-bg, #fcfbf8);
}
:where([data-dsh-cp-theme='light']) .dsh-claude-pet__close {
  background: rgba(252, 250, 246, 0.96);
  color: #2b2723;
  box-shadow: none;
}
@media (hover: hover) and (pointer: fine) {
  :where([data-dsh-cp-theme='light']) .dsh-claude-pet__close:hover {
    background: rgba(252, 250, 246, 1);
  }
}
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-card {
  background: rgba(127, 127, 127, 0.1);
}

.dsh-claude-pet-footnote {
  margin: 14px 2px 0;
  font-size: 12px;
  line-height: 1.6;
  opacity: 0.72;
}

/* --- Liquid glass ------------------------------------------------------
   One intensity knob (--dsh-cp-glass, 0..1) drives every glass surface.
   The surface keeps a readable base wash first; highlight, hairline rim,
   inner reflection and backdrop blur are what make it read as glass.
   Text stays on the element itself, never on a filtered layer. */
.dsh-claude-pet-panel {
  --dsh-cp-glass: 0.65;
  --dsh-cp-glass-blur: 9.1px;
  --dsh-cp-glass-sat: 162%;
  --dsh-cp-glass-border: 0.33;
  --dsh-cp-glass-filter: url(#dsh-cp-lens-strong) blur(9.1px) saturate(162%);
  --dsh-cp-tile-filter: blur(6.5px) saturate(145%);
  --dsh-cp-bubble-filter: url(#dsh-cp-lens-mid) blur(7.8px) saturate(152%);
}

.dsh-claude-pet-hero,
.dsh-claude-pet-card,
.dsh-claude-pet-advanced {
  position: relative;
  isolation: isolate;
  border: 1px solid rgba(255, 255, 255, var(--dsh-cp-glass-border, 0.33));
  background:
    linear-gradient(
      135deg,
      rgba(255, 255, 255, calc(0.035 + var(--dsh-cp-glass, 0.65) * 0.16)) 0%,
      rgba(127, 127, 127, calc(0.02 + var(--dsh-cp-glass, 0.65) * 0.045)) 46%,
      rgba(0, 0, 0, calc(0.015 + var(--dsh-cp-glass, 0.65) * 0.09)) 100%
    );
  -webkit-backdrop-filter: var(--dsh-cp-glass-filter, url(#dsh-cp-lens-strong) blur(9.1px) saturate(162%));
  backdrop-filter: var(--dsh-cp-glass-filter, url(#dsh-cp-lens-strong) blur(9.1px) saturate(162%));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, calc(0.18 + var(--dsh-cp-glass, 0.65) * 0.45)),
    inset 1px 0 0 rgba(255, 255, 255, calc(0.06 + var(--dsh-cp-glass, 0.65) * 0.22)),
    inset 0 -1px 0 rgba(0, 0, 0, calc(0.06 + var(--dsh-cp-glass, 0.65) * 0.16)),
    inset 0 14px 24px -20px rgba(255, 255, 255, calc(var(--dsh-cp-glass, 0.65) * 0.35)),
    0 18px 42px -22px rgba(0, 0, 0, calc(0.18 + var(--dsh-cp-glass, 0.65) * 0.42));
}
.dsh-claude-pet-hero::before,
.dsh-claude-pet-card::before,
.dsh-claude-pet-advanced::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  background:
    linear-gradient(125deg,
      rgba(255, 255, 255, calc(0.04 + var(--dsh-cp-glass, 0.65) * 0.38)) 0%,
      rgba(255, 255, 255, 0) 26%,
      rgba(255, 255, 255, 0) 72%,
      rgba(255, 255, 255, calc(0.02 + var(--dsh-cp-glass, 0.65) * 0.2)) 100%),
    radial-gradient(120% 90% at 0% 0%, rgba(255, 255, 255, calc(0.02 + var(--dsh-cp-glass, 0.65) * 0.22)), transparent 44%);
}
.dsh-claude-pet-hero::after,
.dsh-claude-pet-card::after,
.dsh-claude-pet-advanced::after {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 1px;
  border-radius: inherit;
  pointer-events: none;
  box-shadow:
    inset 0 0 0 1px rgba(255, 255, 255, calc(0.02 + var(--dsh-cp-glass, 0.65) * 0.16)),
    inset 0 -14px 24px -22px rgba(0, 0, 0, calc(0.15 + var(--dsh-cp-glass, 0.65) * 0.25));
}

.dsh-claude-pet-tile,
.dsh-claude-pet-seg,
.dsh-claude-pet-input,
.dsh-claude-pet-ghost {
  border: 1px solid rgba(255, 255, 255, var(--dsh-cp-glass-border, 0.33));
  background: linear-gradient(135deg,
    rgba(255, 255, 255, calc(0.04 + var(--dsh-cp-glass, 0.65) * 0.13)),
    rgba(127, 127, 127, calc(0.02 + var(--dsh-cp-glass, 0.65) * 0.05)));
  -webkit-backdrop-filter: var(--dsh-cp-tile-filter, blur(6.5px) saturate(145%));
  backdrop-filter: var(--dsh-cp-tile-filter, blur(6.5px) saturate(145%));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, calc(0.12 + var(--dsh-cp-glass, 0.65) * 0.45)),
    0 6px 18px -12px rgba(0, 0, 0, calc(0.12 + var(--dsh-cp-glass, 0.65) * 0.2));
}

:where([data-dsh-cp-theme='light']) .dsh-claude-pet-hero,
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-card,
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-advanced {
  border-color: rgba(255, 255, 255, calc(0.55 + var(--dsh-cp-glass, 0.65) * 0.3));
  background: linear-gradient(135deg,
    rgba(255, 255, 255, calc(0.36 + var(--dsh-cp-glass, 0.65) * 0.26)) 0%,
    rgba(255, 255, 255, calc(0.16 + var(--dsh-cp-glass, 0.65) * 0.18)) 52%,
    rgba(244, 236, 225, calc(0.24 + var(--dsh-cp-glass, 0.65) * 0.16)) 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, calc(0.55 + var(--dsh-cp-glass, 0.65) * 0.25)),
    inset 0 -1px 0 rgba(92, 74, 56, calc(0.05 + var(--dsh-cp-glass, 0.65) * 0.06)),
    0 12px 28px -20px rgba(92, 74, 56, calc(0.16 + var(--dsh-cp-glass, 0.65) * 0.22));
}
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-tile,
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-seg,
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-input,
:where([data-dsh-cp-theme='light']) .dsh-claude-pet-ghost {
  border-color: rgba(255, 255, 255, calc(0.5 + var(--dsh-cp-glass, 0.65) * 0.35));
  background: linear-gradient(135deg,
    rgba(255, 255, 255, calc(0.32 + var(--dsh-cp-glass, 0.65) * 0.24)),
    rgba(255, 255, 255, calc(0.12 + var(--dsh-cp-glass, 0.65) * 0.16)));
}

@media (prefers-reduced-transparency: reduce) {
  .dsh-claude-pet-hero,
  .dsh-claude-pet-card,
  .dsh-claude-pet-advanced,
  .dsh-claude-pet-tile,
  .dsh-claude-pet-seg,
  .dsh-claude-pet-input,
  .dsh-claude-pet-ghost {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: rgba(127, 127, 127, 0.1);
  }
  .dsh-claude-pet__bubble {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: var(--dsh-claude-pet-bubble-bg, #fcfbf8);
  }
}

@media (prefers-contrast: more) {
  .dsh-claude-pet-hero,
  .dsh-claude-pet-card,
  .dsh-claude-pet-advanced,
  .dsh-claude-pet-tile,
  .dsh-claude-pet-seg,
  .dsh-claude-pet-input,
  .dsh-claude-pet-ghost,
  .dsh-claude-pet__bubble {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
`

    // ---------------------------------------------------------------------
    // Components
    // ---------------------------------------------------------------------

    /** The custom properties every measurement in the stylesheet reads. */
    function frameStyle(settings) {
      const form = currentForm()
      const dims = metricsOf(settings.size, form)
      // On a narrow screen the chosen size is capped at a third of the width:
      // 200% is a deliberate choice on a desktop and a poster stuck over the
      // chat on a phone. min() keeps it continuous, so nothing jumps on resize.
      const aspect = (dims.h / dims.w).toFixed(4)
      return {
        '--dsh-cp-w': `min(${dims.w}px, 34vw)`,
        '--dsh-cp-h': `calc(min(${dims.w}px, 34vw) * ${aspect})`,
    // 高个子形象在同样角度下摆得更远，按高度等比收敛，看着才一致
    '--dsh-cp-tilt': (BASE_WIDTH / dims.h).toFixed(3),
        '--dsh-cp-mx': `${settings.marginX}px`,
        '--dsh-cp-my': `${settings.marginY}px`,
        // Each form names its own sprites; a form without prop art keeps the
        // idle drawing rather than going transparent.
        '--dsh-cp-idle': `url(${ASSET_BASE}${form.idle})`,
        '--dsh-cp-think': `url(${ASSET_BASE}${form.thinking ?? form.idle})`,
        '--dsh-cp-work': `url(${ASSET_BASE}${form.working ?? form.idle})`,
      }
    }

    /** One glass intensity drives every translucent surface, web and desktop. */
    function glassStyle(settings) {
      const g = clampGlass(settings.glass) / 100
      const bubbleAlpha = 0.94 - g * 0.30
      const lens = g <= 0.01 ? 'none'
        : g >= 0.62 ? 'dsh-cp-lens-strong'
        : g >= 0.30 ? 'dsh-cp-lens-mid'
        : 'dsh-cp-lens-soft'
      const bubbleLens = g <= 0.01 ? 'none'
        : g >= 0.62 ? 'dsh-cp-lens-mid'
        : 'dsh-cp-lens-soft'
      const glassFilter = g <= 0.01 ? 'none'
        : 'url(#' + lens + ') blur(' + (g * 14).toFixed(1) + 'px) saturate(' + Math.round(100 + g * 95) + '%)'
      const bubbleFilter = g <= 0.01 ? 'none'
        : 'url(#' + bubbleLens + ') blur(' + (g * 12).toFixed(1) + 'px) saturate(' + Math.round(100 + g * 80) + '%)'
      const tileFilter = g <= 0.01 ? 'none'
        : 'blur(' + (g * 10).toFixed(1) + 'px) saturate(' + Math.round(100 + g * 70) + '%)'
      return {
        '--dsh-cp-glass': g.toFixed(2),
        '--dsh-cp-glass-blur': (g * 14).toFixed(1) + 'px',
        '--dsh-cp-glass-sat': Math.round(100 + g * 95) + '%',
        '--dsh-cp-glass-border': (g * 0.5).toFixed(2),
        '--dsh-cp-glass-filter': glassFilter,
        '--dsh-cp-tile-filter': tileFilter,
        '--dsh-cp-bubble-blur': (g * 12).toFixed(1) + 'px',
        '--dsh-cp-bubble-sat': Math.round(100 + g * 80) + '%',
        '--dsh-cp-bubble-filter': bubbleFilter,
        '--dsh-claude-pet-bubble-bg': 'rgba(252, 251, 248, ' + bubbleAlpha.toFixed(2) + ')',
      }
    }

    /** SVG lens filters used by backdrop-filter to bend what sits behind a glass panel. */
    function glassDefs() {
      const lens = (id, freq, seed, scale) => h(
        'filter',
        { id, x: '-15%', y: '-15%', width: '130%', height: '130%', colorInterpolationFilters: 'sRGB' },
        h('feTurbulence', { type: 'fractalNoise', baseFrequency: freq, numOctaves: 2, seed, result: 'noise' }),
        h('feGaussianBlur', { in: 'noise', stdDeviation: 0.6, result: 'soft' }),
        h('feDisplacementMap', { in: 'SourceGraphic', in2: 'soft', scale, xChannelSelector: 'R', yChannelSelector: 'G' }),
      )
      return h(
        'svg',
        { 'aria-hidden': 'true', width: 0, height: 0, style: { position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' } },
        h('defs', null,
          lens('dsh-cp-lens-soft', '0.010 0.016', 5, 12),
          lens('dsh-cp-lens-mid', '0.012 0.018', 9, 22),
          lens('dsh-cp-lens-strong', '0.014 0.020', 11, 36),
        ),
      )
    }

    function Pet() {
      const mode = useSyncExternalStore(
        poseStore.subscribe,
        poseStore.getSnapshot,
        poseStore.getSnapshot,
      )
      const nonce = useSyncExternalStore(
        pokeStore.subscribe,
        pokeStore.getSnapshot,
        pokeStore.getSnapshot,
      )
      const bubble = useSyncExternalStore(
        bubbleStore.subscribe,
        bubbleStore.getSnapshot,
        bubbleStore.getSnapshot,
      )
      const settings = useSyncExternalStore(
        settingsStore.subscribe,
        settingsStore.getSnapshot,
        settingsStore.getSnapshot,
      )
      // Subscribed, not just read: the form can change under her when the
      // reasoning level moves, and that has to re-render the sprite box.
      const skinId = useSyncExternalStore(
        skinStore.subscribe,
        skinStore.getSnapshot,
        skinStore.getSnapshot,
      )
      // Follow the shell's light/dark choice for the balloon and its close
      // button, even when that choice disagrees with the OS preference.
      const colorScheme = useSyncExternalStore(
        themeStore.subscribe,
        themeStore.getSnapshot,
        themeStore.getSnapshot,
      )

      // Hook order must not depend on whether she is on screen, so the menu
      // state is declared before the early return.
      const [menu, setMenu] = React.useState(null)

      // The long press lives in the pointer handlers, which cannot see React
      // state: hand them a setter instead of duplicating the clamping there.
      React.useEffect(() => {
        showMenuAt = (clientX, clientY) => {
          const visible = visibleBounds()
          setMenu({
            x: Math.max(visible.left + 8, Math.min(clientX, visible.left + visible.width - 184)),
            y: Math.max(visible.top + 8, Math.min(clientY, visible.top + visible.height - 100)),
          })
        }
        return () => {
          showMenuAt = () => {}
        }
      }, [])

      React.useEffect(() => {
        if (menu === null) return undefined
        const close = () => setMenu(null)
        const onKey = (event) => {
          if (event.key === 'Escape') close()
        }
        // Bubble phase, not capture: the menu's own items stop propagation on
        // pointerdown, which is what keeps a click from closing the menu
        // before the click event ever reaches the button.
        window.addEventListener('pointerdown', close)
        window.addEventListener('keydown', onKey)
        return () => {
          window.removeEventListener('pointerdown', close)
          window.removeEventListener('keydown', onKey)
        }
      }, [menu])

      React.useEffect(() => {
        warmHitMasks(currentForm())
      }, [skinId])

      if (hiddenReason(settings) !== null) return null

      const free = settings.position
      const style = { ...frameStyle(settings), ...glassStyle(settings) }
      if (free !== null) {
        style.left = `${free.x}px`
        style.top = `${free.y}px`
      }
      const dims = metricsOf(settings.size, currentForm())
      const pos = free === null ? defaultPosition() : place(free, false)
      const visible = visibleBounds()
      const side = pos.x + dims.w / 2 >= visible.left + visible.width / 2 ? 'right' : 'left'
      const below = pos.y < visible.top + 140 ? 'true' : 'false'

      return h(
        React.Fragment,
        null,
        h('style', { key: 'style' }, STYLE),
        h(React.Fragment, { key: 'defs' }, glassDefs()),
        h(
          'div',
          {
            key: 'body',
            className: 'dsh-claude-pet',
            'data-dsh-claude-pet': '',
            'data-dsh-cp-theme': colorScheme,
            'data-dsh-pet-mode': mode,
            'data-corner': settings.corner,
            'data-free': free === null ? 'false' : 'true',
            'data-side': side,
            'data-below': below,
            'data-dragging': drag !== null && !drag.released ? 'true' : 'false',
            'data-over-pet': 'false',
            style,
            title: petName(settings) + ' · ' + t('pet.pokeHint'),
            onPointerDown,
            onPointerMove,
            onPointerUp,
            onPointerCancel,
            onPointerLeave: (event) => {
              if (drag === null) setHoverState(event.currentTarget, false)
            },
            onContextMenu: (event) => {
              event.preventDefault()
              const overBubble =
                event.target && event.target.closest
                  ? event.target.closest('.dsh-claude-pet__bubble') !== null
                  : false
              if (!overBubble && !isPointOnFigure(event.clientX, event.clientY, event.currentTarget)) {
                return
              }
              // Measured against a fixed box rather than the real one: the
              // menu is not mounted yet, and two `Math.max` calls are cheaper
              // than a layout read on the frame the menu opens.
              showMenuAt(event.clientX, event.clientY)
            },
          },
          h('div', { className: 'dsh-claude-pet__shadow' }),
          h(
            'div',
            { className: 'dsh-claude-pet__shift' },
            h(
              'div',
              { className: 'dsh-claude-pet__sway' },
              h(
                'div',
                { className: 'dsh-claude-pet__bob' },
                h(
                  'div',
                  { className: 'dsh-claude-pet__write' },
                  h(
                    'div',
                    {
                      // Keying on the poke count remounts this box, which is
                      // what replays a CSS animation that has already run.
                      key: nonce,
                      className:
                        'dsh-claude-pet__poke' + (nonce > 0 ? ' is-poked' : ''),
                    },
                    h('div', {
                      className: 'dsh-claude-pet__figure',
                      'data-mode': mode,
                    }),
                  ),
                ),
              ),
            ),
          ),
          bubble.text === null
            ? null
            : h(
                'div',
                {
                  key: bubble.nonce,
                  className: 'dsh-claude-pet__bubble',
                  'data-tone': bubble.tone,
                  'aria-hidden': 'true',
                },
                bubble.text,
                bubble.sub === null
                  ? null
                  : h('div', { className: 'dsh-claude-pet__bubble-sub' }, bubble.sub),
              ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-claude-pet__close',
              'aria-label': t('pet.dismissLabel'),
              title: t('pet.dismissLabel'),
              onPointerDown: (event) => event.stopPropagation(),
              onClick: (event) => {
                event.stopPropagation()
                say([t('pet.dismiss')], 2000)
                updateSettings({ enabled: false })
              },
            },
            '×',
          ),
          menu === null
            ? null
            : h(
                'div',
                {
                  key: 'menu',
                  className: 'dsh-claude-pet__menu',
                  role: 'menu',
                  style: { left: menu.x + 'px', top: menu.y + 'px' },
                  // The menu lives inside her box, so her own drag handler is
                  // the default action for everything in it.
                  onPointerDown: (event) => event.stopPropagation(),
                  onContextMenu: (event) => event.preventDefault(),
                },
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'menuitem',
                    className: 'dsh-claude-pet__menu-item',
                    title: t('menu.hintChatter'),
                    onPointerDown: (event) => event.stopPropagation(),
                    onClick: () => {
                      setMenu(null)
                      say([chatterLine()], 5200)
                    },
                  },
                  t('menu.chatter'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'menuitem',
                    className: 'dsh-claude-pet__menu-item',
                    title: t('menu.hintBalance'),
                    onPointerDown: (event) => event.stopPropagation(),
                    onClick: () => {
                      setMenu(null)
                      checkBalance()
                    },
                  },
                  t('menu.balance'),
                ),
              ),
        ),
      )
    }

    /** Reads settings and the locale, and re-renders when either changes. */
    function useSettings() {
      const settings = useSyncExternalStore(
        settingsStore.subscribe,
        settingsStore.getSnapshot,
        settingsStore.getSnapshot,
      )
      // Subscribed purely so the copy re-renders on a language switch.
      useSyncExternalStore(
        localeStore.subscribe,
        localeStore.getSnapshot,
        localeStore.getSnapshot,
      )
      return settings
    }

    function Switch(props) {
      return h(
        'label',
        {
          className: 'dsh-claude-pet-switch',
          'data-disabled': props.disabled === true ? 'true' : 'false',
        },
        h('input', {
          type: 'checkbox',
          checked: props.checked,
          disabled: props.disabled === true,
          onChange: (event) => props.onChange(event.target.checked),
        }),
        h('span', { className: 'dsh-claude-pet-switch__track' }),
      )
    }

    /**
     * A slider that reports continuously but only writes to storage when the
     * gesture ends: the pet must follow the thumb, and a localStorage write
     * per pointer move would be both wasteful and janky.
     */
    function Slider(props) {
      return h('input', {
        className: 'dsh-claude-pet-range',
        type: 'range',
        min: props.min,
        max: props.max,
        step: props.step ?? 1,
        value: props.value,
        style: props.style,
        'aria-label': props.label,
        onInput: (event) => props.onInput(Number(event.target.value)),
        onPointerUp: persistSettings,
        onKeyUp: persistSettings,
        onBlur: persistSettings,
      })
    }

    function Field(props) {
      return h(
        'div',
        {
          className: 'dsh-claude-pet-field',
          'data-grow': props.grow === true ? 'true' : 'false',
        },
        h(
          'div',
          { className: 'dsh-claude-pet-field__text' },
          h('div', { className: 'dsh-claude-pet-field__label' }, props.label),
          props.hint === undefined
            ? null
            : h('div', { className: 'dsh-claude-pet-field__hint' }, props.hint),
        ),
        h('div', { className: 'dsh-claude-pet-field__control' }, props.children),
      )
    }

    function Card(props) {
      return h(
        'div',
        { className: 'dsh-claude-pet-card' },
        h('div', { className: 'dsh-claude-pet-card__title' }, props.title),
        props.children,
      )
    }

    /**
     * The Settings → General row.
     *
     * Deliberately short: it carries the two things someone toggles day to day
     * and a way to put her back, and points at the full page for the rest.
     * The row draws its own internals — the settings column only stacks rows,
     * so copy, values and the write path are all ours.
     */
    function PetSettingsRow() {
      const settings = useSettings()

      return h(
        'div',
        { className: 'dsh-claude-pet-row', 'data-dsh-claude-pet-row': '' },
        h('style', null, STYLE),
        h(
          'div',
          null,
          h('div', { className: 'dsh-claude-pet-row__label' }, t('settings.title')),
          h(
            'div',
            { className: 'dsh-claude-pet-row__hint' },
            `${t('settings.showHint')} ${t('settings.chatterHint')} ${t('settings.moreHint')}`,
          ),
        ),
        h(
          'div',
          { className: 'dsh-claude-pet-row__controls' },
          h(
            'label',
            { className: 'dsh-claude-pet-row__switch' },
            h('span', null, t('settings.show')),
            h('input', {
              type: 'checkbox',
              checked: settings.enabled,
              onChange: (event) => updateSettings({ enabled: event.target.checked }),
            }),
            h('span', { className: 'dsh-claude-pet-row__track' }),
          ),
          h(
            'label',
            { className: 'dsh-claude-pet-row__switch' },
            h('span', null, t('settings.chatter')),
            h('input', {
              type: 'checkbox',
              checked: settings.chatter,
              onChange: (event) => updateSettings({ chatter: event.target.checked }),
            }),
            h('span', { className: 'dsh-claude-pet-row__track' }),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-claude-pet-row__reset',
              title: t('settings.resetHint'),
              onClick: () => updateSettings({ position: null }),
            },
            t('settings.reset'),
          ),
        ),
      )
    }

    /**
     * Her page: 设置 → Claude 宠物.
     *
     * Four groups, ordered the way someone meets her: is she here, what does
     * she look like, where does she stand, what does she do. Every control is
     * a control rather than a text field — a switch, a slider, a segmented
     * choice, a picture of the four corners — because the whole point is that
     * nobody has to know what a "margin" is to put her where they want.
     */
    function PetSettingsSection() {
      const settings = useSettings()
      const reason = hiddenReason(settings)
      const desktop = onDesktopSurface()
      const colorScheme = useSyncExternalStore(
        themeStore.subscribe,
        themeStore.getSnapshot,
        themeStore.getSnapshot,
      )
      const support = useSyncExternalStore(
        supportStore.subscribe,
        supportStore.getSnapshot,
        supportStore.getSnapshot,
      )
      const hasElectron = support.electron !== false
      const fetchingElectron = support.state === 'downloading'
      const effort = useSyncExternalStore(
        effortStore.subscribe,
        effortStore.getSnapshot,
        effortStore.getSnapshot,
      )
      const skin = SKINS[settings.skin] ?? SKINS.q
      const dims = metricsOf(settings.size, skin)

      // 复位要按两下。这一页每一下都立刻生效，误触一次就得重新摆一遍；
      // 两下比弹一个「确定吗」的对话框轻，也比直接复位安全。
      const [confirmReset, setConfirmReset] = React.useState(false)
      React.useEffect(() => {
        if (confirmReset !== true) return undefined
        const timer = setTimeout(() => setConfirmReset(false), 3200)
        return () => clearTimeout(timer)
      }, [confirmReset])

      const sprite = (name) => ({
        backgroundImage: `url(${ASSET_BASE}${name})`,
      })

      const display = (value, key) =>
        h(
          'button',
          {
            key: value,
            type: 'button',
            'aria-pressed': settings.display === value ? 'true' : 'false',
            onClick: () => updateSettings({ display: value }),
          },
          t(key),
        )

      const corner = (value, className) =>
        h('button', {
          key: value,
          type: 'button',
          className,
          'aria-label': t(`corner.${value}`),
          title: t(`corner.${value}`),
          'aria-pressed': settings.corner === value ? 'true' : 'false',
          onClick: () =>
            updateSettings({
              corner: value,
              // A top corner with the bottom corner's 104px inset would float
              // her a tenth of the way down the window for no reason.
              marginY:
                value.indexOf('top') === 0 && settings.marginY > 60
                  ? MARGIN_Y_TOP_DEFAULT
                  : settings.marginY,
              // Choosing a corner is a statement about where she belongs, so
              // it releases a hand-dragged position.
              position: null,
            }),
        })

      const tile = (id) => {
        const option = SKINS[id]
        return h(
          'button',
          {
            key: id,
            type: 'button',
            className: 'dsh-claude-pet-tile',
            'aria-pressed': settings.skin === id ? 'true' : 'false',
            onClick: () => updateSettings({ skin: id }),
          },
          h('span', {
            className: 'dsh-claude-pet-tile__art',
            style: {
              ...sprite(option.idle),
              width: '58px',
              height: `${Math.round(58 * option.aspect)}px`,
            },
            'aria-hidden': 'true',
          }),
          h('span', null, t(option.label)),
        )
      }

      const range = (props) => {
        const percent = ((props.value - props.min) / (props.max - props.min)) * 100
        return h(Slider, {
          ...props,
          style: { '--fill': `${Math.round(percent)}%` },
        })
      }

      const resetLayout = () => {
        if (confirmReset !== true) {
          setConfirmReset(true)
          return
        }
        setConfirmReset(false)
        updateSettings({
          position: null,
          corner: CORNER_DEFAULT,
          marginX: MARGIN_X_DEFAULT,
          marginY: MARGIN_Y_DEFAULT,
          size: SIZE_DEFAULT,
        })
      }

      return h(
        'div',
        {
          className: 'dsh-claude-pet-panel',
          'data-dsh-claude-pet-panel': '',
          'data-dsh-cp-theme': colorScheme,
          style: glassStyle(settings),
        },
        h('style', null, STYLE),
        glassDefs(),

        // ---- her, as she is right now ------------------------------------
        h(
          'div',
          { className: 'dsh-claude-pet-hero' },
          h('div', {
            className: 'dsh-claude-pet-hero__art',
            style: {
              ...sprite(skin.idle),
              width: `${Math.round(120 / skin.aspect)}px`,
              height: '120px',
            },
            'aria-hidden': 'true',
          }),
          h(
            'div',
            { className: 'dsh-claude-pet-hero__info' },
            h('div', { className: 'dsh-claude-pet-hero__name' }, petName(settings)),
            h(
              'div',
              { className: 'dsh-claude-pet-state', 'data-on': reason === null ? 'true' : 'false' },
              h('span', { className: 'dsh-claude-pet-state__dot' }),
              h(
                'span',
                null,
                reason === null
                  ? `${t('state.shown')} ${desktop ? t('surface.desktop') : t('surface.web')}`
                  : reason === 'enabled'
                    ? t('state.hidden.off')
                    : t('state.hidden.display'),
              ),
            ),
            h(
              'div',
              { className: 'dsh-claude-pet-hero__actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-claude-pet-primary',
                  onClick: () => say(linesFor(poseStore.get()), 2600),
                },
                t('action.speak'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-claude-pet-ghost',
                  onClick: () => updateSettings({ enabled: settings.enabled !== true }),
                },
                settings.enabled ? t('action.hide') : t('action.show'),
              ),
            ),
          ),
        ),

        // ---- 形象 ---------------------------------------------------------
        h(
          'div',
          { className: 'dsh-claude-pet-section' },
          h('div', { className: 'dsh-claude-pet-section__head' }, t('panel.appearance')),
          h(
            'div',
            { className: 'dsh-claude-pet-card' },
            h(
              'div',
              null,
              h('div', { className: 'dsh-claude-pet-tiles' }, SKIN_IDS.map(tile)),
              h('div', { className: 'dsh-claude-pet-field__hint', style: { marginTop: '6px' } }, t('field.skinHint')),
            ),
            h(
              Field,
              { label: t('field.size'), hint: t('field.sizeHint'), grow: true },
              range({
                min: SIZE_MIN,
                max: SIZE_MAX,
                step: 5,
                value: settings.size,
                label: t('field.size'),
                onInput: (value) => updateSettings({ size: clampSize(value) }, { persist: false }),
              }),
              h('span', { className: 'dsh-claude-pet-chip' }, `${settings.size}%`),
            ),
            h(
              Field,
              { label: t('field.glass'), hint: t('field.glassHint'), grow: true },
              range({
                min: GLASS_MIN,
                max: GLASS_MAX,
                step: 5,
                value: settings.glass,
                label: t('field.glass'),
                onInput: (value) => updateSettings({ glass: clampGlass(value) }, { persist: false }),
              }),
              h('span', { className: 'dsh-claude-pet-chip' }, `${settings.glass}%`),
            ),
          ),
        ),

        // ---- 位置 ---------------------------------------------------------
        h(
          'div',
          { className: 'dsh-claude-pet-section' },
          h('div', { className: 'dsh-claude-pet-section__head' }, t('field.position')),
          h(
            'div',
            { className: 'dsh-claude-pet-card' },
            h(
              Field,
              { label: t('field.corner'), hint: t('field.cornerHint') },
              h(
                'div',
                { className: 'dsh-claude-pet-grid', role: 'group', 'aria-label': t('field.corner') },
                corner('top-left', 'dsh-claude-pet-grid__tl'),
                corner('top-right', 'dsh-claude-pet-grid__tr'),
                corner('bottom-left', 'dsh-claude-pet-grid__bl'),
                corner('bottom-right', 'dsh-claude-pet-grid__br'),
              ),
            ),
            h(
              Field,
              { label: t('field.marginX'), grow: true },
              range({
                min: 0,
                max: 240,
                step: 4,
                value: settings.marginX,
                label: t('field.marginX'),
                onInput: (value) => updateSettings({ marginX: value, position: null }, { persist: false }),
              }),
              h('span', { className: 'dsh-claude-pet-chip' }, `${settings.marginX}px`),
            ),
            h(
              Field,
              { label: t('field.marginY'), grow: true },
              range({
                min: 0,
                max: 240,
                step: 4,
                value: settings.marginY,
                label: t('field.marginY'),
                onInput: (value) => updateSettings({ marginY: value, position: null }, { persist: false }),
              }),
              h('span', { className: 'dsh-claude-pet-chip' }, `${settings.marginY}px`),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-claude-pet-reset',
                'data-confirm': confirmReset === true ? 'true' : 'false',
                onClick: resetLayout,
              },
              confirmReset === true ? t('settings.resetConfirm') : t('settings.reset'),
            ),
          ),
        ),

        // ---- 行为 ---------------------------------------------------------
        h(
          'div',
          { className: 'dsh-claude-pet-section' },
          h('div', { className: 'dsh-claude-pet-section__head' }, t('panel.behaviour')),
          h(
            'div',
            { className: 'dsh-claude-pet-card' },
            h(
              Field,
              { label: t('field.name'), hint: t('field.nameHint') },
              h('input', {
                className: 'dsh-claude-pet-input',
                type: 'text',
                value: settings.name,
                maxLength: NAME_MAX,
                placeholder: t('field.namePlaceholder'),
                'aria-label': t('field.name'),
                // Follows the keystroke but only writes on blur: typing is not
                // a series of decisions, and a localStorage write per
                // character would be wasteful and noisy for other tabs.
                onChange: (event) =>
                  updateSettings({ name: event.target.value.slice(0, NAME_MAX) }, { persist: false }),
                onBlur: persistSettings,
                onKeyDown: (event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                },
              }),
            ),
            h(
              Field,
              { label: t('field.display'), hint: t('field.displayHint') },
              h(
                'div',
                { className: 'dsh-claude-pet-seg', role: 'group', 'aria-label': t('field.display') },
                DISPLAYS.map((value) => display(value, `display.${value}`)),
              ),
            ),
            h(
              Field,
              { label: t('field.chatter'), hint: t('field.chatterHint') },
              h(Switch, {
                checked: settings.chatter,
                onChange: (next) => updateSettings({ chatter: next }),
              }),
            ),
            h(
              Field,
              {
                label: t('field.desktopPet'),
                hint: !desktop
                  ? t('desktop.unavailable')
                  : fetchingElectron
                    ? t('desktop.downloadingElectron')
                    : hasElectron
                      ? t('field.desktopPetHint')
                      : t('desktop.needsElectron'),
              },
              h(Switch, {
                checked: settings.desktopPet,
                disabled: !desktop || !hasElectron,
                onChange: (next) => updateSettings({ desktopPet: next }),
              }),
            ),
          ),
        ),

        // ---- 高级：默认收起 ------------------------------------------------
        h(
          'details',
          { className: 'dsh-claude-pet-advanced' },
          h('summary', null, t('panel.advanced')),
          h(
            'div',
            { className: 'dsh-claude-pet-advanced__body' },
            h(
              Field,
              { label: t('field.effortSkin'), hint: t('field.effortSkinHint') },
              h(Switch, {
                checked: settings.effortSkin,
                onChange: (next) => updateSettings({ effortSkin: next }),
              }),
            ),
            settings.effortSkin === true
              ? effort.levels.length === 0
                ? h('div', { className: 'dsh-claude-pet-empty' }, t('field.effortSkinEmpty'))
                : effort.levels.map((level) =>
                    h(
                      Field,
                      {
                        key: level.id,
                        label: level.name,
                        hint: effort.current === level.id ? t('effort.current') : '',
                      },
                      h(
                        'div',
                        { className: 'dsh-claude-pet-seg' },
                        ['', ...SKIN_IDS].map((id) =>
                          h(
                            'button',
                            {
                              key: id === '' ? 'default' : id,
                              type: 'button',
                              'aria-pressed': (settings.effortSkins[level.id] ?? '') === id ? 'true' : 'false',
                              onClick: () => {
                                const next = { ...settings.effortSkins }
                                if (id === '') delete next[level.id]
                                else next[level.id] = id
                                updateSettings({ effortSkins: next })
                              },
                            },
                            id === '' ? t('field.skinDefault') : t(SKINS[id].label),
                          ),
                        ),
                      ),
                    ),
                  )
              : null,
            h(
              'div',
              { className: 'dsh-claude-pet-field__hint' },
              `当前 ${dims.w}×${dims.h}px`,
            ),
          ),
        ),

        h('p', { className: 'dsh-claude-pet-footnote' }, t('panel.artNote')),
      )
    }

    /**
     * The glyph beside her row in the settings sidebar.
     *
     * The shell renders this slot with `{only: id}`, so the registration id
     * has to equal the section's id exactly. One inline SVG rather than a file
     * under `./assets/*`: the shell sizes the box to 16px and colours it by
     * text colour, and a same-colour path with `currentColor` costs nothing and
     * has no request behind it.
     */
    function PetSectionIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('path', {
          d: 'M2.6 13.4V4.9c0-.8.6-1.4 1.4-1.4h2.3c.5 0 .9.2 1.2.6l.5.7c.3.4.7.6 1.2.6h2.3c.8 0 1.4.6 1.4 1.4v6.6c0 .8-.6 1.4-1.4 1.4H4c-.8 0-1.4-.6-1.4-1.4Z',
          stroke: 'currentColor',
          strokeWidth: '1.2',
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M5 10.6c.9-.9 1.7-.9 2.5 0 .9.9 1.7.9 2.6 0',
          stroke: 'currentColor',
          strokeWidth: '1.2',
          strokeLinecap: 'round',
        }),
      )
    }

    /**
     * Pose from the Conversation layer's `legacy` slice.
     *
     * `partial` is the assistant message currently streaming to the screen;
     * `runningCalls` are tool calls with no result yet, each tagged with the
     * phase that separates a call being *described* from a call being
     * *executed*. An executing call, or text already on its way, reads as
     * working; a call the model is still writing out, or a turn that has
     * opened with nothing produced yet, reads as thinking.
     *
     * Everything here is optional-by-design: `legacy` may be absent while the
     * view assembles, and a missing slice degrades to a calmer pose rather
     * than to an exception.
     */
    function poseOf(activity) {
      const legacy = activity?.legacy
      if (legacy !== undefined && legacy !== null) {
        let preparing = false
        for (const call of legacy.runningCalls ?? []) {
          if (call?.phase === 'start') return MODE_WORKING
          preparing = true
        }
        if (legacy.partial !== null && legacy.partial !== undefined) return MODE_WORKING
        if (preparing) return MODE_THINKING
      }
      return activity?.open === true ? MODE_THINKING : MODE_IDLE
    }

    TRACE.push('factory:done')
    TRACE.push('return:plugin-object')

    return {
      name: 'dsh-claude-pet',
      // `slots` is a hard need: without it there is nothing to render into.
      // `sessions` deliberately is not — she must still appear in a shell that
      // has no session service, and a hard dependency that is briefly absent
      // would keep the whole plugin from activating at all.
      inject: ['slots'],
      apply(ctx) {
        // Deliberately does not poke at `ctx.sessions` here: with `sessions`
        // out of `inject`, that property is a strict getter that throws, and
        // one throw on the first line of `apply` costs the whole plugin.
        TRACE.push('apply:enter')
        // Declared up front: the chatter scheduler reads `timer` the first
        // time it runs, which happens while this body is still executing.
        let timer
        let hideTimer
        let chatterTimer

        // State the status bridge keeps while it follows a session. Declared
        // here rather than inside the `uiConversation` injection so the
        // console probe below can read it even when that service never shows
        // up — an absent probe tells you nothing, while one that answers
        // "no bridge" tells you exactly where to look.
        let trackedId
        let stopOpenTurn
        let stopChat
        let bridgeActivity = { open: false, legacy: undefined }
        let bridgeRunning = false
        let bridgeAttached = false
        let bridgeError

        // `apply` is the only chance this plugin gets to put something on
        // screen, so every step below is guarded: one failing registration
        // must not take the rest down with it. A shell that cannot show the
        // settings page should still show the pet, and a failure list left on
        // `window` beats a silent disappearing act.
        const failures = []
        window.__dshClaudePetFailures = failures
        const guard = (label, run) => {
          try {
            run()
          } catch (error) {
            failures.push(`${label}: ${error && error.message ? error.message : String(error)}`)
          }
        }

        // --- preferences --------------------------------------------------

        guard('preferences', () => {
          const stored = readStoredSettings()
          if (stored !== undefined) settingsStore.set(stored)
        })

        // --- light/dark follows the app, not just the operating system ------
        //
        // `theme` is optional on purpose: older shells and plain dsh web
        // builds without ui-theme still get the OS preference, including live
        // changes to it. When the service exists, its resolved snapshot is
        // authoritative; system updates are already folded into that snapshot
        // by the shell, so the fallback listener steps aside.
        guard('theme', () => {
          const media = typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-color-scheme: light)')
            : null
          let fromTheme = false
          const onSystemChange = (event) => {
            if (!fromTheme) themeStore.set(event.matches ? 'light' : 'dark')
          }
          if (media !== null && typeof media.addEventListener === 'function') {
            media.addEventListener('change', onSystemChange)
            ctx.effect(() => () => media.removeEventListener('change', onSystemChange))
          }
          ctx.inject(['theme'], (injected) => {
            const theme = injected.get('theme')
            if (theme === undefined) return
            const sync = (snapshot) => {
              const scheme = snapshot?.active?.colorScheme
              if (scheme !== 'light' && scheme !== 'dark') return
              fromTheme = true
              themeStore.set(scheme)
            }
            sync(theme.getTheme())
            const stop = ctx.on('theme/change', sync)
            return () => {
              if (typeof stop === 'function') stop()
              fromTheme = false
              themeStore.set(systemColorScheme())
            }
          })
        })

        // --- the pet ------------------------------------------------------
        //
        // Deliberately registered before anything else: `shell.overlay` is
        // live from boot, whereas the settings slots only exist once the user
        // opens that page. If anything below ever throws again, she is already
        // mounted by then.

        guard('pet', () => {
          ctx.slots.inject('shell.overlay', () =>
            ctx.slots.register(
              { name: 'shell.overlay', id: NS, order: 100 },
              Pet,
            ),
          )
          TRACE.push('slot:shell.overlay:injected')
        })

        // --- her page in the settings sidebar ------------------------------
        //
        // Two registrations, both keyed on the same id: `settings.section`
        // adds the row to the sidebar, and `settings.section.icon` is asked for
        // `{only: <row id>}`, so the glyph only paints beside her own row.

        guard('settings-section', () => {
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: NS,
                order: 45,
                label: () => t('settings.title'),
              },
              PetSettingsSection,
            ),
          )
          TRACE.push('slot:settings.section:injected')
        })

        guard('settings-section-icon', () => {
          ctx.slots.inject('settings.section.icon', () =>
            ctx.slots.register(
              { name: 'settings.section.icon', id: NS, order: 45 },
              PetSectionIcon,
            ),
          )
        })

        // --- the compact row in General ------------------------------------

        guard('settings-row', () => {
          ctx.slots.inject('settings.general.item', () =>
            ctx.slots.register(
              {
                name: 'settings.general.item',
                id: NS,
                order: 40,
                label: () => t('settings.title'),
              },
              PetSettingsRow,
            ),
          )
        })

        // --- bubbles ------------------------------------------------------

        /**
         * Shows a line for a while. Every caller passes its own duration, so
         * a poke's reaction and the ambient muttering do not fight over one
         * shared timeout.
         */
        /**
         * Puts a balloon on screen. `sub` is the quieter second line the
         * balance answer needs; `tone` is 'plain' or 'alert', and only the
         * former is her voice — an alert is the interface telling the truth.
         */
        function showBubble(text, sub, tone, holdMs) {
          if (hiddenReason(settingsStore.get()) !== null) return
          const previous = bubbleStore.get()
          bubbleStore.set({ text, sub, tone, nonce: previous.nonce + 1 })
          if (hideTimer !== undefined) {
            hideTimer()
            hideTimer = undefined
          }
          if (!(holdMs > 0)) return
          hideTimer = timer?.timeout(() => {
            hideTimer = undefined
            bubbleStore.set({ text: null, sub: null, tone: 'plain', nonce: bubbleStore.get().nonce + 1 })
          }, holdMs)
        }

        function sayLines(lines, holdMs) {
          if (lines.length === 0) return
          showBubble(lines[Math.floor(Math.random() * lines.length)], null, 'plain', holdMs)
        }

        // The pointer handlers sit outside `apply` (a drag must not re-render
        // the tree), so the speakers are handed to them through these
        // module-level bindings rather than being captured.
        say = sayLines
        sayBubble = showBubble

        // --- the balance answer -------------------------------------------

        /**
         * Asks the host, because only the host can see the current provider
         * and the account service. The three failure shapes are distinguished
         * on purpose: "this provider has no balance API" is a fact about the
         * provider, and saying it plainly is better than a retry button that
         * could never succeed.
         */
        function readBalance() {
          fetch(API_BASE + '/balance', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
            .then((response) => (response.ok ? response.json() : Promise.reject(new Error('HTTP ' + response.status))))
            .then((result) => {
              const provider = typeof result?.provider === 'string' ? result.provider : ''
              const label = provider === '' ? t('balance.providerUnknown') : provider
              if (result?.kind === 'ok') {
                const wallets = Array.isArray(result.wallets) ? result.wallets : []
                if (wallets.length === 0) {
                  sayBubble(t('balance.empty'), t('balance.provider') + label, 'plain', 6000)
                  return
                }
                sayBubble(
                  wallets.map((wallet) => moneyLabel(wallet)).join('   ·   '),
                  t('balance.provider') + label,
                  'plain',
                  6500,
                )
                return
              }
              if (result?.kind === 'unsupported') {
                sayBubble(t('balance.unsupported'), t('balance.provider') + label, 'alert', 6000)
                return
              }
              if (result?.kind === 'missing') {
                sayBubble(t('balance.missing'), t('balance.provider') + label, 'alert', 6000)
                return
              }
              sayBubble(t('balance.failed'), t('balance.provider') + label, 'alert', 6000)
            })
            .catch(() => {
              sayBubble(t('balance.failed'), null, 'alert', 5000)
            })
        }

        checkBalance = () => {
          sayBubble(t('balance.checking'), null, 'plain', 2200)
          readBalance()
        }

        // --- the desktop window -------------------------------------------
        //
        // The helper cannot see this page, so the page tells it what to show.
        // Only the *hidden* case is reported as visible: while the window is
        // on screen she is already here, and two of her at once would be one
        // too many.
        function reportDesktop() {
          const settings = settingsStore.get()
          const payload = {
            desktop: onDesktopSurface(),
            desktopPet: settings.desktopPet !== false,
            enabled: settings.enabled,
            display: settings.display,
            name: petName(settings),
            size: settings.size,
            glass: clampGlass(settings.glass),
            lang: localeStore.get(),
            hidden: document.visibilityState === 'hidden',
            // the desktop window mirrors what she is doing in here: idle,
            // thinking with the magnifier, or writing with the quill
            mode: poseStore.get(),
      skin: skinStore.get(),
          }
          return fetch(API_BASE + '/report', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
            .then((response) => (response.ok ? response.json() : undefined))
            .then((body) => {
              if (body === undefined || typeof body !== 'object' || body === null) return
              const next = { electron: supportStore.get().electron, state: supportStore.get().state }
              if (typeof body.electron === 'boolean') next.electron = body.electron
              if (typeof body.electronState === 'string') next.state = body.electronState
              if (next.electron === supportStore.get().electron && next.state === supportStore.get().state) return
              supportStore.set(next)
            })
            .catch(() => {})
        }

        ctx.effect(() => {
          let stopSettings
          let stopLocale
          let heartbeat
          const onVisibility = () => {
            reportDesktop()
          }
          guard('desktop-report', () => {
            reportDesktop()
            stopSettings = settingsStore.subscribe(reportDesktop)
            stopLocale = localeStore.subscribe(reportDesktop)
            document.addEventListener('visibilitychange', onVisibility)
            // A 30s heartbeat covers the case where the window was hidden by
            // the OS rather than by the page (minimise, lock screen) and no
            // visibility event ever fired.
            heartbeat = timer?.interval(reportDesktop, 30000)
          })
          return () => {
            if (stopSettings !== undefined) stopSettings()
            if (stopLocale !== undefined) stopLocale()
            document.removeEventListener('visibilitychange', onVisibility)
            if (heartbeat !== undefined) heartbeat()
          }
        })

        // --- which form to wear -------------------------------------------
        ctx.effect(() => {
          guard("skin", () => {
            syncSkin()
            const stopSettings = settingsStore.subscribe(syncSkin)
            const stopEffort = effortStore.subscribe(syncSkin)
            return () => {
              stopSettings()
              stopEffort()
            }
          })
        })

        // --- muttering ----------------------------------------------------

        /**
         * The ambient chatter loop.
         *
         * Deliberately irregular and deliberately slow: she speaks every 24
         * to 52 seconds, so the corner stays alive without becoming a ticker.
         * The gap is re-rolled every time rather than being a fixed interval,
         * for the same reason the blinks are uneven — a metronome is what
         * makes a character read as a sprite.
         *
         * A line is chosen for the pose she is *in* when the timer fires, so
         * she never announces "third draft" while standing there with a book.
         */
        const CHATTER_MIN_MS = 24000
        const CHATTER_SPREAD_MS = 28000
        const CHATTER_HOLD_MS = 5200

        function scheduleChatter() {
          if (chatterTimer !== undefined) {
            chatterTimer()
            chatterTimer = undefined
          }
          if (timer === undefined) return
          const delay = CHATTER_MIN_MS + Math.random() * CHATTER_SPREAD_MS
          chatterTimer = timer.timeout(() => {
            chatterTimer = undefined
            const settings = settingsStore.get()
            if (settings.chatter && hiddenReason(settings) === null) {
              say([chatterLine()], CHATTER_HOLD_MS)
            }
            scheduleChatter()
          }, delay)
        }

        ctx.effect(() => {
          guard('chatter-loop', scheduleChatter)
          return () => {
            if (chatterTimer !== undefined) chatterTimer()
            if (hideTimer !== undefined) hideTimer()
            chatterTimer = undefined
            hideTimer = undefined
          }
        })

        // --- timers and locale -------------------------------------------

        // Both are optional services: without `timer` she simply never
        // mutters, and without `locale` she falls back to English. Neither is
        // a reason to keep her off the screen.
        guard('timer', () => {
          ctx.inject(['timer'], (injected) => {
            timer = injected.get('timer')
            scheduleChatter()
            return () => {
              timer = undefined
            }
          })
        })

        guard('locale', () => {
          ctx.inject(['locale'], (injected) => {
            const locale = injected.get('locale')
            if (locale === undefined) return
            const apply = () => {
              const snapshot = locale.getSnapshot()
              if (typeof snapshot?.active === 'string') localeStore.set(snapshot.active)
            }
            apply()
            const stop = locale.subscribe(apply)
            return stop
          })
        })

        // --- keep her on screen -------------------------------------------

        /**
         * Re-seat her after the window changes shape.
         *
         * Both paths need it: a dragged position is stale by definition, and a
         * docked one is only stale once the box no longer fits — which is why
         * the docked case also drops back to the corner when the window has
         * shrunk past the margins.
         */
        ctx.effect(() => {
          const onResize = () => {
            guard('resize-clamp', () => {
              const settings = settingsStore.get()
              if (settings.position === null) return
              updateSettings({ position: place(settings.position, false) })
            })
          }
          window.addEventListener('resize', onResize)
          const vv = window.visualViewport
          if (vv) vv.addEventListener('resize', onResize)
          return () => {
            window.removeEventListener('resize', onResize)
            if (vv) vv.removeEventListener('resize', onResize)
          }
        })

        // --- the console probe ---------------------------------------------
        //
        // Defined here, unconditionally, on purpose. It used to live inside the
        // `uiConversation` injection below, which meant that whenever that
        // service was missing the probe vanished too — so `__dshClaudePet()`
        // answering `is not defined` told you nothing at all. Defined at this
        // level it always exists, and `attached: false` / `lastError` point at
        // the bridge instead of leaving you guessing. Read-only, and nothing
        // in the pet depends on it.
        window.__dshClaudePet = () => ({
          pose: poseStore.get(),
          sessionId: trackedId,
          running: bridgeRunning,
          open: bridgeActivity.open,
          attached: bridgeAttached,
          partial: bridgeActivity.legacy?.partial != null,
          runningCalls: (bridgeActivity.legacy?.runningCalls ?? []).map((call) => ({
            name: call?.name,
            phase: call?.phase,
          })),
          settings: settingsStore.get(),
          surface: onDesktopSurface() ? 'desktop' : 'web',
          hidden: hiddenReason(settingsStore.get()),
          position: currentPosition(),
          bubble: bubbleStore.get().text,
          lastError: bridgeError,
        })

        // --- the reasoning level, when the model reports one ----------------
        //
        // The levels come from the model catalog the host already resolved:
        // nothing is hard-coded, a provider with its own ladder needs no
        // special case, and a model without reasoning simply yields no rows.
        ctx.inject(["sessions", "modelDirectories"], (injected) => {
          const sessions = injected.get("sessions")
          const directories = injected.get("modelDirectories")
          if (sessions === undefined || directories === undefined) return

          let tracked
          let stopDirectory

          function publish() {
            let levels = []
            let current = null
            try {
              const directory = directories.directoryFor(tracked)
              const snapshot = directory.store.getSnapshot()
              const selection = snapshot.current
              current =
                selection !== undefined && selection !== null && typeof selection.reasoningEffort === "string"
                  ? selection.reasoningEffort
                  : null
              for (const group of snapshot.groups ?? []) {
                for (const model of group.models ?? []) {
                  if (
                    selection !== undefined &&
                    selection !== null &&
                    (model.id !== selection.model || group.id !== selection.provider)
                  ) {
                    continue
                  }
                  const reasoning = model.reasoning
                  const efforts = reasoning !== undefined && Array.isArray(reasoning.efforts) ? reasoning.efforts : []
                  levels = efforts.map((effort) => ({ id: effort.id, name: effort.name }))
                }
              }
            } catch (error) {
              bridgeError = String(error && error.message ? error.message : error)
              levels = []
              current = null
            }
            effortStore.set({ levels, current })
          }

          function sync() {
            const list = sessions.list.getSnapshot()
            let best
            let bestUpdated = -Infinity
            for (const id of list.ids) {
              const row = list.byId[id]
              if (row === undefined) continue
              if ((row.retainedBy?.mainView ?? 0) <= 0) continue
              if (row.updatedAt > bestUpdated) {
                bestUpdated = row.updatedAt
                best = id
              }
            }
            if (best === tracked) return
            tracked = best
            if (stopDirectory !== undefined) {
              stopDirectory()
              stopDirectory = undefined
            }
            effortStore.set({ levels: [], current: null })
            if (best === undefined) return
            try {
              const directory = directories.directoryFor(best)
              directory.load().catch(() => {})
              stopDirectory = directory.store.subscribe(publish)
              publish()
            } catch (error) {
              // Unknown session: no levels, so the picker keeps the hand-picked form.
            }
          }

          const stopList = sessions.list.subscribe(sync)
          sync()
          return () => {
            stopList()
            if (stopDirectory !== undefined) stopDirectory()
          }
        })

        // --- the thinking/working bridge -----------------------------------
        //
        // The thinking/working distinction lives in the Conversation layer.
        // Wrapping the bridge in `inject` waits for that service properly
        // instead of polling for it, and keeps the two independent: she still
        // appears (idle) in a shell that never brings the conversation up.
        // The callback's return value is the disposer, so the subscription is
        // torn down with the injection.
        ctx.inject(['sessions', 'uiConversation'], (injected) => {
          const conversation = injected.get('uiConversation')
          const sessions = injected.get('sessions')
          if (conversation === undefined || sessions === undefined) return
          TRACE.push('bridge:attached')

          /**
           * The session the main column is showing, or nothing.
           *
           * Only `mainView` counts. Following whichever session happens to be
           * running would let background work — a subagent, or a session you
           * are not looking at — pull her into a pose that has nothing to do
           * with what is on screen. When no session is displayed she rests.
           */
          function pickSession(list) {
            let bestId
            let bestUpdated = -Infinity
            for (const id of list.ids) {
              const row = list.byId[id]
              if (row === undefined) continue
              if ((row.retainedBy?.mainView ?? 0) <= 0) continue
              // Two sessions can briefly both claim the main view during a
              // switch; the more recently touched one is the new one.
              if (row.updatedAt > bestUpdated) {
                bestUpdated = row.updatedAt
                bestId = id
              }
            }
            return bestId
          }

          function publish() {
            // `bridgeRunning` is the fallback for a window whose `turn/start`
            // was never loaded; `openTurn` is the precise signal when it is.
            poseStore.set(
              poseOf({
                open: bridgeActivity.open || bridgeRunning,
                legacy: bridgeActivity.legacy,
              }),
            )
          }

          function detach() {
            if (stopOpenTurn !== undefined) {
              stopOpenTurn()
              stopOpenTurn = undefined
            }
            if (stopChat !== undefined) {
              stopChat()
              stopChat = undefined
            }
            bridgeActivity = { open: false, legacy: undefined }
            bridgeAttached = false
          }

          /**
           * Follow the chosen session's Conversation.
           *
           * Two borrowed sources, both official:
           *
           * - `binding.openTurn` is the latest open turn number, published even
           *   with no view active — "the agent is mid-turn" without touching
           *   the session's raw event window.
           * - `binding.target('chat')` is the chat view's snapshot, whose
           *   `legacy.partial` / `legacy.runningCalls` say what is streaming
           *   and which tool calls are outstanding. Subscribing activates the
           *   target; harmless here, because the session she follows is the one
           *   already on screen.
           *
           * Returns whether the session could be followed at all. `sync`
           * retries while it is false: the list can announce a session a beat
           * before its generation is materialised, and without the retry she
           * would sit on the `running` fallback for the rest of the turn.
           */
          function attach(id) {
            detach()
            const sessionBinding = sessions.binding(id)
            if (sessionBinding === undefined) return false

            let bound
            try {
              // Throws when the session is unknown or its binding is stale.
              bound = conversation.binding(sessionBinding)
            } catch (error) {
              bridgeError = String(error && error.message ? error.message : error)
              return false
            }

            const openTurn = bound.openTurn
            const chat = bound.target('chat')
            bridgeActivity = {
              open: openTurn.getSnapshot() !== undefined,
              legacy: chat.getSnapshot()?.legacy,
            }
            stopOpenTurn = openTurn.subscribe(() => {
              bridgeActivity.open = openTurn.getSnapshot() !== undefined
              publish()
            })
            stopChat = chat.subscribe(() => {
              // May be undefined while the view assembles; `poseOf` copes.
              bridgeActivity.legacy = chat.getSnapshot()?.legacy
              publish()
            })
            return true
          }

          function sync() {
            try {
              const list = sessions.list.getSnapshot()
              const id = pickSession(list)
              if (id !== trackedId) {
                trackedId = id
                if (id === undefined) {
                  detach()
                } else {
                  bridgeAttached = attach(id)
                }
              } else if (id !== undefined && !bridgeAttached) {
                // Picked before its generation existed; the list will not
                // necessarily fire again on its own.
                bridgeAttached = attach(id)
              }
              bridgeRunning = id === undefined ? false : list.byId[id]?.running === true
              publish()
            } catch (error) {
              bridgeError = String(error && error.message ? error.message : error)
            }
          }

          const stopList = sessions.list.subscribe(sync)
          sync()

          // Returning the teardown hands it to the injection: when
          // `uiConversation` goes away the bridge goes with it.
          return () => {
            stopList()
            detach()
          }
        })
      },
    }
  },
})
