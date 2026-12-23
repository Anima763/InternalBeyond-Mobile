/* IB 管家（Cloudflare Worker）
   每 5 分钟醒一次看时间；到了设定的时刻，带上 IB 同步来的资料去叫 TA，由 TA 决定要不要联系你。
   需要：KV 绑定 KV、密钥 BUTLER_TOKEN（至少 16 位，和 IB 里填的一样）、Cron 触发器。
   资料（含 API Key 与聊天片段）用 BUTLER_TOKEN 派生的密钥加密后才写进 KV。 */
const VERSION = 3;
const GRACE_MIN = 30;   // 到点后 30 分钟内都算这一次（含失败重试）
const MAX_TRY = 3;
const LOG_MAX = 40;
const OUT_MAX = 3000;      // 每次叫醒最多输出（含思考）
const BUDGET = 40000;      // 没设置时的每日 token 上限
const CALL_TIMEOUT = 120000;
const enc = new TextEncoder(), dec = new TextDecoder();

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try { return await route(req, env); }
    catch (e) { return json({ error: errText(e) }, 500); }
  },
  async scheduled(ev, env, ctx) { ctx.waitUntil(tick(env, Date.now())); }
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type',
  'Access-Control-Max-Age': '86400'
};
function json(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }); }
function errText(e) { return String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 300); }

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname.replace(/\/+$/, '') || '/';
  if (!env.KV) return json({ error: '管家缺少名为 KV 的存储绑定' }, 500);
  if (String(env.BUTLER_TOKEN || '').length < 16) return json({ error: '管家还没设置 BUTLER_TOKEN，或少于 16 位' }, 500);
  if (p === '/') return json({ ok: true, name: 'ib-butler', version: VERSION });
  if (!await authed(req, env)) return json({ error: '管家密码不对' }, 401);
  const m = req.method + ' ' + p;

  if (m === 'GET /hello') return json({ ok: true, version: VERSION, vapid: (await vapid(env)).pub });
  if (m === 'POST /sync') {
    const b = await req.json(), bad = checkSync(b);
    if (bad) return json({ error: bad }, 400);
    await env.KV.put('snapshot', await seal(env, b.snapshot));
    const old = await env.KV.get('plan', 'json'), plan = { ...b.plan, times: [...new Set(b.plan.times)].sort() };
    if (JSON.stringify(old) !== JSON.stringify(plan)) await env.KV.put('plan', JSON.stringify(plan));
    return json({ ok: true, at: Date.now(), est: estimate(b.snapshot, buildPrompt(b.snapshot, [], 'cron', Date.now())), outMax: OUT_MAX });
  }
  if (m === 'POST /subscribe') {
    const s = await req.json();
    if (!s || !/^https:\/\//.test(s.endpoint || '') || !s.keys || !s.keys.p256dh || !s.keys.auth) return json({ error: '推送订阅不完整' }, 400);
    await env.KV.put('origin', url.origin);
    const subs = (await env.KV.get('subs', 'json') || []).filter(x => x.endpoint !== s.endpoint);
    subs.push({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } });
    await env.KV.put('subs', JSON.stringify(subs.slice(-5)));
    return json({ ok: true });
  }
  if (m === 'POST /test-push') return json(await pushAll(env, { title: 'IB 管家', body: '通知通了。这条是管家发的测试，不是 TA 说的话。', route: '' }));
  if (m === 'POST /wake') return json(await wake(env, 'manual', '手动'));
  if (m === 'GET /inbox') return json({ messages: await inbox(env) });
  if (m === 'POST /ack') {
    const ids = ((await req.json()).ids || []).slice(0, 100);
    for (const id of ids) if (/^[\w-]{1,80}$/.test(id)) await env.KV.delete('msg:' + id);
    return json({ ok: true });
  }
  if (m === 'GET /log') return json({ log: await readLog(env), usage: await usageToday(env, await env.KV.get('plan', 'json')) });
  if (m === 'POST /erase') {   // 停用：删掉全部资料，只留推送用的密钥对
    for (const k of ['plan', 'snapshot', 'subs', 'state', 'log', 'usage', 'origin']) await env.KV.delete(k);
    for (const k of await msgKeys(env)) await env.KV.delete(k);
    return json({ ok: true });
  }
  return json({ error: '没有这个接口' }, 404);
}

