---
name: create-aimini-plugin
description: 创建、调试并向 AIiMini 插件市场提交高质量插件的完整技能指南。涵盖目录规范、manifest.json 配置、自定义图标、ctx SDK、跨应用系统悬浮窗（system.overlay / 桌宠）、29 个 Hook 点、原生 Liquid UI 节点（含 RingTimer / Image / Bubble / 透明 WebView）与 PR 自检流程。
---

# AIiMini 插件开发与提交流程

使用本技能为 AIiMini 创建可运行、可上架官方插件市场（`1103945342/aimini-plugins`）的插件，或指导用户提交合规 PR。

## 1. 目录结构与命名规范

每个插件放在仓库 `plugins/<plugin-id>/` 下，**不要手工修改 `index.json` 和 `README.md`**（合并到 `main` 后由 CI 自动重建并提交）：

```text
plugins/<plugin-id>/
├── manifest.json     # 必填：插件清单（id、名称、版本、图标、权限、配置项、市场元数据）
├── main.js           # 必填：入口脚本（需与 manifest.entry 一致）
└── icon.png          # 可选：自定义本地图标（≤ 512KB）
```

- `plugin-id` 必须与目录名完全一致，且匹配正则 `^[a-z0-9][a-z0-9._-]{1,63}$`（全小写字母、数字、点、下划线、短横线）。
- `version` 必须符合语义化版本 `x.y.z`（例如 `1.0.0`、`1.2.0-beta.1`）。
- 单插件总大小不超过 `2 MB`，禁止包含 `.exe` / `.dll` / `.so` / `.dylib` / `.apk` / `.dex` / `.jar` 等二进制文件。

## 2. `manifest.json` 完整 Schema

```json
{
  "id": "my-awesome-plugin",
  "name": "我的示例插件",
  "version": "1.0.0",
  "description": "一句话说明插件核心功能。",
  "author": "your-github-handle",
  "icon": "✨",
  "runtime": "js",
  "entry": "main.js",
  "category": "效率工具",
  "summary": "插件市场卡片展示的简短说明（省略时默认取 description）",
  "highlights": ["特性 1", "特性 2"],
  "permissions": ["ui.slot", "commands"],
  "configSchema": {
    "greeting": {
      "type": "string",
      "title": "问候语",
      "description": "会在胶囊或命令中显示",
      "default": "你好"
    },
    "enabledGuard": {
      "type": "boolean",
      "title": "启用保护",
      "default": true
    },
    "maxItems": {
      "type": "number",
      "title": "最大条数",
      "default": 10
    }
  }
}
```

### 字段说明

- `runtime`：默认 `"js"`（应用内嵌入式 QuickJS ES2020）；若需在容器 Node.js / Cordis 桥接运行，设为 `"node-cordis"`（亦兼容 `"node"` / `"cordis"`）。
- `icon`（支持 5 种格式）：
  1. **Emoji**：例如 `"🍅"`、`"🎨"`、`"🛡️"`（推荐，体积零开销、浅深色皆清晰）。
  2. **内置 Feather 图标名**：`zap`, `shield`, `dollar-sign`, `activity`, `bell`, `bookmark`, `check`, `clock`, `cpu`, `info`, `layers`, `message-square`, `play`, `refresh-cw`, `settings`, `share`, `star`, `terminal`, `tools`, `sliders`, `folder`, `globe`。
  3. **相对图片路径**：例如 `"icon.png"`、`"assets/logo.webp"`（安装时自动下载保存到插件目录，要求 ≤ 512KB 且不含 `..`）。
  4. **HTTPS 网络图片 URL**：例如 `"https://example.com/icon.png"`（禁止明文 `http://`）。
  5. **Base64 Data URI**：例如 `"data:image/png;base64,..."`。
- `permissions`（按最小权限原则声明，仅允许以下值）：
  `ui.slot`, `overlay`, `system.overlay`, `page`, `theme`, `hooks`, `commands`, `tools`, `app`, `channel`, `cron`, `network`, `http`, `shell`, `fs`（尽量不要申请 `"*"`）。
  - 其中 **`system.overlay`** 为跨应用系统悬浮窗显式权限（用于桌宠、全局悬浮组件等切回桌面或其他 App 仍需常驻的插件）；未显式声明时 `scope: "system"` 会自动降级为应用内 `"app"` 浮窗。
