# dsh-mobile-chat — 项目存档

> 最后更新：2026-11-28 00:45（0.3.1：输入区对齐桌面、排队消息可编辑、提示音）
> 位置：`D:\tool\claude_code\dsh-mobile-chat`
> npm：`dsh-mobile-chat@0.3.1`（maintainer `luoxin10086`，MIT）

## 一句话

给 DeepSeek Harness 加一个**手机聊天页**：会话页顶栏一个手机图标 → 弹二维码 → 手机扫码 → 在手机浏览器里用同一个 `dsh web` 的 `/m` 页面聊天。不需要 App、不需要额外服务；链接里带 UUID，直接输地址进不来。

## 架构

```
手机浏览器 ──HTTP──> dsh web (同一进程)
   │                    ├─ /m              本插件注册的静态页（三个文件）
   │                    ├─ /m/info         仅本机：返回带 UUID 的地址
   │                    ├─ /m/qr.png       二维码（编码 ?t=<uuid>）
   │                    ├─ /m/pair         POST {t} → 校验 UUID → 换发设备凭据
   │                    ├─ /m/archive      归档清单（SWR 缓存，?fresh=1 强制重扫）
   │                    └─ /api/mobile/v1/*   dsh-mobile-plugin 提供的移动 API
   └─ SSE /session/stream ──> 触发刷新（350ms 去抖）
```

- **宿主半边** `lib/index.js`：`ctx.webServer.register({ kind: 'prefix', path: '/m', handler })`，同进程同端口，`inject: ['webServer']`。
- **浏览器半边** `lib/client.js`：`window.__ModuleLoader__.load({ id, factory })`，`factory` 返回 `{ default: { name, inject: ['slots'], apply } }`；注入样式 + 右下角浮动按钮 + `conversation.session.header.actions` 插槽按钮 + 二维码弹层。
- **手机页** `web/`：三个静态文件，无构建、无框架、零依赖（宿主侧仅依赖 `qrcode`）。

## 访问控制（0.3.0 起）：扫码 = 配对，不是登录

| 项目 | 说明 |
|---|---|
| 二维码 | 一次性配对票据 `?k=<uuid>`，5 分钟有效，核销后作废（内存 Map，重启清空） |
| 配对 | 页面 `POST /m/pair {k, name}` → 宿主 `consumeTicket` → 读内部 6 位码 → 调 `/api/mobile/v1/pair` → 返回设备凭据 |
| 配对之后 | 手机靠设备凭据；URL 无参数，直接输 `http://<ip>:3080/m` 即可 |
| 未配对 | 只显示「需要扫码配对」，无输入框 |
| 已配对 + 旧链接 | 启动优先用凭据，不会被已核销的票据拦住 |
| 凭据失效 | 401 → 清凭据 → 提示重新扫码（不再静默重试） |
| 多设备 | 一张票据配一台；每台独立凭据，可单独吊销 |

6 位配对码仍存在（移动插件的要求），但**只活在服务端**，永不展示给用户。

配对细节：所有 `/m/pair` 串行执行（移动插件的 6 位码每成功一次就轮换），遇到 401 会清码缓存并重试一次；设备名由页面按 UA 上报（微信 / iPhone / iPad / Android / Mac / Windows / Web）。

## 数据接口（都来自 dsh-mobile-plugin）

| 用途 | 请求 | 返回要点 |
|---|---|---|
| 配对 | `POST /api/mobile/v1/pair` `{code, device}` | `token`、`deviceId`、`permissions`、`credentialExpiresAt` |
| 会话列表 | `GET /api/mobile/v1/sessions?limit=100` | `items[]`：`sessionId/title/running/completed/blank/cwd/updatedAt/lastMessage/lastTurn` |
| 消息 | `GET /api/mobile/v1/session/messages?sessionId=&limit=50` | `items[]`：`role/text/blocks[{type:'tool-call',name,state}]/time/seq/turn` |
| 发送 | `POST /api/mobile/v1/session/send` `{sessionId, text}` | `{ok}` |
| 运行状态 | `GET /api/mobile/v1/monitor` | `items[]`：`sessionId/running/completed/pendingCard` |
| 实时流 | `GET /api/mobile/v1/session/stream?sessionId=` | SSE，`data: {"type":"session/jobs|session/projection|session/queue|..."}` |
| 归档列表 | `GET /session-archive/list` | `items[]`：`id/title/archivedAt`（来自 dsh-session-archive，**每次 7.4 秒**） |
| 恢复归档 | `POST /session-archive/restore` `{sessionId}` | `{ok}` |

