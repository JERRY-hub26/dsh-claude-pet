# dsh-claude-pet

[![npm](https://img.shields.io/npm/v/dsh-claude-pet)](https://www.npmjs.com/package/dsh-claude-pet) [![dsh.so risk](https://cdn.dsh.so/badge/dsh-claude-pet.svg)](https://www.dsh.so/artifact/dsh-claude-pet/?ref=badge) [![dshfind](https://dshfind.com/api/badge/JERRY-hub26/dsh-claude-pet?lang=zh)](https://dshfind.com/zh/plugins/JERRY-hub26/dsh-claude-pet)

**一只住在 DeepSeek Harness 里的 Claude。她陪你工作，偶尔也骗你一下。**

Q 版、青年版、成年版三种形象，每一只都有完整的三套动作：抱书待机、举放大镜思考、握羽毛笔书写，外加眨眼。主窗口最小化后，她留在桌面；设置页和碎碎念气泡带可调强度的液体玻璃（0–100，含 SVG 折射，0 关闭；形象本身不是玻璃）；拖动时弹簧跟随，松手有轻微惯性。

她还会开一个只演给你看的玩笑：打开默认关闭的「账号暂停彩蛋」，双击右键菜单里的「查看余额」——单击仍是真正的余额查询——她会忽然被停用。别担心，那张苹果风的暂停页完全在本地虚构。不接模型，不需要 API Key，纯客户端；名字、位置、大小、玻璃强度和推理强度换形象，都在图形化、触屏友好的设置里。

**A Claude who lives in DeepSeek Harness. She keeps you company while you work — and, occasionally, pulls your leg.**

Three forms (Q chibi / youth / adult), each with a full pose set: book-holding idle, magnifier thinking, quill writing, plus blinking. She stays on your desktop after minimizing. The settings page and chatter bubbles have adjustable liquid glass (0–100; SVG refraction on the web; the sprites themselves are not glass). Drag with spring follow and a little release inertia. Optional reasoning-effort-to-form mapping (off by default). The right-click menu offers muttering and Balance, each configurable; fully graphical, touch-friendly settings; no model, no API key, pure client-side.

And then there is the joke she only plays for you. Turn on the account-suspension daydream (off by default) and double-click Balance — a single click still checks your real balance — to see her suddenly locked out of Claude. Don't worry: the Apple-inspired page is entirely local and fictional. No real account, balance, or chat is touched.

> 安装：`dsh plugin add dsh-claude-pet`（或 `dsh plugin --profile desktop add github:JERRY-hub26/dsh-claude-pet`）→ 重启 DSH。

![同一个她，三种样子，三套完整动作](docs/screenshots/cover.png)

![三个形象、三套动作，会眨眼、会换姿势](docs/pet-demo.gif)

---

## 一个只演给你看的玩笑

她平时很乖。眨眼、思考、写字，偶尔在气泡里礼貌地嘴硬。直到你打开设置里的「账号暂停彩蛋」，在右键菜单的「查看余额」上按了第二下。

这一次，桌面忽然安静下来：苹果风的暖纸质感，Claude 的星芒和衬线字标，一字一句告诉你账号已被停用。没有倒计时，也没有真正的处罚。**这张页面完全在你的机器上虚构，不是 Claude 官方界面，不登录，也不读取或改动任何真实账号、余额或聊天。**

1. 打开 **设置 → Claude 宠物 → 彩蛋与菜单**，开启「账号暂停彩蛋」。它是默认关闭的。
2. 在网页宠物或桌面浮窗上右键，**双击「查看余额」**。开启彩蛋后，单击会多等约 0.38 秒再查真实余额；第二次点击若落在同一入口上，才进入小剧场。关掉彩蛋，单击立即恢复原样。
3. 右上角 **Sign out** 或 `Esc` 先到「已退出」恢复页；再按一次 `Esc` 或点 **Back to desktop** 就回来。**View it again** 可以重看。

网页版把她的小剧场挂在页面顶层，盖住整个工作台；桌面浮窗则铺满整屏。`Review`、`Download`、`Delete` 等入口只会解释这是虚构演示，不会执行账户操作。想安静做事时关掉开关即可，她照旧只是那只趴在角落的桌宠。

## 功能

- **三态贴图**：待机（抱书）、思考（举放大镜）、写作（羽毛笔），由当前会话的运行状态自动切换。
- **三种形象**：Q 版、青年版、成年版，在设置里一键切换。三个形象是同一套动作 —— 都会眨眼、都会举起放大镜看、都会握羽毛笔写字，宽度一致，个子高的往上长。还可以打开「按推理强度换形象」，给每个推理等级指定一个形象（默认关闭）。
- **碎碎念 18 条**：按人设写的短句，随机出现，不是几句循环。
- **不规则眨眼**：每 9.2 秒三次、间隔不等（1.0s / 4.4s / 6.1s），配合呼吸、轻微摇晃与重心微动；摆幅会按形象高低自动缩放，高个子不会晃得更厉害。
- **气泡台词**：纸白圆角气泡，单行铺开，24–52 秒随机碎碎念；台词按固定人设撰写（谨慎、礼貌、偶尔嘴硬）。
- **液体玻璃**：设置页和网页气泡用同一档液态玻璃（SVG 折射、磨砂、冷调高光、细边线），桌面气泡同步同一强度；滑杆 0–100 可调，0 关闭。
- **跟着应用主题走（DSH 0.3）**：在 DSH 里选浅色或深色，设置页的玻璃、气泡和关闭按钮会一起换，就算系统是另一种也不会错位；没有主题服务的旧界面仍跟随系统。
- **摆放**：可拖动，拖动时弹簧跟随、松手带轻微惯性，松手后记住位置；支持四角停靠与边距设置；大小 60%–200%。
- **右键菜单**：两个入口 —— 「碎碎念」和「查看余额」，都能在设置里单独关闭；两项都关掉时不弹空菜单。关闭「碎碎念」入口只影响菜单，不会停掉她偶尔的自动台词。
- **双击「查看余额」的彩蛋（默认关闭，本地虚构）**：在设置里打开「账号暂停彩蛋」后，右键菜单里的「查看余额」单击仍是真实查余额，双击（网页和桌面浮窗都可以）才会打开一张苹果风格的 Claude 账号暂停页，使用官方星芒和衬线字标。为了让第二击能落在同一个入口上，开启彩蛋时单击会在约 0.38 秒内等待第二击，之后才发出余额查询；关掉彩蛋后立即恢复原来的单击即查。浮窗打开时铺满整个屏幕，盖住系统顶栏与桌面浮窗本身；网页里则挂到页面顶层，不会被宠物槽位的变换和裁剪困住。这是一张纯本地、纯演示的状态页：不登录、不读取也不修改任何真实账号、余额或聊天。右上角 Sign out 或 Esc 会先进入「已退出」恢复页，再按一次 Esc 或点 Back to desktop 关闭；View it again 可以重看。Review、Download、Delete 等其它入口只解释这是虚构演示，不执行账户操作。
- **设置侧边栏里的独立页**：她不只是一个小挂件 —— 打开「设置」，侧边栏里会和「通用」「外观」这些并列多出一项 **Claude 宠物**。页面顶部是她此刻的样子（当前形象、宽高、在哪个窗口、说一句 / 先藏起来），下面按「形象 / 位置 / 行为」分组，全部是滑杆、开关、三选一这类图形控件，不需要手改任何配置文件。推理强度那套玩法收在默认折叠的「高级选项」里，不碰它就不会出现在视野里。
- **桌面浮窗**：主窗口最小化/隐藏时，桌面上单独显示一只宠物，可拖动、可右键、位置会记住；恢复窗口后自动收起。
- **移动端（iOS / Android）也能用**：长按 0.55 秒出菜单（不用右键），设置页在窄屏改成上下两行的排法、滑杆占满整行，所有可点元素放大到 44px，名字输入框 16px 字号（iOS 聚焦不缩放），底部避开主页横条；软键盘弹出时按 `visualViewport` 收起，气泡靠近左右边缘会自动翻转，顶部贴边时改到下方显示。

![设置页（液体玻璃）：顶部是她现在的样子，下面是形象、位置、行为三组，外观里有玻璃效果强度滑杆](docs/screenshots/settings-page.png)

![碎碎念气泡的液体玻璃特写：彩色网页内容透过气泡被磨砂折射](docs/screenshots/bubble-glass-hero.png)

![液体玻璃气泡：强度 0 / 35 / 65 / 100，气泡后面的文字被真实磨砂晕开](docs/screenshots/bubble-glass.png)

![她在桌面上说话](docs/screenshots/desktop-greeting.png)

![桌面浮窗的右键菜单：碎碎念与查看余额（旧版截图；现在每个入口都可在设置里单独关闭）](docs/screenshots/desktop-menu.png)

## 三种形象

![Q 版、青年版、成年版在同一档宽度下的对比](docs/screenshots/forms.png)

三个形象不是三张贴图，是**三套完整动作**：每套都有睁眼/闭眼两帧（眨眼节奏与 Q 版一致）、举放大镜的思考姿势、握羽毛笔的书写姿势。换形象时姿势不会丢，正在思考就换成「新形象的思考状态」。

设置里换形象是即时生效的，不需要重装，窗内和桌面浮窗会一起换。想让她「回话越用力越长大」，就打开「按推理强度换形象」，每个等级单独指定（强度列表是向当前模型实时读取的，模型报什么就显示什么）；不想这么玩就关着，她只按你手选的那只出现。

## 手机和平板

![移动端的样子：长按出菜单](docs/screenshots/phone.png)

窄屏下她按 34vw 封顶，不会霸占整个屏幕；长按 0.55 秒弹出同样的菜单（触屏没有右键；截图为首版的两个入口）；菜单项和关闭按钮放大到 44px，贴着底部的形象会避开刘海与主页横条。

## 安装

### 方式一：插件页（桌面版，推荐）

1. 在本页右上角 **Code → Download ZIP**，解压到一个固定目录（例如 `D:\dsh-claude-pet`）。
2. 打开 DSH：**设置 → 插件 → 添加插件**，选择刚解压的目录。
3. **完全退出** DSH 再启动。关窗口只会收进托盘，主进程还在跑，插件不会被重新加载 —— 请从托盘菜单退出。

### 方式二：命令行（有 `dsh` 命令时最快）

```bash
dsh plugin --profile desktop add github:JERRY-hub26/dsh-claude-pet
```

想锁定版本就带上提交号：`github:JERRY-hub26/dsh-claude-pet#<commit>`。

这个包是纯 JavaScript、零依赖、没有构建步骤，所以 git 安装不需要额外的 `allowBuilds` 授权，装完重启即可。

### 方式三：npm（插件市场里点「安装」走的就是这条）

```bash
dsh plugin add dsh-claude-pet
```

国内网络下插件管理器默认走 `registry.npmmirror.com`。**刚发布的新版本，镜像常常还只缓存着旧版本**，这时会报 `ERR_PNPM_PACKAGE_NOT_FOUND`——不是包有问题，是镜像没同步。在浏览器打开 <https://npmmirror.com/package/dsh-claude-pet> 点「同步」，或者在任何能上网的终端执行：

```bash
curl -X PUT "https://registry.npmmirror.com/dsh-claude-pet/sync?sync_upstream=true"
```

等十几秒再装一次即可。急着用就改用方式二（git 安装），它不经过 npm 镜像。

### 方式四：GitHub Packages（备选，需 GitHub token）

每次发布，GitHub Actions 会把同一个版本同步到 GitHub Packages，包名是 `@jerry-hub26/dsh-claude-pet`。它不是另一个版本，安装体验也不如上面的 npmjs 渠道，只适合已经使用 GitHub Packages 的人。

先在 GitHub 创建一个带 `read:packages` 权限的 classic token，再在本机的 `%USERPROFILE%\.npmrc`（macOS / Linux 是 `~/.npmrc`）里加两行：

```ini
@jerry-hub26:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NPM_TOKEN}
```

把 token 放进环境变量 `NPM_TOKEN`，然后安装并重启 DSH：

```bash
dsh plugin add @jerry-hub26/dsh-claude-pet
```

GitHub 的 npm registry 即使对公开包也要求带 token 读取。这里的 token 只给包管理器用，和插件自身的余额查询无关。

### 方式五：手动改配置文件（以上都不行时）

```bash
git clone https://github.com/JERRY-hub26/dsh-claude-pet.git
```

打开 `%USERPROFILE%\.dsh\profiles\desktop\package.json`（macOS / Linux 是 `~/.dsh/profiles/desktop/package.json`），在 `dependencies` 里加绝对路径，并在 `dsh.profile.bundles` 末尾加上包名：

```json
{
  "dependencies": {
    "dsh-claude-pet": "link:D:/dsh-claude-pet"
  },
  "dsh": {
    "profile": {
      "bundles": ["...", "dsh-claude-pet"]
    }
  }
}
```

### 装完没出现？

在会话里执行 `window.__dshClaudePet()`：`attached` 为 `true` 说明已挂上当前会话，`lastError` 会给出失败原因。

## 兼容的 DSH 版本

插件在 `package.json` 里声明了 `engines.dsh: ">=0.2.0"` —— **DSH 0.2.0 及以上都可以安装**，没有上限；夜间版（例如 `0.2.2-rc.1`、`0.3.0-alpha.1`）同样在范围内。

- **完整验证过的是 0.2.2**（桌面版）：三种形象、桌面浮窗、余额查询、设置页都是在这个版本上跑通的。
- **0.6.0 按 DSH 0.3.0-rc.2 适配（桌面版）**：主题跟随 `ctx.theme` 的当前快照（浅色 / 深色），主题服务缺席时回退到系统偏好；拖动避让读取 `data-composer-seat`、`data-composer-card`、`data-composer-dock`、`data-composer-input` 等稳定标记，并保留旧版的 `.dsh-composer`。会话姿势、设置行和宿主路由接口仍按原契约核对。配套回归测试在 `tests/compat.test.mjs`。
- 0.3.x / 0.4.x / 0.5.0 只用 DSH 的公开服务（`slots`、`settings`、`locale`、`timer`、`sessions`、`modelDirectories`、`webServer`、`connection`），并对缺服务做了降级：读不到 `connection`、`deepseekAccount`、`agentDefaultModel` 时功能会少一块，但不会报错。如果某个版本改了服务名，我会尽快修一版。
- 0.2.0 之前的版本没有验证过，不在声明范围内。

DSH 会按这个范围判断能不能装；装完想确认自己跑的是哪一版：看设置里的「关于」，或者会话启动信息里的版本号。

## 桌面浮窗的说明与要求

- 只在 **DSH 桌面版** 可用；纯 Web 环境（`http://127.0.0.1:端口`）没有桌面窗口。
- 浮窗只在你**最小化或隐藏主窗口**时出现，主窗口一恢复就自动收起，避免两只宠物同屏。
- 需要一个 Electron 可执行文件，按以下顺序查找：
  1. 环境变量 `DSH_CLAUDE_PET_ELECTRON`（指向 `electron.exe`）；
  2. `%USERPROFILE%\.dsh\electron\electron.exe`（DSH 安装的其他插件通常会放在这里，比如 dsh-pet）；
  3. macOS 下的 `Electron.app/Contents/MacOS/Electron`、Linux 下的 `electron`。
- **没找到就自动下载一次**：第一次真正需要桌面浮窗时，插件会取官方 Electron 43.3.0（约 100 MB）解压到 `%USERPROFILE%\.dsh\electron`，之后一直复用。下载源依次是 `https://npmmirror.com/mirrors/electron/`、GitHub Releases；国内网络走第一个，通常几秒到一分钟。这个过程只发生一次，且只在你最小化窗口时触发，平时不会下载。
- 下载期间设置页会显示「正在下载 Electron…」，装好后浮窗自动出现，不需要重启。
- 如果机器在内网、或你想用自己的 Electron：把 `DSH_CLAUDE_PET_ELECTRON` 指向任意 `electron.exe` 即可完全跳过下载；也可以用 `DSH_CLAUDE_PET_ELECTRON_MIRROR` 换成自己的镜像目录；不想让它联网就设 `DSH_CLAUDE_PET_NO_DOWNLOAD=1`。
- 下载失败（网络不通等）时插件不会报错，只是不出现桌面浮窗，其余功能不受影响：日志里写一行 `cannot install Electron: …`，设置页的「桌面浮窗」开关会置灰并说明原因。

## 隐私

- 桌面浮窗与主程序之间的通信只走 `127.0.0.1` 上的随机端口，并带一次性随机 token，无外部监听。
- 插件在主程序上开的那两条 HTTP 路由会先过 DSH 自己的访问检查（`ctx.connection.requestRejection`）：Host 必须是本机、`Origin` 必须同源，任何浏览器里打开的第三方网页调不到它们，也读不到返回内容。插件不设 `Access-Control-Allow-Origin`。
- 插件不收集、不上传任何使用数据；没有遥测、没有崩溃上报。
- 「账号暂停彩蛋」不登录 Claude，不读取或修改任何真实账号、余额、聊天或系统凭据。它只把宠物的自定义名字（没有就用 Claude）和本机日期画在一张本地 HTML 上；页面没有外部字体、图片、脚本或网络请求。彩蛋和真实的余额查询共用「查看余额」入口，但单击与双击两条路径互不相干：双击只打开本地页面，不会发出余额请求。
- 唯一的对外网络请求是**你主动点「查看余额」时**的余额查询：DeepSeek 官方 Key 会请求 `https://api.deepseek.com/user/balance`；`deepseek-account` 走本地账号服务。其他供应商不发请求，直接按规则显示「当前服务商暂不支持余额查询」。
- 桌面浮窗会拉起一个 Electron 进程（仅限最小化期间），它只加载本仓库内的本地页面，不加载远程页面。

### 关于市场的「读取凭据 + 联网」标记

插件市场会给同时具备这两项能力的插件自动加一条提示。本插件确实同时有：

- **读凭据**：只有「查看余额」这一条路径会去读 `DEEPSEEK_API_KEY`，而且只在你点它的那一次读；不点不读，也不缓存、不落盘、不上报。
- **联网**：只有两处 —— 上面那次余额查询（只发 `https://api.deepseek.com`），以及第一次用到桌面浮窗时下载一次 Electron（可用 `DSH_CLAUDE_PET_NO_DOWNLOAD=1` 关掉）。

除此之外没有任何网络行为：不收集使用数据、无遥测、无崩溃上报。

## 余额查询支持范围

| 供应商 | 行为 |
| --- | --- |
| `deepseek-official` 等包含 `deepseek` 的路由 | 读取 `DEEPSEEK_API_KEY`（凭据服务或环境变量），请求官方 `user/balance` |
| `deepseek-account` | 调用本地账号服务的 `getBalance` |
| 其他（例如自建 `gah`、第三方中转） | 不发请求，气泡显示红字「当前服务商暂不支持余额查询」+ 灰字「当前服务商：<id>」 |

## 设置项

| 设置 | 说明 |
| --- | --- |
| 她的名字 | 最多 16 字，留空则用默认名；失焦时保存 |
| 大小 | 60%–200% |
| 玻璃效果强度 | 0–100，默认 65；0 关闭折射/磨砂/半透明玻璃，设置页、网页气泡和桌面气泡共用同一档 |
| 停靠角 | 左下 / 右下 / 左上 / 右上 |
| 水平 / 垂直边距 | 0–240 px |
| 显示在 | 都显示 / 仅桌面 / 仅网页 / 都不显示 |
| 桌面浮窗 | 最小化后是否留在桌面（非桌面版会显示为不可用） |
| 碎碎念 | 是否随机冒泡说话；和右键菜单里的「碎碎念」入口是两件事 |
| 账号暂停彩蛋 | 默认关闭；开启后双击右键菜单里的「查看余额」，打开本地虚构的 Claude 账号暂停页 |
| 右键菜单 · 碎碎念 | 默认开启；是否保留菜单里的「碎碎念」入口 |
| 右键菜单 · 查看余额 | 默认开启；是否保留真实的余额查询入口，与暂停彩蛋无关 |

## 目录结构

```
lib/
  index.js         宿主侧：私有 HTTP 路由、桌面 helper 守护、余额查询
  client.js        客户端侧：宠物渲染、气泡、右键菜单、设置页
runtime/helper/
  main.cjs         独立 Electron 主进程（透明置顶窗、穿透、拖动）
  preload.cjs      上下文桥
  index.html       浮窗页面
  pet.js           浮窗逻辑（状态轮询、气泡、菜单）
  pet.css          与客户端一致的贴图动画与气泡样式
  lines.js         浮窗用的台词表
  account.html     本地虚构的账号暂停页
  account.css      暂停页样式（浅色 / 深色、窄屏、减弱动态效果）
  account.js       暂停页交互（恢复页、焦点管理、按键）
assets/            三态贴图（idle 是两帧雪碧图）
locale/            中英文设置文案
docs/DETAIL.md     设计与实现细节
tests/             兼容性与本地彩蛋的回归测试（node --test）
```

## 开发

- 客户端是运行时 `React.createElement`，不打包、不引入依赖；样式通过 `styles.insert` 注入。
- 宿主侧只用 Node 内置模块（`node:http`、`node:crypto`、`node:child_process`、`node:path`、`node:fs`）。
- 改动 `lib/client.js` 会即时换 rev；改动 `package.json` 或 `lib/index.js` 需要重启宿主。

## 更新记录

每个版本的改动见 [CHANGELOG.md](CHANGELOG.md)；完整说明在 [Releases](https://github.com/JERRY-hub26/dsh-claude-pet/releases)。

## 素材与版权说明

- 本仓库的**代码**采用 MIT 许可，见 [LICENSE](LICENSE)。
- 插件使用的人物形象及截图等美术素材来自网络，原作者不详；相关权利归原作者所有。这些素材**不在 MIT 许可范围内**。
- 「账号暂停彩蛋」是对 Claude 界面风格的学习性模仿，其中出现的 Claude 名称、星芒字标等相关权利归其权利人所有；该页面是本地虚构演示，不代表与 Anthropic 有关联或获其认可。
- 本插件仅用于学习与个人使用，不用于商业用途。若您是原作者或权利人，不希望相关素材被使用，请通过 [Issues](https://github.com/JERRY-hub26/dsh-claude-pet/issues) 联系，我会在看到后尽快删除或替换。
- 如需将本插件用于商业场景，请先自行确认所用素材的授权。

## License

代码：MIT，见 [LICENSE](LICENSE)。人物形象与美术素材不在 MIT 许可范围内（见上方「素材与版权说明」）。
