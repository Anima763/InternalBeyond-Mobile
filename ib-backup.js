/* 自动备份：开着 IB 时，把变过的文字内容加密后存到你自己的管家（butler/worker.js 的 /bk）。
   钥匙由你的备份密码在本机算出来，不出这台手机；管家和 Cloudflare 只拿到解不开的数据。
   不含图片、音乐和 API 密钥。取回时交给 IB 自带的「导入」。 */
(function(){'use strict';
var LS='ib_bk',S={},KEY=null,busy=false,tmr=null,DIRTY={},HASH={},FULL=true,ERR='',PG='';
var GAP=10*6e4,KEEP=7,ITER=600000,DAYPUT=500,E8=new TextEncoder(),D8=new TextDecoder();
try{S=JSON.parse(localStorage.getItem(LS)||'{}')||{}}catch(e){}
if(!S.dev){S.dev='d'+Date.now().toString(36)+Math.random().toString(36).slice(2,8)}
function save(){try{localStorage.setItem(LS,JSON.stringify(S))}catch(e){}}
function el(i){return document.getElementById(i)}
function E(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function b64(u){var s='';for(var i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));return btoa(s)}
function ub64(s){return Uint8Array.from(atob(s),function(c){return c.charCodeAt(0)})}
function rid(){return b64(crypto.getRandomValues(new Uint8Array(18))).replace(/\+/g,'-').replace(/\//g,'_')}
function day(t){return ymd(new Date(t))}
function when(t){var d=new Date(t);return (day(t)===day(Date.now())?'今天':(d.getMonth()+1)+' 月 '+d.getDate()+' 日')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')}

/* ── 和管家说话 ── */
function where(){var b={};try{b=JSON.parse(localStorage.getItem('ib_butler')||'{}')||{}}catch(e){}return b.url&&b.token?{url:b.url,token:b.token}:{url:S.url||'',token:S.token||''}}
async function req(path,body,raw){
  var w=where(),h={Authorization:'Bearer '+w.token},r;if(!w.url)throw new Error('还没连上管家');
  if(body!==undefined&&!raw)h['Content-Type']='application/json';
  try{r=await fetch(w.url+path,{method:body===undefined?'GET':'POST',headers:h,body:body===undefined?undefined:raw?body:JSON.stringify(body)})}catch(e){throw new Error('连不上管家，检查地址和网络')}
  if(raw&&body===undefined&&r.ok)return new Uint8Array(await r.arrayBuffer());
  var j={};try{j=await r.json()}catch(e){}
  if(r.status===404&&(path==='/bk'||!j.error))throw new Error('管家还是旧版，要先更新');
  if(!r.ok){var x=new Error(j.error||('管家返回 HTTP '+r.status));x.st=r.status;throw x}
  return j}

/* ── 钥匙：只存算好的、导不出来的那把，不存密码 ── */
function kdb(){return new Promise(function(res,rej){var q=indexedDB.open('ib_backup_key',1);q.onupgradeneeded=function(){q.result.createObjectStore('k')};q.onsuccess=function(){res(q.result)};q.onerror=function(){rej(q.error)}})}
async function keyIO(v){var d=await kdb();try{return await new Promise(function(res,rej){var t=d.transaction('k',v===undefined?'readonly':'readwrite'),s=t.objectStore('k'),q=v===undefined?s.get('key'):v===null?s.delete('key'):s.put(v,'key');t.oncomplete=function(){res(q.result)};t.onerror=function(){rej(t.error)}})}finally{d.close()}}
async function derive(pw,salt,iter){var m=await crypto.subtle.importKey('raw',E8.encode(pw.normalize('NFC')),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:ub64(salt),iterations:iter},m,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
async function pipe(u,T){return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new T('gzip'))).arrayBuffer())}
async function lock(k,text,id){var u=E8.encode(text),z=0;if(window.CompressionStream)try{u=await pipe(u,CompressionStream);z=1}catch(e){}
  var iv=crypto.getRandomValues(new Uint8Array(12)),c=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:iv,additionalData:E8.encode(id+z)},k,u)),o=new Uint8Array(13+c.length);o[0]=z;o.set(iv,1);o.set(c,13);return o}
async function open(k,o,id){var u=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:o.subarray(1,13),additionalData:E8.encode(id+o[0])},k,o.subarray(13)));return D8.decode(o[0]?await pipe(u,DecompressionStream):u)}
async function index(k,bk){if(!bk)return {days:[]};try{return JSON.parse(await open(k,ub64(bk.body),'index'))}catch(e){throw new Error('备份密码不对')}}