鉴权头：`X-Dsh-Device-Credential: <token>`，token 存 localStorage（`dshm.token`）。

## 关键决策

1. **独立页面而非 CSS 补丁**：早期 `dsh-mobile-shell` 用 CSS 改桌面 DOM，出现「终端面板挤进 56px 图标栏」「切会话侧栏缩回」等问题，已卸载。
2. **挂在宿主服务器上**，不起第二个服务（对比 dsh-pocket 的 proxy + cloudflared）。
3. **UUID 链接即钥匙**：比 6 位码不可猜，且删掉手输入口；代价是链接泄露即失守。
4. **不用 EventSource**：它不能带自定义头，用 `fetch` + `ReadableStream` 手写 SSE 解析。
5. **不重写 SSE reducer**：帧只作为「有新内容」的信号，去抖 350ms 后重读派生好的消息列表。
6. **归档走 stale-while-revalidate**：归档插件每次全量扫描 7.4 秒，宿主缓存并在过期时后台刷新，请求永不阻塞；刷新失败用 `refreshFailed` 显式暴露，不静默。
7. **只显示顶层会话**：`session-<uuid>` 是顶层，裸 UUID 是子代理会话（评审/QA），桌面侧栏也不显示。
8. **按 cwd 分组**：手机列表和桌面侧栏一致，默认展开最近活跃的工作区。

## 踩过的坑（按踩坑顺序）

| 坑 | 现象 | 结论 |
|---|---|---|
| 桌面 DOM 的 CSS 方案 | 终端面板挤进图标栏、逐字换行 | 放弃 CSS 补丁，改独立页 |
| cookie 绑 authority | 换 IP/地址后 401 | 每台设备重新配对 |
| `dsh web --host` | 绑 `127.0.0.1` 时手机打不开 | 必须绑局域网 IP；`DSH-Web.bat` 已改成自动检测 IP |
| 会话列表首屏慢 | 5–10 秒 | 宿主预热 + 列表缓存 + 骨架屏 |
| 列表混两个工作区 | 以为「归档的也显示了」 | 按 `cwd` 分组 |
| 列表混子代理会话 | `game-factory-demo` 显示 29 个，电脑只有 3 个 | 只保留 `session-` 前缀的 ID |
| 归档慢 | `/session-archive/list` 7.4 秒 | 宿主 SWR 缓存（52ms） |
| 归档页无返回 | 只能点顶部胶囊 | 加返回箭头 + 「已归档」标题 |
| **二维码扫不进** | 扫码后弹「需要扫码打开」 | 面板用 `?t=<时间戳>` 当缓存破坏参数，被宿主当成 UUID；改成 `_=`，并让宿主只接受标准 UUID |
| `pnpm add file:` 是复制 | 改完源码 profile 里没变 | 每次改完重跑 `pnpm add file:...` |
| 插件改名 | 只改目录不够 | 包名 + patch + 宿主 name + client id + profile 依赖/bundles + 重启 |
| 延迟重启失败 | 笔记本换网后旧 IP 绑不上，脚本仍先杀了服务 | 停止前先校验绑定地址存在；`DSH-Web.bat` 改为「已运行就开浏览器」 |
| npm 2FA | `EOTP`，`--auth-type=web` 无效 | 需要认证器 OTP，或用户自己发 |
| npm 异步发布 | 返回 202，注册表先只有 `0.0.0-stage` | 等 1–3 分钟再看 `dist-tags` |
| 名字被占 | `dsh-mobile-web`、`dsh-mobile-shell` 已有人发布 | 用 `dsh-mobile-chat` |

## 开发流程

```powershell
# 改 web/ 或 lib/ 后同步到 profile
cd D:\tool\dsh_data\profiles\web
pnpm add "file:D:/tool/claude_code/dsh-mobile-chat" -w --reporter=silent

# 只改 web/：手机刷新即可（宿主按请求读盘）
# 改 lib/index.js 或 lib/client.js：需要重启 dsh web
```

