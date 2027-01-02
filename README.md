# AIiMini Plugins

[![Validate Plugins](https://github.com/1103945342/aimini-plugins/actions/workflows/validate-pr.yml/badge.svg)](https://github.com/1103945342/aimini-plugins/actions/workflows/validate-pr.yml)
[![Sync Plugin Index](https://github.com/1103945342/aimini-plugins/actions/workflows/sync-index.yml/badge.svg)](https://github.com/1103945342/aimini-plugins/actions/workflows/sync-index.yml)

AIiMini 官方插件市场仓库（App 默认市场源：`1103945342/aimini-plugins`）。

**非常欢迎大家提交插件 PR！** 无论是实用小部件、主题皮肤、工作流 Hook、斜杠命令、AI 工具还是消息通道，只要符合规范并通过 CI 自动校验，合并后就会立刻出现在 AIiMini 的插件市场中。

## 已上架插件

<!-- PLUGINS_TABLE_START -->
| 图标 | 插件 | ID | 版本 | 分类 | 作者 | 简介 |
| :---: | --- | --- | :---: | :---: | --- | --- |
| layers | 米栗 · 猫耳桌宠 | `mimi-cat` | `v1.9.1` | - | AiMini | 轻点摸头，双击或输入 /mili 设置 调整外观、行为、手势与气泡。长按后松手，可开启触摸穿透或本次关闭。通知栏可解锁，输入 /mili 显示 可恢复已关闭的米栗。显示运行状态，滚动展示思考、命令与回复内容。/mili 检查悬浮状态。 |
| globe | WorkBuddy 网关 | `workbuddy-gateway` | `v1.3.0` | - | AiMini | 输入 /wb 添加 WorkBuddy 账号，自动轮询同站点同组织账号或固定主账号。提供本机 OpenAI 兼容接口和原生流式转发，需要支持完整请求体的新版 AiMini。 |
<!-- PLUGINS_TABLE_END -->

## 使用 AI 技能快速创建插件

仓库内置了完整的插件开发技能文档：[`skills/create-aimini-plugin/SKILL.md`](skills/create-aimini-plugin/SKILL.md)。

你可以直接把该文件交给 AIiMini（或任意支持 Agent Skills 的编程助手），描述你的想法即可生成规范的 `manifest.json` 与 `main.js`：
- 完整的 29 个规范 Hook 点与 8 个 UI 槽位
- 原生液态玻璃 UI 节点（含 `RingTimer`、`Card`、`Pill`、`Button`、`Progress` 等）与 `WebView` 桥接
- 自定义图标 5 种写法、配置表单 Schema、持久化存储与 `cron` 后台任务
- 提 PR 前自检清单与安全红线

## 贡献与提交 PR 流程

**无需手改 `index.json` 或 `README.md`**（避免多人 PR 冲突）：

1. **Fork 本仓库** 并创建新分支。
2. 在 `plugins/<plugin-id>/` 下创建你的插件目录：
   ```text
   plugins/<plugin-id>/
   ├── manifest.json     # 插件清单（必须与目录名一致）
   ├── main.js           # 入口脚本（export function apply(ctx) {}）
   └── icon.png          # 可选：自定义本地图片图标（≤ 512KB）
   ```
3. 本地运行校验脚本（纯 Python 3 标准库，装有 Node.js 时会自动做 `node --check` 语法校验）：
   ```bash
   python3 scripts/validate_plugins.py
   ```
4. 发起 Pull Request：
   - **PR 自动校验（CI）**：自动检查目录命名、SemVer、`manifest.json` Schema、图标路径与大小、JS 语法与 `apply` 入口、禁用二进制文件及疑似泄露密钥，并在 PR 下自动回帖校验报告。
   - **合并自动上架**：PR 合并到 `main` 后，GitHub Actions 会自动重建 `index.json` 与上方 README 插件列表。

## 目录结构

```text
aimini-plugins/
├── .github/
│   ├── PULL_REQUEST_TEMPLATE.md     # 插件 PR 模板
│   └── workflows/
│       ├── validate-pr.yml          # PR / Push 自动校验与回帖
│       └── sync-index.yml           # 合并后自动同步 index.json 与 README
├── plugins/                         # 社区插件目录（按 <plugin-id> 存放）
├── scripts/
│   └── validate_plugins.py          # 校验与索引生成脚本
├── skills/
│   └── create-aimini-plugin/
│       └── SKILL.md                 # AI 创建插件技能文档
├── index.json                       # 插件市场索引（CI 自动维护）
└── README.md
```

## 自定义插件图标（`manifest.json` 的 `icon` 字段）

支持 5 种格式：
1. **Emoji**：例如 `"🍅"`、`"🎨"`、`"🛡️"`（推荐）
2. **内置图标名**：例如 `"clock"`、`"layers"`、`"tools"`、`"shield"`、`"zap"`、`"star"`、`"terminal"`、`"globe"`
3. **相对图片路径**：例如 `"icon.png"`（≤ 512KB，安装时自动下载至插件目录）
4. **HTTPS 网络图片**：例如 `"https://example.com/icon.png"`（不允许明文 `http://`）
5. **Base64 Data URI**：例如 `"data:image/png;base64,..."`

## 审核与安全说明

- 请遵循**最小权限原则**声明 `permissions`，尽量避免使用 `"*"`。
- 严禁硬编码 API Key / Token / 密钥或包含可执行二进制文件（CI 会自动拦截）。
- 若插件会访问外网（`network`）或执行命令（`shell`），请在 PR 描述中说明用途。
