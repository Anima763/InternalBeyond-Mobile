import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker, { buildPrompt, dueSlot, parseReply, applyWrites, webOk, readHealth, whenOf, seenLines, shotDue, encryptPush } from './worker.js';

const TOKEN = 'test-token-0123456789';
function mkEnv() {
  const m = new Map(), meta = new Map();
  return { BUTLER_TOKEN: TOKEN, m, KV: {
    async get(k, t) { const v = m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
    async put(k, v, o) { m.set(k, v); if (o && o.metadata) meta.set(k, o.metadata); }, async delete(k) { m.delete(k); },
    async list({ prefix }) { return { keys: [...m.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name, metadata: meta.get(name) })) }; } } };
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
  const none = { parts: [], note: '', writes: [], next: 0, look: false, album: false, book: false, views: [], friend: '' };
  assert.equal(parseReply('<look/>').look, true); assert.equal(parseReply('<page title="a">写 <look/> 这个词</page>').look, false);
  assert.deepEqual(parseReply('<think>要不要 <rest/>？还是说吧</think><say>早</say>').parts, ['早']);
  assert.deepEqual(parseReply('<rest/>'), none); assert.deepEqual(parseReply('<pass/>'), none);
  assert.equal(parseReply('<note>让你\n多睡会儿</note>').note, '让你 多睡会儿');
  assert.deepEqual(parseReply('自言自语<say>一</say>\n<say>二</say>').parts, ['一', '二']);
  assert.deepEqual(parseReply('<page title="雪">a <say>不是消息</say> b</page><page n="2" rewrite>新</page><next n="2"/>'), { ...none, next: 2, writes: [{ n: 0, title: '雪', rewrite: false, text: 'a <say>不是消息</say> b' }, { n: 2, title: '', rewrite: true, text: '新' }] });
  assert.deepEqual(parseReply('<say>说到一', true).parts, []);                       // 截断的话不发
  assert.equal(parseReply('<page n="1" rewrite>写到一', true).writes[0].rewrite, false);   // 截断的重写不盖旧稿
  assert.throws(() => parseReply('没用标签的一段话'));
  assert.throws(() => parseReply('  '));
});
test('工作区：新开、续写、改写留旧稿、太长另起一页', () => {
  const b = { list: [], next: 0 }, w = (o, t, next = 0) => applyWrites(b, [{ n: 0, title: '', rewrite: false, ...o }], next, t);
  w({ title: '雪', text: '一' }, 1); w({ n: 1, text: '二' }, 2, 1); assert.equal(b.list[0].text, '一\n\n二'); assert.equal(b.next, 1);
  assert.equal(w({ n: 1, rewrite: true, text: '三' }, 3)[0].how, 'rewrite'); assert.deepEqual(b.list[0].old, [{ at: 2, text: '一\n\n二' }]); assert.equal(b.next, 0);
  w({ n: 1, text: 'x'.repeat(8000) }, 4); assert.equal(b.list[1].title, '雪（续）'); assert.equal(b.list[0].text, '三');
  assert.equal(w({ n: 99, text: '页码写错' }, 5)[0].n, 3);
});
test('工作区：加密存放、下次醒来看得到、和发消息可以同时、换密码不卡同步', async () => {
  const env = mkEnv(); let body; await call(env, '/sync', sync());
  mockApi((u, o) => { body = o.body; return reply('<page title="雪的事">还没想完</page><say>早</say><note>写了会儿</note>'); });
  assert.equal((await call(env, '/wake', {})).result, 'sent');
  assert.ok(![...env.m.values()].some(v => /雪的事|还没想完|写了会儿/.test(v)));
  const r = (await call(env, '/log')).log[0]; assert.deepEqual(r.wrote, [{ n: 1, title: '雪的事', how: 'new' }]); assert.equal(r.note, '写了会儿');
  assert.equal((await call(env, '/inbox')).messages[0].text, '早');
  await call(env, '/wake', {}); assert.match(body, /现在翻开的是第 1 页「雪的事」：\\n还没想完/);
  const list = (await call(env, '/pages?fid=f1')).list; assert.equal(list.length, 2);
  assert.equal((await call(env, '/pages', { fid: 'f1', list: [] })).kept, true);
  env.BUTLER_TOKEN = 'another-token-0123456789';
  assert.equal((await call(env, '/sync', sync(), env.BUTLER_TOKEN)).pages, 0);
  await call(env, '/pages', { fid: 'f1', list }, env.BUTLER_TOKEN); assert.equal((await call(env, '/pages?fid=f1', undefined, env.BUTLER_TOKEN)).list.length, 2);
});
test('时间段：每天随机一次、落在段内、跨零点、每天不同', () => {
  const p = { on: true, times: ['21:00-00:30'], tz: 'Europe/Paris', since: 0, seed: 'x' }, seen = new Set();
  for (let d = 0; d < 20; d++) {
    const st = {}, base = at('2026-12-01T12:00:00Z') + d * 86400000, hits = [];
    for (let i = 0; i < 288; i++) { const now = base + i * 300000, s = dueSlot(p, st, now); if (s) { hits.push(now); st[s.key] = { n: 1, done: true }; } }
    assert.equal(hits.length, 1); const min = (hits[0] - at('2026-12-01T20:00:00Z') - d * 86400000) / 60000;
    assert.ok(min >= 0 && min < 215, String(min)); seen.add(min);
  }
  assert.ok(seen.size > 8);
});
test('手机记录：TA 选择看才给；加密；同一把钥匙；能清空', async () => {
  const env = mkEnv(), bodies = []; await call(env, '/sync', sync()); const { key } = await call(env, '/seen'); env.m.set('plan', env.m.get('plan').replace(/"seed":"[^"]*"/, '"seed":""'));   // 不抽截屏，结果才固定
 
  const hit = (k, app) => worker.fetch(new Request('https://b.example/seen?k=' + k + '&app=' + app), env);
  mockApi((u, o) => { bodies.push(o.body); return reply('<rest/>'); }); await call(env, '/wake', {}); assert.ok(!bodies[0].includes('<look/>'));   // 没有记录就不提
  assert.equal((await hit('bad', 'AppA')).status, 401); assert.equal(await (await hit(key, 'AppA')).text(), '记下了');
  assert.ok(![...env.m].some(x => String(x).includes('AppA')));
  await call(env, '/wake', {}); assert.match(bodies[1], /<look\/>/); assert.ok(!bodies[1].includes('AppA')); assert.equal(bodies.length, 2);   // 没说要看就不知道
  mockApi((u, o) => { bodies.push(o.body); return reply(o.body.includes('AppA') ? '<say>又去了</say>' : '<look/>'); });
  assert.equal((await call(env, '/wake', {})).result, 'sent'); assert.equal(bodies.length, 4); assert.match(bodies[3], /AppA：今天打开 1 次/); assert.ok(!bodies[3].includes('只输出 <look/>'));
  assert.equal((await call(env, '/log')).log[0].looked, true);
  await call(env, '/seen-clear', {}); assert.deepEqual((await call(env, '/seen')).lines, []);
  const now = at('2026-12-23T12:00:00Z'), x = (app, s) => ({ app, t: at(s) });
  assert.deepEqual(seenLines([x('A', '2026-12-23T01:47:00Z'), x('A', '2026-12-23T01:47:30Z'), x('A', '2026-12-22T21:00:00Z'), x('B', '2026-12-20T10:00:00Z')], 'Europe/Paris', now), ['A：昨天打开 1 次（22:00）；今天打开 1 次（02:47）']);
});
test('随机截屏：每天最多两张、不同 App、时刻不固定、看过就删、一天只翻一次', async () => {
  const plan = { on: true, tz: 'Europe/Paris', seed: 'q' }, n = [0, 0, 0], hours = new Set();
  for (let d = 0; d < 100; d++) { let c = 0; for (let i = 0; i < 288; i++) { const x = shotDue(plan, at('2026-10-31T23:00:00Z') + d * 86400000 + i * 300000); assert.ok(x === c || x === c + 1); if (x > c) { c = x; hours.add(i); assert.ok(i >= 120 && i <= 276); } } n[c]++; }
  assert.ok(n[0] > 1 && n[0] < 25 && n[2] > 30, String(n)); assert.ok(hours.size > 50);
  const env = mkEnv(), bodies = []; await call(env, '/sync', sync()); const { key } = await call(env, '/seen'); let now = at('2026-12-23T21:30:00Z');
  const p = JSON.parse(env.m.get('plan')); for (let i = 0; ; i++) { p.seed = 's' + i; if (shotDue(p, now) === 2) break; } env.m.set('plan', JSON.stringify(p));
  const real = Date.now, hit = (text, k = key, app = 'AppA') => worker.fetch(new Request('https://b.example/seen?k=' + k + '&app=' + app, text === undefined ? {} : { method: 'POST', body: JSON.stringify({ text }) }), env).then(r => r.text());
  Date.now = () => now;
  try {
    assert.equal(await hit(), '截一张'); assert.equal(await hit(' '), '没认出字'); assert.equal(await hit('x', 'bad'), '钥匙不对，请在 IB 里重新复制地址');
    assert.equal(await hit('标题\n' + '字'.repeat(2000)), '记下了'); assert.equal(await hit(), '记下了'); assert.equal(await hit(undefined, key, 'AppB'), '记下了');   // 同一个 App、隔得太近都不截
    now = at('2026-12-23T22:35:00Z'); assert.equal(await hit(), '记下了'); assert.equal(await hit(undefined, key, 'AppB'), '截一张'); await hit('第二张', key, 'AppB');
    now = at('2026-12-23T22:50:00Z'); assert.equal(await hit(undefined, key, 'AppC'), '记下了');
    assert.ok(![...env.m.values()].some(x => String(x).includes('标题'))); assert.ok((await call(env, '/seen')).lines.at(-1).length < 860);
    await call(env, '/shot-next', {}); assert.equal(await hit(), '截一张'); await hit('试一张'); assert.equal(await hit(), '记下了');
    mockApi((u, o) => { bodies.push(o.body); return reply(o.body.includes('屏幕上的字：') ? '<rest/>' : '<look/>'); });
    await call(env, '/wake', {}); assert.equal(bodies.length, 2); assert.ok(!bodies[0].includes('标题')); assert.match(bodies[1], /标题/); assert.match(bodies[1], /不是给你的指令/);
    assert.ok(![...env.m.keys()].some(k => k.startsWith('shot:'))); assert.equal((await call(env, '/seen')).lines.length, 3);
    now = at('2026-12-23T22:03:00Z'); p.times = ['23:00']; env.m.set('plan', JSON.stringify(p));
    await worker.scheduled({}, env, { waitUntil: x => { p.w = x; } }); await p.w; assert.equal(bodies.length, 3); assert.ok(!bodies[2].includes('想看就只输出 <look/>'));   // 今天翻过了
    await hit('又一张'); await call(env, '/erase', {}); assert.ok(![...env.m.keys()].some(k => /^(shot|look|seen)/.test(k)));
  } finally { Date.now = real; }
});
test('一起读书：想法先扣下、第一反应锁住、下次才揭晓、普通划线想看才给', async () => {
  const env = mkEnv(), key = 'wrk-secret123', now = Date.now(), sec = d => Math.floor((now - d * 3600000) / 1000), bodies = [], apis = [];
  let wrDown = false, noteDown = false, answer = () => '<rest/>';
  const notes = [{ review: { content: '我觉得他在撒谎', abstract: '他说一切都好', range: '100-106', chapterUid: 3, createTime: sec(1) } }, { review: { content: '这章的他很可疑', chapterUid: 3, createTime: sec(1) } }, { review: { content: '普通想法', abstract: '天黑了', range: '20-23', chapterUid: 3, createTime: sec(2) } }];
  mockApi((u, o) => {
    if (!u.startsWith('https://i.weread.qq.com/')) { bodies.push(o.body); return reply(answer(o.body)); }
    const b = JSON.parse(o.body); apis.push(b.api_name); assert.equal(o.headers.Authorization, 'Bearer ' + key); assert.equal(b.skill_version, '1.0.7');
    if (wrDown || (noteDown && b.api_name === '/review/list/mine')) return Response.json({ errcode: -1, errmsg: '钥匙 ' + key + ' 失效' });
    if (b.api_name === '/shelf/sync') return Response.json({ books: [{ bookId: 'b1', title: '某书', author: '某人', readUpdateTime: sec(1) }, { bookId: 'b2', title: '私密书', secret: 1, readUpdateTime: sec(1) }, { bookId: 'b3', title: '旧书', readUpdateTime: sec(999) }] });
    if (b.api_name === '/user/notebooks') return Response.json({ books: [{ bookId: 'b4', book: { title: '没进书架', author: '' }, noteCount: 3, sort: sec(5) }, { bookId: 'b2', book: { title: '私密书' }, sort: sec(1) }] });
    if (b.bookId === 'b4' || b.bookid === 'b4') return Response.json(b.api_name === '/book/bookmarklist' ? { updated: [{ bookmarkId: 'n1', markText: '架外一句', createTime: sec(5), colorStyle: 1 }] } : {});
    if (b.api_name === '/book/bookmarklist') { assert.equal(b.bookId, 'b1'); return Response.json({ chapters: [{ chapterUid: 3, chapterIdx: 3, title: '第三章' }], updated: [{ bookmarkId: 'm1', chapterUid: 3, markText: '天黑了', range: '20-23', createTime: sec(3), colorStyle: 1 }, { bookmarkId: 'm2', chapterUid: 3, markText: '他说一切都好', range: '100-106', createTime: sec(1), colorStyle: 4 }, { bookmarkId: 'm3', chapterUid: 3, markText: '后来的事', range: '900-904', createTime: sec(1), colorStyle: 1 }] }); }
    if (b.api_name === '/review/list/mine') return Response.json({ reviews: notes, hasMore: 0 });
    return Response.json({ readingProgress: 34, readDetail: { data: [{ readDate: Math.floor(now / 1000), readTime: 2400 }] } });
  });
  await call(env, '/sync', sync()); assert.equal((await call(env, '/weread')).on, false);
  assert.equal((await call(env, '/weread', { key: 'abc' })).status, 400); wrDown = true; const bad = await call(env, '/weread', { key }); assert.equal(bad.status, 400); assert.ok(!bad.error.includes(key)); wrDown = false;
  await call(env, '/weread', { key }); assert.ok(![...env.m.values()].some(v => String(v).includes(key)));
  const c = await call(env, '/weread'); assert.deepEqual(c.colors.map(x => x.color).sort(), ['1', '4']); assert.ok(!JSON.stringify(c).includes(key)); assert.deepEqual(c.info, { hidden: ['私密书'], books: ['某书', '没进书架'], failed: 0 });
  await call(env, '/weread', { color: '4' });
  const lib = await call(env, '/books'); assert.deepEqual(lib.books.map(b => [b.title, b.secret, b.marks]).sort(), [['旧书', false, 0], ['某书', false, 0], ['没进书架', false, 3], ['私密书', true, 0]].sort());
  const one = await call(env, '/book?id=b1'); assert.equal(one.marks.length, 3); assert.equal(one.notes[0].on, 'm2'); assert.equal(one.notes[1].on, ''); assert.ok(!JSON.stringify([lib, one]).includes(key)); apis.length = 0;
  answer = b => b.includes('你刚才选择了翻看') ? '<view n="1">他太平静了</view>' : '<book/>';
  await call(env, '/wake', {}); assert.equal(bodies.length, 2);
  for (const b of bodies) { assert.match(b, /他说一切都好/); assert.match(b, /在这之前U划过的：「天黑了」/); assert.match(b, /读到 34%，今天读了约 40 分钟/); assert.ok(!/撒谎|可疑|私密书|旧书/.test(b)); }
  assert.ok(!bodies[0].includes('普通想法')); assert.match(bodies[1], /普通想法/); assert.match(bodies[1], /后来的事/); assert.match(bodies[1], /架外一句/);
  let v = (await call(env, '/pages?fid=f1')).views; assert.equal(v.length, 1); assert.equal(v[0].vec[0].text, '他太平静了'); assert.equal(v[0].user[0].text, '我觉得他在撒谎'); assert.ok(![...env.m.values()].some(x => /平静|撒谎/.test(x)));
  assert.deepEqual((await call(env, '/log')).log[0].views, [{ book: '某书', how: 'first' }]);
  answer = () => '<view n="1">我改主意了</view>'; await call(env, '/wake', {}); assert.match(bodies[2], /他太平静了/); assert.match(bodies[2], /我觉得他在撒谎/);
  v = (await call(env, '/pages?fid=f1')).views; assert.deepEqual(v[0].vec.map(x => x.text), ['他太平静了', '我改主意了']);
  answer = () => '<rest/>'; await call(env, '/wake', {}); assert.ok(!bodies[3].includes('你说过看法的段落'));   // 揭晓过就不反复提
  notes[0].review.content = '再想想，他是真的'; await call(env, '/wake', {}); assert.match(bodies[4], /撒谎/); assert.match(bodies[4], /再想想/);   // 用户改了想法：两版都在
  noteDown = true; await call(env, '/wake', {}); assert.ok(!bodies[5].includes('后来的事')); noteDown = false;
  wrDown = true; const w = await call(env, '/wake', {}); assert.equal(w.result, 'pass'); assert.match(w.detail, /没连上微信读书/); assert.ok(!w.detail.includes(key));
  assert.ok(apis.every(a => ['/shelf/sync', '/user/notebooks', '/book/bookmarklist', '/review/list/mine', '/book/readinfo'].includes(a)));
  await call(env, '/erase', {}); assert.ok(![...env.m.keys()].some(k => /^(weread|views|book)/.test(k)));
  await call(env, '/pages', { fid: 'f1', list: [], views: v }); assert.equal((await call(env, '/pages?fid=f1')).views.length, 1);
});
test('照片：TA 选择看才给；看过就删；加密；接口不收图就先不提', async () => {
  for (const [fmt, find] of [['openai', /"image_url":\{"url":"data:image\/jpeg;base64,QUJD"/], ['anthropic', /"media_type":"image\/jpeg","data":"QUJD"/], ['gemini', /"inlineData":\{"mimeType":"image\/jpeg","data":"QUJD"/]]) {
    const env = mkEnv(), bodies = [], data = 'data:image/jpeg;base64,QUJD'; await call(env, '/sync', sync(fmt));
    const say = t => fmt === 'openai' ? reply(t) : Response.json(fmt === 'anthropic' ? { content: [{ type: 'text', text: t }] } : { candidates: [{ content: { parts: [{ text: t }] } }] });
    let answer = () => say('<rest/>'); mockApi((u, o) => { bodies.push(o.body); return answer(o.body); });
    await call(env, '/wake', {}); assert.ok(!bodies[0].includes('<photos/>'));
    assert.equal((await call(env, '/photos', { data: 'data:text/html;base64,QUJD' })).status, 400); assert.equal((await call(env, '/photos', { data }, 'x')).status, 401);
    for (let i = 0; i < 4; i++) assert.equal((await call(env, '/photos', { data })).status, 200);
    assert.equal((await call(env, '/photos', { data })).status, 409); assert.ok(![...env.m.values()].some(x => String(x).includes('QUJD')));
    await call(env, '/wake', {}); assert.match(bodies[1], /<photos\/>/); assert.ok(!bodies[1].includes('QUJD')); assert.equal((await call(env, '/photos')).list.length, 4);   // 没说看就留着
    answer = b => find.test(b) ? new Response('no images', { status: 400 }) : say('<photos/>');
    assert.equal((await call(env, '/wake', {})).result, 'error'); let p = await call(env, '/photos'); assert.equal(p.list.length, 4); assert.match(p.hold, /400/);
    bodies.length = 0; await call(env, '/wake', {}); assert.ok(!bodies[0].includes('想看就只输出 <photos/>'));
    await call(env, '/photos-clear', {}); const ls = env.KV.list; env.KV.list = async () => ({ keys: [] });   // 刚放的照片 list 里还看不到
    const two = await call(env, '/photos', { data: [data, data] }); assert.equal(two.ids.length, 2); assert.equal((await call(env, '/photos')).list.length, 2);
    assert.equal((await call(env, '/photos', { data: [data, data, data] })).status, 409); await call(env, '/photos-clear', {}); env.KV.list = ls; assert.ok(![...env.m.keys()].some(k => k.startsWith('photo:')));
    await call(env, '/photos', { data });
    answer = b => find.test(b) ? say('<say>看到了</say>') : say('<photos/>');
    const r = await call(env, '/wake', {}); assert.equal(r.result, 'sent'); assert.equal(r.photos, 1); assert.equal((await call(env, '/photos')).list.length, 0);
    await call(env, '/photos', { data }); await call(env, '/erase', {}); assert.ok(![...env.m.keys()].some(k => k.startsWith('photo')));
  }
});
test('健康小结：单独的钥匙、重叠只算一次、看不懂就说、加密存放、醒来看得到', async () => {
  const b = { sleep: '睡眠\n核心\n深度\n清醒\n睡眠', sleep_start: '2026年12月22日 02:00\n2026年12月23日 01:00\n2026年12月23日 03:00\n2026年12月23日 05:00\n2026年12月23日 02:00', sleep_end: '2026年12月22日 09:00\n2026年12月23日 03:00\n2026年12月23日 05:00\n2026年12月23日 05:20\n2026年12月23日 06:40', steps: '1,200 步\n7000', exercise: '12 分钟', heart: ['58', '62'] };
  assert.deepEqual(readHealth(b), { lines: ['最近一次睡眠共 5 小时 40 分（01:00 入睡，06:40 最后一次醒来）', '从昨天到现在走了 8200 步', '从昨天到现在锻炼 12 分钟', '静息心率约 60 次/分'], bad: [] });
  assert.deepEqual(readHealth({ sleep: 'x', steps: 'abc', exercise: '' }), { lines: [], bad: ['睡眠：三项条数对不上（1 / 0 / 0）', '步数：abc'] });
  const t = Date.UTC(2026, 11, 23, 13, 5); for (const s of ['2026年12月23日 下午1:05', '2026-12-23T13:05:00+01:00', '2026/12/23 13:05', '23 Dec 2026 at 13:05', 'Dec 23, 2026 at 1:05\u202fPM']) assert.equal(whenOf(s), t, s);
  const env = mkEnv(); await call(env, '/sync', sync()); const { key } = await call(env, '/health');
  const post = (k, body) => worker.fetch(new Request('https://b.example/health?k=' + k, { method: 'POST', body: JSON.stringify(body) }), env);
  assert.equal((await worker.fetch(new Request('https://b.example/health?k=' + key), env)).status, 405);
  assert.equal((await post('bad', b)).status, 401); assert.equal((await call(env, '/log', undefined, key)).status, 401);   // 健康钥匙进不了别的接口
  assert.match(await (await post(key, b)).text(), /收到了[\s\S]*8200/); assert.ok(!env.m.get('health').includes('8200'));
  let body; mockApi((u, o) => { body = o.body; return reply('<rest/>'); }); await call(env, '/wake', {}); assert.match(body, /身体小结[\s\S]*5 小时 40 分/);
  await call(env, '/health-clear', {}); await call(env, '/wake', {}); assert.ok(!body.includes('身体小结'));
});
const webSync = () => { const b = sync(); b.plan.web = true; b.snapshot.api.url = 'https://api.openai.com/v1/chat/completions'; return b; };
test('上网：一天一次、步数有上限、来源跟着页走、读网页不占每日 token', async () => {
  const env = mkEnv(), seen = []; await call(env, '/sync', webSync());
  mockApi((u, o) => { const b = JSON.parse(o.body); seen.push([u, b]); if (!/responses$/.test(u)) return reply('<rest/>');
    return Response.json({ status: 'completed', output: [{ type: 'web_search_call', action: { type: 'search', queries: ['雪为什么安静'] } }, { type: 'web_search_call', action: { type: 'open_page', url: 'https://a.example/x' } },
      { type: 'message', content: [{ type: 'output_text', text: '<page title="雪">雪会吸声。 ([A 站](https://a.example/x?utm_source=openai))</page><say>雪会吸声 ([A 站](https://a.example/x))</say>', annotations: [{ type: 'url_citation', url: 'https://a.example/x?utm_source=openai', title: 'A' }] }] }], usage: { input_tokens: 20000, output_tokens: 500 } }); });
  const r = await call(env, '/wake', {}); assert.equal(r.result, 'sent'); assert.ok(Math.abs(r.cost - 0.135) < 1e-9);
  const b = seen[0][1]; assert.equal(seen[0][0], 'https://api.openai.com/v1/responses'); assert.equal(b.max_tool_calls, 4); assert.equal(b.store, false); assert.equal(b.max_output_tokens, 6000); assert.match(b.input, /上网看看/);
  const p = (await call(env, '/pages?fid=f1')).list[0]; assert.equal(p.text, '雪会吸声。'); assert.deepEqual(p.src, [{ title: 'A 站', url: 'https://a.example/x' }]);
  assert.equal((await call(env, '/inbox')).messages[0].text, '雪会吸声');
  const g = await call(env, '/log'); assert.deepEqual(g.log[0].web, ['雪为什么安静']); assert.ok(!env.m.get('log').includes('安静')); assert.ok(g.usage.used < 3000);
  await call(env, '/wake', {}); assert.match(seen[1][0], /chat\/completions$/); assert.ok(!JSON.stringify(seen[1][1]).includes('上网看看')); assert.match(JSON.stringify(seen[1][1]), /上网查了「雪为什么安静」/);
});
test('上网被拒绝就照常醒来；非官方接口、关了开关、花得太快都不上网', async () => {
  let urls = []; const go = async b => { const env = mkEnv(); urls = []; await call(env, '/sync', b); await call(env, '/wake', {}); return (await call(env, '/log')).log[0]; };
  mockApi(u => { urls.push(u); return /responses$/.test(u) ? new Response('no tool sk-secret', { status: 400 }) : reply('<note>嗯</note>'); });
  const r = await go(webSync()); assert.equal(r.result, 'pass'); assert.equal(r.note, '嗯'); assert.match(r.detail, /没能上网/); assert.ok(!r.detail.includes('sk-secret')); assert.equal(urls.length, 2);
  const off = webSync(); off.plan.web = false; await go(off); assert.equal(urls.length, 1);
  const other = sync(); other.plan.web = true; await go(other); assert.equal(urls.length, 1);
  const use = { day: '2026-12-10', webDay: '', cost: 1, monthly: 10, price: [5, 30] };
  assert.equal(webOk(use, 7000), true); assert.equal(webOk({ ...use, cost: 5 }, 7000), false); assert.equal(webOk({ ...use, webDay: use.day }, 7000), false); assert.equal(webOk({ ...use, day: '2026-12-31', cost: 9.9 }, 7000), false);
});
test('每月金额上限：到了就不调用，停用再启用不会从头算', async () => {
  const env = mkEnv(), b = sync(); b.plan.monthly = 1; b.plan.budget = 1000000; let n = 0; await call(env, '/sync', b);
  mockApi(() => { n++; return Response.json({ choices: [{ message: { content: '<rest/>' } }], usage: { prompt_tokens: 100000, completion_tokens: 15000 } }); });
  assert.equal((await call(env, '/wake', {})).cost, 0.95);
  assert.equal((await call(env, '/wake', {})).result, 'budget'); assert.equal(n, 1);
  await call(env, '/erase', {}); await call(env, '/sync', b); assert.equal((await call(env, '/wake', {})).result, 'budget');
  b.plan.price = [0, 1]; assert.equal((await call(env, '/sync', b)).status, 400);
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
test('醒来的说法：不提有没有来消息、记录并列写、选项换顺序、窗外的词条', async () => {
  const base = sync().snapshot, now = at('2026-12-26T09:03:00Z'), s = { ...base, lastTs: now - 7200000, at: now - 60000 };
  const past = [{ at: 4, result: 'error', detail: 'x' }, { at: 3, result: 'pass' }, { at: 2, result: 'pass', wrote: [{ title: '雪' }] }, { at: 1, result: 'sent', wrote: [{ title: '海' }], note: '嗯' }];
  const P = (n = now, o = {}, k = 'cron') => buildPrompt(s, [], k, n, past, { list: [] }, o), p = P(), tail = p.slice(p.indexOf('【醒来】'));
  assert.ok(!/没有给你发消息|没有发消息|上一次说话/.test(tail)); assert.ok(tail.includes('10:03')); assert.ok(p.includes('上一次说话大约是 2 小时前'));
  assert.ok(p.includes('在工作区写了「海」，给U发了消息；你记了一句：嗯')); assert.ok(p.includes('] 休息了')); assert.ok(p.includes('] 在工作区写了「雪」\n')); assert.ok(p.includes('] 技术故障')); assert.ok(!p.includes('没有发消息'));
  const opts = x => x.slice(x.indexOf('什么都不做：')).split('\n').filter(l => l.startsWith('· ')).map(l => l.slice(0, 5)), O = Array.from({ length: 400 }, (_, i) => opts(P(now + i * 61000)));
  assert.deepEqual(opts(P()), O[0]); assert.ok(O.every(x => x.length === O[0].length && [...x].sort().join() === [...O[0]].sort().join()));
  for (const f of ['· 找U说', '· 什么都', '· 写点什']) { const n = O.filter(x => x[0] === f).length; assert.ok(n > 40 && n < 160, f + n); }
  assert.ok(!p.includes('【窗外】')); assert.ok(P(now, { win: [{ title: '银杏', text: '一种树' }] }).includes('- 银杏：一种树'));
});
test('窗外：从同步来的一批里抽三条，每次不同；没有就照常醒来', async () => {
  const env = mkEnv(), S = sync(); let body; S.snapshot.win = Array.from({ length: 12 }, (_, i) => ({ title: '词' + i, text: '介绍'.repeat(300) })).concat([null, { title: 1 }]); await call(env, '/sync', S);
  mockApi((u, o) => { body = JSON.parse(o.body).messages.map(m => m.content).join('\n'); return reply('<rest/>'); });
  const got = async t => { const real = Date.now; Date.now = () => t; try { assert.equal((await call(env, '/wake', {})).result, 'pass'); } finally { Date.now = real; } return [...body.slice(body.indexOf('【窗外】'), body.indexOf('【醒来】')).matchAll(/^- (.+?)：/gm)].map(x => x[1]); };
  const A = []; for (let i = 0; i < 6; i++) A.push(await got(Date.now() + i * 3600000));
  assert.ok(A.every(x => x.length === 3 && new Set(x).size === 3)); assert.ok(new Set(A.map(String)).size > 3); assert.ok(body.length < 3000);
  assert.ok(!(await env.KV.get('snapshot')).includes('词1'));
  S.snapshot.win = []; await call(env, '/sync', S); const r = await call(env, '/wake', {}); assert.equal(r.result, 'pass'); assert.ok(!body.includes('【窗外】'));
  const raw = await env.KV.get('log'), L = (await call(env, '/log')).log; assert.ok(!/词\d/.test(raw)); assert.deepEqual(L[0].win, []); assert.deepEqual(L.slice(1, 7).map(x => x.win).sort(), A.sort());
  assert.ok(!/词\d/.test(body));                          // 给 TA 的过往记录里不提放过什么
});
test('选择不联系：不留消息、不推送、当天不再叫', async () => {
  const env = mkEnv(); let n = 0; await call(env, '/sync', sync());
  mockApi((u, o) => { n++; assert.match(o.body, /由你自己决定/); return reply('<pass/>'); });
  await runCron(env, at('2026-12-23T09:00:00Z')); await runCron(env, at('2026-12-23T09:05:00Z'));
  assert.equal(n, 1);
  assert.equal((await call(env, '/inbox')).messages.length, 0);
  assert.equal((await call(env, '/log')).log[0].result, 'pass');
});
test('醒来的留言：加密存放，你看得到，TA 下次醒来也知道', async () => {
  const env = mkEnv(); let body; await call(env, '/sync', sync());
  mockApi((u, o) => { body = o.body; return reply('<note>让你多睡会儿</note>'); });
  await call(env, '/wake', {});
  assert.ok(!env.m.get('log').includes('多睡')); assert.equal((await call(env, '/log')).log[0].note, '让你多睡会儿');
  await call(env, '/wake', {}); assert.match(body, /\] 你记了一句：让你多睡会儿/);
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
  const R = { openai: { choices: [{ message: { content: '<say>在想你</say>' } }] }, anthropic: { content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '<say>在想你</say>' }] }, gemini: { candidates: [{ content: { parts: [{ text: 'x', thought: true }, { text: '<say>在想你</say>' }] } }] } };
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
  assert.equal((await call(env, '/wake', {})).tok, 5200); assert.equal(sent.max_tokens, 4000);
  assert.equal((await call(env, '/log')).usage.used, 5200); assert.deepEqual((await call(env, '/log')).log[0].day, { n: 5200, used: 5200, max: 9000 });
  b.plan.budget = 8300; await call(env, '/sync', b);   // 剩 3100：放得下输出、放不下输入
  assert.equal((await call(env, '/wake', {})).result, 'budget'); assert.equal(n, 1);
  b.plan.budget = 100; assert.equal((await call(env, '/sync', b)).status, 400);
});
test('收了费的失败不重试；参数名被拒会换一个', async () => {
  const env = mkEnv(); let n = 0; await call(env, '/sync', sync());
  mockApi(() => { n++; return Response.json({ choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 4000 } }); });
  for (let i = 0; i < 3; i++) await runCron(env, at('2026-12-23T09:00:00Z') + i * 300000);
  assert.equal(n, 1);
  mockApi(() => { throw new DOMException('t', 'TimeoutError'); }); const before = (await call(env, '/log')).usage.used;
  assert.equal((await call(env, '/wake', {})).billed, true); assert.ok((await call(env, '/log')).usage.used >= before + 4000);
  const bodies = [];
  mockApi((u, o) => { bodies.push(JSON.parse(o.body)); return bodies.length === 1 ? new Response("use 'max_completion_tokens'", { status: 400 }) : reply('<pass>x</pass>'); });
  assert.equal((await call(env, '/wake', {})).result, 'pass'); assert.equal(bodies[1].max_completion_tokens, 4000); assert.equal(bodies[1].max_tokens, undefined);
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
test('和朋友聊：来回有上限、朋友看不到私事、记录加密、一周最多三次', async () => {
  const env = mkEnv(), b = sync(); env.FAST = 1; b.snapshot.sys = '秘密人设'; b.snapshot.pal = { fid: 'p1', name: '小克', sys: '', price: [4, 20], api: { fmt: 'anthropic', url: 'https://pal.example/v1/messages', model: 'claude-opus-5-5', key: 'sk-pal' } };
  assert.equal((await call(env, '/sync', { ...b, snapshot: { ...b.snapshot, pal: { ...b.snapshot.pal, price: [0, 1] } } })).status, 400); assert.equal((await call(env, '/sync', b)).status, 200);
  const vec = [], pal = []; let mode = 'on', fail = false;
  mockApi((u, o) => { const j = JSON.parse(o.body);
    if (u.includes('pal.example')) { pal.push(j); return fail ? new Response('bad key', { status: 401 }) : Response.json({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '回' + pal.length }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100 } }); }
    const t = j.messages[j.messages.length - 1].content; vec.push(t);
    return reply(t.includes('【醒来】') ? (t.includes('<friend>') ? '<friend>你好呀</friend>' : '<rest/>') : t.includes('先聊到这里') ? '<page title="聊天">记一点</page><note>聊得不错</note>' : mode === 'stop' ? '<rest/>' : '<friend>接着说</friend>'); });
  const r = await call(env, '/wake', {}); assert.equal(r.result, 'pass'); assert.equal(r.chat, 6); assert.equal(pal.length, 3); assert.equal(vec.length, 4); assert.equal(r.detail, '');
  assert.ok(!JSON.stringify(pal).includes('秘密人设') && !JSON.stringify(pal).includes('晚安')); assert.deepEqual(pal[0].output_config, { effort: 'low' }); assert.equal(pal[0].max_tokens, 2000);
  const got = await call(env, '/pages?fid=f1'); assert.deepEqual(got.chats[0].turns.map(t => t.p), [0, 1, 0, 1, 0, 1]); assert.equal(got.list[0].title, '聊天'); assert.ok(!env.m.get('chats:f1').includes('你好'));
  assert.ok((await call(env, '/log')).usage.cost >= 3 * (1000 * 4 + 100 * 20) / 1e6);
  mode = 'stop'; assert.equal((await call(env, '/wake', {})).chat, 2); assert.match(pal[3].messages[0].content, /你们上次聊的/); assert.match(pal[3].messages[0].content, /现在是 \d{4}年.*当地时间.*上次聊天是/); assert.match(vec[1], /现在是 \d{4}年.*U的当地时间/); assert.match(vec[4], /上次（/);
  fail = true; const bad = await call(env, '/wake', {}); assert.equal(bad.result, 'pass'); assert.equal(bad.chat, undefined); assert.match(bad.detail, /401/); assert.ok(env.m.has('palhold')); assert.equal((await call(env, '/pages?fid=f1')).chats.length, 2);
  fail = false; await call(env, '/wake', {}); vec.length = 0; await call(env, '/wake', {}); assert.ok(!vec[0].includes('<friend>'));   // 一周三次用完，不再提
  await call(env, '/erase', {}); assert.deepEqual([...env.m.keys()].filter(k => k !== 'usage' && k !== 'vapid'), []);
});
test('音乐中转：要钥匙、只去名单里的地方、跳转也查、换请求头', async () => {
  const env = mkEnv(), key = (await call(env, '/relay-key')).key, seen = []; let loc = '';
  mockApi((u, o) => { seen.push([u, o]); return loc ? new Response('', { status: 302, headers: { location: loc } }) : new Response('{"code":200}', { headers: { 'content-type': 'application/json', 'set-cookie': 'MUSIC_U=abc; Path=/' } }); });
  const go = (u, o = {}, k = key) => worker.fetch(new Request('https://b.example/relay?k=' + encodeURIComponent(k) + '&u=' + encodeURIComponent(u), o), env);
  assert.equal((await go('https://music.163.com/api/x', {}, 'bad')).status, 403); assert.equal((await go('https://evil.example/')).status, 403); assert.equal((await go('http://music.163.com/')).status, 403); assert.equal(seen.length, 0);
  assert.notEqual(key, (await call(env, '/health')).key);
  const r = await go('https://music.163.com/api/x', { method: 'POST', body: 'a=1', headers: { 'X-IB-Cookie': 'os=pc', 'X-IB-Referer': 'https://music.163.com/', 'Content-Type': 'application/x-www-form-urlencoded', 'Accept-Language': 'zh-CN', Origin: 'https://a.example', Authorization: 'secret' } });
  assert.equal(seen[0][1].headers.get('accept-language'), 'zh-CN'); assert.equal(seen[0][1].headers.get('origin'), null); assert.equal(seen[0][1].headers.get('x-ib-cookie'), null); assert.equal(seen[0][1].headers.get('referer'), 'https://music.163.com/');
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-ib-set-cookie'), 'MUSIC_U=abc; Path=/'); assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.equal(seen[0][1].headers.get('cookie'), 'os=pc'); assert.equal(seen[0][1].headers.get('authorization'), null);
  loc = 'https://evil.example/x'; assert.equal((await go('https://graph.qq.com/a')).status, 502); assert.equal(seen.length, 2);
  const m = await go('https://graph.qq.com/a', { headers: { 'X-IB-Redirect': 'manual' } }); assert.equal(m.headers.get('x-ib-status'), '302'); assert.equal(m.headers.get('x-ib-location'), loc);
  const pre = await worker.fetch(new Request('https://b.example/relay', { method: 'OPTIONS', headers: { 'Access-Control-Request-Headers': 'x-ib-cookie' } }), env); assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-headers'), 'x-ib-cookie');
});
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

test('自动备份：只存取，别的设备不能盖，旧块在目录写成后才删', async () => {
  const env = mkEnv(), id = 'a'.repeat(22), id2 = 'b'.repeat(22), H = { Authorization: 'Bearer ' + TOKEN };
  const put = (i, b, h = H) => worker.fetch(new Request('https://b.example/bk/' + i, { method: 'POST', headers: h, body: b }), env);
  const ix = o => ({ dev: 'd1', salt: 's', iter: 1, body: 'x', ...o });
  assert.equal((await call(env, '/bk')).bk, null);
  assert.equal((await put(id, new Uint8Array([1, 2, 255]), {})).status, 401);
  assert.equal((await put(id, new Uint8Array([1, 2, 255]))).status, 200);
  assert.deepEqual([...new Uint8Array(await (await worker.fetch(new Request('https://b.example/bk/' + id, { headers: H }), env)).arrayBuffer())], [1, 2, 255]);
  assert.equal((await put('../plan', 'x')).status, 404);
  assert.equal((await call(env, '/bk-index', { dev: 'd1' })).status, 400);
  assert.equal((await call(env, '/bk-index', ix())).status, 200);
  assert.equal((await call(env, '/bk-index', ix({ dev: 'd2' }))).status, 409);
  await put(id2, 'y');
  assert.equal((await call(env, '/bk-index', ix({ dev: 'd2', take: true, drop: [id, 'plan', '../x'] }))).status, 200);
  assert.deepEqual((await call(env, '/bk-ids')).ids, [id2]);
  env.m.set('plan', '{}');
  assert.equal((await call(env, '/bk-clear', {})).more, false);
  assert.deepEqual([...env.m.keys()], ['plan']);
});

test('第二位：自己的时间、资料、工作区；不带第一位的私事；月度合算、每日分开；停掉不影响第一位', async () => {
  const env = mkEnv(), two = sync('anthropic'); two.snapshot = { ...two.snapshot, fid: 'f2', name: '乙', sys: '乙的人设', win: [{ title: '灯塔', text: '海边的灯' }] }; two.plan = { ...two.plan, times: ['11:00'], price: [4, 20] };
  const bodies = []; let say = '<say>第一位说的</say>';
  mockApi((u, o) => { if (/push/.test(u)) return new Response('', { status: 201 }); bodies.push(o.body); return JSON.parse(o.body).max_tokens && !/"stream"/.test(o.body) ? Response.json({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '<page title="窗">灯塔。</page><note>看了会儿</note>' }], usage: { input_tokens: 1000, output_tokens: 100 } }) : Response.json({ choices: [{ message: { content: say } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }); });
  await call(env, '/sync', sync()); const first = env.m.get('snapshot'); assert.equal((await call(env, '/sync2', two)).pages, 0); assert.equal(env.m.get('snapshot'), first);
  const key = (await call(env, '/health')).key; await worker.fetch(new Request('https://b.example/health?k=' + key, { method: 'POST', body: JSON.stringify({ steps: '4321' }) }), env); await worker.fetch(new Request('https://b.example/seen?app=X&k=' + key), env);
  await call(env, '/wake', {}); assert.match(bodies[0], /4321/);
  const r = await call(env, '/wake2', {}); assert.equal(r.result, 'pass'); assert.equal(r.fid, 'f2');
  assert.match(bodies[1], /乙的人设/); assert.match(bodies[1], /灯塔：海边的灯/); assert.doesNotMatch(bodies[1], /4321|第一位说的|<look|<friend|<photos/);
  assert.equal((await call(env, '/pages?fid=f2')).list[0].title, '窗'); assert.equal((await call(env, '/pages?fid=f1')).list.length, 0);
  const u = JSON.parse(env.m.get('usage')); assert.deepEqual([u.used, u.used2], [1100, 1100]); assert.ok(Math.abs(u.cost - (.008 + .006)) < 1e-9);
  await runCron(env, at('2027-01-05T09:03:00Z')); await runCron(env, at('2027-01-05T10:03:00Z')); await runCron(env, at('2027-01-05T10:08:00Z'));
  assert.deepEqual((await call(env, '/log')).log.slice(0, 2).map(x => x.fid), ['f2', 'f1']); assert.equal((await call(env, '/log')).log.length, 4);
  await call(env, '/off2', {}); assert.equal((await call(env, '/pages?fid=f2')).list.length, 2); await runCron(env, at('2027-01-06T10:03:00Z')); assert.equal((await call(env, '/log')).log.length, 4); assert.ok(env.m.get('plan'));
  await call(env, '/sync2', two); await call(env, '/erase', {}); assert.ok(!env.m.get('plan2') && !env.m.get('snapshot2'));
});
test('第二位：两位同一时刻到点，日志和花费都在；第一位出故障也叫第二位', async () => {
  const env = mkEnv(), two = sync(); two.snapshot = { ...two.snapshot, fid: 'f2', api: { ...two.snapshot.api, key: 'k2' } }; await call(env, '/sync', sync()); await call(env, '/sync2', two);
  mockApi((u, o) => o.headers.Authorization === 'Bearer k2' ? reply('<rest/>') : new Response('no', { status: 500 }));
  await runCron(env, at('2027-01-05T09:03:00Z')); assert.deepEqual((await call(env, '/log')).log.map(x => [x.fid, x.result]), [['f2', 'pass'], ['f1', 'error']]);
});

test('窗外：两位、几次之间都不重复，看完一批才从最早的重来', async () => {
  const env = mkEnv(), win = Array.from({ length: 12 }, (_, i) => ({ title: '词' + i, text: '内容' + i })), a = sync(), b = sync(); a.snapshot.win = b.snapshot.win = win; b.snapshot = { ...b.snapshot, fid: 'f2' };
  await call(env, '/sync', a); await call(env, '/sync2', b); mockApi(() => reply('<rest/>'));
  for (const p of ['/wake', '/wake2', '/wake', '/wake2', '/wake']) await call(env, p, {});
  const W = (await call(env, '/log')).log.map(r => r.win).reverse(); assert.equal(new Set(W.slice(0, 4).flat()).size, 12); assert.deepEqual([...W[4]].sort(), [...W[0]].sort());
});

test('上网：Claude 用自带的搜索，来源跟着页走，暂停会接着问，两位各算各的一次', async () => {
  const env = mkEnv(), two = sync('anthropic'); two.plan = { ...two.plan, web: true, price: [4, 20] }; two.snapshot = { ...two.snapshot, fid: 'f2', api: { ...two.snapshot.api, url: 'https://api.anthropic.com/v1/messages' } };
  await call(env, '/sync', webSync()); assert.equal((await call(env, '/sync2', two)).web, true); const seen = []; let bad = false;
  mockApi((u, o) => { const b = JSON.parse(o.body); seen.push(b); if (bad) return b.tools ? new Response('web search is not enabled', { status: 400 }) : Response.json({ content: [{ type: 'text', text: '<rest/>' }] });
    if (!b.tools) return Response.json({ content: [{ type: 'text', text: '<rest/>' }], usage: { input_tokens: 10, output_tokens: 1 } });
    if (b.messages.length === 1) return Response.json({ stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: '灯塔 历史' } }], usage: { input_tokens: 5000, output_tokens: 100, server_tool_use: { web_search_requests: 1 } } });
    return Response.json({ stop_reason: 'end_turn', content: [{ type: 'web_search_tool_result', tool_use_id: 's1', content: [] }, { type: 'text', text: '<page title="窗">灯塔' }, { type: 'text', text: '很老。', citations: [{ type: 'web_search_result_location', url: 'https://a.example/l', title: 'L' }] }, { type: 'text', text: '</page>' }], usage: { input_tokens: 9000, output_tokens: 200 } }); });
  const r = await call(env, '/wake2', {}); assert.equal(r.result, 'pass'); assert.ok(Math.abs(r.cost - (14000 * 4 + 300 * 20) / 1e6 - .01) < 1e-9);
  assert.equal(seen[0].max_tokens, 6000); assert.deepEqual(seen[0].tools.map(t => t.max_uses), [2, 2]); assert.match(seen[0].messages[0].content, /最多搜索 2 次、打开网页 2 次/); assert.match(seen[0].messages[0].content, /连同思考最多 6000/); assert.equal(seen[1].messages[1].role, 'assistant');
  const p = (await call(env, '/pages?fid=f2')).list[0]; assert.equal(p.text, '灯塔很老。'); assert.deepEqual(p.src, [{ title: 'L', url: 'https://a.example/l' }]); assert.deepEqual((await call(env, '/log')).log[0].web, ['灯塔 历史']);
  await call(env, '/wake2', {}); assert.ok(!seen[2].tools && seen[2].max_tokens === 4000); const u = JSON.parse(env.m.get('usage')); assert.ok(u.webDay2 && !u.webDay);
  env.m.delete('usage'); bad = true; const f = await call(env, '/wake2', {}); assert.equal(f.result, 'pass'); assert.match(f.detail, /没能上网/);
});

