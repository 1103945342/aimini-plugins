export function apply(ctx) {
  const presets = {
    default: { label: "默认主题", data: null },
    cyber: { label: "赛博霓虹", data: { primaryHex: "#00F5D4", secondaryHex: "#9B5DE5", backgroundHex: "#070B14", surfaceHex: "#111827", glassDiffusion: 0.65, glassRefraction: true } },
    sakura: { label: "樱花玻璃", data: { primaryHex: "#FF5C8A", secondaryHex: "#FFB3C6", glassDiffusion: 0.72, glassRefraction: true } },
    emerald: { label: "翡翠终端", data: { primaryHex: "#10B981", secondaryHex: "#34D399", backgroundHex: "#06110D", surfaceHex: "#0F201A", glassDiffusion: 0.45, glassRefraction: true } },
    amber: { label: "暖金极简", data: { primaryHex: "#F59E0B", secondaryHex: "#FBBF24", glassDiffusion: 0.55, glassRefraction: true } }
  };
  let current = ctx.storage.get("preset", "default");
  function applyPreset(key) {
    current = presets[key] ? key : "default";
    ctx.storage.set("preset", current);
    const p = presets[current].data;
    if (!p) ctx.theme.clear();
    else ctx.theme.set(p);
    ctx.page.invalidate();
    ctx.ui.invalidate("chat.header.actions");
  }
  if (current !== "default" && presets[current] && presets[current].data) {
    ctx.theme.set(presets[current].data);
  }
  ctx.page.register({
    id: "studio",
    title: "液态主题工坊",
    icon: "layers",
    render: () => ({
      type: "Column",
      children: [
        { type: "Card", icon: "layers", text: "当前皮肤：" + presets[current].label, subtitle: "点击下方预设立即应用到整个软件（卸载插件自动还原默认）" },
        ...Object.keys(presets).map((k) => ({
          type: "Card",
          icon: k === current ? "check" : "star",
          tone: k === current ? "primary" : "default",
          text: presets[k].label,
          subtitle: k === "default" ? "清除所有插件覆盖，恢复系统主题" : "主色 " + (presets[k].data.primaryHex || "自动"),
          actionId: "preset:" + k
        }))
      ]
    }),
    onAction: (actionId) => {
      if (actionId.startsWith("preset:")) {
        const key = actionId.slice(7);
        applyPreset(key);
        ctx.ui.toast("已切换：" + presets[key].label);
      }
    }
  });
  ctx.registerUiSlot("chat.header.actions", () => ({
    type: "Button",
    icon: "star",
    text: "",
    actionId: "open"
  }), () => {
    ctx.app.openPage("studio");
  });
  ctx.registerCommand({
    name: "theme",
    description: "切换主题 (default|cyber|sakura|emerald|amber)",
    run: (args) => {
      const k = args.trim().toLowerCase();
      if (!k) { ctx.app.openPage("studio"); return "已打开液态主题工坊页面"; }
      if (!presets[k]) return "可选主题：" + Object.keys(presets).join(", ");
      applyPreset(k);
      return "已切换主题为：" + presets[k].label;
    }
  });
}
