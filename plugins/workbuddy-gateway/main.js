'use strict';

const sites = {
  cn: { url: 'https://copilot.tencent.com', name: 'WorkBuddy', platform: 'workbuddy', version: '5.5.4' },
  intl: { url: 'https://www.workbuddy.ai', name: 'WorkBuddy AI', platform: 'workbuddy-ai', version: '5.5.2' }
};
const validPort = p => Number.isInteger(p) && p >= 1024 && p <= 65535;
const millis = x => Number(x) > 0 ? Number(x) * (Number(x) < 1e11 ? 1000 : 1) : 0;
class GatewayError extends Error {
  constructor(status, message, code = 'upstream_error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function failure(e) {
  if (e instanceof GatewayError) return e;
  if (e?.name === 'TimeoutError') return new GatewayError(504, 'WorkBuddy 响应超时');
  return new GatewayError(502, '请求失败，请检查网络与上游响应');
}
function invalid(message) { throw new GatewayError(400, message, 'invalid_request_error'); }
function relogin() { throw new GatewayError(401, '请在 /wb 中登录 WorkBuddy', 'token_rejected'); }
function headersFor(a) {
  const h = { 'X-Domain': a.domain };
  if (a.enterprise) h['X-Enterprise-Id'] = h['X-Tenant-Id'] = a.enterprise;
  if (a.access) h.Authorization = 'Bearer ' + a.access;
  if (a.uid) h['X-User-Id'] = a.uid;
  return h;
}
function tokens(site, data, prev = {}) {
  if (!data?.accessToken) relogin();
  return { ...prev, site, access: data.accessToken, refresh: data.refreshToken || prev.refresh,
    expires: millis(data.expiresAt) || Date.now() + (Number(data.expiresIn) || 3600) * 1000,
    refreshEnd: millis(data.refreshExpiresAt) || prev.refreshEnd,
    domain: data.domain || prev.domain || sites[site].url.slice(8) };
}
function models(items = []) {
  const list = new Map([['auto', 'Auto'], ['default', 'Default']]);
  for (const m of items) {
    if (!m || m.supportsExtra) continue;
    const id = typeof m === 'string' ? m : m.id || m.model || m.modelId || m.model_id;
    if (typeof id === 'string' && id.trim()) list.set(id.trim(), m.name || m.displayName || m.label || m.title || id);
  }
  return [...list].map(([id, display_name]) => ({ id, display_name, object: 'model', created: 0, owned_by: 'workbuddy' }));
}
async function balance(send, enterprise) {
  const root = '/v2/billing/meter/';
  const result = { object: 'me', kind: enterprise ? 'enterprise' : 'personal', unlimited: false, resources: [] };
  if (enterprise) {
    const raw = await send(root + 'get-enterprise-user-usage', {});
    const d = raw.Data || raw.result?.data || raw;
    const max = Number(d.limitNum), used = Number(d.credit || 0);
    if (!Number.isFinite(max) || !Number.isFinite(used)) throw new GatewayError(502, '企业额度响应异常');
    result.unlimited = max === -1;
    result.balance = result.unlimited ? null : max - used;
    result.detail = '已用 ' + used + (result.unlimited ? '' : ' / ' + max);
  } else {
    const raw = await send(root + 'get-user-resource', { PageNumber: 1, PageSize: 100,
      ProductCode: 'p_tcaca', Status: [0, 3], OnlyValidPeriod: true });
    const items = (raw.Response || raw).Data?.Accounts;
    if (!Array.isArray(items)) throw new GatewayError(502, '个人额度响应异常');
    result.resources = items.map(x => ({ name: x.PackageName || x.PackageCode,
      total: Number(x.CycleCapacitySizePrecise || 0), left: Number(x.CycleCapacityRemainPrecise || 0),
      expires_at: x.DeductionEndTime || x.CycleEndTime || null }));
    result.balance = Number(result.resources.reduce((sum, x) => sum + x.left, 0).toFixed(6));
    result.detail = result.resources.length + ' 个资源包';
  }
  result.display = result.unlimited ? '不限量' : '剩余 ' + result.balance + ' 积分';
  return result;
}
function chatBody(input, model) {
  if (!Array.isArray(input?.messages) || !input.messages.length) invalid('messages 不能为空');
  const body = { ...input, stream: true, model: input.model || model,
    stream_options: { include_usage: true, ...input.stream_options } };
  if (typeof body.model !== 'string') invalid('model 应为字符串');
  for (const msg of body.messages) {
    if (typeof msg?.role !== 'string') invalid('缺少消息角色');
    if (msg.role === 'developer') msg.role = 'system';
    if (Array.isArray(msg.content)) for (const part of msg.content) {
      if (part?.type === 'image_url' && typeof part.image_url === 'string') part.image_url = { url: part.image_url };
    }
  }
  if (body.messages[0].role !== 'system') body.messages.unshift({ role: 'system', content: '你是一个得力助手' });
  if (body.tool_choice?.function?.name) body.tool_choice = body.tool_choice.function.name;
  if (body.max_completion_tokens != null) {
    if (body.max_tokens == null) body.max_tokens = body.max_completion_tokens;
    delete body.max_completion_tokens;
  }
  return body;
}
function append(choices, c) {
  const index = c.index ?? 0;
  if (!choices.has(index)) choices.set(index, { index, message: { role: 'assistant', content: '' }, finish_reason: null });
  const choice = choices.get(index), msg = choice.message, d = c.delta || c.message || {};
  if (c.finish_reason) choice.finish_reason = c.finish_reason;
  for (const k of ['content', 'reasoning_content', 'refusal']) if (typeof d[k] === 'string') msg[k] = (msg[k] || '') + d[k];
  for (const call of d.tool_calls || []) {
    const i = call.index ?? 0;
    if (!Number.isInteger(i) || i < 0 || i > 1024) throw new GatewayError(502, '工具调用序号异常');
    if (!msg.tool_calls) msg.tool_calls = [];
    if (!msg.tool_calls[i]) msg.tool_calls[i] = { type: 'function', function: { name: '', arguments: '' } };
    const t = msg.tool_calls[i];
    if (call.id) t.id = call.id;
    if (call.function?.name) t.function.name += call.function.name;
    if (call.function?.arguments) t.function.arguments += call.function.arguments;
  }
}

function page(view) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const { state, online, status, link, busy, rows, catalog, visibleKey } = view;
  const base = `http://127.0.0.1:${state.port}/v1`;
  const btn = (id, label, style = '', account = '') => `<button data-id="${id}" data-account="${account}" class="${style}">${label}</button>`;
  const cards = rows.map(a => `<article>
    <header><strong>${esc(a.nickname)}${a.primary ? ' · 主账号' : ''}</strong><b>${esc(a.label)}</b></header>
    <p>${a.site} · ${esc(a.group)} · 尾号 ${esc(a.uid)} · 本次已分配 ${a.calls} 次</p>
    ${a.credits ? `<p class="note">${esc(a.credits)}</p>` : ''}
    <div class="row wrap">${!a.primary && a.enabled ? btn('primary','设为主账号','main',a.id) : ''}${btn('toggle',a.enabled ? '停用' : '启用','',a.id)}${a.enabled ? btn('usage','查积分','',a.id) : ''}${btn('relogin','重新登录','',a.id)}${btn('remove','移除','warn',a.id)}</div>
  </article>`).join('');
  const field = (id, value, name) => `<div class="row"><input id="${id}" readonly value="${esc(value)}"><button data-copy="${id}">${name}</button></div>`;
  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  :root{color-scheme:light;--bg:#f3f6f8;--card:#fff;--fg:#182733;--muted:#56697a;--line:#d9e2e8;--accent:#006f66;--soft:#e2f4ef}
  :root[data-theme=dark]{color-scheme:dark;--bg:#10171d;--card:#192329;--fg:#eef5f7;--muted:#acc0c9;--line:#34454e;--accent:#70dec7;--soft:#183e39}
  *{box-sizing:border-box}body{background:var(--bg);color:var(--fg);font:15px/1.55 system-ui;margin:0 auto;max-width:620px;padding:18px 14px 44px}section{padding:17px;background:var(--card);border-radius:18px;margin:12px 0}h2,h3,p{margin:0 0 9px}h3{font-size:16px}small,p{color:var(--muted);font-size:13px;overflow-wrap:anywhere}.row,header{display:flex;align-items:center;gap:8px;margin:9px 0}header{justify-content:space-between}header h2{margin:0}button,input,select{font:inherit;border-radius:11px;padding:10px;border:1px solid var(--line);color:inherit;background:var(--card);min-height:44px}button{font-weight:550;white-space:nowrap;cursor:pointer;font-size:14px}button:active{opacity:.65}button.main,b{background:var(--soft);color:var(--accent);border-color:transparent}b{font-size:13px;padding:5px 11px;border-radius:20px}input,select{flex:1;width:0;min-width:0;font-size:13px}input{font-family:monospace}label{font-size:13px;color:var(--muted)}.wrap{flex-wrap:wrap}.warn{color:#bd5146}.note{padding:0 3px;color:var(--accent)}
  article{border-top:1px solid var(--line);padding:6px 0}article button{padding:8px;font-size:13px}strong{overflow-wrap:anywhere}b{flex-shrink:0}.mode>button{flex:1}.mode .main{border:1px solid var(--accent)}
  </style></head><body>
  <header><h2>WorkBuddy</h2><b>${online ? '运行中' : '已停止'}</b></header>
  <p class="note">${esc(status)}</p>
  ${!rows.length ? '<p>首次使用请在下方登录 WorkBuddy。登录成功后即可调用网关。</p>' : ''}
  <section><h3>本机网关</h3><div class="row"><label for="port">端口</label><input type="number" inputmode="numeric" id="port" value="${state.port}">${btn('port','应用')}${btn(online ? 'stop' : 'start', online ? '停止' : '启动','main')}</div>
  <label>OpenAI 兼容地址</label>${field('base',base,'复制')}
  <div class="row"><label>访问密钥</label>${visibleKey ? btn('hide','隐藏') : btn('reveal','显示密钥')}${btn('reset','更换密钥')}</div>
  ${visibleKey ? field('key',state.key,'复制') : ''}<small>仅监听本机。客户端请选择 OpenAI 兼容接口，长回复请开启流式输出。</small></section>
  <section><h3>账号与调度 · ${rows.length}</h3>
  <div class="row mode">${btn('auto','自动轮询',state.mode === 'auto' ? 'main' : '')}${btn('fixed','固定主账号',state.mode === 'fixed' ? 'main' : '')}</div>
  <p>${rows.length && !state.primary ? '请先设置主账号。' : state.mode === 'auto' ? '按请求轮询主账号同站点、同企业的可用账号。个人账号只和个人账号轮询。' : '只使用主账号，不自动换号。'} 积分接口显示主账号的余额。</p>
  ${busy ? (link ? '<p>复制链接到系统浏览器，在 5 分钟内完成授权。授权后返回这里，页面会自动更新。</p>' + field('link',link,'复制登录链接') : '<p>正在获取登录链接…</p>') + btn('cancel','取消登录') : `<div class="row wrap">${btn('cn','添加国内账号','main')}${btn('intl','添加国际账号')}</div>`}
  ${cards}</section>
  <section><h3>默认模型</h3><p>客户端没有指定模型时使用。</p><div class="row"><select id="model">${catalog.map(m => `<option value="${esc(m.id)}" ${m.id === state.model ? 'selected' : ''}>${esc(m.display_name)} · ${esc(m.id)}</option>`).join('')}</select>${btn('model','保存')}</div>${rows.length ? btn('models','刷新模型列表') : ''}</section>
  <p>分享插件请使用安装包。直接导出已安装的插件会包含本机密钥和登录信息。</p>
  <script>
  const el = id => document.getElementById(id);
  function randomHex(n) {
    const bytes = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
  }
  ${!state.key ? "Aimini.action('initialize',{key:randomHex(24)});" : ''}
  document.addEventListener('click', e => {
    const b = e.target, id = b.dataset.id;
    if (b.dataset.copy) {
      const field = el(b.dataset.copy); field.focus(); field.select(); field.setSelectionRange(0,field.value.length);
      let ok = false; try { ok = document.execCommand('copy'); } catch {}
      Aimini.toast(ok ? '已复制' : '请长按选中内容复制'); return;
    }
    if (!id) return;
    if ((id === 'remove' || id === 'reset') && !b.dataset.ready) {
      const old = b.textContent; b.dataset.ready = '1'; b.textContent = '再次点击确认';
      setTimeout(() => { delete b.dataset.ready; b.textContent = old; },3500); return;
    }
    const data = {port: el('port').value, model: el('model').value, account: b.dataset.account};
    if (id === 'reset') data.key = randomHex(24);
    if (id === 'cn' || id === 'intl' || id === 'relogin') data.session = randomHex(16);
    Aimini.action(id, data);
  });
  ${busy && link ? "setInterval(() => Aimini.action('poll',{}), 2200);" : ''}
  ${visibleKey ? "setTimeout(() => { el('key').value = ''; Aimini.action('hide',{}); }, " + view.hideAfter + ");" : ''}
  </script></body></html>`;
  return { type: 'WebView', html, heightDp: 760 };
}

function response(status, body) {
  return { status, headers: { 'Cache-Control': 'no-store' }, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) };
}
function unpack(res, pending) {
  let env;
  try { env = JSON.parse(res.body); } catch {}
  const code = Number(env?.code || 0);
  if (pending && (code === pending || res.status === 408 || res.status === 429)) return null;
  if (res.status === 401 || res.status === 403) relogin();
  if (!res.status) throw new GatewayError(502, '无法连接 WorkBuddy，请检查网络');
  if (!res.ok || !env || code || env.error) {
    throw new GatewayError(res.status === 429 ? 429 : 502,
      `WorkBuddy HTTP ${res.status}` + (code ? ' · 业务码 ' + code : ' · 响应异常'));
  }
  return Object.prototype.hasOwnProperty.call(env, 'data') ? env.data : env;
}
function requestHeaders(site, headers) {
  const s = sites[site];
  return { 'User-Agent': `WorkBuddy/${s.version} ${s.name}/${s.version} CLI/2.137.1`,
    Accept: 'application/json', 'Content-Type': 'application/json', ...headers };
}
function signInUrl(url, session) {
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i.test(url) || /[\s\\]/.test(url)) {
    throw new GatewayError(502, '登录链接格式错误');
  }
  const hash = url.indexOf('#');
  const path = hash < 0 ? url : url.slice(0, hash);
  const q = path.indexOf('?');
  const params = q < 0 ? [] : path.slice(q + 1).split('&').filter(x => x && !/^(version|loginSessionId)=/.test(x));
  params.push('version=2.0.0', 'loginSessionId=' + session);
  return (q < 0 ? path : path.slice(0, q)) + '?' + params.join('&') + (hash < 0 ? '' : url.slice(hash));
}
function combine(res, model, id) {
  if (!res.ok) unpack(res);
  const text = String(res.body || '');
  if (text.trim().startsWith('{')) {
    const data = unpack(res);
    if (data?.choices?.[0]?.message) return data;
    throw new GatewayError(502, '上游未返回对话内容');
  }
  const out = { id: 'chatcmpl-' + id, object: 'chat.completion', model, created: Math.floor(Date.now() / 1000) };
  const choices = new Map();
  let finished = false;
  for (const line of text.split('\n')) {
    if (!line.startsWith('data:')) continue;
    const value = line.slice(5).trim();
    if (!value) continue;
    if (value === '[DONE]') { finished = true; break; }
    const chunk = JSON.parse(value);
    if (chunk.error || Number(chunk.code || 0)) throw new GatewayError(502, 'WorkBuddy 返回错误分片');
    for (const k of ['id', 'created', 'model', 'usage', 'system_fingerprint']) if (chunk[k] != null) out[k] = chunk[k];
    for (const c of chunk.choices || []) append(choices, c);
  }
  out.choices = [...choices.values()].sort((a,b) => a.index - b.index);
  if (!out.choices.length || (!finished && out.choices.some(c => !c.finish_reason))) throw new GatewayError(502, '上游数据流提前结束');
  for (const c of out.choices) {
    if (c.message.tool_calls && !c.message.content) c.message.content = null;
    if (!c.finish_reason) c.finish_reason = c.message.tool_calls ? 'tool_calls' : 'stop';
  }
  return out;
}
function apply(ctx) {
  if (!ctx.server?.start) {
    ctx.registerCommand({ name: 'wb', description: 'WorkBuddy 网关', run: () => '请将 AiMini 更新至支持 net.server 的版本。' });
    return;
  }
  const saved = ctx.storage.get('gateway', null);
  const state = saved || { enabled: true, port: 7777, model: 'auto', key: '' };
  const validKey = key => typeof key === 'string' && /^[a-f0-9]{48}$/.test(key);
  const migrate = state.accounts === undefined;
  if (migrate) {
    state.accounts = state.account ? [{ ...state.account, id: 1, enabled: true }] : [];
    state.primary = state.accounts.length ? 1 : null;
    state.nextId = state.accounts.length + 1;
    state.mode = 'auto';
    delete state.account;
  }
  if (!validPort(state.port) || (state.key && !validKey(state.key)) || !Array.isArray(state.accounts) ||
      !['auto', 'fixed'].includes(state.mode) || !Number.isSafeInteger(state.nextId) || state.nextId < 1 ||
      state.accounts.some(a => !a?.uid || !a.access || !['cn','intl'].includes(a.site) ||
        !Number.isSafeInteger(a.id) || a.id < 1 || a.id >= state.nextId) ||
      new Set(state.accounts.map(a => a.id)).size !== state.accounts.length) {
    throw Error('网关配置异常，未覆盖原配置');
  }
  if (saved && migrate) ctx.storage.set('gateway', state);
  const view = { state, status: '', online: false, link: '', busy: false, catalog: models([state.model]), visibleKey: false };
  let activeId = 'wb', login = null, visibleUntil = 0, serial = 0, lastId = null;
  const cache = new WeakMap();
  const lookup = id => state.accounts.find(a => a.id === id);
  const present = a => a && lookup(a.id) === a;
  const sameGroup = (a, b) => !!b && a.site === b.site && (a.enterprise || '') === (b.enterprise || '');
  const primary = () => lookup(state.primary);
  function meta(a) {
    if (!cache.has(a)) cache.set(a, { credits: '', calls: 0, quotaUntil: 0 });
    return cache.get(a);
  }
  function save(changes = {}) {
    ctx.storage.set('gateway', { ...state, ...changes });
    Object.assign(state, changes);
  }
  function refreshView(status) {
    if (status !== undefined) view.status = status;
    ctx.page.invalidate('gateway');
  }
  function cooldown(a, seconds) {
    if (!present(a)) return;
    a.until = Date.now() + seconds * 1000;
    save();
  }
  function unavailable(a) {
    if (!a.enabled) return '已停用';
    if (a.expired) return '需重新登录';
    const now = Date.now();
    if (a.until > now) return '冷却 ' + Math.ceil((a.until - now) / 1000) + ' 秒';
    if (meta(a).quotaUntil > now) return '积分不足';
    return '';
  }
  function inScope(a) {
    return sameGroup(a, primary()) && (state.mode === 'auto' || a.id === state.primary);
  }
  function eligible(a, model) {
    if (!present(a) || !inScope(a) || unavailable(a)) return false;
    const info = meta(a);
    return !model || !(info.modelsUntil > Date.now()) || info.models.some(m => m.id === model);
  }
  function candidates(model) {
    if (!state.accounts.length) relogin();
    if (!primary()) throw new GatewayError(503, '请先在 /wb 设置主账号', 'no_primary');
    const pool = state.accounts.filter(a => eligible(a, model));
    if (!pool.length) {
      if (state.accounts.some(a => eligible(a))) invalid('可用账号不支持此模型，请刷新模型列表');
      if (state.accounts.filter(inScope).every(a => a.expired)) relogin();
      throw new GatewayError(503, '当前调度范围没有可用账号，请在 /wb 检查账号状态', 'no_available_account');
    }
    // 在首次 await 之前分配轮次，避免并发请求同时选中同一个账号。
    const index = pool.findIndex(a => a.id > lastId);
    const order = index > 0 ? pool.slice(index).concat(pool.slice(0, index)) : pool;
    lastId = order[0].id;
    return order;
  }
  function request(site, route, headers, body) {
    return ctx.http.fetch(sites[site].url + route, {
      method: body === undefined ? 'GET' : 'POST', headers: requestHeaders(site, headers), body: JSON.stringify(body), maxBytes: 0
    });
  }
  function checkAccount(a) {
    if (!present(a) || a.expired) relogin();
    if (!a.enabled) throw new GatewayError(503, '账号已停用', 'disabled');
    if (a.until > Date.now()) throw new GatewayError(429, '账号冷却中，请稍后重试', 'rate_limit');
  }
  function rateLimit(a, res) {
    const value = res.headers?.['retry-after'];
    const wait = Number(value) || (Date.parse(value || '') - Date.now()) / 1000;
    cooldown(a, Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : 60);
    throw new GatewayError(429, '账号请求频率受限，请稍后重试', 'rate_limit');
  }
  async function renew(a) {
    try {
      if (!a.refresh || (a.refreshEnd && Date.now() >= a.refreshEnd)) relogin();
      const res = await request(a.site, '/v2/plugin/auth/token/refresh', {
        ...headersFor({ domain: a.domain, enterprise: a.enterprise }),
        'X-Refresh-Token': a.refresh, 'X-Auth-Refresh-Source': 'plugin'
      }, {});
      if (!present(a)) relogin();
      if (res.status === 429) rateLimit(a, res);
      Object.assign(a, tokens(a.site, unpack(res), a));
      save();
    } catch (err) {
      if (present(a)) {
        if (err?.status === 401) { a.expired = true; save(); }
        else if (err?.status !== 429) cooldown(a, 30);
      }
      throw err;
    }
  }
  function refresh(a) {
    const info = meta(a);
    if (!info.renewing) info.renewing = renew(a).finally(() => { info.renewing = null; });
    return info.renewing;
  }
  async function authorized(a, fn) {
    checkAccount(a);
    const stale = Date.now() >= a.expires - 60000;
    if (stale || meta(a).renewing) await refresh(a);
    checkAccount(a);
    const access = a.access;
    let res = await fn(a);
    if (res.status === 401 && !stale && a.refresh) {
      checkAccount(a);
      if (a.access === access) await refresh(a);
      checkAccount(a);
      res = await fn(a);
    }
    if (res.status === 401) {
      if (present(a)) { a.expired = true; save(); }
      relogin();
    }
    if (res.status === 429) rateLimit(a, res);
    return res;
  }
  function sendFor(a) {
    return async (route, body) => unpack(await authorized(a, item => request(item.site, route, headersFor(item), body)));
  }
  async function getBalance(a) {
    if (!a) relogin();
    const info = await balance(sendFor(a), a.enterprise);
    if (!present(a)) relogin();
    const item = meta(a);
    item.credits = info.display + ' · ' + info.detail;
    item.quotaUntil = !info.unlimited && info.balance <= 0 ? Date.now() + 300000 : 0;
    return info;
  }
  async function fetchModels(a) {
    const data = await sendFor(a)(a.enterprise ? '/console/enterprises/' + encodeURIComponent(a.enterprise) + '/config/models' : '/v3/config');
    if (!present(a)) relogin();
    const list = a.enterprise ? data : data?.models;
    if (!Array.isArray(list)) throw new GatewayError(502, '模型列表响应异常');
    Object.assign(meta(a), { models: models(list), modelsUntil: Date.now() + 300000 });
  }
  function catalog() {
    const merged = new Map(models().map(m => [m.id, m]));
    for (const a of state.accounts.filter(a => inScope(a) && !unavailable(a))) {
      for (const m of meta(a).models || []) merged.set(m.id, m);
    }
    return [...merged.values()];
  }
  async function getModels() {
    if (!state.accounts.length) return models();
    const pool = state.accounts.filter(a => eligible(a));
    if (!pool.length) throw new GatewayError(503, '当前调度范围没有可用账号', 'no_available_account');
    const results = await Promise.all(pool.map(a => fetchModels(a).then(() => null, failure)));
    if (results.every(Boolean)) throw results[0];
    return catalog();
  }
  function selectAccount(a) {
    if (a && !a.enabled) invalid('请先启用账号');
    const changed = !a || !sameGroup(a, primary());
    save({ primary: a?.id || null, model: changed ? 'auto' : state.model });
    lastId = null;
  }
  function accountAction(id, key) {
    const a = lookup(Number(key));
    if (!a) invalid('账号已移除，请重新打开面板');
    if (id === 'usage') return getBalance(a).then(() => refreshView('积分已更新'));
    if (id === 'primary') {
      selectAccount(a); view.status = '已设置主账号';
    } else if (id === 'remove') {
      if (login?.target === a) endLogin();
      const accounts = state.accounts.filter(x => x !== a);
      const next = a === primary() ? accounts.find(x => sameGroup(x, a) && x.enabled) : primary();
      save({ accounts, primary: next?.id || null, model: next ? state.model : 'auto' });
      view.status = !next && accounts.length ? '已移除，请选择新的主账号' : '已移除账号';
    } else {
      a.enabled = !a.enabled;
      save(); view.status = a.enabled ? '已启用账号' : '已停用账号';
    }
  }
  function endLogin() {
    login = null; view.busy = false; view.link = '';
  }
  const noUser = { 'X-No-User-Id': 'true', 'X-No-Enterprise-Id': 'true' };
  async function startLogin(site, session, target) {
    if (!/^[a-f0-9]{32}$/.test(session)) invalid('请重新打开登录页面');
    const job = login = { site, target, until: Date.now() + 300000, polling: false, errors: 0 };
    view.busy = true; view.link = ''; visibleUntil = 0;
    refreshView('正在连接 ' + sites[site].name);
    try {
      const start = unpack(await request(site, '/v2/plugin/auth/state?platform=' + sites[site].platform,
        { ...noUser, 'X-No-Authorization': 'true', 'X-No-Department-Info': 'true' }, {}));
      if (login !== job) return;
      if (!start?.state || !start.authUrl) throw new GatewayError(502, '登录链接不可用');
      view.link = signInUrl(start.authUrl, session);
      job.query = '?state=' + encodeURIComponent(start.state);
      refreshView('等待浏览器授权');
    } catch (e) {
      if (login === job) { endLogin(); refreshView(failure(e).message); }
    }
  }
  async function pollLogin() {
    const job = login;
    if (!job || job.polling || !job.query) return;
    if (Date.now() >= job.until) { endLogin(); refreshView('登录已超时，请重新登录'); return; }
    job.polling = true;
    try {
      const a = job.tokens;
      const route = a ? 'login/account' : 'auth/token';
      const res = await request(job.site, '/v2/plugin/' + route + job.query, a ? { ...noUser, ...headersFor(a) } : {});
      if (login !== job) return;
      if (!res.status && ++job.errors < 3) return;
      const data = unpack(res, a ? 12151 : 11217);
      job.errors = 0;
      if (!data || !Object.keys(data).length) return;
      if (!a) { job.tokens = tokens(job.site, data); return; }
      if (!data.uid) throw new GatewayError(502, '未取得账号信息');
      const account = { ...a, uid: String(data.uid), nickname: data.nickname || sites[job.site].name, enterprise: String(data.enterpriseId || '') };
      const previous = state.accounts.find(x => sameGroup(x, account) && x.uid === account.uid);
      if (job.target && job.target !== previous) invalid('登录的身份与目标账号不同，原登录未变更');
      account.id = previous?.id || state.nextId;
      account.enabled = previous ? previous.enabled : true;
      const accounts = previous ? state.accounts.map(x => x === previous ? account : x) : [...state.accounts, account];
      save({ accounts, nextId: state.nextId + (previous ? 0 : 1), primary: state.accounts.length ? state.primary : account.id });
      endLogin();
      const message = previous ? '已更新登录' : '已添加账号';
      refreshView(message);
      if (account.enabled) {
        try { await fetchModels(account); if (present(account)) refreshView(message + '，已同步模型'); }
        catch { if (present(account)) refreshView(message + '，模型需手动刷新'); }
      }
    } catch (e) {
      if (login === job) { endLogin(); refreshView(failure(e).message); }
    } finally { job.polling = false; }
  }
  async function chat(req) {
    if (req.query) invalid('请将对话参数放在 JSON 请求体中');
    let input;
    try { input = JSON.parse(req.body); } catch { invalid('请求体不是有效 JSON'); }
    const body = chatBody(input, state.model);
    const order = candidates(body.model);
    const id = (Date.now().toString(16) + (++serial).toString(16).padStart(8, '0') + Math.random().toString(16).slice(2)).padEnd(32, '0').slice(0, 32);
    const route = '/v2/chat/completions';
    let lastError, attempts = 0;
    for (const account of order) {
      if (!eligible(account, body.model)) continue;
      let sent = false;
      try {
        const result = await authorized(account, a => {
          if (!eligible(a, body.model)) throw new GatewayError(503, '账号调度范围已变化');
          const s = sites[a.site];
          const headers = { ...headersFor(a), Accept: 'text/event-stream', 'X-IDE-Type': 'WorkBuddy',
            'X-IDE-Name': s.name, 'X-IDE-Version': s.version, 'X-Product': s.name, 'X-Agent-Intent': 'craft',
            'X-Request-ID': id, 'X-Conversation-Request-ID': id, 'X-Conversation-ID': id, 'X-Session-ID': id };
          if (!sent) { attempts++; meta(a).calls++; sent = true; }
          if (input.stream === true) {
            return { proxyTo: s.url, rewritePath: route, setHeaders: requestHeaders(a.site, headers),
              removeHeaders: Object.keys(req.headers || {}), overrideBody: JSON.stringify(body), timeoutMs: 0 };
          }
          return request(a.site, route, headers, body);
        });
        if (input.stream === true) return result;
        return response(200, combine(result, body.model, id));
      } catch (err) {
        lastError = failure(err);
        // 只在未发出对话或收到明确拒绝时换号。断流和超时可能已经产生用量。
        if (sent && (attempts >= 2 || !['token_rejected','rate_limit'].includes(lastError.code))) throw lastError;
      }
    }
    throw lastError || new GatewayError(503, '没有可用账号，请检查调度设置', 'no_available_account');
  }
  async function handle(req) {
    try {
      const path = req.path.replace(/\/$/, '') || '/';
      if (req.method === 'GET') {
        if (['/', '/health', '/v1'].includes(path)) return response(200, { status: 'ok', service: 'workbuddy2api' });
        if (path === '/v1/models') return response(200, { object: 'list', data: await getModels() });
        if (path === '/v1/me') return response(200, await getBalance(primary()));
      }
      if (req.method === 'POST' && path === '/v1/chat/completions') return await chat(req);
      throw new GatewayError(404, '接口不存在', 'not_found');
    } catch (err) {
      const e = failure(err);
      return response(e.status, { error: { type: e.code, code: e.code, message: e.message } });
    }
  }
  function status() { return ctx.server.status(activeId); }
  function bind(id, port, key) {
    const spec = { id, host: '127.0.0.1', port, foreground: true, cors: false, maxRequestBodyBytes: 0, handlerTimeoutMs: 0 };
    // 首次打开面板前仅返回固定提示，绝不把未鉴权的请求交给上游。
    if (!key) return ctx.server.start({ ...spec, routes: [{ prefix: '/', mode: 'static', status: 503,
      contentType: 'application/json', body: JSON.stringify({error:'Open /wb to initialize'}) }] });
    return ctx.server.start({ ...spec, authToken: key, routes: [{ prefix: '/', onRequest: handle }] });
  }
  function start(port, key = state.key, automatic = false) {
    if (!validPort(port)) invalid('端口应在 1024–65535 之间');
    const current = status();
    if (current && current.port === port && state.key === key) return;
    const changePort = current && current.port !== port;
    const id = changePort ? (activeId === 'wb' ? 'wb2' : 'wb') : activeId;
    let result = bind(id, port, key);
    if (!result.ok && automatic) result = bind(id, 0, key);
    if (!result.ok) {
      if (current && !changePort) bind(activeId, state.port, state.key);
      throw new GatewayError(409, '监听失败，请检查端口 ' + port + ' 是否被占用');
    }
    if (changePort) ctx.server.stop(activeId);
    activeId = id;
    if (!state.enabled || state.port !== result.port || state.key !== key) {
      save({ enabled: true, port: result.port, key });
    }
    view.status = !key ? '打开面板后自动初始化密钥' : (port !== result.port ? '原端口被占用，已改用 ' : '已监听 ') + '127.0.0.1:' + result.port;
  }
  function action(id, args = {}) {
    switch (id) {
      case 'initialize': case 'reset':
        if (id === 'initialize' && state.key) break;
        if (!validKey(args.key)) invalid('自动生成密钥失败，请重新打开面板');
        if (status()) start(state.port, args.key);
        else save({ key: args.key });
        visibleUntil = 0;
        view.status = id === 'initialize' ? '本机密钥已就绪，请登录 WorkBuddy' : '已更换，请更新客户端密钥';
        break;
      case 'start': start(state.port); break;
      case 'stop': ctx.server.stop(activeId); save({ enabled: false }); view.status = '网关已停止'; break;
      case 'port': start(Number(args.port)); break;
      case 'cn': case 'intl': return startLogin(id, args.session);
      case 'cancel': endLogin(); view.status = '已取消登录'; break;
      case 'poll': return pollLogin();
      case 'relogin': {
        const a = lookup(Number(args.account));
        if (!a) invalid('账号不存在');
        return startLogin(a.site, args.session, a);
      }
      case 'auto': case 'fixed':
        save({ mode: id }); lastId = null;
        view.status = id === 'auto' ? '已开启自动轮询' : '已固定使用主账号'; break;
      case 'primary': case 'toggle': case 'usage': case 'remove': return accountAction(id, args.account);
      case 'models': return getModels().then(list => refreshView('已同步 ' + list.length + ' 个模型'));
      case 'model':
        if (!view.catalog.some(m => m.id === args.model)) invalid('请选择列表中的模型');
        save({ model: args.model }); view.status = '默认模型已保存'; break;
      case 'reveal': visibleUntil = Date.now() + 30000; break;
      case 'hide': visibleUntil = 0; break;
    }
  }
  ctx.page.register({ id: 'gateway', title: 'WorkBuddy 网关', icon: 'globe',
    render: () => {
      view.online = !!status();
      view.catalog = catalog();
      if (!view.catalog.some(m => m.id === state.model)) view.catalog.push({ id: state.model, display_name: '已保存' });
      view.rows = state.accounts.map(a => ({ id: a.id, nickname: a.nickname || sites[a.site].name,
        site: a.site === 'cn' ? '国内站' : '国际站', group: a.enterprise ? '企业 · ' + a.enterprise.slice(-4) : '个人',
        uid: String(a.uid).slice(-4), enabled: a.enabled, primary: a === primary(), calls: meta(a).calls,
        label: unavailable(a) || (inScope(a) ? '可用' : '不参与调度'), credits: meta(a).credits }));
      view.hideAfter = visibleUntil - Date.now();
      view.visibleKey = view.hideAfter > 0;
      if (state.enabled && !view.online) view.status = '监听已停止，请点击启动';
      return page(view);
    },
    onAction: async (id, args) => {
      try { await action(id, args); } catch (e) { refreshView(failure(e).message); }
    }
  });
  ctx.registerCommand({ name: 'wb', description: 'WorkBuddy 本机网关面板和运行状态', acceptsArgs: true,
    run: args => {
      const text = (args || '').trim();
      if (!text) { ctx.app.openPage('gateway'); return '已打开 WorkBuddy 网关'; }
      if (text === 'help') return '输入 /wb 添加账号、选择调度模式并复制接口地址和密钥。重启后恢复上次启停状态。\n/wb status · /wb start · /wb stop · /wb port 端口';
      const match = /^port\s+(\d{1,5})$/.exec(text);
      try {
        if (match) action('port', { port: match[1] });
        else if (text === 'start' || text === 'stop') action(text);
        else if (text !== 'status') return '/wb · /wb status · /wb start · /wb stop · /wb port 端口';
      } catch (e) { return failure(e).message; }
      ctx.page.invalidate('gateway');
      return [status() ? '运行中' : '已停止', '127.0.0.1:' + state.port, state.accounts.length ? (state.mode === 'auto' ? '自动轮询' : '固定主账号') + ' · 可用 ' + state.accounts.filter(a => eligible(a)).length + '/' + state.accounts.length : '未登录', !state.key ? '输入 /wb 初始化密钥' : ''].filter(Boolean).join(' · ');
    }
  });
  if (state.enabled) {
    try { start(state.port, state.key, true); }
    catch (e) { view.status = failure(e).message; ctx.log.error(view.status); }
  } else view.status = '网关已停止';
  if (!state.key) ctx.ui.toast('WorkBuddy 网关：输入 /wb 登录并获取本机密钥');
}
