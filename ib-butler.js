/* IB 管家 · 应用这一侧
   设置卡在 API → Presence；负责把 TA 的资料同步给你自己的管家（butler/worker.js）、开启手机通知、把 TA 主动发来的话收进聊天。
   设置只存本机 localStorage，不进备份。和 index.html 分开放，方便以后更新 IB 本体。 */
(function(){'use strict';
var LS='ib_butler',S=load(),busy=false,lastPull=0;
function load(){var o={};try{o=JSON.parse(localStorage.getItem(LS)||'{}')||{}}catch(e){}
  return Object.assign({on:false,url:'',token:'',fid:'',times:['10:00','21:30'],since:0,mark:'',syncAt:0,seen:[],logAt:0,wk:[],budget:40000},o)}
function save(){try{localStorage.setItem(LS,JSON.stringify(S))}catch(e){}}
function el(id){return document.getElementById(id)}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
async function api(path,body){
  var r;try{r=await fetch(S.url+path,{method:body===undefined?'GET':'POST',headers:Object.assign({Authorization:'Bearer '+S.token},body===undefined?{}:{'Content-Type':'application/json'}),body:body===undefined?undefined:JSON.stringify(body)})}
  catch(e){throw new Error('连不上管家，检查地址和网络')}
  var j={};try{j=await r.json()}catch(e){}
  if(!r.ok)throw new Error(j.error||('管家返回 HTTP '+r.status));
  return j}
function cfgOf(id){return _cfgs.concat(_archived||[]).find(function(c){return c.id===id})}

/* ── 同步资料 ── */
async function snapshot(cfg){
  var prov=PROVIDERS[cfg.provider]||PROVIDERS.custom,url=(cfg.endpoint||prov.endpoint||'').trim(),fmt=_cfgFmtM(cfg);
  if(fmt==='openai'&&_zpM(cfg,url))url=_oaiUrlM(url);
  var about=await loadAbout(),seal=cfg.sealTimestamp||0;
  var all=(await dbGetByIndex('chatMessages','byFriend',cfg.id)).filter(function(m){return !m.threadId&&!m.callFold&&!m.mark&&!m.nb&&(m.timestamp||0)>seal&&(m.role==='user'||m.role==='assistant')}).sort(function(a,b){return (a.timestamp||0)-(b.timestamp||0)});
  var recent=all.slice(-20).map(function(m){return {me:m.role==='user',ts:m.timestamp||0,text:String(m.content||(m.voice?'[语音消息]':'')).replace(/<ws_[^>]*>/g,'').trim().slice(0,500)}}).filter(function(m){return m.text});
  var keep=window._ibMemSelM,c;/* 拼资料会改这个全局，用完还回去，不影响正在进行的聊天 */
  try{c=await _hbCtxFor(cfg,recent.slice(-6).map(function(m){return m.text}).join('\n').slice(-800),{noInstr:true})}finally{window._ibMemSelM=keep}
  return {fid:cfg.id,name:cfgName(cfg),user:(about&&about.name)||'',tz:Intl.DateTimeFormat().resolvedOptions().timeZone,at:Date.now(),
    lastTs:all.length?all[all.length-1].timestamp:0,sys:c.sys||'',tail:c.tail||'',recent:recent,
    api:{fmt:fmt,url:url,model:(cfg.model||prov.model||'').trim(),key:cfg.apiKey||''}}}
async function sync(){
  var cfg=cfgOf(S.fid);if(!cfg)throw new Error('先选一位 TA');
  if(!cfg.apiKey)throw new Error('这位 TA 还没填 API Key');
  var snap=await snapshot(cfg);
  var ret=await api('/sync',{plan:{on:true,times:S.times,tz:snap.tz,since:S.since,budget:S.budget},snapshot:snap});
  var lm=await dbLastByFriend(cfg.id);S.mark=mark(cfg,(lm&&lm.timestamp)||0);S.syncAt=Date.now();save();return ret}
function mark(cfg,ts){return [cfg.id,ts,cfg.model,cfg.endpoint,String(cfg.systemPrompt||'').length].join('|')}
async function autoSync(gap){
  if(!S.on||busy||_sending||Date.now()-S.syncAt<gap)return;
  busy=true;try{var cfg=cfgOf(S.fid);if(cfg){var lm=await dbLastByFriend(cfg.id);
    if(mark(cfg,(lm&&lm.timestamp)||0)!==S.mark||Date.now()-S.syncAt>21600000)await sync()}}catch(e){S.syncAt=Date.now()-gap+60000}finally{busy=false}}

/* ── 收消息 ── */
var pulling=null;
function pull(force){if(!S.on||(!force&&Date.now()-lastPull<60000))return Promise.resolve(0);
  if(!pulling)pulling=pull0().finally(function(){pulling=null});return pulling}
async function pull0(){
  lastPull=Date.now();var list=(await api('/inbox')).messages||[],ack=[],n=0,last=null;
  for(var i=0;i<list.length;i++){var m=list[i],cfg=cfgOf(m.fid);if(!cfg)continue;
    if(S.seen.indexOf(m.id)<0){
      var am={id:m.id,role:'assistant',content:m.text,friendId:cfg.id,senderName:cfgName(cfg),timestamp:m.ts,proactive:true};
      await dbPut('chatMessages',am);S.seen=S.seen.concat(m.id).slice(-200);save();n++;last=cfg;show(cfg,am)}
    ack.push(m.id)}
  if(ack.length)await api('/ack',{ids:ack});
  try{await traces()}catch(e){}
  if(n){try{_friendsBump()}catch(e){}toast(cfgName(last)+' 给你发来'+(n>1?n+' 条消息':'一条消息'))}
  return n}
/* 没有发消息的那几次唤醒，在聊天里留一行小记录（标记行：不算消息，不会发给 TA） */
async function traces(){
  var log=(await api('/log')).log||[],done={},top=S.logAt;
  for(var i=0;i<log.length;i++){var r=log[i],k=r.key||('at '+r.at);if(done[k])continue;done[k]=1;/* 新的在前：同一次到点只看最后的结果 */
    if(r.at<=S.logAt)continue;top=Math.max(top,r.at);
    var id='msg_'+r.at+'_wk',cfg=cfgOf(r.fid||S.fid);if(!cfg)continue;/* 编号要以 msg_时间 开头：IB 按编号排先后 */
    var old=S.wk.find(function(x){return x[0]===k});if(old){await dbDelete('chatMessages',old[1]);S.wk=S.wk.filter(function(x){return x!==old})}
    if(r.result==='sent')continue;S.wk=S.wk.concat([[k,id]]).slice(-20);
    var line=hm(r.at)+' · '+outcome(r,cfgName(cfg)),am={id:id,role:'user',content:'[管家记录] '+line,friendId:cfg.id,timestamp:r.at,mark:{app:'butler',kind:'butler',label:line.slice(0,140),data:{key:k,at:r.at,result:r.result,note:r.note||'',tok:r.tok||0,model:r.model||''}}};/* data：给以后的工作区读 */
    await dbPut('chatMessages',am);show(cfg,am)}
  if(top!==S.logAt){S.logAt=top;save()}}
function hm(t){var d=new Date(t);return pad2(d.getHours())+':'+pad2(d.getMinutes())}
function outcome(r,name){return r.result==='sent'?name+' 醒来，给你发了消息'+(r.detail?'（'+r.detail+'）':''):r.result==='pass'?name+' 醒来，这次没有找你'+(r.note?'，原因：「'+r.note+'」':'（没有写原因）'):r.result==='budget'?'今天的额度不够了，没有叫醒 '+name:'技术故障，没能叫醒 '+name+(r.detail?'：'+String(r.detail).slice(0,60):'')}
function show(cfg,am){try{
  if(!_activeCfg||_activeCfg.id!==cfg.id||_activeThread||_msgs.some(function(x){return x.id===am.id}))return;
  var prev=_msgs[_msgs.length-1]||null;if(prev&&(prev.timestamp||0)>am.timestamp)return;/* 后面已经聊过了：下次打开对话时按时间归位 */
  _msgs.push(am);var bx=convEl('cv-msgs');bx.appendChild(buildMsgEl(am,prev));bx.scrollTop=bx.scrollHeight}catch(e){}}

/* ── 手机通知 ── */
async function subscribe(){
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||typeof Notification==='undefined')throw new Error('这里收不到推送。iPhone 要先把 IB 添加到主屏幕，再从主屏幕图标打开');
  if(await Notification.requestPermission()!=='granted')throw new Error('没有通知权限，请在系统设置里允许');
  var hello=await api('/hello'),reg=await navigator.serviceWorker.ready,old=await reg.pushManager.getSubscription();
  var key=Uint8Array.from(atob(hello.vapid.replace(/-/g,'+').replace(/_/g,'/')),function(c){return c.charCodeAt(0)});
  if(old&&(!old.options.applicationServerKey||String(new Uint8Array(old.options.applicationServerKey))!==String(key))){await old.unsubscribe();old=null}
  var sub=old||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  await api('/subscribe',sub.toJSON());
  var r=await api('/test-push',{});if(!r.sent)throw new Error('订阅好了，但测试通知没发出去：'+r.error)}

/* ── 设置卡 ── */
function card(){
  var sec=el('sec-api-presence');if(!sec||el('bt-card'))return;
  var w=document.createElement('div');w.id='bt-card';
  w.innerHTML='<div class="sec-label">管家 — 关掉 IB 也能叫醒 TA</div><div class="card">'
   +'<div class="tog"><div class="tog-m"><div class="tog-t">启用管家</div><div class="tog-s">每天到点，由你自己部署的云端管家去叫醒 TA，TA 自己决定要不要找你；不想说话时不会打扰你，只在聊天里留一行记录和原因。每次叫醒都会调用一次 TA 的 API，选择不找你也算。开启后，TA 的 API Key、人设、记忆摘录和最近 20 条聊天会加密存到你自己的 Cloudflare。关掉时云端资料一并删除。</div></div><div class="sw2" id="bkr-on"></div></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>管家地址</label><input type="text" id="bkr-url" inputmode="url" autocapitalize="off" autocomplete="off" placeholder="https://ib-butler.xxx.workers.dev"></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>管家密码 <span class="lb-note">（和 Cloudflare 里的 BUTLER_TOKEN 一样）</span></label><input type="text" id="bkr-token" autocapitalize="off" autocomplete="off" spellcheck="false"><div style="margin-top:8px"><button type="button" class="btn" id="bkr-gen">生成并复制</button></div></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>叫醒谁</label><div class="sel"><select id="bkr-fid"></select></div></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>每天几点叫醒 <span class="lb-note">（24 小时制，用空格隔开，最多 12 个）</span></label><input type="text" id="bkr-times" placeholder="10:00 21:30"></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>每天最多用多少 token <span class="lb-note">（定时和手动一起算，不够就不叫醒）</span></label><input type="text" id="bkr-budget" inputmode="numeric" placeholder="40000"></div>'
   +'<p class="hint">会在设定时间后的几分钟内叫醒。改完上面的内容，点一次「保存并同步」。</p>'
   +'<div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" class="btn" id="bkr-save">保存并同步</button><button type="button" class="btn" id="bkr-push">开启手机通知</button><button type="button" class="btn" id="bkr-wake">现在叫醒一次</button><button type="button" class="btn" id="bkr-log">唤醒记录</button></div>'
   +'<p class="hint" id="bkr-st" style="margin-bottom:0;white-space:pre-line"></p></div>';
  sec.insertBefore(w,sec.firstChild);
  el('bkr-on').addEventListener('click',run(async function(){
    if(S.on){var gone=true;try{await api('/erase',{})}catch(e){gone=false;if(!await confirmDlg('云端没有响应（'+e.message+'）。只在本机停用的话，云端的管家可能还会继续叫醒 TA，资料也还在。确定只停用本机吗？','只停用本机'))return '没有停用。'}
      S.on=false;save();fill();return gone?'管家已停用，云端资料已删除。':'只停用了本机。要彻底停掉，请到 Cloudflare 删除这个 Worker 和它的 KV。'}
    return await enable()}));
  el('bkr-gen').addEventListener('click',run(async function(){
    if(S.on)throw new Error('管家正在使用中。要换密码，先停用管家');
    var t=Array.from(crypto.getRandomValues(new Uint8Array(24)),function(b){return ('0'+b.toString(16)).slice(-2)}).join('');el('bkr-token').value=t;S.token=t;save();
    try{await navigator.clipboard.writeText(t);return '密码已复制。部署管家时，粘贴到 BUTLER_TOKEN 那一栏。'}catch(e){return '密码已生成，请长按上面的框复制。'}}));
  el('bkr-save').addEventListener('click',run(enable));
  el('bkr-push').addEventListener('click',run(async function(){need();await subscribe();return '通知已开启，手机上应该弹出了一条管家的测试通知。'}));
  el('bkr-wake').addEventListener('click',run(async function(){need();say('正在叫醒 TA，可能要等一两分钟…');await sync();var r=await api('/wake',{});
    if(r.result==='error')throw new Error('没叫醒（技术问题，不是 TA 的意思）：'+r.detail);
    if(r.result==='budget')return '没有叫醒：今天的额度不够了。'+r.detail+'。';
    if(r.result==='pass'){await pull(true);return outcome({result:'pass',note:(((await api('/log')).log||[])[0]||{}).note},cfgName(cfgOf(S.fid)))}
    await pull(true);return '叫醒了，TA 给你发了消息，去聊天里看看。'+(r.detail?'\n'+r.detail:'')}));
  el('bkr-log').addEventListener('click',run(async function(){need();var g=await api('/log'),L=g.log;if(!L.length)return '还没有唤醒过。';
    return (g.usage?'今天已用 '+g.usage.used+' / '+g.usage.budget+' token\n':'')+L.slice(0,15).map(function(r){var d=new Date(r.at);return (d.getMonth()+1)+'/'+d.getDate()+' '+hm(r.at)+(r.kind==='manual'?'（手动）':'')+' · '+outcome(r,cfgName(cfgOf(r.fid||S.fid)||{provider:'custom'}))+(r.tok?' · '+(r.approx?'约 ':'')+r.tok+' token':'')+' · '+r.model}).join('\n')}));
  fill()}
function need(){if(!S.on)throw new Error('先点「保存并同步」启用管家')}
function say(t){el('bkr-st').textContent=t}
function run(fn){return async function(){if(busy){toast('上一步还没做完');return}busy=true;say('请稍等…');try{say(await fn())}catch(e){say('没成功：'+((e&&e.message)||e))}finally{busy=false}}}
async function enable(){
  var url=el('bkr-url').value.trim().replace(/\/+$/,''),token=el('bkr-token').value.trim(),fid=el('bkr-fid').value;
  if(url&&!/^https?:\/\//i.test(url))url='https://'+url;
  if(!/^https:\/\//i.test(url)&&!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/i.test(url))throw new Error('管家地址要以 https:// 开头');
  if(token.length<16)throw new Error('管家密码至少 16 位，可以点「生成并复制」');
  var times=[];el('bkr-times').value.replace(/：/g,':').split(/[\s,，、;；]+/).filter(Boolean).forEach(function(t){var m=/^(\d{1,2}):(\d{2})$/.exec(t);if(!m||+m[1]>23||+m[2]>59)throw new Error('时间「'+t+'」看不懂，请写成 09:30 这样');t=pad2(+m[1])+':'+m[2];if(times.indexOf(t)<0)times.push(t)});
  times.sort();if(!times.length||times.length>12)throw new Error('请填 1 到 12 个时间');
  var budget=parseInt(el('bkr-budget').value.replace(/[,，\s]/g,''),10)||40000;if(budget<5000||budget>1000000)throw new Error('每日额度请填 5000 到 1000000 之间的数字');
  var was=S,ret,next=Object.assign({},S,{url:url,token:token,fid:fid,times:times,budget:budget});
  if(!S.on||String(times)!==String(S.times))next.since=Date.now();
  S=next;try{ret=await sync()}catch(e){S=was;throw e}
  S.on=true;save();fill();return '已同步。接下来每天 '+times.join('、')+' 会叫醒 '+cfgName(cfgOf(fid))+'。'+usageLine(ret,times.length,budget)}
function usageLine(r,n,b){if(!r||!r.est)return '\n云端管家还是旧版，每日额度暂时不生效。';
  var max=r.est+r.outMax;return '\n每次最多约 '+max+' token，'+n+' 次最多约 '+max*n+'；每日上限 '+b+(max*n>b?'，后面几次可能因为额度不够而不叫醒。':'。')}
function fill(){
  sw2(el('bkr-on'),S.on);el('bkr-url').value=S.url;el('bkr-token').value=S.token;el('bkr-times').value=S.times.join(' ');el('bkr-budget').value=S.budget;
  el('bkr-fid').innerHTML=_cfgs.map(function(c){return '<option value="'+esc(c.id)+'"'+(c.id===S.fid?' selected':'')+'>'+esc(cfgName(c))+'</option>'}).join('');
  if(S.on&&S.syncAt)say('上次同步：'+new Date(S.syncAt).toLocaleString('zh-CN'))}

/* ── 启动 ── */
function start(){
  var st=document.createElement('style');st.textContent='.mark-line[data-id$="_wk"] span{white-space:normal;overflow:visible;text-align:center;line-height:1.6}';document.head.appendChild(st);
  card();
  var nav=document.querySelectorAll('[data-page="api"]');nav.forEach(function(b){b.addEventListener('click',function(){if(!busy)fill()})});
  function wake(){pull(false).catch(function(){})}
  wake();
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')wake();else autoSync(0)});
  setInterval(function(){if(document.visibilityState==='visible'){wake();autoSync(300000)}},30000);
  if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',function(e){var d=e.data||{};
    if(d.ibButler)pull(true).catch(function(){}).then(function(){if(d.route)_ibRouteGo(d.route)})});
  var go=new URLSearchParams(location.search).get('ibgo');
  if(go){history.replaceState(history.state,'',location.pathname+location.hash);pull(true).catch(function(){}).then(function(){_ibRouteGo(go)})}}
var t=setInterval(function(){if(!window._ibBootDone)return;clearInterval(t);try{if(db)start()}catch(e){console.error('[IB 管家]',e)}},300);
})();