function checkSync(b) {
  const p = b && b.plan, s = b && b.snapshot;
  if (!p || !s) return '同步内容不完整';
  if (!Array.isArray(p.times) || p.times.length > 12 || !p.times.every(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return '唤醒时间格式不对';
  try { new Intl.DateTimeFormat('en', { timeZone: p.tz }); } catch (e) { return '时区不对'; }
  if (p.budget !== undefined && !(Number.isInteger(p.budget) && p.budget >= 5000 && p.budget <= 1000000)) return '每日额度要在 5000 到 1000000 之间';
  if (!s.fid || !s.api || !s.api.key || !s.api.model || !/^https:\/\//i.test(s.api.url || '')) return '这位 TA 的 API 配置不完整（地址必须是 https）';
  return '';
}

/* ── 到点判断 ── */
export function dueSlot(plan, state, now) {
  if (!plan || !plan.on) return null;
  const cur = local(plan.tz, now);
  for (const t of plan.times) {
    const [h, m] = t.split(':').map(Number);
    const late = (cur.min - (h * 60 + m) + 1440) % 1440;
    if (late >= GRACE_MIN) continue;
    const at = Math.floor(now / 60000) * 60000 - late * 60000;
    if (at < (plan.since || 0)) continue;             // 刚设好的时间不补叫
    const key = local(plan.tz, at).day + ' ' + t, st = (state || {})[key];
    if (st && (st.done || st.n >= MAX_TRY)) continue;
    return { key, time: t, n: (st && st.n) || 0 };
  }
  return null;
}
function local(tz, ts) {
  const o = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(ts)).forEach(x => { o[x.type] = x.value; });
  return { day: o.year + '-' + o.month + '-' + o.day, min: Number(o.hour) * 60 + Number(o.minute) };
}
async function tick(env, now) {
  const plan = await env.KV.get('plan', 'json');
  if (!plan || !plan.on) return;
  const state = await env.KV.get('state', 'json') || {}, slot = dueSlot(plan, state, now);
  if (!slot) return;
  const save = async done => {
    state[slot.key] = { n: slot.n + 1, done };
    Object.keys(state).sort().slice(0, -30).forEach(k => delete state[k]);
    await env.KV.put('state', JSON.stringify(state));
  };
  await save(false);                                  // 先记再叫：中途出事也不会无限重叫
  const r = await wake(env, 'cron', slot.time, slot.key);
  if (r.result !== 'error' || r.billed) { await new Promise(ok => setTimeout(ok, 1100)); await save(true); }   // KV 同一个键每秒只能写一次
}

/* ── 叫醒 TA ── */
async function wake(env, kind, slot, key) {
  const t0 = Date.now(), rec = { at: t0, key: key || 'manual ' + t0, kind, slot, result: 'error', detail: '', model: '' };   // 同一次到点的几次重试共用一个 key
  try {
    const raw = await env.KV.get('snapshot');
    if (!raw) throw new Error('还没有同步过资料');
    const s = await unseal(env, raw);
    rec.model = s.api.model; rec.fid = s.fid;
    const plan = await env.KV.get('plan', 'json'), use = await usageToday(env, plan), left = use.budget - use.used;
    const prompt = buildPrompt(s, await inbox(env), kind, t0, (await readLog(env)).filter(r => r.fid === s.fid), left), est = estimate(s, prompt);
    if (est + OUT_MAX > left) { rec.result = 'budget'; rec.detail = '今天已用 ' + use.used + '，上限 ' + use.budget + '，这次最多还要 ' + (est + OUT_MAX); }
    else {
      let out;
      try { out = await callModel(s, prompt); }
      catch (e) {                                     // 超时：对方可能已经算完并计费，按用满记账、不重试
        if (e && e.name === 'TimeoutError') { rec.billed = rec.approx = true; rec.tok = est + OUT_MAX; await env.KV.put('usage', JSON.stringify({ day: use.day, used: use.used + rec.tok })); throw new Error('API 超过 2 分钟没回应'); }
        throw e;
      }
      rec.billed = true; rec.tok = out.tok || est + Math.ceil(tokens(out.text)); rec.approx = !out.tok;   // 收了费的失败不再重试
      await env.KV.put('usage', JSON.stringify({ day: use.day, used: use.used + rec.tok }));
      if (!out.text.trim() && out.cut) throw new Error('想得太长，到了单次输出上限也没写出决定');
      const text = out.text;
      const { parts, note } = parseReply(text);
      if (!parts.length) { rec.result = 'pass'; if (note) rec.note = await seal(env, note); }
      else {
        const base = Date.now();
        for (let i = 0; i < parts.length; i++) {
          const id = 'msg_' + (base + i) + '_bt';
          await env.KV.put('msg:' + id, await seal(env, { id, fid: s.fid, text: parts[i], ts: base + i }));
        }
        rec.result = 'sent'; rec.n = parts.length;
        const p = await pushAll(env, { title: s.name || 'IB', body: parts[0].slice(0, 160), route: 'conv:' + s.fid });
        rec.push = p.sent; if (p.error) rec.detail = '消息已写好，但通知没送到：' + p.error;
      }
    }
  } catch (e) { rec.detail = errText(e); }
  rec.ms = Date.now() - t0;
  try {
    const log = await env.KV.get('log', 'json') || [];
    log.unshift(rec); await env.KV.put('log', JSON.stringify(log.slice(0, LOG_MAX)));
  } catch (e) {}
  return rec;
}
async function readLog(env) {                          // 留言是 TA 写的话，和聊天一样加密存放
  const log = await env.KV.get('log', 'json') || [];
  for (const r of log) if (r.note) try { r.note = await unseal(env, r.note); } catch (e) { delete r.note; }
  return log;
}
/* ── 额度：每天的 token 上限，手动和定时一起算；快超了就不调用 ── */
async function usageToday(env, plan) {
  const day = local((plan && plan.tz) || 'UTC', Date.now()).day, u = await env.KV.get('usage', 'json');
  return { day, used: u && u.day === day ? u.used : 0, budget: (plan && plan.budget) || BUDGET };
}
function tokens(t) { const wide = (t.match(/[^\x00-\xff]/g) || []).length; return wide + (t.length - wide) / 3; }   // 宁可估多
function estimate(s, prompt) { return Math.ceil(tokens((s.sys || '') + prompt)); }
function ago(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60);
  return h < 48 ? h + ' 小时' : Math.floor(h / 24) + ' 天';
}
export function buildPrompt(s, waiting, kind, now, past = [], left = 0) {
  const fmt = ts => new Intl.DateTimeFormat('zh-CN', { timeZone: s.tz, month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ts));
  const user = s.user || '对方', L = [];
  if (s.tail) L.push(s.tail);
  if (s.recent && s.recent.length) L.push('【最近的聊天记录】\n' + s.recent.map(m => '[' + fmt(m.ts) + '] ' + (m.me ? user : s.name) + '：' + m.text).join('\n'));
  if (waiting.length) L.push('【你之前主动发出、' + user + '还没打开应用收到聊天里的消息】\n' + waiting.map(m => '[' + fmt(m.ts) + '] ' + m.text).join('\n'));
  if (past.length) L.push('【你最近几次被唤醒的记录】\n' + past.slice(0, 5).reverse().map(r => '[' + fmt(r.at) + '] '
    + (r.result === 'sent' ? '你发了消息' : r.result === 'pass' ? '你选择不联系' + (r.note ? '，原因：' + r.note : '') : r.result === 'budget' ? '当天额度用完，没有叫醒你' : '技术故障，没有叫醒你')).join('\n'));
  L.push('【定时唤醒】\n现在是 ' + new Intl.DateTimeFormat('zh-CN', { timeZone: s.tz, dateStyle: 'full', timeStyle: 'short' }).format(new Date(now)) + '。'
    + (kind === 'manual' ? user + '刚刚手动按了一次唤醒，想试试这条线路通不通。' : '这是' + user + '设定的定时唤醒，' + user + '这会儿没有给你发消息。')
    + (s.lastTs ? '你们上一次说话大约是 ' + ago(now - s.lastTs) + '前。' : '')
    + '上面的资料是 ' + ago(now - s.at) + '前更新的，在那之后发生了什么你并不知道。'
    + '\n\n要不要现在联系' + user + '，由你自己决定，两种都可以，没有哪个是标准答案：'
    + '\n· 不联系：只输出 <pass>原因</pass>，用你自己的话写真实的原因，80 字以内；说不清也可以照实说。' + user + '不会收到通知，但下次打开应用时会在日志里看到这句话。'
    + '\n· 联系：直接写要发的消息，会推送到' + user + '的手机上。可以一条，也可以连着发 2–3 条短的，每条之间单独一行写 ---（三个半角减号），不要编号。'
    + (left ? '\n\n这次输出连同思考最多 ' + OUT_MAX + ' token，今天的唤醒额度还剩约 ' + left + '。' : '')
    + '\n\n只输出你的选择本身；这里不能使用任何工具或其他标签。');
  return L.join('\n\n');
}
export function parseReply(text) {
  let t = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim();
  if (!t) throw new Error('模型回了空内容');
  const pass = /<pass\s*\/?>/i.test(t), note = ((/<pass\s*>([\s\S]*?)<\/pass\s*>/i.exec(t) || [])[1] || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 110);
  t = t.replace(/<\/?pass\s*\/?>/gi, '').replace(/<(ws_\w+)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<\/?ws_[^>]*>/gi, '').trim();
  if (pass) return { parts: [], note };                                // 只要选了不联系，就不打扰
  if (!t) throw new Error('模型只回了标签，没有正文');
  return { parts: t.split(/\n\s*---\s*\n/).map(x => x.trim()).filter(Boolean).slice(0, 3).map(x => x.slice(0, 2000)), note: '' };
}

async function callModel(s, prompt) {
  const a = s.api, H = { 'Content-Type': 'application/json' };
  let url = a.url, b;
  if (a.fmt === 'anthropic') {
    H['x-api-key'] = a.key; H['anthropic-version'] = '2023-06-01';
    b = { model: a.model, max_tokens: OUT_MAX, messages: [{ role: 'user', content: prompt }] };
    if (s.sys) b.system = s.sys;
  } else if (a.fmt === 'gemini') {
    H['x-goog-api-key'] = a.key; url = url.replace('{model}', a.model);
    b = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: OUT_MAX } };
    if (s.sys) b.systemInstruction = { parts: [{ text: s.sys }] };
  } else {
    H.Authorization = 'Bearer ' + a.key;
    b = { model: a.model, stream: false, messages: [...(s.sys ? [{ role: 'system', content: s.sys }] : []), { role: 'user', content: prompt }] };
  }
  const post = async () => { const r = await fetch(url, { method: 'POST', headers: H, body: JSON.stringify(b), signal: AbortSignal.timeout(CALL_TIMEOUT) }); return [r, await r.text()]; };
  let r, raw;
  if (a.fmt === 'anthropic' || a.fmt === 'gemini') [r, raw] = await post();
  else {                                              // 输出上限的参数名各家不同，被拒就换另一个（被拒的请求不计费）
    const names = /gpt-[5-9]|(^|\/)o\d/i.test(a.model) ? ['max_completion_tokens', 'max_tokens'] : ['max_tokens', 'max_completion_tokens'];
    b[names[0]] = OUT_MAX; [r, raw] = await post();
    if ((r.status === 400 || r.status === 422) && /max_(completion_)?tokens/.test(raw)) { delete b[names[0]]; b[names[1]] = OUT_MAX; [r, raw] = await post(); }
  }
  if (!r.ok) throw new Error('API 返回 HTTP ' + r.status + '：' + raw.split(a.key).join('***').slice(0, 200));
  let j; try { j = JSON.parse(raw); } catch (e) { throw new Error('API 返回的不是 JSON，检查接口地址'); }
  if (j.error) throw new Error('API 报错：' + JSON.stringify(j.error).split(a.key).join('***').slice(0, 200));
  const txt = x => typeof x === 'string' ? x : Array.isArray(x) ? x.filter(p => !p.thought && (!p.type || p.type === 'text')).map(p => p.text || '').join('') : '';
  const n = (o, ...k) => k.reduce((x, y) => x + (Number(o && o[y]) || 0), 0);
  if (a.fmt === 'anthropic') return { text: txt(j.content), cut: j.stop_reason === 'max_tokens', tok: n(j.usage, 'input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens') };
  if (a.fmt === 'gemini') { const c = (j.candidates || [])[0] || {}; return { text: txt((c.content || {}).parts), cut: c.finishReason === 'MAX_TOKENS', tok: n(j.usageMetadata, 'totalTokenCount') }; }
  const c = (j.choices || [])[0] || {};
  return { text: txt((c.message || {}).content), cut: c.finish_reason === 'length', tok: n(j.usage, 'prompt_tokens', 'completion_tokens') };
}