- `configSchema`：`type` 仅支持 `"string"` / `"number"` / `"boolean"`。

## 3. 插件入口与 `ctx` SDK 速查

标准入口写法（支持同步或 `async`）：

```javascript
export function apply(ctx) {
  // 在此注册 Hooks、UI 槽位、悬浮窗、独立页面、工具或斜杠命令
}
```

也兼容 CommonJS：`module.exports.apply = (ctx) => { ... }` 或 `function apply(ctx) { ... }`。

### 核心 API

- **元数据与日志**：`ctx.meta`、`ctx.config`、`ctx.log.info|warn|error(...)`
- **Hook 监听与拦截**：
  - `ctx.on(point, (payload) => {}, priority?)` — 异步观察，不阻塞主链路
  - `ctx.intercept(point, (payload) => patchObj | { __blocked: true, __reason: "..." } | { __override: val } | null, priority?)` — 拦截/修改/阻断/短路
- **注册 AI 工具**：
  - `ctx.registerTool({ name, description, permission: "AUTO_APPROVE" | "ASK", parameters: { p: { type: "STRING"|"INTEGER"|"BOOLEAN"|"ARRAY"|"OBJECT", description, required } }, execute: async (args, ctx) => result })`
- **注册斜杠命令**：
  - `ctx.registerCommand({ name, description, acceptsArgs: true, run: async (args, sessionId) => "回复文本" })`
- **注册 UI 槽位**：
  - `ctx.registerUiSlot(slotId, (ctx) => PluginUiNode | null, (actionId, ctx) => {}, priority?)`
  - 刷新：`ctx.ui.invalidate(slotId)`
- **全局可拖拽悬浮窗（应用内 + 跨应用系统级）**：
  - `ctx.overlay.register({ id, title, icon, x, y, collapsible, scope, frameless, widthDp, heightDp, snapToEdge, draggable, render: () => PluginUiNode, onAction: (actionId, data) => {} })`
    - `scope`: `"app"`（默认，仅 AIiMini 应用内）或 `"system"`（**需显式声明 `"system.overlay"` 权限**，由宿主 `WindowManager` + `TYPE_APPLICATION_OVERLAY` 前台服务承载，切到桌面和其他应用仍常驻，通知栏自动带隐藏/显示/关闭快捷按钮）。
    - `frameless`: `true` 时隐藏标题栏与卡片外壳，呈现透明无边框悬浮物（适合桌宠）。
    - `widthDp` / `heightDp`: 固定窗口尺寸（可选，单位 dp；范围分别 `32~420` / `32~600`）。
    - `snapToEdge`: `true` 时松手自动贴边吸附，并在 `onAction("dragEnd", { x, y, edge })` 回调最终归一化坐标与左右侧 `"left" | "right"`。
    - `draggable`: 默认 `true`，可设 `false` 锁定位置。
  - 刷新：`ctx.overlay.invalidate()`
  - 向悬浮窗内透明 `WebView` 实时推送状态/动作（不重建 WebView）：`ctx.overlay.postMessage(overlayId, data)`
  - 查询/引导系统悬浮窗权限：`ctx.overlay.hasSystemPermission()`（返回布尔值）、`ctx.overlay.requestSystemPermission()`（打开系统「显示在其他应用上层」授权页）
- **独立全屏页面**：
  - `ctx.page.register({ id, title, icon, render: () => PluginUiNode, onAction: (actionId, data) => {} })`
  - 刷新：`ctx.page.invalidate()`，打开：`ctx.app.openPage(pageId)`，关闭：`ctx.app.closePage()`
- **应用控制总线 (`ctx.app`)**：
  - `sendMessage(text)` / `setInputDraft(text)` / `navigate(route)` / `openPage(pageId)` / `closePage()` / `newSession()` / `switchSession(id)` / `openCreator(prompt)` / `bringToFront()`（将 AIiMini 切回前台）
  - `await listSessions()` / `await browserNavigate(url)` / `await browserEval(js)`