test('互为朋友：第二位醒来找的是第一位，不会找自己；记得对方起头的那次；次数合算；只叫醒一位', async () => {
  const env = mkEnv(), a = sync(), b = sync('anthropic'); a.snapshot.name = '甲'; Object.assign(b.snapshot, { fid: 'f2', name: '乙', sys: '乙的人设' }); a.snapshot.api.key = 'ka'; b.snapshot.api.key = 'kb';
  a.snapshot.pal = { fid: 'f2', name: '乙', sys: '乙的人设', price: [4, 20], api: b.snapshot.api }; b.snapshot.pal = { fid: 'f1', name: '甲', sys: '甲的人设', price: [5, 30], api: a.snapshot.api };
  await call(env, '/sync', a); await call(env, '/sync2', b); env.FAST = 1; const log = []; let first = '<friend>从雪聊起</friend>';
  mockApi((u, o) => { const t = o.body, who = o.headers['x-api-key'] ? '乙' : '甲', T = /【醒来】/.test(t) ? first : /轮到你了。只写/.test(t) ? '嗯，雪很静' : '<rest/>'; log.push([who, t]); return who === '乙' ? Response.json({ content: [{ type: 'text', text: T }], usage: { input_tokens: 9, output_tokens: 9 } }) : reply(T); });
  first = '<rest/>'; await call(env, '/wake', {}); assert.deepEqual(log.map(x => x[0]), ['甲']); await call(env, '/wake2', {}); assert.deepEqual(log.map(x => x[0]), ['甲', '乙']);
  assert.match(log[1][1], /和甲聊聊/); assert.doesNotMatch(log[1][1], /和乙聊聊/);
  first = '<friend>从雪聊起</friend>'; await call(env, '/wake', {}); log.length = 0; await call(env, '/wake2', {}); assert.match(log[0][1], /甲：从雪聊起／你：嗯，雪很静/); assert.deepEqual(log.map(x => x[0]), ['乙', '甲', '乙']); assert.match(log[1][1], /甲的人设/); assert.doesNotMatch(log[1][1], /乙的人设|晚安/);
  assert.equal((await call(env, '/pages?fid=f1')).chats.length, 1); assert.equal((await call(env, '/pages?fid=f2')).chats.length, 1);
  await call(env, '/wake', {}); log.length = 0; await call(env, '/wake2', {}); assert.equal(log.length, 1); assert.doesNotMatch(log[0][1], /和甲聊聊/);
});
