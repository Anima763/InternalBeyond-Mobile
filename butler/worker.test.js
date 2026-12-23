import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker, { dueSlot, parseReply, encryptPush } from './worker.js';

const TOKEN = 'test-token-0123456789';
function mkEnv() {
  const m = new Map();
  return { BUTLER_TOKEN: TOKEN, m, KV: {
    async get(k, t) { const v = m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); },
    async list({ prefix }) { return { keys: [...m.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }; } } };
}
const call = async (env, path, body, token = TOKEN) => {
  const r = await worker.fetch(new Request('https://b.example' + path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, ...(await r.json()) };
};
const sync = (fmt = 'openai') => ({
  plan: { on: true, times: ['10:00'], tz: 'Europe/Paris', since: 0 },
  snapshot: { fid: 'f1', name: 'TA', user: 'U', tz: 'Europe/Paris', at: Date.now(), lastTs: Date.now() - 7200000, sys: '人设', tail: '', recent: [{ me: true, ts: Date.now(), text: '晚安' }], api: { fmt, url: 'https://api.example/x/{model}', model: 'm', key: 'sk-secret' } } });
const runCron = async (env, now) => { const real = Date.now; Date.now = () => now; let p; try { await worker.scheduled({}, env, { waitUntil: x => { p = x; } }); await p; } finally { Date.now = real; } };
const mockApi = fn => { globalThis.fetch = async (u, o) => fn(String(u), o); };
const reply = t => Response.json({ choices: [{ message: { content: t } }] });
const at = s => Date.parse(s);

test('到点判断：夏令时、跨零点、只叫一次、不补叫', () => {
  const p = { on: true, times: ['10:00', '23:50'], tz: 'Europe/Paris', since: 0 };
  assert.equal(dueSlot(p, {}, at('2026-12-23T09:03:00Z')).key, '2026-12-23 10:00');
  assert.equal(dueSlot(p, {}, at('2026-07-23T08:03:00Z')).key, '2026-07-23 10:00');
  assert.equal(dueSlot(p, {}, at('2026-12-23T08:59:00Z')), null);
  assert.equal(dueSlot(p, {}, at('2026-12-23T09:30:00Z')), null);
  assert.equal(dueSlot(p, {}, at('2026-12-23T23:05:00Z')).key, '2026-12-23 23:50');
  assert.equal(dueSlot(p, { '2026-12-23 10:00': { n: 1, done: true } }, at('2026-12-23T09:05:00Z')), null);
  assert.equal(dueSlot({ ...p, since: at('2026-12-23T09:02:00Z') }, {}, at('2026-12-23T09:05:00Z')), null);
  assert.equal(dueSlot({ ...p, on: false }, {}, at('2026-12-23T09:03:00Z')), null);
});
test('回复解析', () => {
  assert.deepEqual(parseReply('<think>要不要 <pass/>？还是说吧</think>早').parts, ['早']);
  assert.deepEqual(parseReply('<pass/>'), { parts: [], note: '' });
  assert.deepEqual(parseReply('<pass>让你\n多睡会儿</pass>'), { parts: [], note: '让你 多睡会儿' });
  assert.deepEqual(parseReply('一\n---\n二').parts, ['一', '二']);
  assert.throws(() => parseReply('  '));
});
test('密码、加密存储、清空', async () => {
  const env = mkEnv();
  assert.equal((await call(env, '/inbox', undefined, 'wrong')).status, 401);
  assert.equal((await call({ ...env, BUTLER_TOKEN: '' }, '/inbox', undefined, '')).status, 500);
  assert.equal((await call(env, '/sync', sync())).ok, true);
  assert.ok(![...env.m.values()].some(v => /sk-secret|晚安|人设/.test(v)));
  await call(env, '/erase', {});
  assert.equal(env.m.size, 0);
});
test('选择不联系：不留消息、不推送、当天不再叫', async () => {
  const env = mkEnv(); let n = 0; await call(env, '/sync', sync());
  mockApi((u, o) => { n++; assert.match(o.body, /由你自己决定/); return reply('<pass/>'); });
  await runCron(env, at('2026-12-23T09:00:00Z')); await runCron(env, at('2026-12-23T09:05:00Z'));
  assert.equal(n, 1);
  assert.equal((await call(env, '/inbox')).messages.length, 0);
  assert.equal((await call(env, '/log')).log[0].result, 'pass');
});
test('沉默的原因：加密存放，你看得到，TA 下次醒来也知道', async () => {
  const env = mkEnv(); let body; await call(env, '/sync', sync());
  mockApi((u, o) => { body = o.body; return reply('<pass>让你多睡会儿</pass>'); });
  await call(env, '/wake', {});
  assert.ok(!env.m.get('log').includes('多睡')); assert.equal((await call(env, '/log')).log[0].note, '让你多睡会儿');
  await call(env, '/wake', {}); assert.match(body, /你选择不联系，原因：让你多睡会儿/);
  await call(env, '/log'); assert.ok(!env.m.get('log').includes('多睡'));
});
test('失败最多试 3 次，不伪造消息，日志不漏 Key', async () => {
  const env = mkEnv(); let n = 0; await call(env, '/sync', sync());
  mockApi(() => { n++; return new Response('bad key sk-secret', { status: 401 }); });
  for (let i = 0; i < 6; i++) await runCron(env, at('2026-12-23T09:00:00Z') + i * 300000);
  assert.equal(n, 3);
  assert.equal((await call(env, '/inbox')).messages.length, 0);
  const log = (await call(env, '/log')).log; assert.equal(log[0].result, 'error'); assert.equal(new Set(log.map(r => r.key)).size, 1); assert.ok(!JSON.stringify(log).includes('sk-secret'));
});
test('选择联系：三种接口格式都能进收件箱，收取后清掉', async () => {
  const R = { openai: { choices: [{ message: { content: '在想你' } }] }, anthropic: { content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '在想你' }] }, gemini: { candidates: [{ content: { parts: [{ text: 'x', thought: true }, { text: '在想你' }] } }] } };
  for (const fmt of Object.keys(R)) {
    const env = mkEnv(); await call(env, '/sync', sync(fmt)); mockApi(() => Response.json(R[fmt]));
    assert.equal((await call(env, '/wake', {})).result, 'sent');
    const ms = (await call(env, '/inbox')).messages; assert.equal(ms[0].text, '在想你'); assert.equal(ms[0].fid, 'f1');
    await call(env, '/ack', { ids: [ms[0].id] }); assert.equal((await call(env, '/inbox')).messages.length, 0);
  }
});
test('额度：带输出上限、累计用量、不够就不调用', async () => {
  const env = mkEnv(), b = sync(); b.plan.budget = 9000; let n = 0, sent; await call(env, '/sync', b);
  mockApi((u, o) => { n++; sent = JSON.parse(o.body); return Response.json({ choices: [{ message: { content: '<pass>累了</pass>' } }], usage: { prompt_tokens: 5000, completion_tokens: 200 } }); });
  assert.equal((await call(env, '/wake', {})).tok, 5200); assert.equal(sent.max_tokens, 3000);
  assert.equal((await call(env, '/log')).usage.used, 5200);
  b.plan.budget = 8300; await call(env, '/sync', b);   // 剩 3100：放得下输出、放不下输入
  assert.equal((await call(env, '/wake', {})).result, 'budget'); assert.equal(n, 1);
  b.plan.budget = 100; assert.equal((await call(env, '/sync', b)).status, 400);
});
test('收了费的失败不重试；参数名被拒会换一个', async () => {
  const env = mkEnv(); let n = 0; await call(env, '/sync', sync());
  mockApi(() => { n++; return Response.json({ choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 3000 } }); });
  for (let i = 0; i < 3; i++) await runCron(env, at('2026-12-23T09:00:00Z') + i * 300000);
  assert.equal(n, 1);
  mockApi(() => { throw new DOMException('t', 'TimeoutError'); }); const before = (await call(env, '/log')).usage.used;
  assert.equal((await call(env, '/wake', {})).billed, true); assert.ok((await call(env, '/log')).usage.used >= before + 3000);
  const bodies = [];
  mockApi((u, o) => { bodies.push(JSON.parse(o.body)); return bodies.length === 1 ? new Response("use 'max_completion_tokens'", { status: 400 }) : reply('<pass>x</pass>'); });
  assert.equal((await call(env, '/wake', {})).result, 'pass'); assert.equal(bodies[1].max_completion_tokens, 3000); assert.equal(bodies[1].max_tokens, undefined);
});
/* 用 node:crypto 按 RFC 8291 独立解一遍，确认手机端能解开 */
function decrypt(ecdh, auth, buf) {
  const salt = buf.subarray(0, 16), as = buf.subarray(21, 21 + buf[20]), ct = buf.subarray(21 + buf[20]);
  const h = (s, k, i, l) => Buffer.from(crypto.hkdfSync('sha256', k, s, i, l));
  const ikm = h(auth, ecdh.computeSecret(as), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), as]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', h(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), h(salt, ikm, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(ct.subarray(-16)); const p = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  assert.equal(p.at(-1), 2); return p.subarray(0, -1).toString();
}
test('推送：内容可解、VAPID 签名有效、失效订阅会移除', async () => {
  const env = mkEnv(), ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); const auth = crypto.randomBytes(16);
  const sub = { endpoint: 'https://push.example/abc', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  assert.equal(decrypt(ecdh, auth, Buffer.from(await encryptPush(sub, '你好'))), '你好');
  await call(env, '/subscribe', sub); let seen;
  mockApi((u, o) => { seen = o; return new Response('', { status: 201 }); });
  assert.equal((await call(env, '/test-push', {})).sent, 1);
  const [, jwt, k] = /^vapid t=(.+), k=(.+)$/.exec(seen.headers.Authorization), [h, p, sig] = jwt.split('.'), raw = Buffer.from(k, 'base64url');
  const pub = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + p), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://push.example');
  mockApi(() => new Response('', { status: 410 })); await call(env, '/test-push', {});
  assert.deepEqual(JSON.parse(env.m.get('subs')), []);
});
