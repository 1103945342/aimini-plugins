export function apply(ctx) {
  const MODES = [
    { id: "work", label: "专注 25m", status: "专注中", total: 1500, doneText: "专注完成，起来喝口水休息一下吧！" },
    { id: "short", label: "短休 5m", status: "短休中", total: 300, doneText: "短休结束，准备开启下一段专注！" },
    { id: "long", label: "长休 15m", status: "长休中", total: 900, doneText: "长休结束，精力满格继续出发！" }
  ];

  function findMode(id) {
    return MODES.find((m) => m.id === id) || MODES[0];
  }

  function todayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function defaultState() {
    return {
      mode: "work",
      total: 1500,
      left: 1500,
      running: false,
      endAt: 0,
      completed: 0,
      date: todayStr(),
      lastDoneEndAt: 0
    };
  }

  function loadState() {
    const raw = ctx.storage.get("state", null);
    const s = Object.assign(defaultState(), raw && typeof raw === "object" ? raw : {});
    const info = findMode(s.mode);
    s.mode = info.id;
    s.total = Number(s.total) > 0 ? Number(s.total) : info.total;
    s.left = Number(s.left) >= 0 ? Number(s.left) : s.total;
    s.completed = Number(s.completed) >= 0 ? Number(s.completed) : 0;
    s.endAt = Number(s.endAt) || 0;
    s.lastDoneEndAt = Number(ctx.storage.get("lastDoneEndAt", s.lastDoneEndAt || 0)) || 0;
    const today = todayStr();
    if (s.date !== today) {
      s.date = today;
      s.completed = 0;
    }
    return s;
  }

  function saveState(s) {
    ctx.storage.set("state", s);
  }

  function settleExpired(s, notify) {
    if (s.running && s.endAt > 0 && Date.now() >= s.endAt) {
      const doneEndAt = s.endAt;
      const info = findMode(s.mode);
      s.running = false;
      s.endAt = 0;
      s.total = info.total;
      s.left = info.total;
      const shouldNotify = doneEndAt > s.lastDoneEndAt;
      if (shouldNotify) {
        if (info.id === "work") s.completed += 1;
        s.lastDoneEndAt = doneEndAt;
        ctx.storage.set("lastDoneEndAt", doneEndAt);
        saveState(s);
        if (notify) {
          const msg = info.id === "work"
            ? info.doneText + "（今日第 " + s.completed + " 个）"
            : info.doneText;
          ctx.ui.notify("🍅 番茄钟完成", msg);
          ctx.ui.toast(msg);
        }
        return true;
      }
      saveState(s);
      return true;
    }
    return false;
  }

  function renderNode() {
    const s = loadState();
    const changed = settleExpired(s, true);
    const info = findMode(s.mode);
    const liveLeft = s.running && s.endAt > 0
      ? Math.max(0, Math.ceil((s.endAt - Date.now()) / 1000))
      : s.left;
    return {
      type: "RingTimer",
      props: {
        mode: s.mode,
        totalSec: s.total,
        leftSec: liveLeft,
        running: !!s.running,
        endAtMs: s.running ? s.endAt : 0,
        completed: s.completed,
        statusLabel: info.status,
        modes: MODES.map((m) => ({ id: m.id, label: m.label, sec: m.total }))
      }
    };
  }

  ctx.cron.schedule("pomodoro-watch", 10000, () => {
    const s = loadState();
    if (settleExpired(s, true)) {
      ctx.overlay.invalidate();
    }
  }, "番茄钟后台到点检测");

  ctx.overlay.register({
    id: "timer",
    title: "番茄钟",
    icon: "🍅",
    x: 0.16,
    y: 0.18,
    collapsible: true,
    render: renderNode,
    onAction: (actionId, data) => {
      const s = loadState();
      if (actionId === "toggle") {
        if (s.running && s.endAt > 0) {
          s.left = Math.max(1, Math.ceil((s.endAt - Date.now()) / 1000));
          s.running = false;
          s.endAt = 0;
        } else {
          if (s.left <= 0) s.left = s.total;
          s.running = true;
          s.endAt = Date.now() + s.left * 1000;
        }
        saveState(s);
        ctx.overlay.invalidate();
      } else if (actionId === "mode") {
        const info = findMode(data && data.mode);
        s.mode = info.id;
        s.total = info.total;
        s.left = info.total;
        s.running = false;
        s.endAt = 0;
        saveState(s);
        ctx.overlay.invalidate();
      } else if (actionId === "reset") {
        const info = findMode(s.mode);
        s.total = info.total;
        s.left = info.total;
        s.running = false;
        s.endAt = 0;
        saveState(s);
        ctx.overlay.invalidate();
      } else if (actionId === "plus5") {
        s.total += 300;
        s.left += 300;
        if (s.running && s.endAt > 0) s.endAt += 300000;
        saveState(s);
        ctx.overlay.invalidate();
      } else if (actionId === "done") {
        if (!settleExpired(s, true)) {
          // 即使时钟略有偏差也确保完成并去重提醒
          const endAt = Number((data && data.endAt) || Date.now());
          if (endAt > s.lastDoneEndAt) {
            const info = findMode(s.mode);
            if (info.id === "work") s.completed += 1;
            s.running = false;
            s.endAt = 0;
            s.total = info.total;
            s.left = info.total;
            s.lastDoneEndAt = endAt;
            ctx.storage.set("lastDoneEndAt", endAt);
            saveState(s);
            const msg = info.id === "work"
              ? info.doneText + "（今日第 " + s.completed + " 个）"
              : info.doneText;
            ctx.ui.notify("🍅 番茄钟完成", msg);
            ctx.ui.toast(msg);
          }
        }
        ctx.overlay.invalidate();
      }
    }
  });

  ctx.registerCommand({
    name: "pomodoro",
    description: "查看番茄钟当前状态与今日完成数",
    run: () => {
      const s = loadState();
      settleExpired(s, true);
      const info = findMode(s.mode);
      if (s.running && s.endAt > Date.now()) {
        const rem = Math.max(0, Math.ceil((s.endAt - Date.now()) / 1000));
        const mm = String(Math.floor(rem / 60)).padStart(2, "0");
        const ss = String(rem % 60).padStart(2, "0");
        return "🍅 正在" + info.status + "，剩余 " + mm + ":" + ss + "｜今日已完成 " + s.completed + " 个。";
      }
      return "🍅 番茄钟处于" + info.label + "就绪/暂停态｜今日已完成 " + s.completed + " 个。";
    }
  });
}