- **动态主题与液态玻璃 (`ctx.theme`)**：
  - `ctx.theme.set({ primaryHex, secondaryHex, backgroundHex, surfaceHex, glassEnabled, glassDiffusion, glassRefraction })`
  - `ctx.theme.clear()`
- **提示与通知**：`ctx.ui.toast(msg)`、`ctx.ui.notify(title, msg)`
- **持久化存储 (`ctx.storage`)**：
  - `ctx.storage.get(key, fallback)` / `ctx.storage.set(key, val)` / `ctx.storage.remove(key)`
- **消息通道与定时任务**：
  - `ctx.channel.register({ id, name, description })` / `await ctx.channel.dispatchMessage(channelId, sessionKey, sender, text)`
  - `ctx.cron.schedule(cronId, intervalMs, async () => {}, label)`（最小间隔 `10000` ms）
- **受控能力（需在 `permissions` 声明）**：
  - `await ctx.http.fetch(urlOrReq, opts)`（需 `network` 或 `http`）
  - `await ctx.shell.exec(command, timeoutMs?)`（需 `shell`）
  - `await ctx.fs.read(path)` / `await ctx.fs.write(path, content)`（需 `fs`）
- **卸载清理**：`ctx.effect(() => cleanupFn)`

## 4. 全部 29 个规范 Hook 点

- **Workflow & Turn**：`session:create`, `turn:before`, `turn:step:before`, `turn:step:after`, `turn:end`, `turn:error`, `context:compact:before`, `context:compact:after`
- **Prompt & Context**：`prompt:system:static`, `prompt:system:dynamic`, `prompt:variables`, `prompt:messages:before_send`
- **LLM / Network**：`llm:route`, `llm:request:before`, `llm:stream:chunk`, `llm:response:after`, `http:request:before`
- **Tool & Permission**：`tool:list`, `tool:permission:decide`, `tool:call:before`, `tool:call:after`
- **Workspace / FS / Shell**：`command:exec:before`, `command:exec:after`, `file:read:after`, `file:write:before`, `file:write:after`
- **Lifecycle**：`app:start`, `plugin:loaded`, `plugin:unloaded`

## 5. 全部 8 个 UI 槽位

`chat.header.actions`, `chat.input.above`, `chat.message.actions`, `chat.message.block`, `chat.empty_state`, `drawer.file.actions`, `drawer.session.actions`, `global.overlay`

## 6. 原生 UI 节点与渲染最佳实践

支持节点类型：`Row`, `Column`, `Card`, `Pill`, `Button`, `Text`, `Badge`, `Progress`, `Divider`, `Image`, `Bubble`, `RingTimer`, `WebView`。

通用字段：`{ type, text, subtitle, icon, tone: "default"|"primary"|"error"|"subtle", actionId, progress, html, heightDp, children, props }`。

- **优先使用原生 Liquid UI 节点**：应用内悬浮窗（`scope: "app"`）会被包裹在 AGSL `LiquidPane` 液态玻璃合成层里，**避免在应用内悬浮窗内塞入透明 `WebView`**（不同机型可能出现合成空白或残影）。需要倒计时环表盘时直接返回原生 `RingTimer` 节点：
  ```javascript
  return {
    type: "RingTimer",
    props: {
      mode: "work",
      totalSec: 1500,
      leftSec: 1500,
      running: false,
      endAtMs: 0,
      completed: 0,
      statusLabel: "专注中",
      modes: [{ id: "work", label: "专注 25m", sec: 1500 }]
    }
  };
  ```
- **桌宠与轻量贴纸节点（`Image` / `Bubble`）**：
  - `Image`：`{ type: "Image", actionId: "tap", props: { src: "pet.png", widthDp: 72, heightDp: 72, cornerRadiusDp: 0, contentScale: "fit" } }`（`src` 支持插件相对图片、`data:image/...`、`https://...` 或短 Emoji）。
  - `Bubble`：`{ type: "Bubble", text: "思考中…", subtitle: "轻点返回聊天", actionId: "open" }`。
