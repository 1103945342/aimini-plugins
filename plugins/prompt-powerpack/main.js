export function apply(ctx) {
  ctx.registerUiSlot("chat.message.actions", () => ({
    type: "Row",
    children: [
      { type: "Button", text: "总结", actionId: "summarize" },
      { type: "Button", text: "翻译", actionId: "translate" }
    ]
  }), (actionId, payload) => {
    const snippet = String((payload && payload.content) || "").slice(0, 1200);
    if (!snippet) return;
    if (actionId === "summarize") {
      ctx.app.sendMessage("请用 3 条要点精炼总结上面这段内容：\n\n" + snippet);
    } else if (actionId === "translate") {
      ctx.app.sendMessage("请把下面内容翻译成自然流畅的中文（如果是中文则译成英文）：\n\n" + snippet);
    }
  });

  ctx.registerUiSlot("chat.input.above", () => ({
    type: "Row",
    children: [
      { type: "Pill", icon: "star", text: "审查代码", actionId: "review" },
      { type: "Pill", icon: "terminal", text: "写单测", actionId: "test" },
      { type: "Pill", icon: "cpu", text: "创造插件", actionId: "creator" }
    ]
  }), (actionId) => {
    if (actionId === "review") ctx.app.setInputDraft("请审查当前工作区最近的改动，重点指出潜在 bug 与性能问题。");
    if (actionId === "test") ctx.app.setInputDraft("请为我刚刚修改的核心逻辑补充单元测试并运行验证。");
    if (actionId === "creator") ctx.app.openCreator("我想创建一个新插件：");
  });
}
