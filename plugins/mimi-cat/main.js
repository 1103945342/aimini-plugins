export function apply(ctx) {
  const id = 'pet';
  const gestures = {pet:'摸头', wave:'挥手', stretch:'伸懒腰', nap:'打盹', settings:'打开设置', app:'回到 AiMini', fresh:'新建对话', none:'无动作'};
  const modes = {free:'自由拖动', lock:'锁定位置'};
  const sections = [
    ['外观', '外观与动作', '思考时托腮，读文件时翻书，写文件和回复时打字。', [
      ['showInApp', '在 AiMini 内显示', true],
      ['size', '桌宠宽度', 104, [32, 156, 1, ' dp']],
      ['opacity', '不透明度', 100, [30, 100, 5, '%']],
      ['speed', '动作节奏', 100, [50, 200, 10, '%']],
      ['blink', '眨眼', true], ['tail', '甩尾巴', true], ['ears', '抖耳朵', true],
      ['busy', '跟随 Agent 动作', true], ['done', '完成时挥手', true], ['error', '报错时垂耳', true],
      ['status', '显示运行状态', true], ['ticker', '滚动显示内容', true]
    ]],
    ['自主', '闲下来时', '轻点唤醒。任务开始时，米栗会停下自主动作。', [
      ['nap', '闲置打盹', false], ['napAfter', '多久后入睡', 5, [1, 30, 1, ' 分钟']],
      ['stretch', '偶尔伸懒腰', false], ['wave', '随机挥手', false],
      ['interval', '平均动作间隔', 60, [15, 300, 15, ' 秒']]
    ]],
    ['手势', '手势与位置', '原地按住米栗 0.5 秒后松手打开菜单。本次关闭后，发送 /mili 显示 可恢复。', [
      ['tap', '轻点', 'pet', gestures], ['doubleTap', '双击', 'settings', gestures],
      ['drag', '位置模式', 'free', modes], ['touchThrough', '触摸穿透', false]
    ]],
    ['气泡', '互动气泡', '只显示文字，不发声。每句最多 16 字，留空不显示。', [
      ['bubbles', '显示气泡', false], ['seconds', '停留时间', 3, [1, 8, 1, ' 秒']],
      ['petText', '摸头时', '再摸一下嘛'], ['doneText', '任务完成', '忙完啦！'], ['errorText', '任务出错', '看看哪里出错了？']
    ]]
  ];
  const fields = sections.flatMap(group => group[3]);
  const settingsKey = 'settings.v1';
  function normalize(values) {
    const result = {};
    for (const [key, , fallback, options] of fields) {
      let v = values[key];
      let valid = typeof v === typeof fallback;
      if (valid && Array.isArray(options)) {
        const [min, max, step] = options;
        valid = Number.isInteger(v) && v >= min && v <= max && (v - min) % step === 0;
      } else if (valid && options) valid = Object.keys(options).includes(v);
      else if (valid && typeof v === 'string') v = Array.from(v).slice(0, 16).join('');
      result[key] = valid ? v : fallback;
    }
    return result;
  }
  const encode = value => JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  let saved = {};
  try {
    const raw = ctx.storage.get(settingsKey, '{}');
    saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!saved || typeof saved !== 'object') saved = {};
  } catch (err) {
    ctx.log.error('设置读取失败，已回退默认值：' + err.message);
    ctx.storage.remove(settingsKey);
    saved = {};
  }
  const validTab = n => Number.isInteger(n) && n >= 0 && n < sections.length;
  let activeTab = validTab(saved.tab) ? saved.tab : 0;
  let prefs = normalize(saved);
  const pageId = 'mili-settings';
  let panel = null;
  function openSettings() {
    panel = null;
    ctx.app.openPage(pageId);
  }
  const storedPos = ctx.storage.get('pos', null);
  let pos = storedPos && Number.isFinite(storedPos.x) && Number.isFinite(storedPos.y)
    ? {x: storedPos.x, y: storedPos.y} : {x: 0.42, y: 0.34};
  const storedDp = ctx.storage.get('screenDp', 0);
  let screenDp = Number.isFinite(storedDp) && storedDp > 0 ? storedDp : 0;
  // 历史位置只能用于放置窗口，不能证明宿主恢复后的窗口仍贴边。
  let edge = '', owner = 0, measuredWidth = 0, rotation = 0;
  let menuOpen = false, closed = false, dragSeq = 0;
  function side(x) {
    if (!measuredWidth || screenDp <= measuredWidth) return '';
    const left = x * screenDp;
    if (left <= 5) return 'left';
    return Math.abs(screenDp - measuredWidth - left) <= 5 ? 'right' : '';
  }
  const html = scene();
  const active = new Map();
  const storedUntil = ctx.storage.get('endAtMs', 0);
  let until = Number.isFinite(storedUntil) ? storedUntil : 0;
  const storedMood = ctx.storage.get('mood', 'idle');
  let mood = until > Date.now() && ['idle','thinking','reading','typing','done','error'].includes(storedMood) ? storedMood : 'idle';

  const presenceSlots = ['global.overlay', 'chat.input.above'];
  // 前台租约按来源记到期时间：任一监视页漏发 away/timeout 后都会自然过期，
  // 不会像永久的 visiblePages 集合那样把 AiMini 永远当成前台而把米栗一直藏住。
  const visiblePages = new Map();
  const FRONT_HOLD = 8000, DETACH_HOLD = 1500;
  let inBackground = true;
  function foreground() {
    const now = Date.now();
    for (const [source, deadline] of visiblePages) if (deadline <= now) visiblePages.delete(source);
    return visiblePages.size > 0;
  }
  function applyPresence() {
    const background = !foreground();
    if (background === inBackground) return;
    inBackground = background;
    ctx.log.info('应用内显示已关闭 · ' + (background ? '后台显示' : '前台隐藏'));
    ctx.overlay.postMessage(id, {inBackground});
  }
  function beat() {
    applyPresence();
    // 消息可能丢失：周期重发当前可见性，让桌宠自动纠正残留的隐藏状态。
    ctx.overlay.postMessage(id, {inBackground});
  }
  function presence(source, action) {
    if (action === 'front') {
      if (prefs.showInApp) return;
      visiblePages.set(source, Date.now() + FRONT_HOLD);
    } else if (action === 'away') {
      // 任一个监视页报后台就说明整个应用已不可见，立刻清掉其余来源，不必等它们各自的租约过期。
      visiblePages.clear();
      applyPresence();
      return;
    } else if (action === 'detach') {
      // 页面卸载可能是前台重建（短暂保留，避免闪一下桌宠），也可能是后台回收。
      if (visiblePages.has(source)) visiblePages.set(source, Math.min(visiblePages.get(source), Date.now() + DETACH_HOLD));
    } else return;
    applyPresence();
  }
  const monitor = `let retry, pulse;
function reportPage(){
  clearTimeout(retry);
  clearTimeout(pulse);
  if(!window.Aimini || typeof window.Aimini.action!=='function'){
    retry=setTimeout(reportPage,300);
    return;
  }
  window.Aimini.action(document.hidden?'away':'front',{});
  if(!document.hidden) pulse=setTimeout(reportPage,3000);
}
document.addEventListener('visibilitychange',reportPage);
window.addEventListener('pageshow',reportPage);
window.addEventListener('focus',reportPage);
window.addEventListener('pagehide',()=>{clearTimeout(retry);clearTimeout(pulse);if(window.Aimini)window.Aimini.action('detach',{})});
reportPage();`;
  for (const slot of presenceSlots) {
    ctx.registerUiSlot(slot, () => prefs.showInApp ? null : {
      type:'WebView', heightDp:1, props:{widthDp:1},
      html:'<!doctype html><body style="margin:0;overflow:hidden"><script>'+monitor+'</script></body>'
    }, action => presence(slot, action));
  }
  ctx.cron.schedule('presence-check', 10000, beat, '米栗前后台状态自检');

  function sync() {
    if (until && until <= Date.now()) mood = 'idle';
    if (!closed) ctx.overlay.postMessage(id, {owner, mood, endAtMs: until, prefs, edge, rotation, dragSeq, menuOpen, inBackground, box:layout(prefs)});
  }
  function show(next) {
    const finished = next === 'done' || next === 'error';
    if (mood === next && !finished) return;
    mood = next;
    if (finished || until) {
      until = finished ? Date.now() + 3200 : 0;
      ctx.storage.set('mood', finished ? mood : 'idle');
      ctx.storage.set('endAtMs', until);
    }
    sync();
  }

  const session = p => String((p && p.sessionId) || 'main');
  const reads = new Set(['readFile','search','list','loadSkill']);
  const writes = new Set(['writeFile','editFile']);
  const toolNames = {Bash:'运行命令', readFile:'读取文件', writeFile:'写入文件', editFile:'编辑文件', search:'搜索', list:'列目录', loadSkill:'加载技能', websearch:'联网搜索', webfetch:'抓取网页', browser:'浏览器', task:'子代理', generateImage:'生成图片'};
  const tail = (text, n) => Array.from(String(text || '').replace(/\s+/g, ' ').trim()).slice(-n).join('');
  function appendBuf(prev, add) {
    const next = prev && add.startsWith(prev) ? add : prev + add;
    return next.length > 4000 ? next.slice(-2000) : next;
  }
  function toolInfo(p) {
    const name = String((p && p.tool) || '工具');
    const source = p.args || p.arguments || p.input || p.parameters || p.params || p.command || p.cmd || '';
    let detail = source;
    if (source && typeof source === 'object') {
      detail = source.command || source.cmd || source.file_path || source.path || source.path_or_pattern || source.pattern || source.query || source.prompt || source.url || source.name || '';
      if (typeof detail !== 'string' || !detail) {
        detail = Object.keys(source).map(k => typeof source[k] === 'string' ? source[k] : '').filter(Boolean).join(' ');
      }
    }
    detail = typeof detail === 'string' ? detail.replace(/\s+/g, ' ').trim() : '';
    return {name, label: toolNames[name] || name, detail, since: Date.now()};
  }
  // 当前宿主的流式片段只有 kind 和 text，不把无会话标识的片段记到任一会话里。
  let streaming = false;
  const TOOL_MS = 35 * 60 * 1000;
  const QUIET_MS = 10000;
  const THINK_MS = 240000;
  let lastEventAt = Date.now();
  // 点「停止」后宿主不会再发 turn:end/turn:error；任何 hook 都刷新活动时间，超过静默阈值就收尾。
  // 已经出过正文/响应（停止通常发生在这里）按 QUIET_MS 快收；纯等待模型响应用 THINK_MS。
  // 工具执行期间（如 30 分钟的命令）不按短阈值误判。
  function sweep() {
    if (!active.size) return;
    const now = Date.now();
    let tool = false, output = false;
    for (const st of active.values()) {
      if (st.tools.length) tool = true;
      if (st.output) output = true;
    }
    const limit = tool ? TOOL_MS : (output ? QUIET_MS : THINK_MS);
    if (now - lastEventAt < limit) return;
    ctx.log.info('回合 ' + Math.round((now - lastEventAt) / 1000) + ' 秒无事件，已复位为空闲。');
    active.clear();
    streaming = false;
    show('idle');
    pushHud(true);
  }
  function touch() { lastEventAt = Date.now(); }
  try {
    ctx.cron.schedule('stale-check', 10000, sweep, '米栗回合状态自检');
  } catch (err) {
    ctx.log.warn('回合状态定时自检未启用：' + err.message);
  }
  let hudSig = '';
  let lastHudAt = 0;
  function buildHud() {
    if (!active.size) {
      if (mood === 'done' || mood === 'error') {
        return {state: mood === 'done' ? 'ok' : 'err', label: mood === 'done' ? '已完成' : '出错了', kind:'', text:'', since:0, until: until || 0};
      }
      return {state:'idle', label:'空闲', kind:'', text:'', since:0, until:0};
    }
    // 文本与计时必须取自同一会话，否则并发时秒数会挂到别的会话上。
    let tool = null, think = '', thinkSince = 0, reply = '', replySince = 0, since = 0;
    for (const st of active.values()) {
      for (const t of st.tools) if (!tool || (writes.has(t.name) && !writes.has(tool.name))) tool = t;
      if (st.reason) { think = st.reason; thinkSince = st.since; }
      if (st.replyText) { reply = st.replyText; replySince = st.since; }
      if (!since || st.since < since) since = st.since;
    }
    if (tool) return {state:'busy', label: tool.label, kind:'tool', text: tail(tool.detail || tool.label, 44), since: tool.since, until:0};
    if (reply) return {state:'busy', label:'回复中', kind:'reply', text: tail(reply, 44), since: replySince || Date.now(), until:0};
    return {state:'busy', label:'思考中', kind:'think', text: tail(think, 44), since: thinkSince || since || Date.now(), until:0};
  }
  function pushHud(force) {
    const hud = buildHud();
    const sig = hud.state + '|' + hud.label + '|' + hud.kind + '|' + hud.text + '|' + (hud.until || 0);
    const now = Date.now();
    if (!force && (sig === hudSig || now - lastHudAt < 180)) return;
    hudSig = sig;
    lastHudAt = now;
    ctx.overlay.postMessage(id, {hud});
  }
  function bufferState(p) {
    const key = session(p);
    if (active.has(key)) return active.get(key);
    if (!p || !p.sessionId) {
      // 宿主流式块不带 sessionId：只有一个活动会话时归属给它，多个会话时不猜。
      if (active.size !== 1) return null;
      return active.values().next().value;
    }
    const first = active.keys().next();
    return first.done ? null : active.get(first.value);
  }
  function work() {
    let reading = false, typing = streaming;
    for (const state of active.values()) {
      if (state.tools.some(t => writes.has(t.name))) return show('typing');
      if (state.tools.some(t => reads.has(t.name))) reading = true;
      if (state.reply) typing = true;
    }
    show(reading ? 'reading' : typing ? 'typing' : 'thinking');
  }
  function step(p) {
    touch();
    const key = session(p);
    if (!active.has(key)) active.set(key, {tools:[], reply:false, reason:'', replyText:'', output:false, since: Date.now()});
    const state = active.get(key);
    state.reply = false;
    state.reason = '';
    state.replyText = '';
    state.output = false;
    state.since = Date.now();
    streaming = false;
    work();
    pushHud(true);
  }
  function finish(p, next) {
    const key = p && p.sessionId ? String(p.sessionId) : '';
    if (key && active.has(key)) active.delete(key);
    else if (active.size === 1) active.clear();
    streaming = false;
    touch();
    if (active.size) {
      work();
    } else {
      show(next);
    }
    pushHud(true);
  }
  ctx.on('turn:before', step);
  ctx.on('turn:step:before', step);
  ctx.on('llm:stream:chunk', p => {
    if (!active.size || !p) return;
    touch();
    const reply = p.kind === 'text';
    if (reply ? !p.text : p.kind !== 'reasoning' && p.kind !== 'thinking') return;
    const buffered = bufferState(p);
    if (buffered) {
      if (reply) buffered.replyText = appendBuf(buffered.replyText, p.text);
      else buffered.reason = appendBuf(buffered.reason, p.text);
      if (reply) buffered.output = true;
      pushHud(false);
    }
    if (p.sessionId) {
      const state = active.get(session(p));
      if (!state || state.reply === reply) return;
      state.reply = reply;
    } else {
      if (streaming === reply) return;
      streaming = reply;
    }
    work();
  });
  ctx.on('llm:response:after', p => {
    const state = active.get(session(p));
    if (!state) return;
    touch();
    state.output = true;
    if (p.content && !streaming && !state.reply && !state.tools.length) show('typing');
    state.reply = false;
    streaming = false;
    if (active.size > 1) work();
    pushHud(true);
  });
  ctx.on('tool:call:before', p => {
    const state = active.get(session(p));
    if (!state) return;
    touch();
    state.output = true;
    state.reply = false;
    streaming = false;
    state.tools.push(toolInfo(p));
    work();
    pushHud(true);
  });
  ctx.on('tool:call:after', p => {
    const state = active.get(session(p));
    if (!state) return;
    touch();
    const i = state.tools.findIndex(t => t.name === p.tool);
    if (i < 0) return;
    state.tools.splice(i,1);
    state.since = Date.now();
    work();
    pushHud(true);
  });
  ctx.on('turn:end', p => finish(p, 'done'));
  ctx.on('turn:error', p => finish(p, 'error'));

  let status = '尚未收到悬浮窗渲染请求';
  ctx.registerCommand({
    name: 'mili', description: '检查悬浮状态，/mili 设置 打开面板，/mili 显示 恢复米栗', acceptsArgs: true,
    run(args) {
      const arg = (Array.isArray(args) ? args.join(' ') : String(args || '')).trim();
      if (arg === '设置' || arg === 'settings') {
        openSettings();
        return '已请求打开米栗设置。';
      }
      if (!ctx.overlay.hasSystemPermission()) {
        ctx.overlay.requestSystemPermission();
        return '请允许 AiMini 显示在其他应用上层，返回后再发送 /mili。';
      }
      if (closed && arg !== '显示') return '米栗本次已关闭。发送 /mili 显示 可恢复。';
      if (closed) {
        closed = false;
        status = '尚未收到悬浮窗渲染请求';
        ctx.overlay.invalidate(id);
        return prefs.showInApp ? '已恢复米栗。' : '已恢复米栗，切到桌面或其他应用即可看到。';
      }
      ctx.overlay.invalidate(id);
      sync();
      return '米栗 · 已授权，已请求刷新。' + status + '。若窗口已隐藏，请在通知栏点「显示」。';
    }
  });
  function touchOptions(enabled) {
    // Android 12+ 会拦截不透明悬浮窗下方的跨应用触摸，默认遮挡上限为 0.8。
    return {touchThrough:enabled, windowAlpha:enabled ? 0.8 : 1};
  }
  function savePreferences(payload, fromMenu = false) {
    const previous = prefs;
    let updated = false;
    try {
      const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
      const next = normalize(data);
      const tab = validTab(data.tab) ? data.tab : activeTab;
      if (!fromMenu && tab === activeTab && fields.every(([key]) => next[key] === prefs[key])) return true;
      const patch = {};
      if (fromMenu || next.touchThrough !== prefs.touchThrough) Object.assign(patch, touchOptions(next.touchThrough));
      if (next.drag !== prefs.drag) patch.draggable = next.drag === 'free';
      if (Object.keys(patch).length) {
        if (ctx.overlay.update(id, patch) === false) throw new Error('悬浮窗更新失败');
        updated = true;
      }
      if (ctx.storage.set(settingsKey, JSON.stringify({...next, tab})) === false) throw new Error('storage');
      activeTab = tab;
      prefs = next;
    } catch (err) {
      if (updated) {
        try {
          if (ctx.overlay.update(id, {...touchOptions(previous.touchThrough), draggable:previous.drag === 'free'}) === false) throw new Error('悬浮窗未恢复');
        } catch (rollback) { ctx.log.error(rollback.message); }
      }
      ctx.log.error('设置保存失败：' + err.message);
      ctx.ui.toast('未保存，请重新打开米栗设置后重试。');
      panel = null;
      ctx.page.invalidate(pageId);
      return false;
    }
    if (prefs.touchThrough) setMenu(false);
    if (prefs.showInApp !== previous.showInApp) {
      visiblePages.clear();
      inBackground = true;
      if (!prefs.showInApp) {
        visiblePages.set(pageId, Date.now() + FRONT_HOLD);
        applyPresence();
      }
      for (const slot of presenceSlots) ctx.ui.invalidate(slot);
    }
    const before = layout(previous), after = layout(prefs);
    if (before.width !== after.width) {
      edge = '';
      measuredWidth = 0;
    }
    if (before.width !== after.width || before.height !== after.height) ctx.overlay.invalidate(id);
    if (fromMenu && panel) {
      panel = null;
      ctx.page.invalidate(pageId);
    }
    sync();
    return true;
  }
  ctx.page.register({
    id: pageId, title: '米栗设置', icon: 'sliders',
    render() {
      // 宿主可能在每次 action 后重新取节点；同一次打开保持 HTML 不变。
      if (!panel) panel = {type:'WebView', heightDp:700, html:settingsPage()};
      return panel;
    },
    onAction(action, payload) {
      if (action === 'front' || action === 'away' || action === 'detach') {
        presence(pageId, action);
        return;
      }
      if (action === 'close') {
        visiblePages.delete(pageId);
        ctx.app.closePage();
        panel = null;
        return;
      }
      if (action === 'save') savePreferences(payload);
    }
  });
  function layout(p) {
    const width = p.status || p.ticker || p.bubbles ? Math.max(120, p.size) : p.size;
    const scale = width / 156;
    const bubble = p.bubbles ? Math.ceil(66 * scale) : 0;
    const rows = (p.status ? 28 : 0) + (p.ticker ? 30 : 0) + (p.status && p.ticker ? 4 : 0);
    const hud = rows ? Math.ceil((rows + 6) * scale) : 0;
    return {width, bubble, hud, height:Math.ceil(p.size * 14 / 13) + bubble + hud};
  }
  function setMenu(open) {
    if (menuOpen === open) return;
    menuOpen = open;
    const box = layout(prefs);
    if (box.width < 112 || box.height < 104) ctx.overlay.invalidate(id);
    ctx.overlay.postMessage(id, {owner, menuOpen, dragSeq});
  }
  function originX() {
    if (!screenDp) return pos.x;
    const width = layout(prefs).width;
    const oldWidth = storedPos && Number.isFinite(storedPos.width) ? storedPos.width : prefs.size;
    const x = pos.x + (oldWidth - width) / (2 * screenDp);
    return Math.max(0, Math.min(x, 1 - width / screenDp));
  }
  function screenSpan(data) {
    const w = data.screenWidth ?? data.screenDp, h = data.screenHeight;
    if (!Number.isFinite(w) || w <= 0) return 0;
    if (!Number.isFinite(h) || h <= 0) return w;
    // 旋转时屏幕方向与宽高可能不同步；悬浮窗自身的宽高比不代表设备方向。
    if (data.orientation === 'landscape') return Math.max(w, h);
    if (data.orientation === 'portrait') return Math.min(w, h);
    return w;
  }
  function registerOverlay() {
    ctx.overlay.register({
      id, title: '米栗', scope: 'system',
      x: originX(), y: pos.y,
      frameless: true, draggable: prefs.drag !== 'lock', collapsible: false, snapToEdge: false,
      ignoreTransparentDrag: true, ...touchOptions(prefs.touchThrough),
      render() {
        if (closed) return null;
        if (status === '尚未收到悬浮窗渲染请求') {
          status = '已请求渲染，等待画面回执';
          ctx.log.info(status);
        }
        const box = layout(prefs);
        if (menuOpen) {
          box.width = Math.max(112, box.width);
          box.height = Math.max(104, box.height);
        }
        return {type:'WebView', heightDp:box.height, props:{widthDp:box.width, transparent:true}, html};
      },
      onAction(action, data) {
        if (closed) return;
        if (action === 'menu' || action === 'closePet' || action === 'touchThrough') {
          if (!owner || !data || data.view !== owner || data.rotation !== rotation) return;
          if (action === 'menu') {
            if (data.open && data.dragSeq !== dragSeq) return;
            setMenu(data.open === true);
          } else if (action === 'touchThrough') {
            if (menuOpen && savePreferences({...prefs, touchThrough:true}, true)) {
              ctx.ui.toast('已开启触摸穿透。可从通知栏解锁，或在 /mili 设置 → 手势 中关闭。');
            }
          } else if (menuOpen) {
            closed = true;
            menuOpen = false;
            edge = '';
            owner = measuredWidth = 0;
            ctx.overlay.postMessage(id, {owner});
            ctx.overlay.invalidate(id);
            ctx.ui.toast('米栗本次已关闭，发送 /mili 显示 可恢复。');
          }
        } else if (action === 'release' && data && data.view === owner) {
          owner = 0;
          edge = '';
          ctx.overlay.postMessage(id, {owner});
        } else if (action === 'checkView' && data) {
          // 浮窗页每 4 秒一次心跳；ctx.cron 在部分宿主版本里不回调，靠心跳驱动超时复位。
          sweep();
          ctx.overlay.postMessage(id, {owner, dragSeq});
        } else if (action === 'paint' && data) {
          if (!Number.isFinite(data.view) || data.view <= 0) return;
          // 新页面首次回执直接接管；旧页面以后每帧都被排斥，不能再靠续期压住新页面。
          if (data.view < owner) {
            ctx.overlay.postMessage(id, {owner});
            return;
          }
          const nextRotation = data.rotation || 0;
          if (owner === data.view && nextRotation < rotation) return;
          const span = screenSpan(data);
          if (owner !== data.view || rotation !== nextRotation || screenDp !== span || measuredWidth !== data.width) edge = '';
          owner = data.view;
          rotation = nextRotation;
          measuredWidth = Number.isFinite(data.width) && data.width > 0 ? data.width : 0;
          if (span && span !== screenDp) ctx.storage.set('screenDp', span);
          screenDp = span;
          status = '最近画面回执：' + data.width + ' × ' + data.height + '，屏宽 ' + screenDp + '，视口高度 ' + data.viewport + '，' + data.visible;
          ctx.log.info(status);
          sync();
          pushHud(true);
        } else if (action === 'settings' || action === 'app' || action === 'fresh') {
          if (!prefs.showInApp) {
            visiblePages.set(id, Date.now() + FRONT_HOLD);
            visiblePages.set(pageId, Date.now() + FRONT_HOLD);
            applyPresence();
          }
          ctx.app.bringToFront();
          if (action === 'settings') openSettings();
          if (action === 'fresh') ctx.app.newSession();
        } else if ((action === 'dragStart' || action === 'dragEnd') && prefs.drag === 'free') {
          // 原生拖动可能只回传 dragEnd，且菜单请求可能比它更晚到达。
          dragSeq++;
          setMenu(false);
          if (action === 'dragStart') {
            edge = '';
          } else if (data && [data.x, data.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
            pos = {x:data.x, y:data.y};
            edge = side(data.x);
            ctx.storage.set('pos', {...pos, edge, width:measuredWidth || layout(prefs).width});
            ctx.log.info('位置回执：x=' + data.x + '，屏宽=' + screenDp + '，窗宽=' + measuredWidth + ' → ' + (edge || '自由'));
          }
          ctx.overlay.postMessage(id, {edge, rotation, dragSeq, menuOpen});
        }
      }
    });
  }
  registerOverlay();
  if (ctx.overlay.hasSystemPermission()) {
    ctx.log.info('系统悬浮已授权 · 当前生效：' + modes[prefs.drag]);
  } else {
    ctx.ui.toast('米栗需要悬浮窗权限，请发送 /mili 开启。');
  }

  function settingsPage() {
    return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light;--bg:#f6f5fa;--card:#fff;--ink:#272239;--dim:#676077;--line:#eae6f0;--track:#c8c2d1;--accent:#6946a0;--tint:#ece4fa;--save:#11745e}
:root[data-theme=dark]{color-scheme:dark;--bg:#17151e;--card:#24212f;--ink:#f9f5ff;--dim:#c5bcd2;--line:#3a3449;--track:#544f64;--accent:#c2a3ff;--tint:#3b2e55;--save:#76d8bc}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.4 system-ui,sans-serif}main{max-width:530px;margin:auto;padding:10px 14px 18px}
header,footer,label,nav{display:flex;align-items:center;justify-content:space-between;gap:6px}header{padding:0 2px}b{font-size:19px;letter-spacing:.4px}button,select,input{font:inherit;color:inherit;accent-color:var(--accent)}button{border:0;color:var(--accent);background:transparent;font-weight:600;min-height:40px;padding:0 10px;border-radius:12px}button:active{opacity:.7}
nav{background:var(--line);padding:4px;gap:2px;border-radius:15px;margin:8px 0 14px}nav button{flex:1;color:var(--dim);padding:0 2px}nav .on{color:var(--accent);background:var(--card);box-shadow:0 1px 4px #23192e14}
h2{font-size:16px;margin:0 3px}p{font-size:12px;color:var(--dim);margin:4px 3px 10px}section{border-radius:18px;background:var(--card);padding:0 14px}label{min-height:44px;padding:4px 0;border-bottom:1px solid var(--line)}label:last-child{border:0}label span{flex-shrink:0}select,input[type=text]{border:1px solid var(--line);border-radius:10px;background:var(--bg);padding:7px;width:62%;min-width:0}select{max-width:154px}input[type=range]{flex:1;width:0;min-width:38px;height:30px}output{min-width:54px;color:var(--accent);text-align:right;font-size:13px;font-variant-numeric:tabular-nums}
input[type=checkbox]{appearance:none;background:var(--track);border-radius:18px;width:43px;height:25px;margin:0;padding:3px}input[type=checkbox]:checked{background:var(--accent)}input[type=checkbox]:before{content:'';display:block;border-radius:50%;width:19px;height:19px;background:white;transition:transform .16s}input:checked:before{transform:translateX(18px)}footer{margin-top:8px}small{color:var(--save);font-size:12px;overflow-wrap:anywhere}footer button{white-space:nowrap;background:var(--tint)}
</style></head><body><main>
<header><b>米栗的日常</b><button id="close">完成</button></header><nav></nav>
<h2></h2><p></p><section></section>
<p id="mode" role="status" style="margin-top:10px"></p>
<footer><small role="status"></small><button id="reset">恢复默认</button></footer>
</main><script>
const groups=${encode(sections)}, values=${encode(prefs)};
const find=q=>document.querySelector(q), add=(tag,parent,text)=>{const el=document.createElement(tag);parent.appendChild(el);if(text)el.textContent=text;return el};
let tab=${activeTab}, resetTimer;
let sent = JSON.stringify({...values,tab});
function action(id,data){
  try{window.Aimini.action(id,data);return true}
  catch(e){find('small').textContent='未连接插件，请重新打开面板。';return false}
}
function notice(){
  const mode=find('#mode');
  mode.hidden=!find('#drag');
  mode.textContent=values.touchThrough?'米栗可见，触摸传给下方应用。关闭此开关可恢复互动，也可在通知栏点「解锁」。':'透明留白不能拖动。开启触摸穿透后，整个悬浮窗都不接收触摸。';
  find('small').textContent='更改自动保存';
}
function save(){
  const data={...values,tab};
  const current=JSON.stringify(data);
  if(current!==sent){
    if(!action('save',data))return false;
    sent=current;
  }
  notice();
  return true;
}
function cancelReset(){clearTimeout(resetTimer);resetTimer=null;find('#reset').textContent='恢复默认'}
function draw(){
  cancelReset();
  const [,title,note,fields]=groups[tab];
  find('h2').textContent=title;find('p').textContent=note;
  [...find('nav').children].forEach((b,i)=>{b.classList.toggle('on',i===tab);b.setAttribute('aria-pressed',i===tab)});
  const section=find('section');section.textContent='';
  for(const [key,title,base,options] of fields){
    const row=add('label',section);add('span',row,title);
    const range=Array.isArray(options), select=options&&!range;
    const control=add(select?'select':'input',row);control.id=key;
    let out;
    if(range){
      control.type='range';[control.min,control.max,control.step]=options;
      out=add('output',row,values[key]+options[3]);
    }else if(select){
      for(const [id,text] of Object.entries(options))control.add(new Option(text,id));
    }else if(typeof base==='boolean'){
      control.type='checkbox';control.checked=values[key];control.setAttribute('role','switch');control.setAttribute('aria-checked',String(values[key]));
    }else{control.type='text';control.placeholder='留空不显示'}
    if(control.type!=='checkbox')control.value=values[key];
    control.oninput=()=>{
      cancelReset();
      if(control.type==='text'){
        const chars=Array.from(control.value);
        if(chars.length>16)control.value=chars.slice(0,16).join('');
      }
      values[key]=control.type==='checkbox'?control.checked:range?Number(control.value):control.value;
      if(control.type==='checkbox')control.setAttribute('aria-checked',String(values[key]));
      if(range){
        out.textContent=values[key]+options[3];
        return;
      }
      if(control.type!=='text')save();
    };
    if(range||control.type==='text')control.onchange=save;
  }
  notice();
}
groups.forEach(([title],i)=>{add('button',find('nav'),title).onclick=()=>{tab=i;draw();save()}});
find('#close').onclick=()=>{if(save())action('close',{})};
find('#reset').onclick=()=>{
  if(!resetTimer){find('#reset').textContent='确认全部恢复';resetTimer=setTimeout(cancelReset,3500);return}
  for(const group of groups)for(const [key,,base] of group[3])values[key]=base;
  draw();save();
};
draw();
${monitor}
</script></body></html>`;
  }

  function scene() {
    return `<!doctype html><html lang="zh"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
html,body,button,svg{width:100%;height:auto;margin:0;padding:0;border:0;overflow:hidden;background:transparent;display:block}
svg{aspect-ratio:156 / 168}
body{display:flex;justify-content:center;-webkit-text-size-adjust:100%}
button{position:relative;touch-action:manipulation;outline:0;flex:none;width:var(--width);padding-top:var(--space)}
body>button,button>svg{pointer-events:none}
button>svg{width:var(--size);margin:auto}
#mirror{pointer-events:visiblePainted}
#bubble:not(:empty),#status.on,#ticker.on{pointer-events:auto}
#status *,#ticker *{pointer-events:none}
#petMenu{display:none;position:fixed;inset:0;align-items:center;justify-content:center;touch-action:manipulation}
.menuOpen>button{visibility:hidden}
.menuOpen #petMenu{display:flex}
#petMenu>div{width:min(100%,136px);padding:3px;border:1px solid #c9b7d7;border-radius:16px;background:#fffafd;box-shadow:inset 0 0 0 1px white;font:600 14px/1.2 system-ui,sans-serif;text-align:center;color:#432e53}
#petMenu button{width:100%;height:32px;padding:0;border-radius:12px;font:inherit;color:inherit}
#petMenu #closePet{background:#f5e4ec;color:#8b3456}
#petMenu button:active{background:#e8deef;filter:brightness(.94)}
#petMenu #passTouch{color:#604487}
.left button>svg{margin-left:0}.right button>svg{margin-right:0}
body.pending,body.away{visibility:hidden;pointer-events:none}
body.pending *,body.away *{animation-play-state:paused!important}
#figure{transform-origin:78px 77px}
#lean,#grip{display:none}
.peek #figure{transform:translate(-35px,6px) rotate(23deg) scale(.92)}
.peek #lean,.peek #grip{display:block}
.peek #standing,.peek #armR{display:none}
.peek #head,.peek #earL,.peek #eyes,.peek #tail{animation:none}
.right .peek #mirror{transform:translateX(156px) scaleX(-1)}
#bubble{position:absolute;left:50%;bottom:calc(100% - var(--space) + 6px);transform-origin:50% 100%;transform:translateX(-50%) scale(var(--ratio));width:max-content;max-width:152px;border-radius:18px;background:linear-gradient(#fffdf8,#ffedf3);color:#462f53;font:650 17px/22px system-ui,sans-serif;line-break:anywhere;overflow-wrap:anywhere;text-align:center;padding:5px 7px;box-shadow:inset 0 0 0 1.5px #d7abc6,0 2px 4px #40214d25;pointer-events:none}
#bubble.short{font-size:21px;line-height:27px;padding:5px 13px}
#hud{position:absolute;left:0;width:100%;bottom:calc(100% - var(--space) + var(--bubbleSpace));height:var(--hudSpace);display:flex;justify-content:center;align-items:flex-end;overflow:hidden;pointer-events:none}
#hudInner{width:156px;flex:none;transform:scale(var(--ratio));transform-origin:50% 100%;display:flex;flex-direction:column;align-items:center;gap:4px;padding:2px 2px 4px}
.peek #hud{display:none}
#status{display:none;max-width:100%;height:28px;padding:0 10px;border-radius:16px;background:linear-gradient(115deg,#53406b,#372944);box-shadow:inset 0 0 0 1px #ffffff57,0 2px 4px #23133026;color:#fffafc;font:600 17px/28px system-ui,sans-serif;white-space:nowrap;font-variant-numeric:tabular-nums}
#status.on{display:flex;align-items:center}
#statusText{overflow:hidden;text-overflow:ellipsis;font-weight:600}
#status .dot{flex:none;width:8px;height:8px;border-radius:50%;background:#dac5f4;margin-right:6px;box-shadow:0 0 0 3px #ffffff12}
#status.busy .dot{background:#ffd166;animation:HudPulse 1s ease-in-out infinite}
#status.ok .dot{background:#7ee0a8}
#status.err .dot{background:#ff7a90}
@keyframes HudPulse{50%{opacity:.35}}
#ticker{--tint:#f3ebff;--rim:#bfa5df;display:none;width:100%;height:30px;position:relative;overflow:hidden;border-radius:14px;background:linear-gradient(#fffdfa,var(--tint));color:#352548;box-shadow:inset 0 0 0 1.5px var(--rim),0 2px 4px #36204421}
#ticker.on{display:block}
#ticker[data-kind=tool]{--tint:#ffedcd;--rim:#e5b671;color:#653c13}
#ticker[data-kind=reply]{--tint:#d7f8eb;--rim:#7dcbb9;color:#164d46}
#tickTrack{position:absolute;left:0;top:0;width:max-content;min-width:100%;height:30px;padding:0 10px;white-space:nowrap;text-align:center;font:600 18px/30px system-ui,sans-serif;will-change:transform}
#bubble::after{content:'';position:absolute;left:50%;bottom:-4px;width:9px;height:9px;background:#ffedf3;border:solid #d7abc6;border-width:0 1.5px 1.5px 0;transform:translateX(-50%) rotate(45deg);border-radius:0 0 3px}
#bubble:empty{display:none}
.stillTail #tail,.stillEars #earL,.stillEyes #eyes{animation:none}
#sleepy,.nap #eyes,.stretch #eyes{display:none}
.nap #sleepy,.stretch #sleepy{display:block}
.nap #head{animation:doze 4s ease-in-out infinite}
.nap #tail,.nap #earL{animation:none}
.stretch #armL{animation:reach 1.9s ease-in-out}
.stretch #armR{animation:reachRight 1.9s ease-in-out}
.stretch #head{animation:lift 1.9s ease-in-out}
@keyframes doze{0%,100%{transform:translateY(3px) rotate(-8deg)}50%{transform:translateY(6px) rotate(-11deg)}}
@keyframes reach{35%,70%{transform:rotate(104deg)}}
@keyframes reachRight{35%,70%{transform:rotate(-104deg)}}
@keyframes lift{35%,70%{transform:translateY(-3px) rotate(4deg)}}
.paused *{animation-play-state:paused!important}
#tail{transform-origin:94px 132px;animation:swish 3.8s ease-in-out infinite}
#head{transform-origin:78px 100px;animation:breathe 3.4s ease-in-out infinite}
#eyes{transform-origin:78px 77px;animation:blink 5.6s linear infinite}
#earL{transform-origin:39px 43px;animation:twitch 7.3s ease-in-out infinite}
#earR{transform-origin:117px 43px}
#armR{transform-origin:97px 113px}#armL{transform-origin:59px 113px}
#heart,#happy,#sad,#spark,#sweat,#thought,#book,#keys{display:none}
.thinking #thought,.reading #book,.typing #keys,.done #spark,.error #sweat,.pet #heart,.pet #happy,.done #happy,.error:not(.pet) #sad{display:block}
.done #eyes,.pet #eyes,.error #eyes,.done #mouth,.pet #mouth,.error #mouth,.pet #sweat{display:none}
.thinking #armL,.thinking #armR,.reading #armL,.reading #armR,.typing #armL,.typing #armR{display:none}
.thinking #head{animation:ponder 3.2s ease-in-out infinite}
.thinking #gaze{animation:look 3.2s ease-in-out infinite}
.thinking #idea{transform-origin:19px 23px;animation:idea 3.2s ease-out infinite}
.thinking #rays{animation:glow 3.2s ease-in-out infinite}
.reading #head{animation:follow 2.4s ease-in-out infinite}
.reading #gaze{animation:scan 2.4s linear infinite}
.reading #page{transform-origin:78px 132px;animation:turnPage 2.4s -1.45s ease-in-out infinite}
.typing #head{animation:nod 1.35s ease-in-out infinite}
.typing #gaze{transform:translateY(2px)}
.typing #handL,.typing #handR{animation:type .54s ease-in-out infinite}
.typing #handR{animation-delay:-.27s}
.typing #pressL,.typing #pressR{animation:pressKey .54s linear infinite}
.typing #pressR{animation-delay:-.27s}
.done #armR{animation:wave .46s ease-in-out infinite alternate}
.done #spark{transform-origin:132px 89px;animation:shine .75s ease-in-out infinite alternate}
.error #earL{animation:none;transform:rotate(-22deg)}.error #earR{transform:rotate(22deg)}
.error #head{animation:none;transform:translateY(4px) rotate(-4deg)}
.pet #head{animation:nuzzle .52s ease-in-out 3 alternate}
.pet #heart{transform-origin:81px 30px;animation:love 1.55s ease-out both}
@keyframes swish{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}}
@keyframes breathe{0%,100%{transform:translateY(1px)}50%{transform:translateY(-1.5px) rotate(1.5deg)}}
@keyframes blink{0%,28%,31%,81%,84%,100%{transform:scaleY(1)}29.5%,82.5%{transform:scaleY(.05)}}
@keyframes twitch{0%,59%,66%,73%,100%{transform:rotate(0)}62%,69%{transform:rotate(-9deg)}}
@keyframes ponder{0%,100%{transform:translate(-2px,3px) rotate(-4deg)}40%,64%{transform:translate(-3px,4px) rotate(-8deg)}80%{transform:translate(-1px,1px) rotate(-2deg)}}
@keyframes look{0%,100%{transform:translate(-1px,-1px)}20%,64%{transform:translate(-4px,-3px)}76%,88%{transform:translate(2px,-2px)}}
@keyframes idea{0%,100%{transform:scale(.88)}55%{transform:translateY(3px) scale(.83)}68%{transform:translateY(-2px) scale(1.08)}79%,90%{transform:scale(1)}}
@keyframes glow{0%,53%,100%{opacity:0}65%,83%{opacity:1}}
@keyframes follow{0%,43%,100%{transform:translateY(3px) rotate(-2deg)}36%,77%{transform:translateY(4px) rotate(2deg)}90%{transform:translateY(1px)}}
@keyframes scan{0%,42%,100%{transform:translate(-3px,2px)}35%,78%{transform:translate(3px,3px)}86%{transform:translate(2px,1px)}}
@keyframes turnPage{0%,72%{transform:scaleX(1)}84%{transform:skewY(-14deg) scaleX(.48)}89%{transform:translateY(-4px) scaleX(.03)}96%,100%{transform:scaleX(-1)}}
@keyframes nod{50%{transform:translateY(2px) rotate(1.5deg)}}
@keyframes type{0%,100%{transform:translate(0,-2px)}32%,48%{transform:translate(1px,4px)}77%{transform:translate(-1px,0)}}
@keyframes pressKey{0%,20%,72%,100%{opacity:.15}32%,48%{opacity:1}}
@keyframes wave{from{transform:rotate(-69deg)}to{transform:rotate(-106deg)}}
@keyframes shine{to{transform:scale(.78);opacity:.55}}
@keyframes nuzzle{from{transform:rotate(-5deg)}to{transform:rotate(6deg) translateY(2px)}}
@keyframes love{0%{transform:scale(.3);opacity:0}22%{transform:scale(1.12);opacity:1}75%{opacity:1}100%{transform:translateY(-16px) scale(.8);opacity:0}}
</style></head><body class="pending"><button class="idle" aria-label="米栗"><span id="bubble"></span><span id="hud"><span id="hudInner"><span id="status"><i class="dot"></i><b id="statusText"></b></span><span id="ticker"><span id="tickTrack"></span></span></span></span>
<svg viewBox="0 0 156 168" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="#35223e" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
<defs>
 <linearGradient id="fur" x2="0" y2="1"><stop stop-color="#816698"/><stop offset=".52" stop-color="#584373"/><stop offset="1" stop-color="#3a2a56"/></linearGradient>
 <linearGradient id="iris" x2="0" y2="1"><stop stop-color="#203051"/><stop offset=".53" stop-color="#217e93"/><stop offset="1" stop-color="#83ffe0"/></linearGradient>
 <linearGradient id="coat" x2="0" y2="1"><stop stop-color="#affbe4"/><stop offset="1" stop-color="#54c1bd"/></linearGradient>
 <g id="ear"><path fill="url(#fur)" d="M19 53Q13 33 22 9Q26 1 35 8Q55 19 62 34Z"/><path fill="#ffb5bb" stroke-width="2" d="M25 42Q21 29 26 15Q36 19 48 34Z"/><path fill="#fff1da" stroke="none" d="M23 40L22 29L29 34L31 27L39 36Z"/></g>
 <g id="eye"><ellipse cx="54" cy="77" rx="9.8" ry="13.3" fill="url(#iris)"/><ellipse cx="54" cy="74" rx="5" ry="8" fill="#29213f" stroke="none"/><path d="M65 69Q57 59 44 66L40 63" stroke-width="4.2"/><g stroke="none" fill="white"><circle cx="50" cy="70" r="4.3"/><circle cx="59" cy="82" r="2.2"/></g></g>
 <g id="star"><path fill="#ffdc78" stroke-width="2" d="M0 -10L3 -3L10 0L3 3L0 10L-3 3L-10 0L-3 -3Z"/></g>
 <g id="arm"><path fill="url(#coat)" d="M57 108Q45 108 39 126Q37 136 49 137L62 118"/><path fill="#ffeddb" d="M41 127Q34 135 41 140Q50 144 52 133Z"/><path d="M39 125L52 132" stroke="#fff4dc" stroke-width="5"/></g>
</defs>
<g id="mirror">
<g id="lean">
 <path fill="#463158" d="M-6 69L89 91Q77 115 84 133L72 128L74 139Q52 138 41 121L-6 119Z"/>
 <path fill="#6f5389" stroke="none" d="M48 110Q59 127 69 130L66 119Z"/>
 <path fill="#55416b" d="M-7 127L24 135Q24 152 -7 163Z"/>
 <path fill="url(#coat)" d="M-7 93L26 98Q49 106 43 123L18 145Q6 151 -7 146Z"/>
 <path fill="#fff3df" stroke-width="2.2" d="M4 94L6 113L18 111Q26 126 43 108Z"/>
 <g transform="translate(17 114) rotate(23)" stroke-width="2.2">
  <path fill="#ff839c" d="M0 0Q-17 -14 -13 3Q-12 8 0 3Q15 10 14 1Q15 -11 0 0Z"/>
  <circle cy="2" r="5" fill="#ffce62"/><path d="M-1 4H1"/>
 </g>
</g>
<g id="figure">
<g id="standing">
<ellipse id="ground" cx="79" cy="158" rx="43" ry="5" stroke="none" fill="#251436" opacity=".18"/>
<g id="tail"><path d="M92 136Q135 153 140 115" stroke-width="16"/><path d="M92 136Q135 153 140 115" stroke="#634878" stroke-width="10"/><path d="M139 121L140 115" stroke="#fff0da" stroke-width="10"/></g>
<path fill="#422e55" d="M26 63Q22 102 14 106L26 105L20 115Q44 121 57 107H99Q112 121 136 115L130 105L142 106Q133 99 130 63Z"/>
<path fill="#55416b" d="M56 132L56 152Q62 161 72 154L77 138L84 154Q94 161 100 152L100 132Z"/>
<path d="M57 149L72 151M84 151L99 149" stroke="#ffe4c8" stroke-width="4"/>
<path fill="#44325f" d="M56 120L45 140Q77 154 111 140L100 120Z"/>
<path fill="url(#coat)" d="M61 98L48 133Q56 141 76 133L78 129L81 133Q98 141 108 133L95 98Z"/>
<path d="M78 112V127" stroke-width="2"/>
<g id="armL"><use href="#arm"/></g>
<path fill="#ff8298" d="M78 109Q52 93 60 117L77 113L96 117Q104 93 78 109Z"/>
<circle cx="78" cy="113" r="6.4" fill="#ffcd61" stroke-width="2.3"/><path d="M76 115H80" stroke-width="2"/>
</g>
<g id="head">
 <g id="earL"><use href="#ear"/></g><g id="earR"><use href="#ear" transform="translate(156 0) scale(-1 1)"/></g>
 <path fill="url(#fur)" d="M18 83C3 44 34 21 63 19Q76 16 88 19Q122 18 137 51Q145 69 137 87L140 97Q124 110 102 101H54Q32 111 16 97Z"/>
 <path fill="#ffead8" d="M28 66Q24 104 78 105Q132 104 128 66L112 40H44Z"/>
 <path fill="#ffa4a4" opacity=".62" stroke="none" d="M34 83a10 5 0 1 0 20 0a10 5 0 1 0 -20 0M102 83a10 5 0 1 0 20 0a10 5 0 1 0 -20 0"/>
 <g id="eyes"><g id="gaze"><use href="#eye"/><use href="#eye" transform="translate(156 0) scale(-1 1)"/></g></g>
 <path id="mouth" d="M72 91Q75 95 78 91Q81 95 84 91" stroke-width="2.5"/>
 <path id="sleepy" d="M44 77Q54 84 64 77M92 77Q102 84 112 77" stroke-width="3.7"/>
 <g id="happy"><path d="M44 78Q54 64 64 78M92 78Q102 64 112 78" stroke-width="4"/><path fill="#f58d93" d="M70 88Q78 91 86 88Q78 105 70 88Z" stroke-width="2.3"/></g>
 <g id="sad"><path d="M43 78L63 74M93 74L113 78M72 94Q78 88 84 94"/><path stroke="#42aed1" stroke-width="4" d="M46 81V86M110 81V86"/></g>
 <path fill="url(#fur)" d="M19 57Q26 24 66 20Q119 14 135 55Q143 83 120 99Q124 86 120 72L114 54Q101 61 87 60L92 51Q81 62 62 64L68 52Q57 62 42 59Q34 70 36 84L38 98Q12 87 19 57Z"/>
 <path d="M36 43Q45 34 58 33M64 32L68 31M99 33Q110 35 117 42" stroke="#c2a4d3" stroke-width="5" opacity=".62"/>
 <path d="M72 20Q63 9 76 7Q87 7 81 19" stroke-width="3"/>
 <path d="M27 61L35 53M30 67L38 59" stroke="#ffa4b5" stroke-width="3.8"/>
 <use href="#star" transform="translate(119 52) rotate(14) scale(1.2)"/><circle cx="130" cy="61" r="3.8" fill="#ffecae" stroke-width="2"/>
</g>
<g id="armR"><use href="#arm" transform="translate(156 0) scale(-1 1)"/></g>
<g id="thought">
 <path fill="url(#coat)" d="M96 106Q111 109 107 126Q102 139 63 132L64 119L90 119"/>
 <path d="M86 119Q92 118 95 115" stroke="#489caa" stroke-width="2.5"/>
 <path fill="#ffe6d4" d="M67 121C50 118 47 130 57 132L68 131Z"/>
 <path fill="url(#coat)" d="M45 107Q34 124 46 131Q57 138 63 125L64 112Z"/>
 <path fill="#ffead8" d="M45 108Q38 100 44 95Q48 92 52 97C58 92 66 94 64 99L58 103L58 113Z"/>
 <path d="M44 106L60 112L58 118L41 112Z" fill="#fff3dc" stroke-width="2.5"/>
 <path d="M48 100L51 102" stroke="#da8c80" stroke-width="2"/>
 <g id="idea" stroke-width="2.6">
  <g id="rays" stroke="#ffb52d" stroke-width="3.6"><path d="M19 6V3M6 11L3 8M33 11L36 8M35 24L39 25M5 24L2 25"/></g>
  <path d="M13 34C13 30 7 28 7 21A12 12 0 1 1 31 21C31 28 25 30 25 34Z" fill="#ffdb62"/>
  <path d="M12 20Q12 15 17 14" stroke="#fff9cd" stroke-width="3.6"/>
  <path d="M15 22L19 26L23 22M19 26V34" stroke="#bb712f" stroke-width="2.3"/>
  <path d="M13 34H25V37Q19 44 13 37Z" fill="#dff5fb"/>
 </g>
</g>
<g id="book">
 <g id="bookArm">
  <path d="M55 107Q38 100 30 120Q23 144 48 139L60 121" fill="url(#coat)"/>
  <path d="M31 122L39 127" stroke="#fff4dc" stroke-width="5"/>
 </g>
 <use href="#bookArm" transform="translate(156 0) scale(-1 1)"/>
 <path fill="#e16579" d="M78 118Q61 108 35 109L39 147Q60 146 78 154Q96 146 117 147L121 109Q95 108 78 118Z"/>
 <path d="M78 117V151" stroke="#963866" stroke-width="7"/>
 <g id="leaf">
  <path fill="#fff5d8" d="M78 115Q95 104 116 106L112 141Q94 140 78 148Z" stroke-width="2.5"/>
  <path d="M82 117L82 144Q92 139 103 139Q89 134 82 117Z" fill="#f1d4ae" stroke="none"/>
  <path stroke="#bb907c" stroke-width="2.4" d="M86 120Q95 115 108 115M86 127Q96 122 106 122M86 134Q94 130 100 130"/>
 </g>
 <use href="#leaf" transform="translate(156 0) scale(-1 1)"/>
 <use id="page" href="#leaf"/>
 <path d="M92 143L99 141L99 156L95 153L91 157Z" fill="#ffbf47" stroke-width="1.8"/>
 <g id="holdBook" fill="#ffe8d5" stroke-width="2.8">
  <path d="M35 124C28 125 27 136 34 139Q44 143 46 136L45 128Q44 122 39 126Z"/>
  <path d="M41 132L46 132" stroke="#db9185" stroke-width="1.8"/>
 </g>
 <use href="#holdBook" transform="translate(156 0) scale(-1 1)"/>
</g>
<g id="keys">
 <path d="M35 128H121L129 145Q131 153 124 154H32Q25 153 27 145Z" fill="#584570"/>
 <path d="M38 126H118Q121 126 122 129L127 144Q128 149 122 149H34Q28 149 29 144L34 129Q35 126 38 126Z" fill="#aa98cd"/>
 <path stroke="#fdf5ff" stroke-width="4" stroke-dasharray="3 7" d="M39 132H119M37 138H121M36 144H62M96 144H124"/>
 <path d="M68 144H88" stroke="#ffe2a0" stroke-width="4"/>
 <path id="pressL" stroke="#ff6a91" stroke-width="5" d="M53 138H58"/>
 <path id="pressR" stroke="#5df8da" stroke-width="5" d="M98 138H103"/>
 <g id="handL">
  <g id="typingArm">
   <path fill="url(#coat)" d="M55 107Q42 107 40 119Q38 126 46 132L59 124L57 116"/>
   <path fill="#ffe8d5" d="M47 127Q50 140 59 136C67 133 62 126 55 121Z"/>
   <path d="M42 125L55 118L59 123L46 131Z" fill="#fff5d9" stroke-width="2.4"/>
  </g>
 </g>
 <g id="handR"><use href="#typingArm" transform="translate(156 0) scale(-1 1)"/></g>
</g>
<g id="spark"><use href="#star" transform="translate(142 79) scale(.85)"/><use href="#star" transform="translate(15 66) scale(.65)"/></g>
<path id="sweat" d="M127 32Q112 51 127 52Q142 51 127 32Z" fill="#83e3fb" stroke-width="2"/>
<path id="heart" d="M80 44C59 31 68 17 80 26C92 17 101 31 80 44Z" fill="#ff688c" stroke="#fff4ed"/>
</g>
<g id="grip">
 <path fill="#322044" opacity=".2" stroke="none" d="M-3 89L11 96L6 126L26 143L-3 151Z"/>
 <path stroke="#fff8ed" stroke-width="3.5" d="M0 83V147"/>
 <path fill="#ffead8" stroke-width="2.6" d="M-4 89Q1 85 7 87C12 88 13 91 11 94Q14 98 10 101Q10 106 4 106L-4 105Z"/>
 <path d="M11 94L6 93M10 101L5 100" stroke="#be7273" stroke-width="1.9"/>
 <path d="M1 90L5 90" stroke="white" stroke-width="2"/>
 <path fill="url(#coat)" d="M38 112C51 111 60 132 51 144Q41 157 16 142Q15 130 25 124L33 126Q33 117 38 112Z"/>
 <path fill="#51b7b3" stroke="none" d="M20 141Q42 148 52 133Q52 159 20 141"/>
 <path d="M33 126Q38 126 41 130" stroke="#448b99" stroke-width="2.5"/>
 <path d="M42 117Q47 120 48 125" stroke="#dcfff4" stroke-width="3"/>
 <path fill="#ffead8" stroke-width="2.8" d="M-3 126Q3 120 12 123L24 130L17 141L10 138Q5 139 -3 135Z"/>
 <path fill="#ffead8" stroke-width="2.6" d="M16 125Q10 117 5 121C2 124 5 127 10 129"/>
 <path d="M-1 130L3 131M-1 134L2 135" stroke="#cb827e" stroke-width="1.6"/>
 <path fill="#fff3de" stroke-width="2.6" d="M21 123Q13 128 13 140L21 145Q22 134 30 127Q28 123 21 123Z"/>
 <path d="M20 131L24 133M18 136L21 138" stroke="#e5c6b1" stroke-width="1.6"/>
</g></g></svg></button>
<div id="petMenu" role="dialog" aria-label="米栗快捷菜单" data-aimini-no-drag><div>
<button id="closePet">本次关闭</button><button id="passTouch">触摸穿透</button><button id="cancelMenu">取消</button>
</div></div><script>
const cat = document.querySelector('button');
const petMenu = document.getElementById('petMenu');
const bubble = document.getElementById('bubble');
const statusEl = document.getElementById('status');
const statusText = document.getElementById('statusText');
const tickerEl = document.getElementById('ticker');
const tickTrack = document.getElementById('tickTrack');
let prefs = ${encode(prefs)}, task = 'idle', until = 0, action = '', paused = false;
const working = ['thinking','reading','typing'];
let napTimer, moveTimer, actionTimer, bubbleTimer, taskTimer, tapTimer, holdUntil = 0;
let dock = '', press, longTimer, menuTimer, menuOpen = false, dragSeq = 0, box = ${encode(layout(prefs))};
function resize(size) {
  cat.style.setProperty('--size', size+'px');
  cat.style.setProperty('--width', box.width+'px');
  cat.style.setProperty('--space', (box.bubble + box.hud)+'px');
  cat.style.setProperty('--bubbleSpace', box.bubble+'px');
  cat.style.setProperty('--hudSpace', box.hud+'px');
  cat.style.setProperty('--ratio', box.width/156);
  applyHud();
}
function dockAt(next) {
  const changed = dock !== next;
  dock = next;
  document.body.classList.toggle('left', dock==='left');
  document.body.classList.toggle('right', dock==='right');
  cat.classList.toggle('peek', !!dock);
  applyHud();
  if (!changed) return;
  clearTimeout(actionTimer);
  clearTimeout(tapTimer);
  tapTimer=null;
  action='';
  say('');
  draw();
  idle();
}
function visibility(inBackground) {
  const hide = !prefs.showInApp && !inBackground;
  if (document.body.classList.contains('away') === hide) return;
  document.body.classList.toggle('away', hide);
  if (hide) { cancelInput(); stopTick(); }
  else applyHud();
}

function release() {
  clearTimeout(longTimer);
  press = null;
}
function cancelInput() {
  release();
  clearTimeout(tapTimer);
  tapTimer = null;
}
function requestMenu(open) {
  if (connected && !detached) window.Aimini.action('menu', {view,rotation,dragSeq,open});
}
function showMenu(open) {
  if (menuOpen === open) return;
  menuOpen = open;
  cancelInput();
  clearTimeout(menuTimer);
  document.body.classList.toggle('menuOpen',open);
  if (open) menuTimer = setTimeout(() => requestMenu(false), 10000);
}
petMenu.onclick = e => { if (e.target === petMenu) requestMenu(false); };
document.getElementById('cancelMenu').onclick = () => requestMenu(false);
document.getElementById('closePet').onclick = () => {
  if (menuOpen && !detached) window.Aimini.action('closePet', {view,rotation});
};
document.getElementById('passTouch').onclick = () => {
  if (menuOpen && !detached) window.Aimini.action('touchThrough', {view,rotation});
};
function hitContent(x,y) {
  if (menuOpen || paused || detached || document.body.classList.contains('pending') || document.body.classList.contains('away')) return false;
  const hit = document.elementFromPoint(x,y);
  if (!hit || hit === cat || !cat.contains(hit)) return false;
  for (let el=hit; el && el!==cat; el=el.parentElement) {
    if (getComputedStyle(el).opacity === '0') return false;
  }
  return true;
}
function moved(e) {
  return Math.hypot(e.screenX-press.x,e.screenY-press.y)>6 || Math.hypot(e.clientX-press.cx,e.clientY-press.cy)>6;
}
cat.oncontextmenu = e => e.preventDefault();
cat.addEventListener('pointerdown',e=>{
  if (!e.isPrimary || e.button !== 0 || menuOpen || paused || detached) {release();return}
  if (!hitContent(e.clientX,e.clientY)) return;
  const second = !!tapTimer;
  cancelInput();
  press = {id:e.pointerId,x:e.screenX,y:e.screenY,cx:e.clientX,cy:e.clientY,start:e.timeStamp,second};
  cat.setPointerCapture(e.pointerId);
});
cat.addEventListener('pointermove',e=>{
  if (!press || press.id !== e.pointerId || !moved(e)) return;
  cancelInput();
  if (prefs.drag === 'free' && dock) dockAt('');
});
cat.addEventListener('pointercancel',cancelInput);
cat.addEventListener('lostpointercapture',e=>{
  if (e.target === cat && press && press.id === e.pointerId) release();
});
cat.addEventListener('pointerup',e=>{
  if (!press || press.id !== e.pointerId) return;
  if (moved(e)) { cancelInput(); return; }
  const {start,second} = press;
  release();
  // 给同一次松手的原生拖动回执留出时间；只在抬手后确认长按。
  if (e.timeStamp-start >= 500) longTimer = setTimeout(() => requestMenu(true),80);
  else tap(second);
});
function say(text) {
  clearTimeout(bubbleTimer);
  bubble.textContent = !dock && prefs.bubbles && text ? text.trim() : '';
  bubble.classList.toggle('short', Array.from(bubble.textContent).length <= 5);
  if (bubble.textContent) bubbleTimer = setTimeout(() => say(''), prefs.seconds * 1000);
}
let hud = {state:'idle', label:'空闲', kind:'', text:'', until:0, since:0};
let tickX = 0, tickRaf = 0, tickLast = 0, tickKind = '';
function applyHud() {
  const now = Date.now();
  const transient = hud.until && now < hud.until;
  const visible = hud.state === 'busy' || hud.state === 'idle' || ((hud.state === 'ok' || hud.state === 'err') && transient);
  statusEl.classList.toggle('on', !!prefs.status && !!visible);
  statusEl.classList.toggle('busy', hud.state === 'busy');
  statusEl.classList.toggle('ok', hud.state === 'ok');
  statusEl.classList.toggle('err', hud.state === 'err');
  let label = hud.label || '';
  if (hud.state === 'busy' && hud.since) label += ' · ' + Math.max(0, Math.floor((now - hud.since) / 1000)) + 's';
  if (statusText.textContent !== label) statusText.textContent = label;
  const showTick = !!(prefs.ticker && hud.state === 'busy' && hud.text);
  tickerEl.classList.toggle('on', showTick);
  if (!showTick) { stopTick(); return; }
  tickerEl.dataset.kind = hud.kind || '';
  if (tickTrack.textContent !== hud.text) {
    tickTrack.textContent = hud.text;
    if (hud.kind !== tickKind) { tickKind = hud.kind; tickX = 0; }
    tickTrack.style.transform = 'translateX(' + (-tickX) + 'px)';
  }
  startTick();
}
function tickHidden() {
  return paused || document.body.classList.contains('pending') || document.body.classList.contains('away') || cat.classList.contains('peek');
}
function startTick() {
  if (tickRaf || tickHidden()) return;
  tickLast = 0;
  tickRaf = requestAnimationFrame(tickFrame);
}
function stopTick() {
  if (tickRaf) cancelAnimationFrame(tickRaf);
  tickRaf = 0;
}
function tickFrame(ts) {
  tickRaf = 0;
  if (tickHidden() || !tickerEl.classList.contains('on')) return;
  const dt = tickLast ? Math.min(120, ts - tickLast) : 16;
  tickLast = ts;
  const overflow = tickTrack.scrollWidth - tickerEl.clientWidth;
  if (overflow <= 2) {
    // 文本不溢出就没有滚动，停在这里，等 applyHud 在文本或尺寸变化时再启动。
    tickX = 0;
    tickTrack.style.transform = 'none';
    return;
  }
  tickX += (prefs.speed / 100) * 46 * dt / 1000;
  if (tickX > tickTrack.scrollWidth + 12) tickX = 0;
  tickTrack.style.transform = 'translateX(' + (-tickX) + 'px)';
  tickRaf = requestAnimationFrame(tickFrame);
}
setInterval(() => {
  if (paused) return;
  if (hud.state === 'busy' || hud.state === 'ok' || hud.state === 'err') applyHud();
}, 1000);
function draw() {
  cat.classList.remove('idle',...working,'done','error','nap','stretch','pet');
  const enabled = working.includes(task) ? prefs.busy : prefs[task];
  const base = !dock && enabled ? task : 'idle';
  cat.classList.add(action === 'wave' ? 'done' : action || base);
  for (const a of document.getAnimations()) {
    if (['swish','breathe','blink','twitch','ponder','look','idea','glow','follow','scan','turnPage','nod','type','pressKey'].includes(a.animationName)) a.playbackRate = prefs.speed / 100;
  }
}
function stopIdle() {
  clearTimeout(napTimer);
  clearTimeout(moveTimer);
}
function scheduleMove() {
  clearTimeout(moveTimer);
  const moves = ['stretch','wave'].filter(key => prefs[key]);
  if (dock || !moves.length || paused || task !== 'idle' || action) return;
  moveTimer = setTimeout(() => animate(moves[Math.floor(Math.random()*moves.length)]), prefs.interval * (750 + Math.random()*500));
}
function idle() {
  stopIdle();
  if (dock || paused || task !== 'idle') return;
  if (prefs.nap) napTimer = setTimeout(() => animate('nap'), prefs.napAfter * 60000);
  scheduleMove();
}
function animate(next) {
  clearTimeout(actionTimer);
  action = next;
  draw();
  if (next === 'nap') {stopIdle();return}
  if (next === 'pet') say(prefs.petText);
  actionTimer = setTimeout(() => {action='';draw();scheduleMove()}, next === 'pet' ? 1560 : 1900);
}
function applyMood(data) {
  if (!data || !['idle',...working,'done','error'].includes(data.mood)) return;
  const now = Date.now();
  const next = data.endAtMs && data.endAtMs <= now ? 'idle' : data.mood;
  if (data.prefs) prefs = data.prefs;
  resize(prefs.size);
  cat.style.opacity = Math.min(1, prefs.opacity / (prefs.touchThrough ? 80 : 100));
  cat.classList.toggle('stillTail', !prefs.tail);
  cat.classList.toggle('stillEyes', !prefs.blink);
  cat.classList.toggle('stillEars', !prefs.ears);
  clearTimeout(taskTimer);
  // 文件操作可能在两帧间完成；只延后回到思考，不阻塞下一次读写或报错。
  if (!dock && prefs.busy && next === 'thinking' && now < holdUntil) {
    taskTimer = setTimeout(() => applyMood({mood:next}), holdUntil - now);
    if (!prefs.bubbles) say('');
    draw();
    return;
  }
  const changed = task !== next || next !== 'idle' && until !== (data.endAtMs || 0);
  task = next;
  until = data.endAtMs || 0;
  if (changed) holdUntil = now + (task === 'reading' ? 1000 : task === 'typing' ? 480 : 0);
  if (changed || (action === 'nap' && !prefs.nap)) {
    clearTimeout(actionTimer);
    action = '';
  }
  if (!prefs.bubbles || working.includes(task) && changed) say('');
  if (changed && (task === 'done' || task === 'error')) say(prefs[task+'Text']);
  if (task !== 'idle' && until) taskTimer = setTimeout(() => applyMood({mood:'idle'}), Math.max(0,until-Date.now()));
  draw();
  if (action !== 'nap') idle();
}
// 宿主重建 WebView 时旧页面可能尚未卸载，只有收到当前页面的回执才显示。
const view = Date.now() * 1000 + Math.floor(Math.random() * 1000);
function newer(a, b) { return Number(a) > Number(b); }
let connected = false, detached = false, lastAck = 0, retry;
let rotation = 0, lastScreenWidth = 0, lastScreenHeight = 0, lastOrientation = '';
function screenType() {
  return screen.orientation && screen.orientation.type || '';
}
function screenChanged() {
  return lastScreenWidth !== screen.width || lastScreenHeight !== screen.height || lastOrientation !== screenType();
}
function report() {
  clearTimeout(retry);
  if (detached || paused) return;
  if (!window.Aimini || typeof window.Aimini.onMessage !== 'function' || typeof window.Aimini.action !== 'function') {
    retry = setTimeout(report, 500);
    return;
  }
  if (!connected) {
    window.Aimini.onMessage(receive);
    if (typeof window.Aimini.setHitTester === 'function') window.Aimini.setHitTester(hitContent);
    connected = true;
  }
  const r = cat.getBoundingClientRect();
  lastScreenWidth = screen.width;
  lastScreenHeight = screen.height;
  lastOrientation = screenType();
  window.Aimini.action('paint', {view,rotation,width:Math.round(r.width),height:Math.round(r.height),viewport:window.innerHeight,
    orientation:lastOrientation.split('-')[0],screenWidth:lastScreenWidth,screenHeight:lastScreenHeight,visible:document.visibilityState});
}
function receive(data) {
  if (!data || detached) return;
  if (data.owner !== undefined) {
    if (data.owner !== view) {
      if (data.owner && newer(data.owner, view)) { detached = true; stopTick(); document.body.classList.add('pending'); return; }
      document.body.classList.add('pending');
      stopTick();
      return;
    }
    lastAck = Date.now();
    document.body.classList.remove('pending');
  }
  if (data.dragSeq !== undefined) {
    if (data.dragSeq < dragSeq) return;
    if (data.dragSeq !== dragSeq) cancelInput();
    dragSeq = data.dragSeq;
  }
  const resized = data.box && data.box.width !== box.width;
  if (data.box) box = data.box;
  if (typeof data.menuOpen==='boolean') showMenu(data.menuOpen);
  if (typeof data.edge==='string' && (data.rotation || 0) === rotation) dockAt(data.edge);
  if (data.mood) applyMood(data);
  if (typeof data.inBackground==='boolean') visibility(data.inBackground);
  if (data.hud) { hud = data.hud; applyHud(); }
  if (resized) requestAnimationFrame(report);
}
dockAt('');
applyMood({mood:'idle'});
visibility(false);
window.addEventListener('pagehide', () => {
  detached = true;
  cancelInput();
  clearTimeout(menuTimer);
  clearTimeout(retry);
  document.body.classList.add('pending');
  stopTick();
  if (connected) window.Aimini.action('release', {view});
});
window.addEventListener('pageshow', () => {
  if (!detached) return;
  detached = false;
  report();
});
setInterval(() => {
  if (!connected || paused || detached) return;
  if (Date.now() - lastAck >= 8000) {
    document.body.classList.add('pending');
    report();
  } else if (screenChanged()) report();
  else window.Aimini.action('checkView', {view});
}, 4000);
window.addEventListener('aimini:visibility', e => {
  paused = e.detail.visible === false;
  cat.classList.toggle('paused', paused);
  if (paused) {cancelInput();stopIdle();stopTick();if (menuOpen) requestMenu(false);return}
  if (action !== 'nap') idle();
  applyHud();
  requestAnimationFrame(report);
});
function rotate() {
  if (detached) return;
  cancelInput();
  if (menuOpen) requestMenu(false);
  const current = ++rotation;
  dockAt('');
  report();
  for (const delay of [350, 850]) setTimeout(() => {
    if (current === rotation && screenChanged()) report();
  }, delay);
}
if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', rotate);
else window.addEventListener('orientationchange', rotate);
requestAnimationFrame(() => requestAnimationFrame(report));
function gesture(kind) {
  if (kind === 'settings') window.Aimini.action('settings', {});
  else if (kind === 'app') window.Aimini.action('app', {});
  else if (kind === 'fresh') window.Aimini.action('fresh', {});
  else if (kind === 'nap') { if (!dock) animate('nap'); }
  else if (!dock && kind !== 'none') animate(kind);
}
cat.onclick = e => { if (e.detail === 0 && !menuOpen) tap(); };
function tap(second) {
  if (action === 'nap') {action='';draw()}
  idle();
  if (prefs.doubleTap === 'none') return gesture(prefs.tap);
  if (second || tapTimer) {
    clearTimeout(tapTimer);
    tapTimer = null;
    gesture(prefs.doubleTap);
  } else tapTimer = setTimeout(() => {tapTimer=null;gesture(prefs.tap)}, 300);
}
</script></body></html>`;
  }
}