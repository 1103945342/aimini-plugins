export function apply(ctx) {
  let turns = Number(ctx.storage.get("turns", 0));
  let tokens = Number(ctx.storage.get("tokens", 0));

  ctx.intercept("turn:before", () => {
    const cap = Number(ctx.config.maxTokens || 0);
    if (cap > 0 && tokens >= cap) {
      return { __blocked: true, __reason: "已达到今日 Token 预算上限 (" + tokens + " / " + cap + ")，发送 /budget reset 可重置。" };
    }
    return null;
  });

  ctx.on("llm:response:after", (res) => {
    turns += 1;
    tokens += Number(res.inputTokens || 0) + Number(res.outputTokens || 0);
    ctx.storage.set("turns", turns);
    ctx.storage.set("tokens", tokens);
    ctx.ui.invalidate("chat.input.above");
  });

  ctx.registerUiSlot("chat.input.above", () => ({
    type: "Pill",
    icon: "zap",
    text: (ctx.config.prefix || "Token") + " · " + turns + " 次 · " + tokens + " tok",
    tone: "primary",
    actionId: "stats"
  }), () => {
    ctx.ui.toast("累计 " + turns + " 次调用，共 " + tokens + " Token（发送 /budget reset 可清零）");
  });

  ctx.registerCommand({
    name: "budget",
    description: "查看或重置 Token 统计 (reset)",
    run: (args) => {
      if (args.trim() === "reset") {
        turns = 0; tokens = 0;
        ctx.storage.set("turns", 0);
        ctx.storage.set("tokens", 0);
        ctx.ui.invalidate("chat.input.above");
        return "已重置 Token 统计。";
      }
      return "累计调用：" + turns + " 次\n累计 Token：" + tokens;
    }
  });
}