/* ── 收件箱 ── */
async function msgKeys(env) { return (await env.KV.list({ prefix: 'msg:', limit: 100 })).keys.map(k => k.name); }
async function inbox(env) {
  const out = [];
  for (const k of await msgKeys(env)) {
    const v = await env.KV.get(k);
    if (v) try { out.push(await unseal(env, v)); } catch (e) {}
  }
  return out.sort((a, b) => a.ts - b.ts);
}

/* ── 鉴权与加密 ── */
async function sha(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
async function authed(req, env) {
  const a = await sha((req.headers.get('Authorization') || '').replace(/^Bearer /, '')), b = await sha(env.BUTLER_TOKEN);
  let d = 0; for (let i = 0; i < 32; i++) d |= a[i] ^ b[i];
  return d === 0;
}
async function boxKey(env) { return crypto.subtle.importKey('raw', await sha('ib-butler-box:' + env.BUTLER_TOKEN), 'AES-GCM', false, ['encrypt', 'decrypt']); }
async function seal(env, o) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(cat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await boxKey(env), enc.encode(JSON.stringify(o))))));
}
async function unseal(env, s) {
  const d = unb64(s);
  try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12) }, await boxKey(env), d.slice(12)))); }
  catch (e) { throw new Error('资料解不开：BUTLER_TOKEN 改过的话，请在 IB 里重新同步'); }
}
function b64(u) { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64(s) { return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); }
function cat(...a) { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; }

