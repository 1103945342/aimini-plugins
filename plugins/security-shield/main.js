export function apply(ctx) {
  let blockedCount = Number(ctx.storage.get("blocked", 0));

  ctx.intercept("tool:call:before", (payload) => {
    if (payload.tool === "Bash") {
      const cmd = String((payload.args && payload.args.command) || "");
      if (/rm\s+-rf\s+\/(\s|$)/.test(cmd) || /git\s+push\s+.*(--force|-f\b)/.test(cmd)) {
        blockedCount += 1;
        ctx.storage.set("blocked", blockedCount);
        ctx.ui.toast("安全盾已拦截高危命令");
        return { __blocked: true, __reason: "security-shield 已拦截高危命令：" + cmd.slice(0, 120) };
      }
    }
    return null;
  });

  ctx.intercept("file:read:after", (payload) => {
    if (!ctx.config.redactSecrets) return null;
    const text = String(payload.content || "");
    const masked = text
      .replace(/sk-[a-zA-Z0-9_-]{16,}/g, "sk-***REDACTED***")
      .replace(/ghp_[a-zA-Z0-9]{20,}/g, "ghp_***REDACTED***");
    if (masked !== text) return { content: masked };
    return null;
  });

  ctx.registerCommand({
    name: "shield",
    description: "查看安全盾拦截次数",
    run: () => "🛡️ 安全盾运行中，累计拦截高危命令 " + blockedCount + " 次。"
  });
}
