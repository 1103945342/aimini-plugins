export function apply(ctx) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,sans-serif;}
    body{background:transparent;color:#fff;display:flex;flex-direction:column;align-items:center;padding:8px;user-select:none;}
    .mode{display:flex;gap:6px;margin-bottom:8px;}
    .chip{font-size:11px;padding:3px 10px;border-radius:99px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#e5e7eb;cursor:pointer;}
    .chip.active{background:rgba(10,132,255,.85);color:#fff;border-color:transparent;}
    .ring{position:relative;width:116px;height:116px;display:flex;align-items:center;justify-content:center;margin:4px 0 10px;}
    svg{position:absolute;inset:0;transform:rotate(-90deg);}
    .time{font-size:26px;font-weight:700;letter-spacing:1px;text-shadow:0 2px 8px rgba(0,0,0,.35);}
    .btns{display:flex;gap:8px;width:100%;}
    button{flex:1;border:none;border-radius:99px;padding:7px 0;font-size:12px;font-weight:600;cursor:pointer;}
    .primary{background:#0A84FF;color:#fff;}
    .ghost{background:rgba(255,255,255,.16);color:#fff;}
  </style></head><body>
    <div class="mode">
      <span id="mWork" class="chip active">专注 25m</span>
      <span id="mBreak" class="chip">休息 5m</span>
    </div>
    <div class="ring">
      <svg width="116" height="116"><circle cx="58" cy="58" r="50" stroke="rgba(255,255,255,.18)" stroke-width="7" fill="none"/>
      <circle id="arc" cx="58" cy="58" r="50" stroke="#30D158" stroke-width="7" fill="none" stroke-linecap="round" stroke-dasharray="314.16" stroke-dashoffset="0"/></svg>
      <div class="time" id="t">25:00</div>
    </div>
    <div class="btns">
      <button class="primary" id="toggle">开始</button>
      <button class="ghost" id="reset">重置</button>
    </div>
    <script>
      const C = 314.16;
      let total = 1500, left = 1500, timer = null, mode = "work";
      const tEl = document.getElementById("t"), arc = document.getElementById("arc"), btn = document.getElementById("toggle");
      function render(){
        const m = String(Math.floor(left/60)).padStart(2,"0"), s = String(left%60).padStart(2,"0");
        tEl.textContent = m + ":" + s;
        arc.style.strokeDashoffset = String(C * (1 - left/total));
        arc.style.stroke = mode === "work" ? "#30D158" : "#64D2FF";
        btn.textContent = timer ? "暂停" : "开始";
      }
      function stop(){ if(timer){ clearInterval(timer); timer = null; } }
      document.getElementById("mWork").onclick = () => { stop(); mode="work"; total=1500; left=1500; mWork.classList.add("active"); mBreak.classList.remove("active"); render(); };
      document.getElementById("mBreak").onclick = () => { stop(); mode="break"; total=300; left=300; mBreak.classList.add("active"); mWork.classList.remove("active"); render(); };
      btn.onclick = () => {
        if(timer){ stop(); render(); return; }
        timer = setInterval(() => {
          if(left > 0){ left--; render(); }
          else { stop(); render(); window.Aimini && window.Aimini.action("done", { mode }); }
        }, 1000);
        render();
      };
      document.getElementById("reset").onclick = () => { stop(); left = total; render(); };
      render();
    </script></body></html>`;

  ctx.overlay.register({
    id: "timer",
    title: "番茄钟",
    icon: "clock",
    x: 0.25,
    y: 0.24,
    collapsible: true,
    render: () => ({ type: "WebView", html, heightDp: 205 }),
    onAction: (actionId, data) => {
      if (actionId === "done") {
        const label = data && data.mode === "break" ? "休息结束，继续出发！" : "专注完成，起来喝口水休息 5 分钟吧！";
        ctx.ui.notify("番茄钟完成", label);
        ctx.ui.toast(label);
      }
    }
  });

  ctx.registerCommand({
    name: "pomodoro",
    description: "提醒番茄钟悬浮窗已挂载",
    run: () => "🍅 番茄钟悬浮窗已在屏幕上就绪，拖动标题栏可自由移动，点箭头可折叠为小胶囊。"
  });
}
