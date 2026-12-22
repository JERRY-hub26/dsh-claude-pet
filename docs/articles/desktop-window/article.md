# DeepSeek Harness 插件实战：一个透明桌面窗，和它看不见的坑

这是 2026 CSDN 硬核技术实战征文的第二篇投稿。上一篇拆了 `dsh-claude-pet` 的加载链路，结尾留了一个口子：桌宠为什么关掉主窗口还在，以及为什么没有走 stdin。这篇把那个窗口拆开看看。

插件还是同一个：[GitHub](https://github.com/JERRY-hub26/dsh-claude-pet)，MIT 许可。下面的代码以仓库里现在的 `runtime/helper/main.cjs` 和 `lib/index.js` 为准。

![封面](IMAGES/cover.png)

## 为什么要再起一个进程

最直接的想法是把桌宠塞进 DSH 主窗口里。网页端确实就是这么做的：`lib/client.js` 在页面里画一只宠物，主窗口最小化，它自然跟着消失。问题在于用户要的是“窗口收起来以后，她还留在桌面上”。

DSH 桌面版本身是 Electron。你可以在同一个 Electron 进程里再开一个透明 BrowserWindow，但这个窗口的生命周期还是绑在主进程和它的窗口管理上；主窗口收进托盘、渲染进程挂起、或者页面重载，都可能把桌宠一起带走。更麻烦的是，主窗口的最小化、隐藏和托盘逻辑属于 DSH，不是插件能改的。

所以桌宠的桌面形态被拆成了独立进程：DSH 的 host 进程负责状态，另起一个 Electron 进程 `runtime/helper/main.cjs` 只负责那个透明窗口。两个进程之间没有共享内存，只靠一个本地端口说话。

主进程这一侧负责三件事：

```js
// lib/index.js 的节选
env.DSH_CLAUDE_PET_WINDOW_FILE = windowFile
env.DSH_CLAUDE_PET_PORT = String(hostPort)
env.DSH_CLAUDE_PET_TOKEN = token
delete env.ELECTRON_RUN_AS_NODE

spawn(electron, [HELPER_MAIN], {
  cwd: dshHome(),
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
})
```

`delete env.ELECTRON_RUN_AS_NODE` 不是多余的一行。DSH 自己可能就是 Electron 应用，如果这个环境变量被继承下去，helper 会以普通 Node 模式启动，然后找不到 `electron` 模块，退出码 134。工作目录也没有放在 `node_modules` 里：Windows 上进程运行期间不能重命名它所在的目录，放进去之后插件升级会失败。

helper 的入口是一个普通的 Electron main 文件，里面只创建窗口、轮询状态、处理拖动和菜单。它甚至没有自己的业务逻辑，状态全部从 host 取。

![一个宠物，两个进程](IMAGES/architecture.png)

## 一个 400 × 460 的窗口，大部分是空的

桌宠的窗口比它实际轮廓大一圈，是一块固定大小的画布：

```js
const WINDOW_W = 400
const WINDOW_H = 460
const PET_BOTTOM = 96
```

宠物贴在画布底部，气泡往上长，右键菜单可能出现在任意位置。如果这个窗口接收所有鼠标事件，桌面上就会多出一块看不见的 400 × 460 玻璃，点什么都点不到。于是窗口默认开启点击穿透：

```js
win.setIgnoreMouseEvents(!next, { forward: true })
```

`next` 为 `false` 时鼠标穿透，`true` 时才接收点击。`forward: true` 让指针移动事件仍然送给窗口，页面才能判断鼠标有没有回到宠物身上。页面这边用 `elementFromPoint` 做命中检测，鼠标进入宠物或气泡就发 `pet:interactive`，离开再发一帧。菜单、气泡、宠物三个区域之外，整块透明画布都不挡桌面。

窗口本身也不是用 Web 里的 CSS 来“模拟”透明：

```js
win = new BrowserWindow({
  width: WINDOW_W,
  height: WINDOW_H,
  transparent: true,
  frame: false,
  alwaysOnTop: true,
  skipTaskbar: true,
  resizable: false,
  hasShadow: false,
  show: false,
  webPreferences: {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false,
    backgroundThrottling: false,
  },
})
```

`skipTaskbar` 让它不出现在任务栏，`hasShadow: false` 避免系统给透明窗口画一个矩形阴影，`backgroundThrottling: false` 防止窗口在后台时定时器被降频。`show: false` 加上 `ready-to-show` 之后再决定显示，是因为页面要先问 host 自己该不该出现在桌面上；先显示再隐藏会闪一下。

窗口显示的时机由 host 的状态决定：

```js
ipcMain.on('pet:set-visible', (_event, next) => {
  if (win === null || win.isDestroyed()) return
  if (next === true) {
    keepOnTop()
    win.showInactive()
  } else {
    setInteractive(false)
    win.hide()
  }
})
```

`showInactive()` 不会抢走当前应用的焦点。用户正在写代码，桌宠出现时不能把输入焦点抢走。

## 最小化以后，为什么还看得见

主窗口的最小化或隐藏只影响 DSH 自己的窗口。helper 是另一个进程，有自己的顶层窗口，`alwaysOnTop` 加上 `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })`，它不依赖主窗口是否可见。

这里还有一个容易被忽略的点：系统不会永远遵守 `alwaysOnTop`。游戏切到全屏、切换工作区、或者 shell 重启，都可能把一个置顶窗口降下去。于是 helper 里有两个看门狗：

```js
const topTimer = setInterval(keepOnTop, 1000)
const taskbarTimer = setInterval(() => {
  if (process.platform === 'win32') win.setSkipTaskbar(true)
}, 3000)
```

`keepOnTop()` 每秒重新声明一次置顶，Windows 上每三秒重新隐藏一次任务栏图标。两者都不漂亮，但比“桌宠偶尔不见”要可靠。

反过来，如果用户真正退出了 DSH，helper 不能变成孤儿窗口一直挂在桌面上。host 的私有服务器会消失，helper 的轮询开始失败，连续失败达到上限就自己退出：

```js
const POLL_MS = 400
const REQUEST_TIMEOUT_MS = 4000
const MAX_MISSES = 60
```

另外它用 `app.requestSingleInstanceLock()` 保证桌面上只有一个桌宠窗，第二个实例会直接退出，第一个实例收到 `second-instance` 时撤到前面。

## 为什么最后没用 stdin

一开始我想得更简单：主进程 spawn 一个子进程，父子之间用 stdin/stdout 传 JSON，这不就不用开端口了？

问题出在 Electron：它在启动时会关闭自己的 stdin。父进程的 `stdio` 里 `stdin` 写的是 `'ignore'`，`stdout` 和 `stderr` 只收日志。代码里写得很直白：

```js
stdio: ['ignore', 'pipe', 'pipe'],
```

`stdout` 这一行确实能被父进程读到，但只作为日志：

```js
function onHelperLine(line) {
  // stdout is a log channel only; anything the window needs it pulls from
  // the private server.
  log('[helper]', line)
}
```

状态由子进程主动来拉，父进程并不推送。另一条路也被堵住了：DSH 自己的网页服务器有登录态校验，一个从 `file://` 加载的桌面窗没有页面 cookie，没法直接请求 `/dsh-claude-pet-api/report` 或 `/state`。于是 host 自己开了一个只绑定回环地址的 HTTP 服务，helper 用端口和 token 来访问。

```js
const token = randomBytes(16).toString('hex')
hostServer.listen(0, '127.0.0.1', () => {
  const address = hostServer.address()
  hostPort = address.port
})
```

每个请求都要带 `x-pet-token`，不符合直接返回 403：

```js
if (req.headers['x-pet-token'] !== token) {
  res.statusCode = 403
  res.end('forbidden')
  return
}
```

只开 `/state` 和 `/balance` 两个接口。`/state` 返回 `{ version, pet }`，`/balance` 查当前服务商的余额。token 随机生成，只在宿主进程和子进程的环境变量里，端口只在回环地址上。

## 状态怎么同步

host 把状态变化做成一个递增的 `stateVersion`，每次用户改设置、切换形象或者宠物显隐都会 `pushState()`。helper 每 400ms 拉一次：

```js
const data = await request('/state')
misses = 0
if (data !== null && typeof data === 'object' && data.version !== stateVersion) {
  if (deliver({ type: 'state', pet: data.pet })) stateVersion = data.version
  else stateVersion = -1
}
```

这里有一个小的顺序问题。只有页面真正收到消息以后，helper 才把版本号推进到新值。如果窗口页面还在加载，`deliver` 会把消息放进 `pending` 队列，并把版本号留成 -1，等 `did-finish-load` 之后统一 `flushPending()`。否则版本号先变了而渲染进程没收到，宠物就停在旧状态上再也不刷新。

`preload.cjs` 用 `contextBridge` 把主进程的 IPC 暴露给页面，`webContents.send('pet:message', message)` 发状态和余额结果。页面本身不开 Node，只在窗口里画宠物、处理气泡和菜单。

拖动则放在主进程里做。渲染进程只报告 `pet:drag-start`、`pet:drag-move`、`pet:drag-end`，主进程每次用 `screen.getCursorScreenPoint()` 计算目标坐标，再移动窗口。松手以后会保留速度衰减，不会立刻停下：

```js
const DRAG_SPRING_K = 200
const DRAG_SPRING_C = 30
const DRAG_INERTIA_FRICTION = 5.5
const DRAG_INERTIA_MIN = 24
const DRAG_MAX_DT = 1 / 30
```

`dragTick` 里用一个带阻尼的弹簧追目标点，松手后按指数衰减速度。时间步长被限制在 1/30 秒以内，否则拖动掉帧后一次移动太远。位置会存到 `desktop-window.json`，并在下一次启动时读取；如果拖到多显示器外面，`clampToDisplaysRaw` 会把它夹回最近的屏幕。

## 看不见的窗口：那次调试

调试这个窗口时遇到过一个很怪的现场。窗口对象的 `isVisible()` 是 true，`getBounds()` 也正常，但截屏里就是一片空白。第一反应是 GPU 合成的问题。Windows 上透明分层窗口确实容易出黑边、闪烁，所以我在 win32 上加了两行：

```js
if (process.platform === 'win32') {
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-gpu-sandbox')
}
```

改完还是空。真正的原因在前端 CSS：宠物外层套了几层负责呼吸和摇摆的 div，其中几层只设了 `width: 100%; height: 100%`，没有显式高度。百分比高度要往上找参照物，上面没有高度约束就会塌成 0，最里面的 figure 再大也画不出来。最后给容器定了固定尺寸才显示出来。

这件事之后，我给自己留了一个排查顺序：先看主进程日志和 PID，确认到底有没有这个窗口；再看可见性、bounds 和页面元素的实际高度；最后才怀疑 GPU、置顶策略和多显示器。顺序反过来，很容易在 GPU 上浪费半天。

![三个坑](IMAGES/pitfalls.png)

## 项目与复现

- 仓库：`https://github.com/JERRY-hub26/dsh-claude-pet`
- 当前版本：0.5.8；本文核对的是仓库里的 `lib/index.js` 和 `runtime/helper/main.cjs`。
- 安装（任选其一，装完需要完全退出 DeepSeek Harness 再启动）：

```bash
dsh plugin --profile desktop add github:JERRY-hub26/dsh-claude-pet
# 或者从 npm 安装
dsh plugin add dsh-claude-pet
```

看窗口有没有起来，可以这么做：

1. 在设置页把“桌面浮窗”打开，或者把主窗口最小化到托盘。
2. 任务管理器里应该能看到另一个 Electron 进程，但任务栏上没有它的按钮；退出 DSH 主进程后，这个 helper 会在轮询失败后自动退出。
3. 把鼠标移到宠物身上，窗口才接收点击；移到透明空白处，鼠标会点到底下的桌面或其他窗口。
4. 想复现点击穿透问题，可以在没有透明区域的那次改动里去掉 `setIgnoreMouseEvents`，桌面上就会多出一块点不穿的空白。

## 几个可以带走的结论

- 桌宠这类“常驻桌面”的 UI，独立进程比挂在某个网页窗口里可靠；主窗口的隐藏和恢复不应该影响它。
- 透明窗口要配合 `setIgnoreMouseEvents` 做点击穿透，透明不等于自动不挡鼠标。
- Electron 的 stdin 不是给父进程用的消息通道；需要双向通信，宁可开一个带 token 的回环端口。
- `alwaysOnTop` 不是一次性设置，Windows 上最好定时重申，同时记得处理主程序退出后的自清理。
- 透明窗口调试先查元素尺寸，再查 GPU；`isVisible()` 只能说明窗口对象存在，不能说明里面画出了东西。

下一篇想写桌宠的贴图、命中检测和拖动：一张白底立绘怎么变成透明背景，以及鼠标为什么能穿过空白区域。下一篇见。