启动（桌面快捷方式 `DSH-Web.bat`，已改成自动检测 IP + 已运行则只开浏览器）：

```bat
D:\tool\npmPlugin\dsh.cmd web --host <检测到的局域网IP>
```

## 发布流程

```powershell
cd D:\tool\claude_code\dsh-mobile-chat
npm pack --dry-run                                   # 确认 8 个文件、无本地路径
npm publish --registry https://registry.npmjs.org    # 需要 OTP
```

发布后验证：

```powershell
curl -s https://registry.npmjs.org/dsh-mobile-chat | node -e "..."
# dist-tags.latest 是否为新版本；dist.shasum 是否与本地 npm pack 一致
```

**同一版本号不能重发**；改内容先升 version。0.2.0 的 shasum：`53554d7d3731f520a5c192e79f5c5bf562526d84`。

## 已验证过的

- 新设备扫码（全新浏览器配置）→ 自动配对 → 直接进列表；
- 直接访问 `/m/index.html`（无 `t`）→ 显示「需要扫码打开」，无输入框；
- 会话按工作区分组（claude_code 10 / game-factory-demo 3，与桌面一致）；
- 归档页 52ms 渲染 19 条、返回箭头、恢复后缓存失效；
- SWR：过期 69 秒后请求仍 27ms 返回并后台刷新，9 秒后 age 归零；
- 消息时间、回复用时、运行中「深度求索中 · 用时」；
- 桌面 1280 宽度不受影响。

## 未完成 / 下一步

1. **审批与提问卡片**（`/approval/respond`、`/question/respond` 已就绪，`/monitor` 带 `pendingCard`）；
2. **推送通知**（PWA + Web Push），手机客户端的核心价值；
3. SSE 逐字增量渲染（现在只触发整段刷新）；
4. 文件/图片上传（`/upload/begin|chunk|finish`）；
5. PWA（manifest + 添加到主屏幕）；
6. 「重置访问链接」按钮（现在只能删 `access.json`）；
7. Markdown 表格与有序列表；
8. 工作区折叠状态持久化。

## 相关文件

| 文件 | 作用 |
|---|---|
| `lib/index.js` | 宿主：`/m` 静态、`/m/info`、`/m/qr.png`、`/m/pair`、`/m/archive` |
| `lib/client.js` | 浏览器：样式、浮动按钮、顶栏按钮、二维码弹层 |
| `web/index.html` | 页面骨架（列表 / 对话 / 输入 / 扫码提示 / 计时条） |
| `web/app.js` | 全部客户端逻辑（UUID 配对、列表、消息、SSE、归档、计时） |
| `web/style.css` | 手机样式，跟随系统深色模式 |
| `cordis.patch.yml` | 插件行注册 |
| `README.md` | 对外说明（npm 页面用） |
| `PROJECT.md` | 本文件 |

---

## 2026-11-28 进展与事故记录

### 完成
- 输入区对齐桌面：`+` 图片上传、`/` 指令、`@` 文件、权限胶囊、模型胶囊、停止/发送随输入切换
- 排队消息：展示 + 编辑 / 立即 / 删除
- 提问卡（`question/requested`）：手机可回答，含计划评审
- 常用任务模板（localStorage）、长按消息复制 / 分享
- 公网链路打通：`dsh-mobile-relay` 部署在阿里云 8.137.217.147:8081，手机蜂窝网络实测可用
- 两个包均开源：`dsh-mobile-chat`、`dsh-mobile-relay`（MIT，GitHub imtokenxinluo）

