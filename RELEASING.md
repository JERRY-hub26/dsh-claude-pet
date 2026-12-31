# 发版清单

这份清单是给「要发一个新版本」的人（也可能是以后的自动化）用的。每一步都有验证办法，别跳。

## 0. 两个目录，别搞混

| 目录 | 是什么 |
| --- | --- |
| `...\deepseek-harness\packages\dsh-claude-pet` | **生效目录**。profile 用 `link:` 指向它，改这里立刻生效。所有源码改动都在这。 |
| `C:\Users\yujkn\Documents\dsh-claude-pet` | **发布用克隆**。提交、打 tag、推送都在这儿。不要手改。 |

把前者同步进后者：

```bash
./default-workspace/sync-repo.sh "提交说明"
```

脚本会：`robocopy /MIR`（排除 `.git`）→ 有变化才 commit → push 最多重试 4 次 → 用 `rev-parse HEAD == origin/main` 判定成功。

## 1. 改版本号与记录

- `package.json` 的 `version` 改成新版本（语义化：修 bug 或文档 = patch，新功能 = minor）
- `CHANGELOG.md` 顶部加一条，写用户能感知的变化，一句话一条
- 有新增文件的话，记得加进 `package.json` 的 `files`（这个白名单决定 npm 包里有什么）

## 2. 本地自检

```bash
node --check lib/client.js
node --check lib/index.js
node --check runtime/helper/main.cjs
node --check runtime/helper/pet.js
node --check runtime/helper/preload.cjs
node --check runtime/helper/lines.js
node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'))"
npm pack --dry-run          # 看文件数与体积，别把 2MB 的 GIF 打进包里
```

`npm pack --dry-run` 的输出要和预期一致：改动素材时文件数会变，体积不该突然翻倍。

## 3. 提交并推送

```bash
./default-workspace/sync-repo.sh "Release 0.3.x"
```

推送成功后会打印短 SHA。**注意**：判断成功只看 `rev-parse HEAD == origin/main`，不要看输出里有没有 `main -> main`（`! [rejected]` 也包含这串）。

## 4. 打 tag 与写 Release

```bash
cd C:/Users/yujkn/Documents/dsh-claude-pet
git tag -a v0.3.x -m "dsh-claude-pet 0.3.x"
git push origin v0.3.x
gh release create v0.3.x --title "dsh-claude-pet 0.3.x" --notes-file ../路径/release-notes-0.3.x.md
```

Release 正文用中英双语，写「用户能感知的变化」，不要写内部重构。

## 5. 发布到 npm

账号 `jerryhui`，必须用 **Granular Access Token**（`All packages` + `Read and write` + 勾选 `Bypass two-factor authentication`）。一次性验证码 OTP **不被接受**，会报 `403 ... bypass 2fa enabled is required`。

```bash
node "C:/Users/yujkn/AppData/Local/Programs/nodejs/node_modules/npm/bin/npm-cli.js" \
  --userconfig C:/path/to/npmrc publish
```

- `--userconfig` 必须给 **Windows 路径**，给 `/tmp/...` 会被解析成 `C:\tmp`，然后报 `need auth`
- 发布后 npm 会先挂一个 `0.0.0-stage` 占位版本，几十秒后才出现真版本，属正常
- 发完把 token 文件删掉，并提醒去 npmjs 上 Revoke

## 6. GitHub Packages（自动）

工作流 `.github/workflows/publish-github-packages.yml` 会在两种情况下运行：GitHub Release 发布时自动触发，或在 Actions 页面手动 `workflow_dispatch`。

它不改主分支里的包名，也不碰 npmjs。runner 上用 `scripts/prepare-github-packages.mjs` 临时生成一个带作用域的副本 `@jerry-hub26/dsh-claude-pet`：改写 `package.json` 的 `name` 与 `publishConfig`、`cordis.patch.yml` 的 bundle 名，以及 `lib/client.js` 的 ModuleLoader id。认证使用 Actions 自带的 `GITHUB_TOKEN`（需要工作流里的 `packages: write`），不需要把 PAT 放进 Secrets。

发布后在同一次运行的日志末尾核对版本、tarball 地址和 integrity。npmjs 的包名、安装命令、镜像同步都保持原样；两个 registry 的版本应相同。若同一个版本已经传过，工作流会跳过重复发布。

## 7. 同步国内镜像（最容易漏）

```bash
curl -X PUT "https://registry.npmmirror.com/dsh-claude-pet/sync?sync_upstream=true"
```

不同步的后果：国内插件管理器默认只读 npmmirror，用户装新版会报 `ERR_PNPM_PACKAGE_NOT_FOUND`。

## 8. 验证

```bash
# npm 与镜像的版本、范围、shasum 是否一致
node -e "Promise.all([fetch('https://registry.npmjs.org/dsh-claude-pet/latest').then(r=>r.json()),fetch('https://registry.npmmirror.com/dsh-claude-pet/latest').then(r=>r.json())]).then(([a,b])=>console.log(a.version,a.dist.shasum,'|',b.version,b.dist.shasum))"

# 从 GitHub 重新下载整包，跑结构检查与桌面窗冒烟
# verify-download.mjs / verify-window.mjs 在 default-workspace 下
```

三处必须一致：GitHub `package.json` 的 version、latest Release 的 tag、npm latest 的 version。

## 9. 市场目录（不用手动操作）

插件市场读的是 npm 包 `dsh-plugin-catalog`，每天 **02:23 UTC（北京 10:23）** 重建一次。新版本号、描述、截图会在下一次重建后出现在市场里，最多滞后一天。

如果只是改了 README / 截图而想立刻生效，只能等；想确认是否已生效，看 catalog 里自己那条的 `version` 字段有没有变。

## 常见故障

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `git push` 报 `Failed to connect` / `Recv failure` | GitHub 连接被掐（本地网络） | 重试；仍不行就改用 Git Data API 推（token 在 `%TEMP%\gh_token.txt`） |
| `npm publish` 报 403 要 2FA | token 没勾 Bypass 2FA | 重建 Granular token |
| 用户装不上、报 PACKAGE_NOT_FOUND | 镜像没同步 | 跑第 6 步 |
| 市场卡片还显示旧版本 | catalog 未重建 | 等次日 10:23 后重开市场 |
| 桌面浮窗不出现 | 没有 Electron 且下载失败 | 设 `DSH_CLAUDE_PET_ELECTRON` 指向任意 electron.exe |
