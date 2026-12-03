# 通用 Agent 手机网关：设计草案

> 目标：**一套手机页面，接所有 agent**，而不是每个 agent 复制一份插件。

## 现在的问题

```
dsh-mobile-chat   → 只认 DSH 的 /api/mobile/v1/*
pi-mobile-chat    → 只认 pi 的 RPC
（下一个 agent）  → 又要复制第 3 套
```

页面和协议绑死了，每接一个 agent 就要再写一遍列表、消息、发送、停止、流式……这是重复劳动，也一定会不同步。

## 目标结构

```
┌────────────────────────────────┐
│  手机页面（一份，只认统一 API）  │
└───────────────┬────────────────┘
                │  /api/mobile/v1/*
┌───────────────▼────────────────┐
│  网关（gateway）                 │
│  ├─ 统一会话模型                  │
│  ├─ 统一事件流（text/tool/done）  │
│  └─ 适配器插件                    │
└───────────────┬────────────────┘
                │  adapter 接口
   ┌────────────┼────────────┬──────────┐
   ▼            ▼            ▼          ▼
 DSH          Pi          Qwen       Kimi/ACP
(HTTP)      (RPC)       (serve)     (stdio)
```

**关键点**：页面、网关、适配器三层解耦。加一个 agent = 写一个适配器文件，不改页面。

## 统一 API（与现有 DSH 手机 API 对齐）

沿用已经跑通的形状，页面不用大改：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/sessions?limit=` | 会话列表 |
| GET | `/api/session/messages?sessionId=&beforeSeq=&afterSeq=&limit=` | 消息分页 |
| POST | `/api/session/send` | 发消息 |
| POST | `/api/session/stop` | 停止 |
| GET | `/api/session/stream` | SSE 事件流 |
| GET | `/api/session/models` | 模型列表 |
| POST | `/api/session/model` | 切模型 |
| GET | `/api/monitor` | 运行状态（跑没跑完） |
| POST | `/m/pair` | 配对（发设备凭据） |

> 手机页现在用的就是这套，所以**页面代码几乎不用动**，只是从"直连 DSH"改成"连网关"。

## 适配器接口（核心）

一个适配器实现这些方法即可：

```js
export default {
  id: 'pi',
  name: 'Pi',
  capabilities: { sessions: 'single', stop: true, models: true, approvals: false },

  async listSessions()                    // → [{ sessionId, title, running, lastText, updatedAt }]
  async getMessages(sessionId, opts)      // → { items: [{ id, role, text, blocks, seq, time }] }
  async send(sessionId, text)             // → { ok }
  async stop(sessionId)                   // → { ok }
  async listModels()                      // → [{ id, label }]
  async setModel(modelId)                 // → { ok }
  subscribe(onEvent)                      // → unsubscribe；事件：text / tool-start / tool-end / done / error
  async health()                          // → { ok, version }
}
```

**能力声明（capabilities）** 很重要：Pi 没有审批卡片，页面就自动隐藏审批区；某个 agent 不支持排队，页面就不显示排队按钮。

## 各 agent 的接入方式（已验证）

| Agent | 通道 | 难点 | 状态 |
|---|---|---|---|
| **DSH** | 已有 `/api/mobile/v1/*` | 无（现成） | ✅ 已跑通 |
| **Pi** | `pi --mode rpc`（JSONL stdio） | 单会话，需自己维护历史 | ✅ 已验证 |
| **Qwen Code** | `qwen serve`（HTTP+SSE） | 需要登录态 | ⚠️ 未登录挡着 |
| **Kimi Code** | `kimi acp`（stdio） | ACP 协议要转 | ⚠️ 未验证 |
| **任意 HTTP agent** | 自定义适配器 | 无标准 | 插件化后自然支持 |

## 分期计划

### Phase 0：抽接口（不动功能）

- 把 pi-mobile-chat 的 `lib/pi-rpc.js` 包成第一个适配器
- 网关跑起来，页面接网关，行为与现在一致
- **验收**：Pi 能正常聊天，功能和现在一模一样

### Phase 1：把 DSH 也做成适配器

- DSH 适配器 = 转发到本机 `/api/mobile/v1/*`（几乎零成本）
- **验收**：同一个页面，配置里切换 agent，两个都能用

### Phase 2：第二个真实 agent（Qwen 或 Kimi）

- 选一个能跑通的做第二个适配器
- **验收**：三个 agent 共用一套页面

### Phase 3：外网

- 直接复用 `dsh-mobile-relay`（它本来就是 agent 无关的）
- 每个用户一个子域，和现在 DSH 版一样

## 风险与取舍

| 风险 | 应对 |
|---|---|
| DSH 的 API 形状不是通用标准 | 就把"统一 API"定义成我们自己的标准，DSH 适配器去适配它 |
| 不同 agent 能力差异大（审批/队列/子代理） | 用 `capabilities` 声明，页面按能力显示，不做虚假承诺 |
| 维护两套页面 | 明确废弃 pi-mobile-chat 的页面，只保留适配器 |
| 做太久没有产出 | Phase 0 控制在一天内，先让 Pi 在新结构下跑通 |

## 命名

```
agent-mobile-gateway     网关 + 适配器宿主
agent-mobile-ui          手机页面（从 dsh-mobile-chat 抽出）
adapter-dsh / pi / qwen  各适配器（可以放在 gateway 里的 adapters/ 目录）
```

> 也可以更省事：网关就是现在这个仓库，加一个 `adapters/` 目录。

## 结论

**值得做**，因为这是唯一不会随 agent 数量线性膨胀的做法。

但顺序要对：**先把 Pi 跑在新结构里（Phase 0），再谈第二个 agent**。否则容易做成一个空架构。
