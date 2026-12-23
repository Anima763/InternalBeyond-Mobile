/* IB 管家 · 应用这一侧
   设置卡在 API → Presence；负责把 TA 的资料同步给你自己的管家（butler/worker.js）、开启手机通知、把 TA 主动发来的话收进聊天。
   设置只存本机 localStorage，不进备份。和 index.html 分开放，方便以后更新 IB 本体。 */
(function(){'use strict';
var LS='ib_butler',S=load(),busy=false,lastPull=0;
function load(){var o={};try{o=JSON.parse(localStorage.getItem(LS)||'{}')||{}}catch(e){}
  return Object.assign({on:false,url:'',token:'',fid:'',times:['10:00','21:30'],since:0,mark:'',syncAt:0,seen:[],logAt:0,wk:[],budget:40000,monthly:10,price:[5,30],web:true,pgDirty:false},o)}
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
/* 临近的日子：用 IB 自己的日历（读取权限、节日开关照旧）；醒来时不能留便笺，去掉那段说明和标记 */
async function calText(cfg){try{
  var t=String(await buildCalBlock(cfg)||'').split(_MCAL_NOTE_INSTR).join('').replace(/〔[^〕]*〕/g,'').trim();
  return t?t+'\n（以上「今天」「还有几天」从 '+ymd(new Date())+' 算起）':''}catch(e){return ''}}
async function snapshot(cfg){
  var prov=PROVIDERS[cfg.provider]||PROVIDERS.custom,url=(cfg.endpoint||prov.endpoint||'').trim(),fmt=_cfgFmtM(cfg);
  if(fmt==='openai'&&_zpM(cfg,url))url=_oaiUrlM(url);
  var about=await loadAbout(),seal=cfg.sealTimestamp||0;
  var all=(await dbGetByIndex('chatMessages','byFriend',cfg.id)).filter(function(m){return !m.threadId&&!m.callFold&&!m.mark&&!m.nb&&(m.timestamp||0)>seal&&(m.role==='user'||m.role==='assistant')}).sort(function(a,b){return (a.timestamp||0)-(b.timestamp||0)});
  var recent=all.slice(-20).map(function(m){return {me:m.role==='user',ts:m.timestamp||0,text:String(m.content||(m.voice?'[语音消息]':'')).replace(/<ws_[^>]*>/g,'').trim().slice(0,500)}}).filter(function(m){return m.text});
  var keep=window._ibMemSelM,c;/* 拼资料会改这个全局，用完还回去，不影响正在进行的聊天 */
  try{c=await _hbCtxFor(cfg,recent.slice(-6).map(function(m){return m.text}).join('\n').slice(-800),{noInstr:true})}finally{window._ibMemSelM=keep}
  return {fid:cfg.id,name:cfgName(cfg),user:(about&&about.name)||'',tz:Intl.DateTimeFormat().resolvedOptions().timeZone,at:Date.now(),
    lastTs:all.length?all[all.length-1].timestamp:0,sys:c.sys||'',tail:[c.tail,await calText(cfg)].filter(Boolean).join('\n\n'),recent:recent,
    api:{fmt:fmt,url:url,model:(cfg.model||prov.model||'').trim(),key:cfg.apiKey||''}}}
async function sync(){
  var cfg=cfgOf(S.fid);if(!cfg)throw new Error('先选一位 TA');
  if(!cfg.apiKey)throw new Error('这位 TA 还没填 API Key');
  var snap=await snapshot(cfg);
  var ret=await api('/sync',{plan:{on:true,times:S.times,tz:snap.tz,since:S.since,budget:S.budget,monthly:S.monthly,price:S.price,web:!!S.web},snapshot:snap});
  if(ret.pages===0){var mine=(await book()).by[cfg.id]||[];if(mine.length)await api('/pages',{fid:cfg.id,list:mine})}/* 停用过或换了新管家：把本机留着的工作区放回去 */
  var lm=await dbLastByFriend(cfg.id);S.mark=mark(cfg,(lm&&lm.timestamp)||0,await calText(cfg));S.syncAt=Date.now();save();return ret}
function mark(cfg,ts,cal){var h=0;for(var i=0;i<cal.length;i++)h=(h*31+cal.charCodeAt(i))|0;/* 日历改了、换了一天，也要重新同步 */
  return [cfg.id,ts,cfg.model,cfg.endpoint,String(cfg.systemPrompt||'').length,h].join('|')}
async function autoSync(gap){
  if(!S.on||busy||_sending||Date.now()-S.syncAt<gap)return;
  busy=true;try{var cfg=cfgOf(S.fid);if(cfg){var lm=await dbLastByFriend(cfg.id);
    if(mark(cfg,(lm&&lm.timestamp)||0,await calText(cfg))!==S.mark||Date.now()-S.syncAt>21600000)await sync()}}catch(e){S.syncAt=Date.now()-gap+60000}finally{busy=false}}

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
  if(S.pgDirty)try{await pullPages()}catch(e){}
  if(n){try{_friendsBump()}catch(e){}toast(cfgName(last)+' 给你发来'+(n>1?n+' 条消息':'一条消息'))}
  return n}
/* 没有发消息的那几次唤醒，在聊天里留一行小记录（标记行：不算消息，不会发给 TA） */
async function traces(){
  var log=(await api('/log')).log||[],done={},top=S.logAt;
  for(var i=0;i<log.length;i++){var r=log[i],k=r.key||('at '+r.at);if(done[k])continue;done[k]=1;/* 新的在前：同一次到点只看最后的结果 */
    if(r.at<=S.logAt)continue;top=Math.max(top,r.at);S.pgDirty=true;S.pgAt=Math.max(S.pgAt||0,r.wrote?r.at:0);
    var id='msg_'+r.at+'_wk',cfg=cfgOf(r.fid||S.fid);if(!cfg)continue;/* 编号要以 msg_时间 开头：IB 按编号排先后 */
    var old=S.wk.find(function(x){return x[0]===k});if(old){await dbDelete('chatMessages',old[1]);S.wk=S.wk.filter(function(x){return x!==old})}
    if(r.result==='sent'&&!r.wrote)continue;S.wk=S.wk.concat([[k,id]]).slice(-20);
    var line=hm(r.at)+' · '+outcome(r,cfgName(cfg)),am={id:id,role:'user',content:'[管家记录] '+line,friendId:cfg.id,timestamp:r.at,mark:{app:'butler',kind:'butler',label:line.slice(0,140),data:{key:k,at:r.at,result:r.result,note:r.note||'',wrote:r.wrote||[],web:r.web||[],tok:r.tok||0,model:r.model||''}}};
    await dbPut('chatMessages',am);show(cfg,am)}
  if(top!==S.logAt){S.logAt=top;save()}}
/* ── 工作区：云端是正本，本机留一份（存在 apiSettings，跟着备份走） ── */
var BK=null;
async function book(){if(!BK){var r=await dbGet('apiSettings','butlerPages');BK=r&&r.by?r:{id:'butlerPages',by:{}}}return BK}
async function pullPages(){
  var fid=S.fid,got=(await api('/pages?fid='+encodeURIComponent(fid))).list||[],b=await book(),have=b.by[fid]||[],top=0;
  got.forEach(function(p){top=Math.max(top,p.at);var i=have.findIndex(function(x){return x.id===p.id}),was=have[i];
    if(!was){have.push(p);return}if(p.at<was.at)return;
    var seen={},old=(was.old||[]).concat(p.old||[]).filter(function(o){return seen[o.at]?0:seen[o.at]=1});old.sort(function(x,y){return x.at-y.at});
    have[i]=Object.assign({},p,{old:old})});
  b.by[fid]=have;await dbPut('apiSettings',b);if(top>=(S.pgAt||0)){S.pgDirty=false;save()}/* 云端存储偶尔慢一拍：没等到最新那页就下次再取 */
  if(el('bkp'))paint()}
/* 平时聊天时，让 TA 也知道自己写过什么（只带目录和最近一页的开头） */
window._ibButlerSysM=function(cfg){try{
  if(!S.on||!cfg||cfg._group||cfg.id!==S.fid||!BK)return '';var L=(BK.by[cfg.id]||[]).slice().sort(function(a,b){return b.at-a.at});if(!L.length)return '';
  return '【你的工作区】这是你被定时唤醒时，自己写在本子里的东西；对方平时只看到页名，也可以点开看全文。想聊就聊，不想提也没关系；聊天时不能往里写。\n目录：'+L.slice(0,10).map(function(p){return '「'+p.title+'」'}).join('')+(L.length>10?'等 '+L.length+' 页':'')+'\n最近写的「'+L[0].title+'」：'+L[0].text.slice(0,400)+(L[0].text.length>400?'…':'')}catch(e){return ''}};
function when(t){var d=new Date(t);return (d.getMonth()+1)+'月'+d.getDate()+'日 '+hm(t)}
function pagesNow(){return ((BK&&BK.by[S.fid])||[]).slice().sort(function(a,b){return b.at-a.at})}
function paint(){
  var L=pagesNow();el('bkp-t').textContent=(cfgOf(S.fid)?cfgName(cfgOf(S.fid)):'TA')+'的工作区';el('bkp-x').style.display=L.length?'':'none';
  var open={};el('bkp').querySelectorAll('details[open]').forEach(function(d){open[d.dataset.id]=1});
  el('bkp-b').innerHTML=L.length?L.map(function(p){return '<details data-id="'+esc(p.id)+'"'+(open[p.id]?' open':'')+'><summary><b>'+esc(p.title)+'</b><i>'+when(p.at)+'</i></summary><div class="bkp-tx">'+esc(p.text)+'</div>'
    +(p.src&&p.src.length?'<div class="bkp-src">来源'+p.src.filter(function(x){return /^https?:\/\//i.test(x.url)}).map(function(x){return '<a target="_blank" rel="noopener noreferrer" href="'+esc(x.url)+'">'+esc(x.title||x.url)+'</a>'}).join('')+'</div>':'')
    +(p.old&&p.old.length?'<details data-id="'+esc(p.id)+'_old"'+(open[p.id+'_old']?' open':'')+'><summary><i>改写前的旧稿（'+p.old.length+'）</i></summary>'+p.old.slice().reverse().map(function(o){return '<div class="bkp-tx"><i>'+when(o.at)+'</i>\n'+esc(o.text)+'</div>'}).join('')+'</details>':'')+'</details>'}).join('')
    :'<p class="hint" style="text-align:center;margin-top:30vh">还是空的。TA 醒来时想写东西，就会出现在这里。</p>'}
async function openPages(){
  try{drawer(false)}catch(e){}
  if(!el('bkp')){var w=document.createElement('div');w.id='bkp';w.innerHTML='<div class="bkp-h"><button type="button" class="btn" id="bkp-c">关闭</button><b id="bkp-t"></b><button type="button" class="btn" id="bkp-x">导出</button></div><div id="bkp-b"></div>';document.body.appendChild(w);
    el('bkp-c').addEventListener('click',function(){w.remove()});
    el('bkp-x').addEventListener('click',function(){downloadBlob(new Blob([pagesNow().reverse().map(function(p){return '# '+p.title+'\n\n'+when(p.at)+'\n\n'+p.text+(p.src&&p.src.length?'\n\n来源：\n'+p.src.map(function(x){return '- '+(x.title||'')+' '+x.url}).join('\n'):'')+(p.old||[]).map(function(o){return '\n\n> 旧稿 '+when(o.at)+'\n\n'+o.text}).join('')}).join('\n\n---\n\n')],{type:'text/markdown'}),'studio.md')})}
  await book();paint();if(S.on)pullPages().catch(function(){})}
function hm(t){var d=new Date(t);return pad2(d.getHours())+':'+pad2(d.getMinutes())}
function outcome(r,name){
  var look=r.looked?'，翻了翻你的手机记录':'',did=(r.wrote||[]).map(function(w){return ({add:'续写了',rewrite:'改写了',new:'新写了'})[w.how]+'「'+w.title+'」'}).join('、');did=look+(r.web?'，上网查了'+(r.web.map(function(q){return '「'+q+'」'}).join('')||'点东西'):'')+(did?'，在工作区'+did:'')+(r.note?'，留了一句：「'+r.note+'」':'');
  return r.result==='sent'?name+' 醒来，给你发了消息'+did+(r.detail?'（'+r.detail+'）':''):r.result==='pass'?name+' 醒来'+(did||'，休息了一会儿')+(r.detail?'（'+r.detail+'）':''):r.result==='budget'?'额度不够了，没有叫醒 '+name:'技术故障，没能叫醒 '+name+(r.detail?'：'+String(r.detail).slice(0,60):'')}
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
   +'<div class="tog"><div class="tog-m"><div class="tog-t">启用管家</div><div class="tog-s">每天到点，由你自己部署的云端管家去叫醒 TA，这段时间归 TA 自己：可以在工作区写东西，可以找你，也可以什么都不做。没找你时不会打扰你，只在聊天里留一行记录。每次叫醒都会调用一次 TA 的 API。开启后，TA 的 API Key、人设、记忆摘录和最近 20 条聊天、临近日程、工作区会加密存到你自己的 Cloudflare。关掉时云端资料一并删除，工作区在本机还留着。</div></div><div class="sw2" id="bkr-on"></div></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>管家地址</label><input type="text" id="bkr-url" inputmode="url" autocapitalize="off" autocomplete="off" placeholder="https://ib-butler.xxx.workers.dev"></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>管家密码 <span class="lb-note">（和 Cloudflare 里的 BUTLER_TOKEN 一样）</span></label><input type="text" id="bkr-token" autocapitalize="off" autocomplete="off" spellcheck="false"><div style="margin-top:8px"><button type="button" class="btn" id="bkr-gen">生成并复制</button></div></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>叫醒谁</label><div class="sel"><select id="bkr-fid"></select></div></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>每天几点叫醒 <span class="lb-note">（写时间段 10:00-13:00，就在里面随机挑一刻；用空格隔开）</span></label><input type="text" id="bkr-times" placeholder="10:00-13:00 21:00-00:30"></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>每天最多用多少 token <span class="lb-note">（定时和手动一起算，不够就不叫醒）</span></label><input type="text" id="bkr-budget" inputmode="numeric" placeholder="40000"></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>每月最多花多少 <span class="lb-note">（欧；只管自主活动，到了就停，下月再继续）</span></label><input type="text" id="bkr-monthly" inputmode="decimal" placeholder="10"></div>'
   +'<div class="f-group" style="margin:12px 0 0"><label>模型单价 <span class="lb-note">（每 100 万 token：输入 输出，用来估算花费）</span></label><input type="text" id="bkr-price" placeholder="5 30"></div>'
   +'<div class="tog" style="margin:14px 0 0"><div class="tog-m"><div class="tog-t">让 TA 上网</div><div class="tog-s">醒来时可以自己上网查东西，每天最多一次，那次最多两步（搜索或打开网页）。只能看，不能登录或发布。用的是 OpenAI 官方接口自带的搜索，别家接口用不了。本月花得偏快时会先停上网。</div></div><div class="sw2" id="bkr-web"></div></div>'
   +'<p class="hint">会在设定时间后的几分钟内叫醒。改完上面的内容，点一次「保存并同步」。</p>'
   +'<div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" class="btn" id="bkr-save">保存并同步</button><button type="button" class="btn" id="bkr-push">开启手机通知</button><button type="button" class="btn" id="bkr-wake">现在叫醒一次</button><button type="button" class="btn" id="bkr-log">唤醒记录</button><button type="button" class="btn" id="bkr-pages">工作区</button><button type="button" class="btn" id="bkr-health">健康小结</button><button type="button" class="btn" id="bkr-seen">手机记录</button></div>'
   +'<p class="hint" id="bkr-st" style="margin-bottom:0;white-space:pre-line"></p></div>';
  sec.insertBefore(w,sec.firstChild);
  el('bkr-on').addEventListener('click',run(async function(){
    if(S.on){var gone=true;try{await pullPages();await api('/erase',{})}catch(e){gone=false;if(!await confirmDlg('云端没有响应（'+e.message+'）。只在本机停用的话，云端的管家可能还会继续叫醒 TA，资料也还在。确定只停用本机吗？','只停用本机'))return '没有停用。'}
      S.on=false;save();fill();return gone?'管家已停用，云端资料已删除。':'只停用了本机。要彻底停掉，请到 Cloudflare 删除这个 Worker 和它的 KV。'}
    return await enable()}));
  el('bkr-web').addEventListener('click',function(){sw2(el('bkr-web'),!el('bkr-web').classList.contains('on'));say('上网的开关改了，点「保存并同步」生效。')});
  el('bkr-gen').addEventListener('click',run(async function(){
    if(S.on)throw new Error('管家正在使用中。要换密码，先停用管家');
    var t=Array.from(crypto.getRandomValues(new Uint8Array(24)),function(b){return ('0'+b.toString(16)).slice(-2)}).join('');el('bkr-token').value=t;S.token=t;save();
    try{await navigator.clipboard.writeText(t);return '密码已复制。部署管家时，粘贴到 BUTLER_TOKEN 那一栏。'}catch(e){return '密码已生成，请长按上面的框复制。'}}));
  el('bkr-save').addEventListener('click',run(enable));
  el('bkr-push').addEventListener('click',run(async function(){need();await subscribe();return '通知已开启，手机上应该弹出了一条管家的测试通知。'}));
  el('bkr-wake').addEventListener('click',run(async function(){need();say('正在叫醒 TA，可能要等一两分钟…');await sync();var r=await api('/wake',{});
    if(r.result==='error')throw new Error('没叫醒（技术问题，不是 TA 的意思）：'+r.detail);
    if(r.result==='budget')return '没有叫醒：额度不够了。'+r.detail+'。';
    if(r.result==='pass'){await pull(true);return outcome((await api('/log')).log[0]||r,cfgName(cfgOf(S.fid)))}
    await pull(true);return '叫醒了，TA 给你发了消息，去聊天里看看。'+(r.detail?'\n'+r.detail:'')}));
  el('bkr-log').addEventListener('click',run(async function(){need();var g=await api('/log'),L=g.log;if(!L.length)return '还没有唤醒过。';
    return (g.usage?'今天已用 '+g.usage.used+' / '+g.usage.budget+' token'+(g.usage.month?' · 本月自主活动约 '+g.usage.cost.toFixed(2)+' / '+g.usage.monthly+' 欧':'')+'\n':'')+L.slice(0,15).map(function(r){var d=new Date(r.at);return (d.getMonth()+1)+'/'+d.getDate()+' '+hm(r.at)+(r.kind==='manual'?'（手动）':'')+' · '+outcome(r,cfgName(cfgOf(r.fid||S.fid)||{provider:'custom'}))+(r.tok?' · '+(r.approx?'约 ':'')+r.tok+' token'+(r.cost?' · '+r.cost.toFixed(3)+' 欧':''):'')+' · '+r.model}).join('\n')}));
  el('bkr-pages').addEventListener('click',openPages);
  el('bkr-seen').addEventListener('click',run(async function(){need();var h=await api('/seen'),old=el('bkr-hbox');if(old)old.remove();
    var w=document.createElement('div');w.id='bkr-hbox';w.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-top:10px';w.innerHTML='<div class="f-group" style="flex:1 1 100%;margin:0"><input type="text" autocapitalize="off" autocomplete="off" placeholder="App 名字"></div><button type="button" class="btn">复制这个 App 的地址</button><button type="button" class="btn">看看记了什么</button><button type="button" class="btn">清空记录</button>';el('bkr-st').after(w);
    var b=w.querySelectorAll('button'),inp=w.querySelector('input');
    b[0].addEventListener('click',function(){var n=inp.value.trim();if(!n){say('先在框里写上 App 的名字。');return}var u=S.url+'/seen?k='+h.key+'&app='+encodeURIComponent(n);navigator.clipboard.writeText(u).then(function(){say('「'+n+'」的地址已复制，放进它自己的自动化里。这个地址不要发给别人。')},function(){say('没能自动复制，请长按复制：\n'+u)})});
    b[1].addEventListener('click',run(async function(){var L=(await api('/seen')).lines;return L.length?L.join('\n'):'昨天和今天都还没有记录。'}));
    b[2].addEventListener('click',run(async function(){await api('/seen-clear',{});return '手机记录已清空。要彻底停掉，把手机里的自动化也关掉。'}));
    return '手机打开某个 App 时记一笔，只记名字和时间，三天后自动消失。TA 醒来时知道有这份记录，想看才会看到。'}));
  el('bkr-health').addEventListener('click',run(async function(){need();var h=await api('/health'),old=el('bkr-hbox');if(old)old.remove();
    var w=document.createElement('div');w.id='bkr-hbox';w.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-top:10px';w.innerHTML='<button type="button" class="btn">复制健康地址</button><button type="button" class="btn">删除健康小结</button>';el('bkr-st').after(w);
    w.children[0].addEventListener('click',function(){var u=S.url+'/health?k='+h.key;navigator.clipboard.writeText(u).then(function(){say('地址已复制，粘贴到快捷指令里。它相当于一把只能送健康小结的钥匙，不要发给别人。')},function(){say('没能自动复制，请长按复制：\n'+u)})});
    w.children[1].addEventListener('click',run(async function(){await api('/health-clear',{});return '云端的健康小结已删除。要彻底停掉，把手机里的自动化也关掉。'}));
    return h.last?'最近一次收到：'+new Date(h.last.at).toLocaleString('zh-CN')+'\n'+h.last.lines.join('\n'):'还没有收到过。复制下面的地址，放进 iPhone 的快捷指令。'}));
  fill()}
function need(){if(!S.on)throw new Error('先点「保存并同步」启用管家')}
function say(t){el('bkr-st').textContent=t}
function run(fn){return async function(){if(busy){toast('上一步还没做完');return}busy=true;say('请稍等…');try{say(await fn())}catch(e){say('没成功：'+((e&&e.message)||e))}finally{busy=false}}}
async function enable(){
  var url=el('bkr-url').value.trim().replace(/\/+$/,''),token=el('bkr-token').value.trim(),fid=el('bkr-fid').value;
  if(url&&!/^https?:\/\//i.test(url))url='https://'+url;
  if(!/^https:\/\//i.test(url)&&!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/i.test(url))throw new Error('管家地址要以 https:// 开头');
  if(token.length<16)throw new Error('管家密码至少 16 位，可以点「生成并复制」');
  var times=[];el('bkr-times').value.replace(/：/g,':').replace(/\s*[-–—~～至到]+\s*/g,'-').split(/[\s,，、;；]+/).filter(Boolean).forEach(function(t){var m=/^(\d{1,2}):(\d{2})(?:-(\d{1,2}):(\d{2}))?$/.exec(t);if(!m||+m[1]>23||+m[2]>59||+(m[3]||0)>23||+(m[4]||0)>59)throw new Error('时间「'+t+'」看不懂，请写成 09:30 或 10:00-13:00 这样');t=pad2(+m[1])+':'+m[2]+(m[3]?'-'+pad2(+m[3])+':'+m[4]:'');if(times.indexOf(t)<0)times.push(t)});
  times.sort();if(!times.length||times.length>12)throw new Error('请填 1 到 12 个时间');
  var budget=parseInt(el('bkr-budget').value.replace(/[,，\s]/g,''),10)||40000;if(budget<5000||budget>1000000)throw new Error('每日额度请填 5000 到 1000000 之间的数字');
  var monthly=parseFloat(el('bkr-monthly').value.replace(',','.'))||10;if(monthly<1||monthly>1000)throw new Error('每月上限请填 1 到 1000 之间的数字');
  var price=(el('bkr-price').value.match(/\d+(\.\d+)?/g)||['5','30']).map(Number);if(price.length!==2||!price.every(function(x){return x>0&&x<=1000}))throw new Error('单价请填两个数字，比如 5 30');
  var was=S,ret,next=Object.assign({},S,{url:url,token:token,fid:fid,times:times,budget:budget,monthly:monthly,price:price,web:el('bkr-web').classList.contains('on')});
  if(!S.on||String(times)!==String(S.times))next.since=Date.now();
  S=next;try{ret=await sync()}catch(e){S=was;throw e}
  S.on=true;save();fill();return '已同步。接下来每天 '+times.join('、')+' 会叫醒 '+cfgName(cfgOf(fid))+'。'+usageLine(ret,times.length,budget)}
function usageLine(r,n,b){if(!r||!r.est)return '\n云端管家还是旧版，额度暂时不生效。';
  var max=r.est+r.outMax;return '\n每次最多约 '+max+' token，'+n+' 次最多约 '+max*n+'；每日上限 '+b+(max*n>b?'，后面几次可能因为额度不够而不叫醒。':'。')
  +(r.web===undefined?'':r.web?'\n上网已开：上网的那次最多约 '+r.webCost.toFixed(2)+' 欧。':S.web?'\n上网没开：这位 TA 用的不是 OpenAI 官方接口。':'')
  +(r.usage&&r.maxCost?'\n每次最多约 '+r.maxCost.toFixed(2)+' 欧；本月自主活动约 '+r.usage.cost.toFixed(2)+' / '+r.usage.monthly+' 欧。':'')}
function fill(){
  sw2(el('bkr-on'),S.on);sw2(el('bkr-web'),S.web);el('bkr-url').value=S.url;el('bkr-token').value=S.token;el('bkr-times').value=S.times.join(' ');el('bkr-budget').value=S.budget;el('bkr-monthly').value=S.monthly;el('bkr-price').value=S.price.join(' ');
  el('bkr-fid').innerHTML=_cfgs.map(function(c){return '<option value="'+esc(c.id)+'"'+(c.id===S.fid?' selected':'')+'>'+esc(cfgName(c))+'</option>'}).join('');
  if(S.on&&S.syncAt)say('上次同步：'+new Date(S.syncAt).toLocaleString('zh-CN'))}

/* ── 启动 ── */
function start(){
  var st=document.createElement('style');st.textContent='.mark-line[data-id$="_wk"] span{white-space:normal;overflow:visible;text-align:center;line-height:1.6}'
   +'#bkp{position:fixed;inset:0;z-index:300;display:flex;flex-direction:column;background:var(--sheet);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);color:var(--tx)}.bkp-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:calc(10px + var(--satR)) 14px 10px;border-bottom:1px solid var(--line)}.bkp-h b{flex:1;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#bkp-b{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 16px calc(24px + var(--sab))}#bkp details{border-bottom:1px solid var(--line)}#bkp details details{border:0}#bkp summary{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:14px 2px;cursor:pointer;list-style:none}#bkp summary::-webkit-details-marker{display:none}#bkp summary b{overflow-wrap:anywhere;font-weight:600}#bkp i{font-style:normal;font-size:.76rem;color:var(--tx2);flex:none}.bkp-tx{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;padding:0 2px 18px;font-size:.94rem}.bkp-src{font-size:.78rem;color:var(--tx2);padding:0 2px 16px}.bkp-src a{display:block;color:var(--acc);padding:6px 0;overflow-wrap:anywhere}';document.head.appendChild(st);
  card();book().catch(function(){});
  window.addEventListener('ib-imported',function(){BK=null;S.pgDirty=true;book().catch(function(){})});
  var ic=document.querySelector('.dw-item[data-page="icode"]');if(ic){var it=document.createElement('div');it.className='dw-item';it.style.cssText='--dh:212';it.innerHTML='<span class="dw-med"><svg viewBox="0 0 24 24"><path d="M6 3.5h12v17H6z"/><path d="M9 3.5v17M12 8h3.5M12 11.5h3.5"/></svg></span><span class="dw-en">Studio</span><span class="dw-cn">TA 的工作区</span>';it.addEventListener('click',openPages);ic.parentNode.insertBefore(it,ic)}
  document.addEventListener('click',function(e){var k=e.target.closest&&e.target.closest('.mark-line[data-id$="_wk"]');if(k&&k.textContent.indexOf('在工作区')>=0)openPages()});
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
