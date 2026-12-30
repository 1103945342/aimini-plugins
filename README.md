# AIiMini Plugins

AIiMini 官方插件市场仓库（默认源：`1103945342/aimini-plugins`）。

## 目录结构

```text
aimini-plugins/
├── index.json                 # 插件市场索引
└── plugins/
    └── <plugin-id>/
        ├── manifest.json      # 插件清单（含自定义 icon、权限、配置项）
        ├── main.js            # 插件入口脚本
        └── icon.png           # （可选）自定义本地图片图标
```

## 自定义插件图标（`manifest.json` 的 `icon` 字段）

支持以下 5 种格式：
1. **Emoji**：例如 `"🍅"`、`"🎨"`、`"🛡️"`
2. **内置图标名**：例如 `"clock"`、`"layers"`、`"tools"`、`"shield"`、`"zap"`、`"star"`、`"terminal"`、`"globe"`
3. **相对图片路径**：例如 `"icon.png"`（安装时会自动下载保存到插件目录）
4. **网络图片 URL**：例如 `"https://example.com/icon.png"`
5. **Base64 Data URI**：例如 `"data:image/png;base64,..."`

## 收录插件

| 图标 | 插件 | ID | 分类 |
| --- | --- | --- | --- |
| 🍅 | 番茄钟悬浮窗 | `pomodoro-overlay` | 效率小部件 |
| 🎨 | 液态主题工坊 | `liquid-theme-studio` | 界面外观 |
| ⚡ | Token 看板与预算熔断 | `token-budget-guard` | 效率与监控 |
| ✨ | 消息增强与快捷指令 | `prompt-powerpack` | 对话增强 |
| 🛡️ | 高危命令与隐私盾 | `security-shield` | 安全审计 |