### 事故与教训
1. **`taskkill /T` 连带杀掉 DSH 进程** → 用户以为"关机"。以后只用单 PID，不用 `/T`。
2. **`package.json` 被插入字面 `` `n ``** → JSON 非法 → 插件 import 失败 → `/m` 404。改 JSON 必须用编辑器并 `require()` 校验后再同步。
3. **重启脚本日志文件冲突** → `EBUSY`，重启半途而废。日志路径不复用。
4. **公开仓库泄露租户 token**（`start-client.bat` 被 `git add -A`）→ 已从仓库移除、轮换 token、客户端更新。

### 当前阻塞
- ICP 备案未提交（域名实名 11-28 通过，需满 3 个工作日，约 12-02）
- 语音输入 / 系统推送依赖 HTTPS（Secure Context），备案后实现
---

## 2026-12-01 复盘：这两天踩过的坑（按代价排序）

### 1. `--host 0.0.0.0` DSH 不支持（浪费 2 轮 + 服务中断）

DSH 只接受具体 IP。传 `0.0.0.0` 时进程**启动约 10 秒后 exit code 1**，日志里只有一行
RemoteException，容易误判成"端口占用"。

- 正确做法：绑当前局域网 IP（launcher 的默认行为）
- 想让程序"不依赖 IP"，要么改程序，要么让调用方（隧道客户端）每次重连时**重新探测** IP

### 2. pnpm 会复用旧副本，改了代码却没进安装目录

`pnpm add file:...` 在版本号不变时可能直接复用缓存，**安装目录的 mtime 比源码还旧**。
后果：改了权限面板逻辑，手机上跑的还是旧代码，白查一小时。

- 现在每次改完必须验证：比对 mtime，或 `curl /m/app.js | grep 特征串`
- 更狠的办法：删 `node_modules/<pkg>` 再 `pnpm add`

### 3. Windows 批处理必须 CRLF

用写文件工具写 `.bat` 会得到 LF 换行，cmd 把整个文件当一行解析，
报错形如 `'n' 不是内部或外部命令`。**bat 一律用 `Set-Content -Encoding ascii` 生成**。

### 4. 别在同一条命令里"杀进程 + 起进程"

连着两次 `taskkill` 之后命令被中断（因为我杀的是承载当前会话的进程），
服务就空在那儿等人手动救。**重启必须交给独立的、已 detach 的脚本**：
`kill → 等待 → watchdog 接管 → 重启隧道客户端`，每一步都写日志。

### 5. 隧道不支持 SSE

`/session/stream` 在隧道里返回 501，页面回落到轮询。于是：
- 流式输出没有（只能整段刷新）
- **排队项完全看不到**（`session/queue` 只走 SSE）
- 审批/提问卡片延迟高

排队编辑因此做不成：宿主只暴露了 `updateQueue`（写），没有"读队列"的 RPC，
fork 里 `ctx.get('sessions')` 拿不到 inbox，只能返回 `unsupported`。

### 6. fork 的新路由要登记权限，否则 403

`permissions.js` 里每个路径都有档位；漏登记会返回
`permission-unclassified ↓ "这条接口没有登记所需权限，暂不放行"`。
新加路由 = 注册路由 + 登记权限，两处都要改。

### 7. 滚动容器不是消息列表

`#messages` 是 `overflow: visible`，真正的滚动容器是 `main#view-chat`。
改滚动逻辑前先问 DOM："哪个元素的 scrollHeight > clientHeight"。

### 8. CodeBuddy / WorkBuddy 的探索结论

- WorkBuddy 内置腾讯 CodeBuddy CLI（`@genie/agent-cli`），支持
  `-p --output-format stream-json`、`--serve`（REST + SSE + ACP）、`--permission-mode`，
  还能跑 `deepseek-*` / `glm-*` / `kimi-*` 模型
- `--serve` 的网关 API 是 Swagger 文档化的（129 个端点），**接它不需要写 CLI 适配器**
- 但模型调用要求登录腾讯账号（`AuthenticationRequiredError`），且 API 标着 Beta
- Web UI 没打包（页面只提示"自行 npm run build"），所以手机端得我们自己出
- 法律边界：本地自用风险低；**从 WorkBuddy 包里抠 `codebuddy-lite-wb.mjs` 分发 = 侵权**

### 9. 备案与合规

- 蜀ICP备2026076137号，2026-12-01 通过
- 个人备案是**非经营性**：把服务器给第三方用（尤其收费）需要增值电信业务经营许可证
- 备案号已挂手机页底部（部署副本注入，源码保持空，不能带进 npm 包）
- 通过后 30 天内还要办**公安联网备案**

---

## 2026-12-03 发布与复盘

### 版本线