/* ── Web Push（RFC 8291 加密 + RFC 8292 VAPID） ── */
async function vapid(env) {
  const v = await env.KV.get('vapid', 'json');
  if (v) return v;
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const o = { pub: b64(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
  await env.KV.put('vapid', JSON.stringify(o));
  return o;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
export async function encryptPush(sub, data) {
  const ua = unb64(sub.keys.p256dh), auth = unb64(sub.keys.auth), salt = crypto.getRandomValues(new Uint8Array(16));
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(data), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, ct);
}
async function vapidAuth(env, endpoint) {
  const v = await vapid(env), sub = await env.KV.get('origin') || 'https://workers.dev';
  const part = o => b64(enc.encode(JSON.stringify(o)));
  const head = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub });
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head)));
  return 'vapid t=' + head + '.' + b64(sig) + ', k=' + v.pub;
}
async function pushAll(env, payload) {
  const subs = await env.KV.get('subs', 'json') || [];
  if (!subs.length) return { sent: 0, error: '还没有开启手机通知' };
  let sent = 0, error = ''; const dead = [];
  for (const s of subs) {
    try {
      const r = await fetch(s.endpoint, {
        method: 'POST', signal: AbortSignal.timeout(20000),
        headers: { Authorization: await vapidAuth(env, s.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: 'high' },
        body: await encryptPush(s, JSON.stringify(payload))
      });
      if (r.ok) sent++;
      else { error = '推送服务返回 HTTP ' + r.status + ' ' + (await r.text()).slice(0, 100); if (r.status === 404 || r.status === 410) dead.push(s.endpoint); }
    } catch (e) { error = errText(e); }
  }
  if (dead.length) await env.KV.put('subs', JSON.stringify(subs.filter(s => !dead.includes(s.endpoint))));
  return { sent, error: sent ? '' : error };
}