/* ── 收集：分成小块，只有变过的才上传 ── */
function big(v){return typeof v==='string'&&v.length>2000&&v.slice(0,5)==='data:'}
function slim(k,v){if(big(v))return '';if(Array.isArray(v))return v.some(big)?v.filter(function(x){return !big(x)}):v;return v instanceof Blob?undefined:v}
function bucket(s,v,len){if(s==='chatMessages'){var t=+v.timestamp||0,d=t?day(t):'0';return s+'|'+(Date.now()-t<15*864e5?d:d.slice(0,7))}return len>2e5?s+'|#'+(v.id||v.name):s+'|'}
async function hash(t){return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',E8.encode(t))).subarray(0,18))}
async function gather(s){
  var B={};await new Promise(function(res,rej){dbEach(s,function(v){try{
    if(!v||(s==='apiSettings'&&v.id==='ib_fsSyncDir'))return;
    if(s==='chatMessages'){v=Object.assign({},v);delete v.upstreamRaw;delete v.thinkingSources;delete v.ctxSnap}
    if(s==='apiConfigs'||s==='apiSettings')v=_ibNoKeyM(v);
    var j=JSON.stringify(v,slim),n=bucket(s,v,j.length);(B[n]||(B[n]=[])).push(j)}catch(e){rej(e)}}).then(res,rej)});
  var o={};for(var n in B){var t='['+B[n].join(',')+']';o[n]={h:await hash(t),n:B[n].length,t:t}}return o}
function count(b){var n=0;for(var k in b)if(k.indexOf('chatMessages|')===0)n+=b[k][2];return n}
function wrap(n){var f=window[n];if(typeof f!=='function')return;window[n]=function(s){if(SYNC_STORES.indexOf(s)>=0){DIRTY[s]=1;later()}return f.apply(this,arguments)}}

async function round(o){
  o=o||{};if(busy||!S.on||S.hold&&!o.go)return false;
  if(!KEY)KEY=await keyIO();if(!KEY){S.on=false;save();throw new Error('这台手机上的备份钥匙不见了，请重新输入备份密码')}
  var td=day(Date.now());if(S.pd!==td){S.pd=td;S.pn=0}if(S.pn>=DAYPUT&&!o.go)return false;
  busy=true;ERR='';paint();var went=DIRTY;DIRTY={};
  try{
    var bk=(await req('/bk')).bk;if(!bk&&S.at&&!o.go){S.hold='gone';save();return false}
    if(bk&&bk.dev!==S.dev&&!o.take){S.hold='dev';save();return false}
    if(bk&&bk.salt!==S.salt){S.on=false;save();throw new Error('备份密码换过了，请重新输入')}
    var ix=await index(KEY,bk),last=ix.days[ix.days.length-1],full=FULL||!last,now={},have={},up=[];
    ix.days.forEach(function(d){for(var n in d.b)have[n+'|'+d.b[n][1]]=d.b[n]});
    for(var i=0;i<SYNC_STORES.length;i++){var s=SYNC_STORES[i];
      if(!full&&!went[s]&&HASH[s]){for(var m in HASH[s])now[m]=HASH[s][m];continue}
      var g=await gather(s);for(var n in g){var x=have[n+'|'+g[n].h];if(x)now[n]=x;else{now[n]=[rid(),g[n].h,g[n].n];up.push([n,g[n].t])}}}
    if(last){var a=count(last.b),c=count(now);if(a>=20&&c<a*.7&&!o.go){S.hold='less';S.less=[a,c];save();return false}}
    if(last&&!up.length&&last.d===td&&Object.keys(last.b).length===Object.keys(now).length){S.at=Date.now();done(now);return true}
    for(var j=0;j<up.length;j++){var id=now[up[j][0]][0];PG=up.length>3?(j+1)+' / '+up.length:'';if(PG)paint();var pk=await lock(KEY,up[j][1],id);now[up[j][0]][3]=pk.length;await req('/bk/'+id,pk,true);S.pn++}
    if(last&&last.d===td)ix.days.pop();ix.days.push({d:td,at:Date.now(),b:now});ix.days=ix.days.slice(-KEEP);
    var use={},drop=[];ix.days.forEach(function(d){for(var n in d.b)use[d.b[n][0]]=1});
    if(FULL&&bk)drop=(await req('/bk-ids')).ids.filter(function(d){return !use[d]});
    else for(var h in have)if(!use[have[h][0]])drop.push(have[h][0]);
    await req('/bk-index',{dev:S.dev,take:!!o.take,salt:S.salt,iter:S.iter,body:b64(await lock(KEY,JSON.stringify(ix),'index')),drop:drop.slice(0,200)});S.pn++;
    S.at=Date.now();done(now);return true
  }catch(e){for(var q in went)DIRTY[q]=1;ERR=String(e&&e.message||e);S.fail=Date.now();save();throw e}
  finally{busy=false;PG='';paint();later()}}
function done(b){HASH={};SYNC_STORES.forEach(function(s){HASH[s]={}});var z=0;for(var n in b){var s=n.split('|')[0];if(HASH[s])HASH[s][n]=b[n];z+=b[n][3]||0}FULL=false;S.n=count(b);S.z=z;S.fail=0;S.hold='';save()}
function idle(){try{return !_sendKeys.size&&!_mioBusy}catch(e){return true}}
function later(){if(!S.on||S.hold||tmr||busy)return;if(!FULL&&!Object.keys(DIRTY).length)return;
  var t=Math.max(S.at||0,S.fail||0)+GAP-Date.now();tmr=setTimeout(function(){tmr=null;if(!idle()||document.visibilityState==='hidden'){tmr=setTimeout(function(){tmr=null;later()},2e4);return}round().catch(function(){})},Math.max(FULL?15e3:2e3,t))}

/* ── 设置密码 / 取回 ── */
async function begin(pw){
  var bk=(await req('/bk')).bk,salt=bk?bk.salt:b64(crypto.getRandomValues(new Uint8Array(16))),iter=bk?bk.iter:ITER,k=await derive(pw,salt,iter),ix=await index(k,bk);
  await keyIO(k);KEY=k;S.salt=salt;S.iter=iter;S.on=true;S.at=0;S.fail=0;S.hold=bk?'dev':'';FULL=true;save();return ix}
async function restore(d){
  var bk=(await req('/bk')).bk,ix=await index(KEY,bk),x=ix.days.filter(function(q){return q.d===d})[0];if(!x)throw new Error('那一天的备份不在了');
  var out={},fresh=!(await dbCount('chatMessages')),ns=Object.keys(x.b),add=0;
  for(var i=0;i<ns.length;i++){PG=(i+1)+' / '+ns.length;paint();var id=x.b[ns[i]][0],L=JSON.parse(await open(KEY,await req('/bk/'+id,undefined,true),id)),s=ns[i].split('|')[0];
    if(L.length!==x.b[ns[i]][2])throw new Error('有一块备份不完整');out[s]=(out[s]||[]).concat(L)}
  if(!fresh)for(var t in out){var had={},kp=t==='categories'?'name':'id';await dbEach(t,function(v){had[v[kp]]=1});out[t]=out[t].filter(function(v){return !had[v[kp]]})}
  for(var u in out){add+=out[u].length;if(!out[u].length)delete out[u]}
  if(!add)return 0;
  Object.assign(out,{exportDate:new Date(x.at).toISOString(),version:4,origin:'mobile',appVersion:IB_VER,noKey:true});
  var dt=new DataTransfer();dt.items.add(new File([JSON.stringify(out)],'backup.json',{type:'application/json'}));var f=el('import-file');f.files=dt.files;f.dispatchEvent(new Event('change'));return add}

/* ── 界面 ── */
var HOLD={dev:['这份备份是另一台设备存的，或者你刚重新输入过密码。换了手机就先取回；这台本来就是最新的，就直接接着存。','接着用这台存'],less:['本机的聊天比备份里少了很多，先停下来没有覆盖。','没事，按现在的存'],gone:['云端的备份不见了。','重新存一份']};
function paint(){var b=el('bak-b');if(!b)return;var w=where(),h='';
  if(!S.on){
    h='<p class="hint" style="margin-top:0">开着 IB 的时候，有新内容就隔十分钟左右存一份到你自己的管家。先在手机上加密再送出去，管家看不到内容。</p>';
    if(!w.url)h+='<div class="f-group"><label>管家地址</label><input id="bak-u" autocomplete="off" placeholder="https://…workers.dev"></div><div class="f-group"><label>管家密码</label><input id="bak-t" type="password" autocomplete="off"></div>';
    h+='<div class="f-group"><label>备份密码 <span class="lb-note">（自己定，至少 8 位；以前存过就填原来的）</span></label><input id="bak-p" type="password" autocomplete="new-password"></div><div class="f-group"><label>再输一遍</label><input id="bak-q" type="password" autocomplete="new-password"></div><p class="hint"><strong style="color:var(--tx2)">请记在安全的地方。</strong>忘了就打不开这份备份，谁也找不回来。</p><button class="btn wide primary" id="bak-on"'+(busy?' disabled':'')+'>'+(busy?'请稍等…':'开启自动备份')+'</button>'
  }else{
    var H=S.hold&&HOLD[S.hold];
    h='<p class="bak-s">'+(busy?'正在忙… '+E(PG):H?'已暂停':S.at?'上次存好：'+E(when(S.at)):'还没存过')+'</p><p class="hint" style="margin-top:0">'+(H?E(H[0])+(S.hold==='less'&&S.less?'（备份 '+S.less[0]+' 条，本机 '+S.less[1]+' 条）':''):(S.at?(S.n||0)+' 条聊天 · '+((S.z||0)<1048576?Math.ceil((S.z||0)/1024)+' KB':((S.z||0)/1048576).toFixed(1)+' MB')+' · 留最近 '+KEEP+' 天，每天一份':''))+'</p>'
     +(ERR?'<p class="hint" style="color:var(--danger)">上次没存上：'+E(ERR)+'</p>':'')
     +'<div class="bak-r">'+(H?'<button class="btn" id="bak-go">'+H[1]+'</button>':'<button class="btn" id="bak-now">现在存一次</button>')+'<button class="btn" id="bak-get">取回备份</button></div><div id="bak-l"></div><p class="hint">不含照片、音乐和 API 密钥，这些还是要靠上面的「导出备份文件」。</p><div class="bak-r bak-x"><button class="btn" id="bak-off">停用</button><button class="btn danger" id="bak-del">删掉云端备份</button></div>'}
  b.innerHTML=h;if(busy)b.querySelectorAll('button').forEach(function(x){x.disabled=true});
  function on(i,f){var x=el(i);if(x)x.addEventListener('click',function(){Promise.resolve(f()).catch(function(e){busy=false;ERR='';paint();toast(String(e&&e.message||e))})})}
  on('bak-on',async function(){var p=el('bak-p').value,q=el('bak-q').value;if(p.length<8){toast('备份密码至少 8 位');return}if(p!==q){toast('两次输入的不一样');return}
    if(el('bak-u')){var u=el('bak-u').value.trim().replace(/\/+$/,'');if(!/^https:\/\//.test(u)){toast('管家地址要以 https:// 开头');return}S.url=u;S.token=el('bak-t').value.trim()}
    busy=true;var bt=el('bak-on');bt.disabled=true;bt.textContent='请稍等…';try{await begin(p)}finally{busy=false}paint();if(!S.hold){await round();toast('存好了')}});
  on('bak-now',async function(){if(await round({go:S.pn>=DAYPUT}))toast('存好了')});
  on('bak-go',async function(){if(!await confirmDlg('用这台手机现在的内容接着存？前几天的备份仍会留着。','接着存'))return;FULL=true;if(await round({go:true,take:true}))toast('存好了')});
  on('bak-get',async function(){var ix=await index(KEY||(KEY=await keyIO()),(await req('/bk')).bk),l=el('bak-l');if(!ix.days.length){toast('云端还没有备份');return}
    l.innerHTML='<p class="hint">选一天。本机已有的不会被覆盖，只补上缺的；全新的 IB 会整份放进来。</p>'+ix.days.slice().reverse().map(function(d){return '<button class="btn wide bak-d" data-d="'+d.d+'">'+E(when(d.at))+' · '+count(d.b)+' 条聊天</button>'}).join('');
    l.querySelectorAll('.bak-d').forEach(function(x){x.addEventListener('click',async function(){if(busy)return;busy=true;try{var n=await restore(x.dataset.d);if(!n)toast('本机都有了，没有要补的')}catch(e){toast(String(e&&e.message||e))}busy=false;PG='';paint()})})});
  on('bak-off',async function(){if(!await confirmDlg('停用自动备份？云端已经存好的还会留着，再开启时输入同一个备份密码。','停用'))return;S.on=false;S.hold='';KEY=null;await keyIO(null);save();paint()});
  on('bak-del',async function(){if(!await confirmDlg('删掉云端的全部自动备份，并停用？本机内容不受影响，云端的删了找不回来。','删掉'))return;while((await req('/bk-clear',{})).more);S.on=false;S.hold='';S.at=0;KEY=null;await keyIO(null);save();paint();toast('云端的备份删掉了')})}
function init(){
  save();var st=document.createElement('style');st.textContent='.bak-s{margin:0 0 6px;font-weight:600;color:var(--tx)}.bak-r{display:flex;gap:10px;margin:12px 0}.bak-r .btn{flex:1}.bak-x{margin-bottom:0}.bak-d{margin:0 0 8px}#bak-b .f-group input{width:100%}';document.head.appendChild(st);
  var c=document.querySelector('#sec-data-io .card');if(c)c.insertAdjacentHTML('afterend','<div class="sec-label">自动备份</div><div class="card" id="bak-b"></div>');
  ['dbPut','dbPutAll','dbDelete','dbDeleteMany','dbClear'].forEach(wrap);
  var r0=SEC_RENDER['data:io'];SEC_RENDER['data:io']=function(){paint();return r0&&r0.apply(this,arguments)};
  window.addEventListener('ib-imported',function(){FULL=true;later()});
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden'){if(S.on&&!S.hold&&!busy&&idle()&&!FULL&&Object.keys(DIRTY).length&&Date.now()-(S.at||0)>18e4)round().catch(function(){})}else later()});
  paint();later()}
window._ibBak={round:round,S:function(){return S},dirty:function(){return DIRTY}};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
