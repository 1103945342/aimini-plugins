export function apply(ctx) {
  const MODES = {
    work: { label: "专注", total: 1500, doneText: "专注完成，起来喝口水休息一下吧！" },
    short: { label: "短休", total: 300, doneText: "短休结束，准备开启下一段专注！" },
    long: { label: "长休", total: 900, doneText: "长休结束，精力满格继续出发！" }
  };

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
      updatedAt: 0,
      lastDoneEndAt: 0
    };
  }

  function readHostState() {
    const saved = ctx.storage.get("state", null);
    const s = Object.assign(defaultState(), saved && typeof saved === "object" ? saved : {});
    if (!MODES[s.mode]) s.mode = "work";
    const today = todayStr();
    if (s.date !== today) {
      s.date = today;
      s.completed = 0;
    }
    const lastDone = Number(ctx.storage.get("lastDoneEndAt", s.lastDoneEndAt || 0));
    s.lastDoneEndAt = lastDone;
    return s;
  }

  function notifyDone(mode, endAt, completed) {
    const stamp = Number(endAt || Date.now());
    const lastDone = Number(ctx.storage.get("lastDoneEndAt", 0));
    if (stamp > 0 && stamp <= lastDone) return;
    ctx.storage.set("lastDoneEndAt", stamp);
    const info = MODES[mode] || MODES.work;
    const msg = mode === "work" ? info.doneText + "（今日第 " + completed + " 个）" : info.doneText;
    ctx.ui.notify("🍅 番茄钟完成", msg);
    ctx.ui.toast(msg);
  }

  function settleIfExpired() {
    const s = readHostState();
    if (s.running && s.endAt > 0 && Date.now() >= s.endAt) {
      const doneMode = s.mode;
      const doneEndAt = s.endAt;
      s.running = false;
      s.endAt = 0;
      s.total = MODES[doneMode].total;
      s.left = s.total;
      if (doneMode === "work") {
        s.completed = Number(s.completed || 0) + 1;
      }
      s.updatedAt = Date.now();
      s.lastDoneEndAt = Math.max(Number(s.lastDoneEndAt || 0), doneEndAt);
      ctx.storage.set("state", s);
      notifyDone(doneMode, doneEndAt, s.completed);
    }
    return s;
  }

  const baseHtml = [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no\">",
    "<style>",
    ":root{",
    "  --fg:#F8FAFC;--fg-muted:rgba(248,250,252,.58);",
    "  --seg-bg:rgba(255,255,255,.08);--seg-border:rgba(255,255,255,.10);",
    "  --seg-active:rgba(255,255,255,.18);--seg-active-shadow:0 2px 8px rgba(0,0,0,.22),inset 0 .5px 0 rgba(255,255,255,.35);",
    "  --track:rgba(255,255,255,.11);--tick:rgba(255,255,255,.22);--tick-major:rgba(255,255,255,.45);",
    "  --btn-bg:rgba(255,255,255,.11);--btn-border:rgba(255,255,255,.14);--btn-fg:#F1F5F9;",
    "  --chip-bg:rgba(255,255,255,.08);--dot-off:rgba(255,255,255,.18);",
    "  --accent-a:#34D399;--accent-b:#06B6D4;--accent-glow:rgba(52,211,153,.42);",
    "}",
    "html[data-theme=\"light\"]{",
    "  --fg:#0F172A;--fg-muted:rgba(15,23,42,.52);",
    "  --seg-bg:rgba(15,23,42,.06);--seg-border:rgba(15,23,42,.06);",
    "  --seg-active:rgba(255,255,255,.92);--seg-active-shadow:0 2px 8px rgba(15,23,42,.10),inset 0 .5px 0 rgba(255,255,255,.9);",
    "  --track:rgba(15,23,42,.09);--tick:rgba(15,23,42,.14);--tick-major:rgba(15,23,42,.32);",
    "  --btn-bg:rgba(15,23,42,.06);--btn-border:rgba(15,23,42,.08);--btn-fg:#1E293B;",
    "  --chip-bg:rgba(15,23,42,.05);--dot-off:rgba(15,23,42,.14);",
    "}",
    "@media (prefers-color-scheme: light){html:not([data-theme]){",
    "  --fg:#0F172A;--fg-muted:rgba(15,23,42,.52);",
    "  --seg-bg:rgba(15,23,42,.06);--seg-border:rgba(15,23,42,.06);",
    "  --seg-active:rgba(255,255,255,.92);--seg-active-shadow:0 2px 8px rgba(15,23,42,.10),inset 0 .5px 0 rgba(255,255,255,.9);",
    "  --track:rgba(15,23,42,.09);--tick:rgba(15,23,42,.14);--tick-major:rgba(15,23,42,.32);",
    "  --btn-bg:rgba(15,23,42,.06);--btn-border:rgba(15,23,42,.08);--btn-fg:#1E293B;",
    "  --chip-bg:rgba(15,23,42,.05);--dot-off:rgba(15,23,42,.14);",
    "}}",
    "*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent;}",
    "html,body{width:100%;height:100%;overflow:hidden;background:transparent;color:var(--fg);",
    "  font-family:-apple-system,\"SF Pro Rounded\",\"PingFang SC\",system-ui,sans-serif;user-select:none;}",
    "body{display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:4px 8px 6px;}",
    ".seg{display:flex;width:100%;padding:2.5px;border-radius:999px;background:var(--seg-bg);",
    "  border:.5px solid var(--seg-border);gap:2px;}",
    ".seg button{flex:1;border:none;background:transparent;color:var(--fg-muted);font-size:10.5px;font-weight:600;",
    "  padding:4.5px 0;border-radius:999px;cursor:pointer;transition:all .22s cubic-bezier(.22,1,.36,1);white-space:nowrap;}",
    ".seg button.active{background:var(--seg-active);color:var(--fg);box-shadow:var(--seg-active-shadow);}",
    ".dial{position:relative;width:138px;height:138px;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:transform .16s ease;}",
    ".dial:active{transform:scale(.97);}",
    ".dial svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;}",
    ".center{position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;gap:3px;}",
    ".status{display:inline-flex;align-items:center;gap:4px;font-size:9.5px;font-weight:600;letter-spacing:.3px;",
    "  color:var(--fg-muted);padding:1.5px 7px;border-radius:999px;background:var(--chip-bg);}",
    ".status-dot{width:5px;height:5px;border-radius:50%;background:var(--accent-a);opacity:.65;}",
    "body.running .status-dot{opacity:1;box-shadow:0 0 6px var(--accent-a);animation:pulse 1.6s ease-in-out infinite;}",
    "@keyframes pulse{0%,100%{transform:scale(1);opacity:1;}50%{transform:scale(.75);opacity:.45;}}",
    ".time{font-size:29px;font-weight:500;letter-spacing:-.6px;line-height:1.05;font-variant-numeric:tabular-nums;}",
    ".dots{display:flex;align-items:center;gap:4px;margin-top:1px;}",
    ".dot{width:5px;height:5px;border-radius:50%;background:var(--dot-off);transition:all .25s ease;}",
    ".dot.on{background:var(--accent-a);box-shadow:0 0 6px var(--accent-glow);}",
    ".cap{font-size:9px;color:var(--fg-muted);letter-spacing:.2px;}",
    ".controls{display:flex;align-items:center;justify-content:center;gap:9px;width:100%;}",
    ".icon-btn{width:34px;height:34px;border-radius:50%;border:.5px solid var(--btn-border);background:var(--btn-bg);",
    "  color:var(--btn-fg);display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:700;",
    "  cursor:pointer;transition:transform .14s ease,opacity .2s ease;flex-shrink:0;}",
    ".icon-btn:active,.primary:active{transform:scale(.93);}",
    ".primary{flex:1;height:34px;border:none;border-radius:999px;color:#fff;font-size:12px;font-weight:650;",
    "  letter-spacing:.3px;display:flex;align-items:center;justify-content:center;gap:5px;cursor:pointer;",
    "  background:linear-gradient(135deg,var(--accent-a),var(--accent-b));",
    "  box-shadow:0 4px 14px var(--accent-glow),inset 0 .5px 0 rgba(255,255,255,.35);",
    "  transition:transform .14s ease,box-shadow .25s ease;}",
    "body[data-mode=\"short\"]{--accent-a:#38BDF8;--accent-b:#818CF8;--accent-glow:rgba(56,189,248,.42);}",
    "body[data-mode=\"long\"]{--accent-a:#FBBF24;--accent-b:#FB7185;--accent-glow:rgba(251,146,60,.42);}",
    "</style></head><body data-mode=\"work\">",
    "<div class=\"seg\">",
    "  <button id=\"mWork\" data-mode=\"work\" class=\"active\">专注 25m</button>",
    "  <button id=\"mShort\" data-mode=\"short\">短休 5m</button>",
    "  <button id=\"mLong\" data-mode=\"long\">长休 15m</button>",
    "</div>",
    "<div class=\"dial\" id=\"dial\">",
    "  <svg viewBox=\"0 0 140 140\">",
    "    <defs>",
    "      <linearGradient id=\"ringGrad\" x1=\"0%\" y1=\"0%\" x2=\"100%\" y2=\"100%\">",
    "        <stop id=\"gA\" offset=\"0%\" stop-color=\"#34D399\"/>",
    "        <stop id=\"gB\" offset=\"100%\" stop-color=\"#06B6D4\"/>",
    "      </linearGradient>",
    "      <filter id=\"softGlow\" x=\"-25%\" y=\"-25%\" width=\"150%\" height=\"150%\">",
    "        <feGaussianBlur stdDeviation=\"2.2\" result=\"blur\"/>",
    "        <feMerge><feMergeNode in=\"blur\"/><feMergeNode in=\"SourceGraphic\"/></feMerge>",
    "      </filter>",
    "    </defs>",
    "    <g id=\"ticks\"></g>",
    "    <circle cx=\"70\" cy=\"70\" r=\"53\" fill=\"none\" stroke=\"var(--track)\" stroke-width=\"5.5\"/>",
    "    <circle id=\"arc\" cx=\"70\" cy=\"70\" r=\"53\" fill=\"none\" stroke=\"url(#ringGrad)\" stroke-width=\"5.5\"",
    "      stroke-linecap=\"round\" stroke-dasharray=\"333.01\" stroke-dashoffset=\"0\"",
    "      transform=\"rotate(-90 70 70)\" filter=\"url(#softGlow)\"/>",
    "    <circle id=\"knob\" cx=\"70\" cy=\"17\" r=\"3.8\" fill=\"#fff\" stroke=\"#06B6D4\" stroke-width=\"2\" filter=\"url(#softGlow)\"/>",
    "  </svg>",
    "  <div class=\"center\">",
    "    <div class=\"status\"><span class=\"status-dot\"></span><span id=\"statusTxt\">就绪</span></div>",
    "    <div class=\"time\" id=\"time\">25:00</div>",
    "    <div class=\"dots\" id=\"dots\"></div>",
    "    <div class=\"cap\" id=\"cap\">今日 0 个</div>",
    "  </div>",
    "</div>",
    "<div class=\"controls\">",
    "  <button class=\"icon-btn\" id=\"reset\" title=\"重置\">",
    "    <svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\">",
    "      <path d=\"M3 12a9 9 0 1 0 3-6.7L3 8\"/><path d=\"M3 3v5h5\"/>",
    "    </svg>",
    "  </button>",
    "  <button class=\"primary\" id=\"toggle\">",
    "    <span id=\"toggleIcon\"></span><span id=\"toggleTxt\">开始</span>",
    "  </button>",
    "  <button class=\"icon-btn\" id=\"plus5\" title=\"加 5 分钟\">+5m</button>",
    "</div>",
    "<script>",
    "(function(){",
    "  var STORE_KEY = \"aimini_pomodoro_v2\";",
    "  var R = 53, C = 2 * Math.PI * R;",
    "  var PRESETS = {",
    "    work: { total: 1500, a: \"#34D399\", b: \"#06B6D4\", running: \"专注中\" },",
    "    short: { total: 300, a: \"#38BDF8\", b: \"#818CF8\", running: \"短休中\" },",
    "    long: { total: 900, a: \"#FBBF24\", b: \"#FB7185\", running: \"长休中\" }",
    "  };",
    "  var PLAY_SVG = '<svg width=\"11\" height=\"11\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><polygon points=\"6 4 20 12 6 20 6 4\"/></svg>';",
    "  var PAUSE_SVG = '<svg width=\"11\" height=\"11\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1.2\"/><rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1.2\"/></svg>';",
    "  function todayStr(){",
    "    var d = new Date();",
    "    return d.getFullYear() + \"-\" + String(d.getMonth() + 1).padStart(2, \"0\") + \"-\" + String(d.getDate()).padStart(2, \"0\");",
    "  }",
    "  function baseState(){",
    "    return { mode: \"work\", total: 1500, left: 1500, running: false, endAt: 0, completed: 0, date: todayStr(), updatedAt: 0, lastDoneEndAt: 0 };",
    "  }",
    "  function safeParse(s){ try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }",
    "  var localS = safeParse(localStorage.getItem(STORE_KEY));",
    "  var hostS = window.__POMO_INIT__ && typeof window.__POMO_INIT__ === \"object\" ? window.__POMO_INIT__ : null;",
    "  var picked = baseState();",
    "  if (localS && hostS) picked = Object.assign(baseState(), Number(hostS.updatedAt || 0) >= Number(localS.updatedAt || 0) ? hostS : localS);",
    "  else if (localS) picked = Object.assign(baseState(), localS);",
    "  else if (hostS) picked = Object.assign(baseState(), hostS);",
    "  if (!PRESETS[picked.mode]) picked.mode = \"work\";",
    "  if (picked.date !== todayStr()) { picked.date = todayStr(); picked.completed = 0; }",
    "  var state = picked;",
    "  var tickTimer = null;",
    "  var ticksEl = document.getElementById(\"ticks\");",
    "  var svgNS = \"http://www.w3.org/2000/svg\";",
    "  for (var i = 0; i < 60; i++) {",
    "    var major = i % 5 === 0;",
    "    var ang = (i / 60) * Math.PI * 2 - Math.PI / 2;",
    "    var r1 = major ? 61.5 : 62.5;",
    "    var r2 = major ? 66.5 : 65.2;",
    "    var line = document.createElementNS(svgNS, \"line\");",
    "    line.setAttribute(\"x1\", String((70 + Math.cos(ang) * r1).toFixed(2)));",
    "    line.setAttribute(\"y1\", String((70 + Math.sin(ang) * r1).toFixed(2)));",
    "    line.setAttribute(\"x2\", String((70 + Math.cos(ang) * r2).toFixed(2)));",
    "    line.setAttribute(\"y2\", String((70 + Math.sin(ang) * r2).toFixed(2)));",
    "    line.setAttribute(\"stroke\", major ? \"var(--tick-major)\" : \"var(--tick)\");",
    "    line.setAttribute(\"stroke-width\", major ? \"1.3\" : \"0.8\");",
    "    line.setAttribute(\"stroke-linecap\", \"round\");",
    "    ticksEl.appendChild(line);",
    "  }",
    "  var timeEl = document.getElementById(\"time\");",
    "  var arcEl = document.getElementById(\"arc\");",
    "  var knobEl = document.getElementById(\"knob\");",
    "  var gA = document.getElementById(\"gA\");",
    "  var gB = document.getElementById(\"gB\");",
    "  var statusTxt = document.getElementById(\"statusTxt\");",
    "  var toggleIcon = document.getElementById(\"toggleIcon\");",
    "  var toggleTxt = document.getElementById(\"toggleTxt\");",
    "  var dotsEl = document.getElementById(\"dots\");",
    "  var capEl = document.getElementById(\"cap\");",
    "  var modeBtns = [document.getElementById(\"mWork\"), document.getElementById(\"mShort\"), document.getElementById(\"mLong\")];",
    "  function persist(syncHost){",
    "    state.updatedAt = Date.now();",
    "    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}",
    "    if (syncHost && window.Aimini && window.Aimini.action) {",
    "      window.Aimini.action(\"sync\", state);",
    "    }",
    "  }",
    "  function render(){",
    "    var p = PRESETS[state.mode];",
    "    document.body.dataset.mode = state.mode;",
    "    document.body.classList.toggle(\"running\", !!state.running);",
    "    gA.setAttribute(\"stop-color\", p.a);",
    "    gB.setAttribute(\"stop-color\", p.b);",
    "    knobEl.setAttribute(\"stroke\", p.b);",
    "    modeBtns.forEach(function(b){ b.classList.toggle(\"active\", b.dataset.mode === state.mode); });",
    "    var clamped = Math.max(0, Math.floor(state.left));",
    "    var mm = String(Math.floor(clamped / 60)).padStart(2, \"0\");",
    "    var ss = String(clamped % 60).padStart(2, \"0\");",
    "    timeEl.textContent = mm + \":\" + ss;",
    "    var frac = state.total > 0 ? Math.max(0, Math.min(1, state.left / state.total)) : 0;",
    "    arcEl.setAttribute(\"stroke-dasharray\", C.toFixed(2));",
    "    arcEl.setAttribute(\"stroke-dashoffset\", (C * (1 - frac)).toFixed(2));",
    "    var endAng = frac * Math.PI * 2 - Math.PI / 2;",
    "    knobEl.setAttribute(\"cx\", (70 + Math.cos(endAng) * R).toFixed(2));",
    "    knobEl.setAttribute(\"cy\", (70 + Math.sin(endAng) * R).toFixed(2));",
    "    knobEl.style.opacity = frac > 0.005 ? \"1\" : \"0\";",
    "    if (state.running) { statusTxt.textContent = p.running; toggleIcon.innerHTML = PAUSE_SVG; toggleTxt.textContent = \"暂停\"; }",
    "    else if (state.left < state.total) { statusTxt.textContent = \"已暂停\"; toggleIcon.innerHTML = PLAY_SVG; toggleTxt.textContent = \"继续\"; }",
    "    else { statusTxt.textContent = \"就绪\"; toggleIcon.innerHTML = PLAY_SVG; toggleTxt.textContent = \"开始\"; }",
    "    var doneCount = Number(state.completed || 0);",
    "    var filledInRound = doneCount === 0 ? 0 : ((doneCount - 1) % 4) + 1;",
    "    var htmlDots = \"\";",
    "    for (var d = 0; d < 4; d++) htmlDots += \"<span class=\\\"dot\" + (d < filledInRound ? \" on\" : \"\") + \"\\\"></span>\";",
    "    dotsEl.innerHTML = htmlDots;",
    "    capEl.textContent = \"今日 \" + doneCount + \" 个\";",
    "  }",
    "  function stopTick(){ if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } }",
    "  function finishNow(endAt){",
    "    stopTick();",
    "    var doneMode = state.mode;",
    "    var doneEndAt = Number(endAt || Date.now());",
    "    state.running = false;",
    "    state.endAt = 0;",
    "    state.total = PRESETS[doneMode].total;",
    "    state.left = state.total;",
    "    if (doneMode === \"work\") state.completed = Number(state.completed || 0) + 1;",
    "    var alreadyNotified = doneEndAt > 0 && doneEndAt <= Number(state.lastDoneEndAt || 0);",
    "    if (!alreadyNotified) state.lastDoneEndAt = doneEndAt;",
    "    persist(true);",
    "    render();",
    "    if (!alreadyNotified && window.Aimini && window.Aimini.action) {",
    "      window.Aimini.action(\"done\", { mode: doneMode, completed: state.completed, endAt: doneEndAt });",
    "    }",
    "  }",
    "  function tick(){",
    "    if (!state.running || !state.endAt) { stopTick(); return; }",
    "    var remMs = state.endAt - Date.now();",
    "    if (remMs <= 0) { finishNow(state.endAt); return; }",
    "    var nextLeft = Math.ceil(remMs / 1000);",
    "    if (nextLeft !== state.left) { state.left = nextLeft; render(); }",
    "  }",
    "  function startTick(){ stopTick(); tickTimer = setInterval(tick, 250); }",
    "  function toggleRun(){",
    "    if (state.running) {",
    "      state.left = Math.max(1, Math.ceil((state.endAt - Date.now()) / 1000));",
    "      state.running = false;",
    "      state.endAt = 0;",
    "      stopTick();",
    "    } else {",
    "      if (state.left <= 0) state.left = state.total;",
    "      state.running = true;",
    "      state.endAt = Date.now() + state.left * 1000;",
    "      startTick();",
    "    }",
    "    persist(true);",
    "    render();",
    "  }",
    "  modeBtns.forEach(function(btn){",
    "    btn.onclick = function(){",
    "      var m = btn.dataset.mode;",
    "      if (!PRESETS[m]) return;",
    "      stopTick();",
    "      state.mode = m;",
    "      state.total = PRESETS[m].total;",
    "      state.left = state.total;",
    "      state.running = false;",
    "      state.endAt = 0;",
    "      persist(true);",
    "      render();",
    "    };",
    "  });",
    "  document.getElementById(\"toggle\").onclick = toggleRun;",
    "  document.getElementById(\"dial\").onclick = toggleRun;",
    "  document.getElementById(\"reset\").onclick = function(){",
    "    stopTick();",
    "    state.total = PRESETS[state.mode].total;",
    "    state.left = state.total;",
    "    state.running = false;",
    "    state.endAt = 0;",
    "    persist(true);",
    "    render();",
    "  };",
    "  document.getElementById(\"plus5\").onclick = function(){",
    "    state.total = Number(state.total || 0) + 300;",
    "    state.left = Number(state.left || 0) + 300;",
    "    if (state.running && state.endAt > 0) state.endAt += 300000;",
    "    persist(true);",
    "    render();",
    "  };",
    "  if (state.running && state.endAt > 0) {",
    "    var remMs = state.endAt - Date.now();",
    "    if (remMs <= 0) finishNow(state.endAt);",
    "    else { state.left = Math.ceil(remMs / 1000); render(); startTick(); }",
    "  } else {",
    "    render();",
    "  }",
    "  document.addEventListener(\"visibilitychange\", function(){ if (!document.hidden && state.running) tick(); });",
    "})();",
    "</script></body></html>"
  ].join("\n");

  ctx.cron.schedule("pomodoro-watch", 10000, () => {
    settleIfExpired();
  }, "番茄钟后台到点检测");

  ctx.overlay.register({
    id: "timer",
    title: "番茄钟",
    icon: "🍅",
    x: 0.18,
    y: 0.20,
    collapsible: true,
    render: () => {
      const s = settleIfExpired();
      const safeInit = JSON.stringify(s).replace(/</g, "\\u003c");
      const injected = baseHtml.replace("</head>", "<script>window.__POMO_INIT__=" + safeInit + ";</script></head>");
      return { type: "WebView", html: injected, heightDp: 248 };
    },
    onAction: (actionId, data) => {
      if (actionId === "sync" && data && typeof data === "object") {
        const cur = readHostState();
        const next = Object.assign(defaultState(), data);
        if (!MODES[next.mode]) next.mode = "work";
        if (next.date !== todayStr()) {
          next.date = todayStr();
          next.completed = 0;
        }
        next.lastDoneEndAt = Math.max(Number(cur.lastDoneEndAt || 0), Number(next.lastDoneEndAt || 0));
        ctx.storage.set("state", next);
      } else if (actionId === "done" && data && typeof data === "object") {
        const mode = MODES[data.mode] ? data.mode : "work";
        const endAt = Number(data.endAt || Date.now());
        const completed = Number(data.completed || 0);
        notifyDone(mode, endAt, completed);
      }
    }
  });

  ctx.registerCommand({
    name: "pomodoro",
    description: "查看番茄钟当前状态与今日完成数",
    run: () => {
      const s = settleIfExpired();
      const modeName = MODES[s.mode].label;
      if (s.running && s.endAt > Date.now()) {
        const rem = Math.max(0, Math.ceil((s.endAt - Date.now()) / 1000));
        const mm = String(Math.floor(rem / 60)).padStart(2, "0");
        const ss = String(rem % 60).padStart(2, "0");
        return "🍅 正在" + modeName + "中，剩余 " + mm + ":" + ss + "｜今日已完成 " + s.completed + " 个番茄钟。";
      }
      return "🍅 番茄钟当前处于" + modeName + "就绪/暂停态｜今日已完成 " + s.completed + " 个。折叠或重启后都会自动保留进度。";
    }
  });
}
