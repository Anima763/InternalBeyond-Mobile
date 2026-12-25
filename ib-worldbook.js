/* IB 世界书
   一本书里有若干条目；聊到条目的关键词（或条目设为常驻）时，发送前把内容放进这一轮请求的指定位置，不写进聊天记录。
   触发规则、字段名和导出文件格式与 Kelivo 的世界书相同（代码是独立写的），两边的文件可以互相导入。
   存在 apiSettings 的 worldBooks 里，跟着 IB 的备份走。和 index.html 分开放，方便以后更新 IB 本体。 */
(function(){'use strict';
var D=null,V=null,W=null,Q='';
var POS=[['BEFORE_SYSTEM_PROMPT','系统提示前'],['AFTER_SYSTEM_PROMPT','系统提示后'],['TOP_OF_CHAT','对话顶部'],['BOTTOM_OF_CHAT','对话底部'],['AT_DEPTH','指定深度']];
function el(i){return document.getElementById(i)}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function uid(){return crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,10)}
function num(v,d,a,b){v=parseInt(v,10);return Math.max(a,Math.min(b,isNaN(v)?d:v))}
function one(v,L,d){v=String(v||'').trim().toUpperCase();return L.indexOf(v)>=0?v:d}
function bo(v,d){return typeof v==='boolean'?v:d}
function entryOf(j){j=j||{};return {id:String(j.id||'')||uid(),name:String(j.name||''),enabled:bo(j.enabled,true),priority:num(j.priority,0,-1e9,1e9),
  position:one(j.position,POS.map(function(p){return p[0]}),'AFTER_SYSTEM_PROMPT'),content:String(j.content||''),injectDepth:num(j.injectDepth,4,0,200),role:one(j.role,['USER','ASSISTANT'],'USER'),
  keywords:(Array.isArray(j.keywords)?j.keywords:[]).map(function(k){return String(k).trim()}).filter(Boolean),useRegex:bo(j.useRegex,false),caseSensitive:bo(j.caseSensitive,false),scanDepth:num(j.scanDepth,4,1,200),
  constantActive:bo(j.constantActive,false),sticky:num(j.sticky,0,0,1e4),cooldown:num(j.cooldown,0,0,1e4),delay:num(j.delay,0,0,1e4)}}
function bookOf(j){j=j||{};var seen={};return {id:String(j.id||'')||uid(),name:String(j.name||''),description:String(j.description||''),enabled:bo(j.enabled,true),
  entries:(Array.isArray(j.entries)?j.entries:[]).filter(function(e){return e&&typeof e==='object'}).map(function(e){e=entryOf(e);if(seen[e.id])e.id=uid();seen[e.id]=1;return e})}}
/* books 书；active 每位 AI 勾了哪几本；groups 书所在的分组名；fx 粘滞与冷却走到哪了（按对话） */
async function get(){if(!D){var r=await dbGet('apiSettings','worldBooks')||{};D={id:'worldBooks',books:(r.books||[]).map(bookOf),active:r.active||{},groups:r.groups||{},fx:r.fx||{}}}return D}
async function put(){await dbPut('apiSettings',D)}

/* ── 触发 ── */
function hit(e,text){
  if(e.constantActive)return true;
  return e.keywords.some(function(k){
    if(e.useRegex){try{return new RegExp(k,e.caseSensitive?'':'i').test(text)}catch(x){return false}}
    return e.caseSensitive?text.indexOf(k)>=0:text.toLowerCase().indexOf(k.toLowerCase())>=0})}
function hash(L){var a=2166136261,b=5381,s=JSON.stringify(L);for(var i=0;i<s.length;i++){var c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=(Math.imul(b,33)+c)|0}return (a>>>0).toString(36)+(b>>>0).toString(36)}
/* scan：用来找词的话；all：整段对话，粘滞、冷却、延迟都按它的条数算。同一段历史算几次结果都一样，重新生成不会多算 */
function evaluate(books,scan,all,prev){
  prev=prev||{};var n=all.length,same=prev.hash&&prev.n<=n&&prev.hash===hash(all.slice(0,prev.n)),old=same?prev.fx||{}:{},fx={},out=[],seq=0;
  function ctx(d){return scan.slice(-d).join('\n')}
  books.forEach(function(b){b.entries.forEach(function(e){
    var o=seq++;if(!e.enabled||!e.content.trim())return;
    var timed=e.sticky>0||e.cooldown>0,key=b.id+'|'+e.id,sig=timed?hash(e):'',f=timed&&old[key]&&old[key].sig===sig?old[key]:null,on=false;
    if(f&&f.at<=n){var gone=n-f.at;if(gone<=e.sticky){on=true;fx[key]=f}else if(gone<=e.sticky+e.cooldown){fx[key]=f;return}}
    if(!on){if(n<e.delay)return;on=hit(e,ctx(e.scanDepth));if(on&&timed)fx[key]={sig:sig,at:n}}
    if(on)out.push({e:e,o:o})})});
  out.sort(function(x,y){return y.e.priority-x.e.priority||x.o-y.o});
  return {entries:out.map(function(x){return x.e}),state:Object.keys(fx).length?{n:n,hash:hash(all),fx:fx}:null}}

/* ── 插入。hist 与 sys 都给副本，原来的不动 ── */
function join(L){return L.map(function(e){return e.content.trim()}).join('\n')}
function msgsOf(L){var by={},R=[];L.forEach(function(e){if(!by[e.role]){by[e.role]=[];R.push(e.role)}by[e.role].push(e)});
  return R.map(function(r){return r==='ASSISTANT'?{role:'assistant',content:join(by[r])}:{role:'user',content:'<system>\n'+join(by[r])+'\n</system>'}})}
function inject(L,hist,sys,noPrefill){
  var at={};POS.forEach(function(p){at[p[0]]=[]});L.forEach(function(e){at[e.position].push(e)});
  if(at.BEFORE_SYSTEM_PROMPT.length)sys=join(at.BEFORE_SYSTEM_PROMPT)+(sys?'\n'+sys:'');
  if(at.AFTER_SYSTEM_PROMPT.length)sys=(sys?sys+'\n':'')+join(at.AFTER_SYSTEM_PROMPT);
  var h=hist.slice();function ins(i,X){h.splice.apply(h,[i,0].concat(X));return X.length}
  if(at.TOP_OF_CHAT.length){var u=h.findIndex(function(m){return m.role==='user'});ins(u<0?h.length:u,msgsOf(at.TOP_OF_CHAT))}
  if(at.BOTTOM_OF_CHAT.length)ins(Math.max(0,h.length-1),msgsOf(at.BOTTOM_OF_CHAT));
  if(at.AT_DEPTH.length){var by={},len=h.length,add=0;at.AT_DEPTH.forEach(function(e){var d=noPrefill&&e.role==='ASSISTANT'?Math.max(1,e.injectDepth):e.injectDepth;(by[d]=by[d]||[]).push(e)});/* Claude 不收以助手的话结尾的请求 */
    Object.keys(by).map(Number).sort(function(a,b){return b-a}).forEach(function(d){add+=ins(Math.max(0,len-d)+add,msgsOf(by[d]))})}
  if(h.length&&h[0].role!=='user')h.unshift({role:'user',content:_HIST_LEAD_NOTE_M,images:[]});
  return {hist:h,sys:sys}}
function real(m){return m&&!m.mark&&!m.callFold&&typeof m.content==='string'&&(m.role==='user'||m.role==='assistant'||m.role==='ai')}
window._ibWorldBookM=async function(cfg,msgs,hist,sys,thread){
  await get();var ids=D.active[cfg.id]||[],B=D.books.filter(function(b){return b.enabled&&ids.indexOf(b.id)>=0});
  var key=cfg.id+'|'+(thread?thread.id:''),E=[].concat.apply([],B.map(function(b){return b.entries.filter(function(e){return e.enabled})}));
  if(!E.length){if(D.fx[key]){delete D.fx[key];put().catch(function(){})}return null}
  var L=msgs.filter(real),deep=E.reduce(function(a,e){return Math.max(a,e.scanDepth)},1);
  if(L.length<deep||E.some(function(e){return e.sticky||e.cooldown||e.delay})){/* 界面只载入了最近一页，要数整段对话时从库里取 */
    var end=msgs.length?msgs[msgs.length-1].timestamp||0:0,T=thread?thread.id:'';
    L=(await dbGetByIndex('chatMessages','byFriend',cfg.id)).filter(function(m){return real(m)&&String(m.threadId||'')===String(T)&&(m.timestamp||0)<=end}).sort(function(a,b){return (a.timestamp||0)-(b.timestamp||0)})}
  var seal=sealOf(cfg,thread),scan=L.filter(function(m){return (m.timestamp||0)>seal}).map(function(m){return m.content.trim()}).filter(Boolean);
  var r=evaluate(B,scan,L.map(function(m){return [m.role==='user'?'u':'a',m.content]}),D.fx[key]);
  if(r.state||D.fx[key]){if(r.state)D.fx[key]=r.state;else delete D.fx[key];put().catch(function(){})}
  if(!r.entries.length)return null;
  var N=r.entries.filter(function(e){return !e.constantActive});if(N.length)try{toast('世界书：'+N.map(ename).join('、'))}catch(e){}
  return inject(r.entries,hist,sys,_cfgFmtM(cfg)==='anthropic')};
window._ibWorldBookT={evaluate:evaluate,inject:inject,bookOf:bookOf,parse:parse};

/* ── 导入导出 ── */
function parse(j,file){
  if(!j||typeof j!=='object')return null;if(j.data&&typeof j.data==='object')j=j.data;var E=j.entries,off=0;
  if(Array.isArray(E))return {book:bookOf(Object.assign({},j,{name:j.name||file})),off:0};
  if(!E||typeof E!=='object')return null;
  /* 酒馆格式：只收意思对得上的，带宏、概率、二级关键词、时效等规则的先停用，免得触发范围悄悄变宽 */
  var out=Object.keys(E).reverse().map(function(k){var x=E[k]||{},p=x.position||0,keys=(Array.isArray(x.key)?x.key:[]).map(String),con=x.constant===true,
      odd=[0,1,4].indexOf(p)<0||(p===4&&[1,2].indexOf(x.role||0)<0)||/\{\{|<(user|bot|char|group)>/i.test(x.content+keys.join())||/^@@/.test(x.content)||x.sticky||x.cooldown||x.group||(x.useProbability!==false&&x.probability!=null&&x.probability!==100)||(x.triggers||[]).length||x.delayUntilRecursion
       ||(!con&&((x.selective!==false&&(x.keysecondary||[]).length)||x.matchWholeWords||x.vectorized||keys.some(function(s){return /^\/.+\/[a-z]*$/.test(s)})));
    if(odd)off++;return {name:x.comment||keys[0]||'',content:x.content||'',keywords:keys,enabled:!x.disable&&!odd,priority:-(x.order==null?100:x.order),position:p===0?'BEFORE_SYSTEM_PROMPT':p===4?'AT_DEPTH':'AFTER_SYSTEM_PROMPT',injectDepth:x.depth,role:x.role===2?'ASSISTANT':'USER',caseSensitive:x.caseSensitive===true,scanDepth:x.scanDepth||2,constantActive:con,delay:x.delay}});
  return {book:bookOf({name:j.name||file,description:j.description,entries:out}),off:off}}
function pickFile(){var i=document.createElement('input');i.type='file';i.accept='.json,application/json';i.addEventListener('change',async function(){var f=i.files&&i.files[0];if(!f)return;var r=null;
  try{r=parse(JSON.parse(await f.text()),f.name.replace(/\.json$/i,''))}catch(e){}if(!r){toast('读不懂这个文件，要 Kelivo 或酒馆导出的 .json');return}
  if(D.books.some(function(b){return b.id===r.book.id}))r.book.id=uid();D.books.push(r.book);var v=vec();if(v)bind(v,r.book.id,true);OPEN[r.book.id]=1;await put();paint();
  toast('已导入「'+bname(r.book)+'」'+(r.off?'，有 '+r.off+' 条用了不支持的规则，先停用了，看过再开':''))});i.click()}
function outFile(b){var blob=new Blob([JSON.stringify({version:1,type:'lorebook',data:b})],{type:'application/json'}),n=(bname(b).replace(/[\\/:*?"<>|]/g,'_').slice(0,80)||'lorebook')+'.json',f=null;
  try{f=new File([blob],n,{type:'application/json'})}catch(e){}
  if(f&&navigator.canShare&&navigator.canShare({files:[f]})){navigator.share({files:[f]}).catch(function(){});return}
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=n;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(a.href)},5000)}

/* ── 页面：书架 → 条目 / 配置 ── */
var OPEN={};
function ename(e){return e.name.trim()||'未命名条目'}
function bname(b){return b.name.trim()||'未命名世界书'}
function ais(){return _cfgs.filter(function(c){return !c._group})}
function vec(){var f='';try{f=JSON.parse(localStorage.getItem('ib_butler')||'{}').fid||''}catch(e){}return ais().some(function(c){return c.id===f})?f:(ais()[0]||{}).id||''}
function bind(fid,id,on){var L=(D.active[fid]||[]).filter(function(x){return x!==id});if(on)L.push(id);D.active[fid]=L}
function pos(e){return (POS.find(function(p){return p[0]===e.position})||POS[1])[1]+(e.position==='AT_DEPTH'?' · '+e.injectDepth:'')}
function fg(l,n,x){return '<div class="f-group"><label>'+l+(n?' <span class="lb-note">（'+n+'）</span>':'')+'</label>'+x+'</div>'}
function sel(id,L,v){return '<div class="sel"><select id="'+id+'">'+L.map(function(o){return '<option value="'+esc(o[0])+'"'+(o[0]===v?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></div>'}
function tog(id,t,s,on){return '<div class="tog"><div class="tog-m"><div class="tog-t">'+esc(t)+'</div>'+(s?'<div class="tog-s">'+s+'</div>':'')+'</div><div class="sw2'+(on?' on':'')+'" id="'+id+'" data-sw></div></div>'}
function n(id,v){return '<input type="text" inputmode="numeric" id="'+id+'" value="'+v+'">'}
function isOn(i){return el(i).classList.contains('on')}
async function open(){
  try{drawer(false)}catch(e){}if(el('lbk'))return;await get();V=null;Q='';
  W=document.createElement('div');W.id='lbk';W.innerHTML='<div class="lbk-h"><button type="button" class="btn" id="lbk-c"></button><b id="lbk-t"></b><button type="button" class="btn" id="lbk-a"></button></div><div id="lbk-b"></div>';document.body.appendChild(W);
  el('lbk-c').addEventListener('click',async function(){if(!V){W.remove();return}if(form()!==V.was&&!await confirmDlg('刚才改的还没保存，不要了？','不要了'))return;V=null;paint()});
  el('lbk-a').addEventListener('click',function(){if(!V)editBook(null);else if(V.kind==='book')saveBook();else saveEntry()});
  W.addEventListener('click',function(e){var s=e.target.closest('[data-sw]');if(s)s.classList.toggle('on')});paint()}
function head(t,c,a){el('lbk-t').textContent=t;el('lbk-c').textContent=c;el('lbk-a').textContent=a}
function form(){return JSON.stringify([].map.call(el('lbk-b').querySelectorAll('input,textarea,select,[data-sw]'),function(x){return x.dataset.sw!==undefined?x.classList.contains('on'):x.value}).concat(V&&V.keys||[]))}
function paint(){
  head('世界书','关闭','新加');var b=el('lbk-b'),G=[],y=b.scrollTop;D.books.forEach(function(k){var g=D.groups[k.id]||'';if(G.indexOf(g)<0)G.push(g)});G.sort(function(x,z){return !x-!z});
  b.innerHTML=(D.books.length?G.map(function(g){return (G.length>1?'<h4>'+esc(g||'未分组')+'</h4>':'')+D.books.filter(function(k){return (D.groups[k.id]||'')===g}).map(card).join('')}).join('')
     +'<div class="lbk-try">'+fg('试一下','','<input type="text" id="lbk-q" autocomplete="off" placeholder="打一句平时会说的话" value="'+esc(Q)+'">')+'<p class="lbk-p" id="lbk-r"></p></div>'
    :'<div class="lbk-e"><b>还没有世界书</b><p>一本书里可以放很多条目。聊到条目的关键词，它的内容才会带给 TA；平时不带。</p></div>')
   +'<button type="button" class="lbk-l" id="lbk-imp">导入 Kelivo 或酒馆的文件</button>';b.scrollTop=y;
  el('lbk-imp').addEventListener('click',pickFile);
  b.querySelectorAll('details').forEach(function(d){d.addEventListener('toggle',function(){OPEN[d.dataset.b]=d.open?1:0})});
  b.querySelectorAll('[data-do]').forEach(function(x){x.addEventListener('click',function(){var k=D.books.find(function(z){return z.id===x.dataset.b});if(!k)return;
    if(x.dataset.do==='cfg')editBook(k);else if(x.dataset.do==='out')outFile(k);else editEntry(k,k.entries.find(function(z){return z.id===x.dataset.e})||null)})});
  if(el('lbk-q')){el('lbk-q').addEventListener('input',function(){Q=this.value;test()});test()}}
function card(k){
  var on=k.entries.filter(function(e){return e.enabled}).length,who=ais().filter(function(c){return (D.active[c.id]||[]).indexOf(k.id)>=0}).map(cfgName);
  return '<details class="lbk-k'+(k.enabled?'':' off')+'" data-b="'+esc(k.id)+'"'+(OPEN[k.id]?' open':'')+'><summary><span><b>'+esc(bname(k))+'</b><i>'+(k.enabled?'':'已停用 · ')+'已启用 '+on+'/'+k.entries.length+' · '+(who.length?'给 '+esc(who.join('、')):'还没给谁用')+'</i></span></summary>'
   +(k.description?'<p class="lbk-p">'+esc(k.description)+'</p>':'')
   +k.entries.map(function(e){return '<button type="button" class="lbk-i'+(e.enabled?'':' off')+'" data-do="ent" data-b="'+esc(k.id)+'" data-e="'+esc(e.id)+'"><b>'+esc(ename(e))+'</b><i class="p-'+e.position+'">'+esc(pos(e))+'</i><span>'+(e.enabled?'':'已停用 · ')+(e.constantActive?'常驻':e.keywords.length?'关键词：'+esc(e.keywords.join('、')):'没有关键词，不会触发')+'</span></button>'}).join('')
   +'<div class="lbk-f"><button type="button" class="btn" data-do="ent" data-b="'+esc(k.id)+'">添加条目</button><button type="button" class="btn" data-do="cfg" data-b="'+esc(k.id)+'">配置</button><button type="button" class="btn" data-do="out" data-b="'+esc(k.id)+'">导出</button></div></details>'}
function test(){var q=Q.trim(),L=[];if(q)D.books.forEach(function(b){if(b.enabled)b.entries.forEach(function(e){if(e.enabled&&e.content.trim()&&hit(e,q))L.push(ename(e)+(e.constantActive?'（常驻）':''))})});
  el('lbk-r').textContent=!q?'':L.length?'会带上：'+L.join('、'):'不会带上任何条目'}
function move(L,x,d){var i=L.indexOf(x),j=i+d;if(i<0||j<0||j>=L.length)return false;L.splice(i,1);L.splice(j,0,x);return true}

function editBook(k){
  var isNew=!k;k=k||bookOf({});head(isNew?'新世界书':bname(k),'返回','保存');
  var gs=Object.keys(D.groups).map(function(i){return D.groups[i]}).filter(function(g,i,a){return g&&a.indexOf(g)===i}),b=el('lbk-b');
  b.innerHTML=fg('名称','','<input type="text" id="lbk-n" maxlength="60" value="'+esc(k.name)+'">')+fg('简介','只给你自己看，可以不填','<input type="text" id="lbk-d" maxlength="200" value="'+esc(k.description)+'">')
   +fg('给谁用','','<div class="lbk-w">'+ais().map(function(c){return tog('lbk-w-'+esc(c.id),cfgName(c),'',isNew?c.id===vec():(D.active[c.id]||[]).indexOf(k.id)>=0)}).join('')+'</div>')
   +tog('lbk-o','启用','关掉后，整本书都不带。',k.enabled)
   +fg('分组','书多了再用，可以不填','<input type="text" id="lbk-g" maxlength="20" list="lbk-gl" value="'+esc(D.groups[k.id]||'')+'"><datalist id="lbk-gl">'+gs.map(function(g){return '<option value="'+esc(g)+'">'}).join('')+'</datalist>')
   +(isNew?'':'<div class="lbk-f"><button type="button" class="btn" id="lbk-up">上移</button><button type="button" class="btn" id="lbk-dn">下移</button><button type="button" class="btn danger" id="lbk-x">删除</button></div>');
  b.scrollTop=0;V={kind:'book',k:k,isNew:isNew};V.was=form();if(isNew)return;
  [['lbk-up',-1],['lbk-dn',1]].forEach(function(p){el(p[0]).addEventListener('click',async function(){toast(move(D.books,k,p[1])?(p[1]<0?'往前挪了一位':'往后挪了一位'):'已经到头了');await put()})});
  el('lbk-x').addEventListener('click',async function(){if(!await confirmDlg('删除「'+bname(k)+'」和里面的 '+k.entries.length+' 个条目？删了找不回来。','删除'))return;
    D.books=D.books.filter(function(x){return x!==k});delete D.groups[k.id];Object.keys(D.active).forEach(function(f){bind(f,k.id,false)});V=null;await put();paint()})}
async function saveBook(){
  var k=V.k,isNew=V.isNew,g=el('lbk-g').value.trim();k.name=el('lbk-n').value.trim();k.description=el('lbk-d').value.trim();k.enabled=isOn('lbk-o');
  ais().forEach(function(c){bind(c.id,k.id,isOn('lbk-w-'+c.id))});if(g)D.groups[k.id]=g;else delete D.groups[k.id];
  if(isNew){D.books.push(k);OPEN[k.id]=1}V=null;try{await put()}catch(e){toast('没存上：'+e.message)}
  if(isNew)editEntry(k,null);else paint()}

function editEntry(k,e){
  var isNew=!e;e=e||entryOf({});head(isNew?'新条目':ename(e),'返回','保存');var b=el('lbk-b'),others=D.books.filter(function(x){return x!==k});
  b.innerHTML=fg('条目名称','','<input type="text" id="lbk-n" maxlength="60" value="'+esc(e.name)+'">')
   +fg('内容','','<textarea id="lbk-x" rows="9" placeholder="带给 TA 的原文。写什么，TA 就看到什么">'+esc(e.content)+'</textarea>')
   +fg('关键词','说到其中一个就触发','<div id="lbk-ks"></div><div class="lbk-kr"><input type="text" id="lbk-k" autocomplete="off" placeholder="输入关键词"><button type="button" class="btn" id="lbk-ka">添加</button></div>')
   +tog('lbk-al','常驻激活','不用说到关键词，每次都带。',e.constantActive)+tog('lbk-o','启用条目','',e.enabled)
   +'<details class="lbk-m"><summary>更多设置</summary>'
   +fg('注入位置','',sel('lbk-p',POS,e.position))+'<p class="lbk-p" id="lbk-ph"></p>'
   +'<div id="lbk-pr">'+fg('注入深度','0 是最后面，1 是你最新那句话之前',n('lbk-id',e.injectDepth))+'</div><div id="lbk-rr">'+fg('注入角色','',sel('lbk-ro',[['USER','用户'],['ASSISTANT','助手']],e.role))+'</div>'
   +fg('扫描深度','往回看几条消息找关键词，两个人的话都看',n('lbk-sd',e.scanDepth))+fg('优先级','几条一起触发时，数字大的排前面',n('lbk-pp',e.priority).replace(' inputmode="numeric"',''))
   +fg('粘滞（消息数）','触发后，接着的几条消息里一直带着',n('lbk-s1',e.sticky))+fg('冷却（消息数）','带完之后，几条消息内不再触发',n('lbk-s2',e.cooldown))+fg('延迟（消息数）','对话满几条消息才允许触发',n('lbk-s3',e.delay))
   +'<p class="lbk-p">你说一句、TA 回一句，算两条消息。0 就是不用。</p>'
   +tog('lbk-re','使用正则','关键词按正则表达式来认。',e.useRegex)+tog('lbk-cs','区分大小写','',e.caseSensitive)
   +(isNew||!others.length?'':fg('换到别的书','','<div class="lbk-kr">'+sel('lbk-to',others.map(function(x){return [x.id,bname(x)]}),others[0].id)+'<button type="button" class="btn" id="lbk-mv">移动</button><button type="button" class="btn" id="lbk-cp">复制</button></div>'))
   +'</details>'
   +(isNew?'':'<div class="lbk-f"><button type="button" class="btn" id="lbk-up">上移</button><button type="button" class="btn" id="lbk-dn">下移</button><button type="button" class="btn danger" id="lbk-del">删除</button></div>');
  b.scrollTop=0;V={kind:'entry',k:k,e:e,isNew:isNew,keys:e.keywords.slice()};
  function hint(){var p=el('lbk-p').value;el('lbk-pr').style.display=p==='AT_DEPTH'?'':'none';el('lbk-rr').style.display=/CHAT|DEPTH/.test(p)?'':'none';
    el('lbk-ph').textContent={BEFORE_SYSTEM_PROMPT:'放在 TA 的人设前面。',AFTER_SYSTEM_PROMPT:'放在 TA 的人设后面。适合人物、地点这类设定。',TOP_OF_CHAT:'放在这段对话的最开头。',BOTTOM_OF_CHAT:'放在你最新那句话前面，离 TA 的回答近，适合要 TA 照做的指令。',AT_DEPTH:'从最新一句往回数，放在第几条前面。'}[p]}
  function chips(){el('lbk-ks').innerHTML=V.keys.map(function(x,i){return '<button type="button" data-i="'+i+'" aria-label="去掉 '+esc(x)+'">'+esc(x)+'<u>×</u></button>'}).join('');
    el('lbk-ks').querySelectorAll('button').forEach(function(x){x.addEventListener('click',function(){V.keys.splice(+x.dataset.i,1);chips()})})}
  V.add=function(){var i=el('lbk-k');(isOn('lbk-re')?[i.value]:i.value.split(/[,，、;；\n]/)).forEach(function(x){x=x.trim();if(x&&V.keys.indexOf(x)<0)V.keys.push(x)});i.value='';chips()};
  el('lbk-ka').addEventListener('click',V.add);el('lbk-k').addEventListener('keydown',function(x){if(x.key==='Enter'&&!x.isComposing){x.preventDefault();V.add()}});
  el('lbk-p').addEventListener('change',hint);hint();chips();V.was=form();if(isNew)return;
  [['lbk-up',-1],['lbk-dn',1]].forEach(function(p){el(p[0]).addEventListener('click',async function(){toast(move(k.entries,e,p[1])?(p[1]<0?'往前挪了一位':'往后挪了一位'):'已经到头了');await put()})});
  el('lbk-del').addEventListener('click',async function(){if(!await confirmDlg('删除「'+ename(e)+'」？删了找不回来。','删除'))return;k.entries=k.entries.filter(function(x){return x!==e});V=null;await put();paint()});
  function to(cp){return async function(){var t=D.books.find(function(x){return x.id===el('lbk-to').value});if(!t||!fillEntry())return;
    if(!cp)k.entries=k.entries.filter(function(x){return x!==e});t.entries.push(cp?Object.assign({},e,{id:uid(),keywords:e.keywords.slice()}):e);V=null;await put();paint();toast((cp?'已复制到「':'已移动到「')+bname(t)+'」')}}
  if(el('lbk-mv')){el('lbk-mv').addEventListener('click',to(false));el('lbk-cp').addEventListener('click',to(true))}}
function fillEntry(){
  V.add();var c=el('lbk-x').value.trim(),on=isOn('lbk-al');if(!c){toast('内容还没写');return false}
  Object.assign(V.e,entryOf({id:V.e.id,name:el('lbk-n').value.trim(),content:c,keywords:V.keys,constantActive:on,enabled:isOn('lbk-o'),position:el('lbk-p').value,injectDepth:el('lbk-id').value,role:el('lbk-ro').value,scanDepth:el('lbk-sd').value,priority:el('lbk-pp').value,sticky:el('lbk-s1').value,cooldown:el('lbk-s2').value,delay:el('lbk-s3').value,useRegex:isOn('lbk-re'),caseSensitive:isOn('lbk-cs')}));
  return true}
async function saveEntry(){
  if(!fillEntry())return;var v=V;if(v.isNew)v.k.entries.push(v.e);OPEN[v.k.id]=1;V=null;
  try{await put();toast(v.e.keywords.length||v.e.constantActive?'已保存':'已保存。还没写关键词，也没开常驻，暂时不会触发')}catch(e){toast('没存上：'+e.message)}paint()}

function start(){
  var st=document.createElement('style');st.textContent='#lbk{--ibk-bg:#f3f7fc;position:fixed;inset:0;z-index:300;display:flex;flex-direction:column;background:linear-gradient(var(--sheet),var(--sheet)),var(--ibk-bg);color:var(--tx)}body.theme-infernal #lbk{--ibk-bg:#141c30}#lbk i{font-style:normal}.lbk-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:calc(10px + var(--satR)) 14px 10px;border-bottom:1px solid var(--line)}.lbk-h b{flex:1;text-align:center;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#lbk-b{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:18px 18px calc(32px + var(--sab))}#lbk h4{margin:18px 0 0;font-size:.8rem;font-weight:600;color:var(--tx2)}.lbk-p{margin:0 0 14px;font-size:.8rem;line-height:1.7;color:var(--tx2)}.f-group+.lbk-p{margin-top:-8px}'
   +'.lbk-e{margin:88px 12px 40px;text-align:center;color:var(--tx2);line-height:1.8;font-size:.9rem}.lbk-e b{display:block;margin-bottom:8px;font-size:1.05rem;color:var(--tx)}.lbk-e p{margin:0}.lbk-l{display:block;margin:26px auto 0;padding:10px;border:0;background:none;color:var(--acc);font:inherit;font-size:.84rem;cursor:pointer}'
   +'.lbk-k{border-bottom:1px solid var(--line)}.lbk-k>summary,.lbk-m>summary{display:flex;align-items:center;gap:12px;padding:16px 2px;cursor:pointer;list-style:none}.lbk-k>summary::-webkit-details-marker,.lbk-m>summary::-webkit-details-marker{display:none}.lbk-k>summary>span{flex:1;min-width:0}.lbk-k>summary b{display:block;font-weight:600;font-size:1.05rem;overflow-wrap:anywhere}.lbk-k>summary i{display:block;margin-top:4px;font-size:.76rem;color:var(--tx2)}.lbk-k>summary::after,.lbk-m>summary::after{content:"";flex:none;width:7px;height:7px;margin-right:4px;border:solid var(--tx3);border-width:1.5px 1.5px 0 0;transform:rotate(45deg);transition:transform .2s}.lbk-k[open]>summary::after,.lbk-m[open]>summary::after{transform:rotate(135deg)}.lbk-m>summary{justify-content:space-between;color:var(--tx2)}#lbk .tog+.f-group{margin-top:18px}.lbk-m>.tog{margin:0}'
   +'.lbk-i{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;width:100%;padding:13px 2px 13px 14px;border:0;border-top:1px solid var(--line);background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}.lbk-i b{min-width:0;font-weight:500;overflow-wrap:anywhere}.lbk-i span{flex:0 0 100%;font-size:.8rem;color:var(--tx2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lbk-i i{padding:2px 7px;border-radius:6px;font-size:.7rem;color:var(--c);background:color-mix(in srgb,var(--c) 13%,transparent)}.lbk-i.off,.lbk-k.off>summary{opacity:.55}'
   +'#lbk .p-BEFORE_SYSTEM_PROMPT{--c:#7052c2}#lbk .p-AFTER_SYSTEM_PROMPT{--c:#2864ba}#lbk .p-TOP_OF_CHAT{--c:#227c69}#lbk .p-BOTTOM_OF_CHAT{--c:#9a5b13}#lbk .p-AT_DEPTH{--c:#b33a65}body.theme-infernal #lbk .p-BEFORE_SYSTEM_PROMPT{--c:#b6a0ff}body.theme-infernal #lbk .p-AFTER_SYSTEM_PROMPT{--c:#82b6ff}body.theme-infernal #lbk .p-TOP_OF_CHAT{--c:#70cfb8}body.theme-infernal #lbk .p-BOTTOM_OF_CHAT{--c:#ffbd76}body.theme-infernal #lbk .p-AT_DEPTH{--c:#ff9cb9}'
   +'.lbk-f{display:flex;gap:10px;padding:14px 0 18px}.lbk-f .btn{flex:1}.lbk-try{margin-top:30px}.lbk-try .f-group{margin-bottom:0}.lbk-try .lbk-p{min-height:1.7em;margin:10px 2px 0}#lbk textarea{line-height:1.7;resize:vertical}.lbk-kr{display:flex;gap:10px;align-items:center}.lbk-kr input,.lbk-kr .sel{flex:1;min-width:0}.lbk-kr .btn{flex:none}#lbk-ks{display:flex;flex-wrap:wrap;gap:8px}#lbk-ks:not(:empty){margin-bottom:10px}#lbk-ks button{display:flex;align-items:center;gap:8px;max-width:100%;padding:7px 12px;border:1px solid var(--line);border-radius:999px;background:none;color:var(--tx);font:inherit;font-size:.86rem;overflow-wrap:anywhere;text-align:left;cursor:pointer}#lbk-ks u{text-decoration:none;color:var(--tx3)}';
  document.head.appendChild(st);
  var ref=el('dw-lib')||document.querySelector('.dw-item[data-page="icode"]'),it=document.createElement('div');if(!ref)return;
  it.className='dw-item';it.style.cssText='--dh:262';it.id='dw-wb';it.innerHTML='<span class="dw-med"><svg viewBox="0 0 24 24"><path d="M6 4.500h12.500v15H6.500a2 2 0 0 1-2-2V6A1.500 1.500 0 0 1 6 4.500z"/><path d="M4.500 17.500a2 2 0 0 1 2-2h12"/><path d="M9 8.500h6"/></svg></span><span class="dw-en">Lorebook</span><span class="dw-cn">世界书</span>';
  it.addEventListener('click',open);ref.parentNode.insertBefore(it,ref);
  get().catch(function(){});window.addEventListener('ib-imported',function(){D=null;V=null;if(el('lbk'))el('lbk').remove();get().catch(function(){})})}
var t=setInterval(function(){if(!window._ibBootDone)return;clearInterval(t);try{if(db)setTimeout(start,400)}catch(e){console.error('[IB 世界书]',e)}},300);
})();