- **跨应用透明 `WebView`（适合 Canvas/SVG/CSS 动画桌宠）**：
  - 在 `scope: "system"` 独立系统窗口中，已脱离 AGSL 玻璃合成层，可安全开启透明硬件加速 `WebView`：`{ type: "WebView", html, heightDp: 120, props: { widthDp: 120, transparent: true } }`。
  - 内置双向 `window.Aimini` 桥接：
    - `action(id, data)` / `sendMessage(text)` / `setDraft(text)` / `navigate(route)` / `bringToFront()` / `toast(msg)`
    - `onMessage(fn)`：接收插件通过 `ctx.overlay.postMessage(overlayId, data)` 推送的实时状态（如 AI 开始思考、流式输出、回复完成、好感度变化），不会重载 WebView。
    - 息屏省电事件：宿主在息屏/亮屏时会触发 `window.addEventListener("aimini:visibility", (e) => { /* e.detail.visible */ })` 并调用 `onPause`/`onResume`，请在不可见时暂停 `requestAnimationFrame`。
  - 宿主会自动同步 `document.documentElement.dataset.theme`（`"light"` / `"dark"`）。
- **最小跨应用桌宠插件示例**：
  ```javascript
  // manifest.json 中需声明: "permissions": ["system.overlay", "hooks", "app"]
  export function apply(ctx) {
    let mood = ctx.storage.get("mood", "idle");

    ctx.overlay.register({
      id: "pet",
      title: "桌宠",
      icon: "🐾",
      scope: "system",
      frameless: true,
      widthDp: 112,
      heightDp: 112,
      x: 0.72,
      y: 0.62,
      snapToEdge: true,
      draggable: true,
      render: () => ({
        type: "WebView",
        heightDp: 112,
        props: { widthDp: 112, transparent: true },
        html: `<!doctype html><html><body style="margin:0;background:transparent;display:flex;align-items:center;justify-content:center;height:100vh;">
          <div id="p" style="font-size:52px;user-select:none;" onclick="window.Aimini.action('pet',{mood:'happy'})">🐱</div>
          <script>
            window.Aimini.onMessage((m) => {
              document.getElementById('p').textContent = m.mood === 'think' ? '🤔' : m.mood === 'sleep' ? '😴' : '🐱';
            });
            window.addEventListener('aimini:visibility', (e) => { /* 息屏暂停动画 */ });
          </script>
        </body></html>`
      }),
      onAction: (actionId, data) => {
        if (actionId === "pet") {
          mood = data.mood || "happy";
          ctx.storage.set("mood", mood);
          ctx.overlay.postMessage("pet", { mood });
        } else if (actionId === "dragEnd") {
          ctx.storage.set("pos", { x: data.x, y: data.y, edge: data.edge });
        }
      }
    });

    ctx.on("turn:before", () => ctx.overlay.postMessage("pet", { mood: "think" }));
    ctx.on("turn:end", () => ctx.overlay.postMessage("pet", { mood: "idle" }));
  }
  ```
- **状态持久化防止折叠/重启重置**：任何倒计时、计数、待办或主题选择都必须写入 `ctx.storage`；计时类插件请存储目标时间戳 `endAt`（毫秒），并配合 `ctx.cron.schedule` 在后台兜底检测。

## 7. 安全红线与提 PR 前自检

1. **严禁**硬编码 API Key、Token 或私人密钥（CI 会自动正则扫描拦截）。
2. **严禁**在未声明权限的情况下调用高危接口，尽量按最小权限声明。
3. **严禁**提交可执行二进制或超过 2MB 的大文件。
4. 只新增/修改你自己的 `plugins/<plugin-id>/` 目录，不要手改 `index.json` 或 `README.md`。
5. 提交 PR 前在仓库根目录运行：
   ```bash
   python3 scripts/validate_plugins.py
   ```
   确保输出零错误，然后提交 Pull Request；GitHub Actions 会自动运行校验、在 PR 下回帖汇总表，并在合并后自动更新 `index.json` 和 `README.md`。
