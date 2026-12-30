## 插件信息 / Plugin Info

- **插件名称 / Name**：
- **插件 ID / ID**：`your-plugin-id`（须与 `plugins/<id>/` 目录名一致）
- **版本 / Version**：`1.0.0`
- **分类 / Category**：
- **简介 / Summary**：

## 权限说明 / Permissions

请列出 `manifest.json` 中申请的 `permissions` 并简述用途：
- `ui.slot`：...

## 提交前自检 / Checklist

- [ ] 仅新增或修改了自己的 `plugins/<plugin-id>/` 目录（**未手改** `index.json` / `README.md`，合并后由 CI 自动更新）
- [ ] `manifest.json` 字段完整、符合 [插件开发技能](skills/create-aimini-plugin/SKILL.md) 规范
- [ ] 自定义图片图标（如有）≤ 512KB，单插件总大小 ≤ 2MB
- [ ] 无硬编码 API Key / Token / 密钥，无恶意二进制文件
- [ ] 已在本地运行 `python3 scripts/validate_plugins.py` 并通过
- [ ] 已在 AIiMini 真机测试安装与运行效果