| 包 | 版本 | 关键内容 |
|---|---|---|
| dsh-mobile-chat | 0.3.2 | 修重复渲染、进会话落底、搜索/草稿/未读/新建/改名、代码复制、图片放大、列表轮询、断线提示 |
| dsh-mobile-chat | 0.3.3 | 本地快捷指令（10 条）、首屏缓存、修「返回误响铃」「会话点不开」、移除语音与刷新按钮 |
| dsh-mobile-chat | 0.3.4 | 加载更早的消息、离开会话后跑完仍响铃 |
| dsh-mobile-core | 0.1.0 | 首次发布（fork 自 dsh-mobile-plugin，去掉桌面端 client） |
| dsh-mobile-core | 0.1.1 | **去第三方化**：清空上游写死的总控/公用中转/反馈/OTA 四个默认地址 |

### 架构定型（只开 443）

```
手机 ──443──> Caddy ──> 127.0.0.1:8081（租户 me  → 本机 DSH）
同事 ──443──> Caddy ──> 127.0.0.1:8083（租户 luo → 同事 DSH）
客户端 ──443──> https://dshnode.com/_relay/pull
```

- 租户端口只听 `127.0.0.1`，防火墙只留 22 / 80 / 443
- 每加一个用户 = 建租户 + 加一条 Caddy 配置，**不碰防火墙**
- 客户端自动探测上游（依次试 `127.0.0.1` 和各网卡 IP），DSH 绑哪个都能被隧道找到

### 安全加固

- SSH 改密钥登录（ed25519），关闭密码认证
- fail2ban：5 次失败封 1 小时
- unattended-upgrades：自动打安全补丁，不自动重启
- 提交前凭据扫描（`scripts/check-secrets.mjs` + pre-commit hook），8 类模式含高熵随机串
- 已泄露的租户 token 已轮换；口令/密钥存 `.secrets/`（不在任何 git 仓库内）

### 复盘一：同一个状态位被多处写入

「跑完响铃」这一个功能，连续踩了四次：

1. 监视器请求返回时会话已切换 → 误判跑完 → 加 stale 守卫
2. 守卫只覆盖了 `pollMonitor`，而 `backToList → stopMonitor → markRunning(false)` 是**同步**调用 → 改 `silent`
3. 停下监视后彻底不响了 → 用户离开会话就收不到通知 → 加「离场监视」
4. 离场监视开启前 `stopMonitor` 已经把 `running/runSeen` 清零 → 状态要在调用**之前**捕获

**教训**：改一个状态位之前，先 `grep` 出它的**全部**写入点。`markRunning`、`hasMoreOlder` 都是这样被漏掉的。

### 复盘二：「加载更早」不生效

同一个问题在代码里有**两处**判「到底了」：

```js
hasMoreOlder = incoming.length >= 30   // 首屏 29 条 → 永远 false
```

只改了自己新写的那一处，旧的还在生效。

**教训**：判断「数据到底」不能用条数猜，要用「本次请求没有新条目」。宿主少给几条是常态。

### 复盘三：无头测试会污染设备列表

无头 Chrome 固定用 iPhone UA，每跑一次测试就在宿主设备列表里留一台"iPhone"。

**现在的做法**：
- 测试统一走 `mobile-review/probe-lib.mjs` 的 `withPairedDevice()`，finally 必撤销、SIGINT 也收尾
- 撤销自己会让凭据立刻失效 → **永远最后撤自己**
- 测试后自检有无 `probe-*` 残留

### 复盘四：部署索引时用相对路径

读取失败 → 上传空文件 → 插件源短暂 500。

**教训**：跨目录操作一律用绝对路径；部署后必须回读验证（现在有 `check-index.mjs`）。

### 已知限制

| 项 | 状态 |
|---|---|
| 息屏 / 切后台响铃 | ❌ 浏览器冻结定时器，需 Web Push（未实现） |
| 隧道下 SSE | ❌ 长轮询隧道承载不了 SSE，回落 1.2 秒轮询 |
| 排队消息编辑 | ❌ 宿主接口返回 unsupported |
| 插件市场 | 索引已就绪，profile 未启用 |

### 测试资产

| 脚本 | 用途 |
|---|---|
| `mobile-review/probe-lib.mjs` | 配对助手，自动撤销 |
| `mobile-review/mobile-probe.mjs` | 冒烟测试模板 |
| `mobile-review/cdp-run.mjs` | 无头 Chrome 跑页面脚本 + 截图 |
| `mobile-review/check-*.mjs` | 各类线上校验（版本、包内容、索引） |

