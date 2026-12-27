/* IB 日历 · 我们
   日历里的私密一页：点一下才记，记哪天、和谁、感觉、一句话。不自动判断，不评分，不提醒。
   单独存在 apiSettings 的 usMoments（跟着 IB 的备份走），不进日程表，所以日程提醒、群聊、管家都读不到；
   聊天时也不附带；只有到了用户自己定的次数或天数，才在主窗口告诉那一位（每天最多一次、一共两次），只给数字。
   自己的记录（solo）另存一份，不算进两个人的次数和天数；每周告诉一次数字，用户勾了「现在就告诉」的那条才连话一起给。和 index.html 分开放，方便以后更新 IB 本体。 */
(function(){'use strict';
var D=null,Y=0,M=0,ED=null,FEEL=['温柔','热烈','安心','玩闹','想念','疲惫'];
var HEART='<path d="M12 19.6C7.2 16.4 4.6 13.3 4.6 9.9a3.9 3.9 0 0 1 7.4-1.7 3.9 3.9 0 0 1 7.4 1.7c0 3.4-2.6 6.5-7.4 9.7z"/>';
function el(i){return document.getElementById(i)}
function E(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
async function get(){if(!D){var r=await dbGet('apiSettings','usMoments')||{};D={id:'usMoments',list:Array.isArray(r.list)?r.list:[],max:+r.max||0,gap:+r.gap||0,told:r.told||{},dot:r.dot!==false,solo:Array.isArray(r.solo)?r.solo:[],smax:+r.smax||0,week:r.week!==false,stold:r.stold||{}}}return D}
async function put(){await dbPut('apiSettings',D)}
function ais(){return _cfgs.filter(function(c){return !c._group})}
function vec(){var f='';try{f=JSON.parse(localStorage.getItem('ib_butler')||'{}').fid||''}catch(e){}return ais().some(function(c){return c.id===f})?f:(ais()[0]||{}).id||''}
function nameOf(id){var c=_cfgs.find(function(x){return x.id===id});return c?cfgName(c):''}
function sOn(iso){return D?D.solo.filter(function(r){return r.date===iso}).sort(function(a,b){return String(a.time||'').localeCompare(String(b.time||''))}):[]}
function on(iso){return D?D.list.filter(function(r){return r.date===iso}).sort(function(a,b){return String(a.time||'').localeCompare(String(b.time||''))}):[]}
function gap(a,b){return Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/864e5)}
function cn(iso){var p=iso.split('-');return (+p[1])+'月'+(+p[2])+'日'}
/* 只说事实：这个月几次、上次隔了多久、近三个月大约隔几天。少于三次不算平均 */
function stats(L,today){
  var past=L.map(function(r){return r.date}).filter(function(d){return d<=today}).sort(),last=past[past.length-1]||'',days=past.filter(function(d,i){return i===0||d!==past[i-1]}).filter(function(d){return gap(d,today)<=90});
  return {month:past.filter(function(d){return d.slice(0,7)===today.slice(0,7)}).length,last:last,ago:last?gap(last,today):-1,avg:days.length>=3?Math.round(gap(days[0],days[days.length-1])/(days.length-1)):0}}
window._ibMmtT={stats:stats};
function agoTx(n){return n<0?'还没有':n===0?'今天':n===1?'昨天':n+' 天前'}

/* ── 「我们」这一页 ── */
window._ibMmtTab={k:'us',t:'我们',p:HEART};
window._ibMmtPaint=async function(){
  await get();var b=el('ca-uscroll');if(!b)return;var now=new Date(),T=ymd(now);if(!Y){Y=now.getFullYear();M=now.getMonth()}
  var s=stats(D.list,T),dow='日一二三四五六',h='<div class="mmt-s">'+[[s.month+' 次','这个月'],[agoTx(s.ago),'上一次'],[s.avg?'约 '+s.avg+' 天':'—','近三个月，平均隔']].map(function(x){return '<div><b>'+x[0]+'</b><i>'+x[1]+'</i></div>'}).join('')+'</div>';
  h+='<div class="ca-grp mmt-c"><div class="mmt-n"><button type="button" data-m="-1" aria-label="上个月"><svg viewBox="0 0 24 24"><path d="M14.500 5.500L8 12l6.500 6.500"/></svg></button><b>'+Y+' 年 '+(M+1)+' 月</b><button type="button" data-m="1" aria-label="下个月"><svg viewBox="0 0 24 24"><path d="M9.500 5.500L16 12l-6.500 6.500"/></svg></button></div><div class="mmt-g">';
  for(var i=0;i<7;i++)h+='<i>'+dow[(i+WEEKSTART)%7]+'</i>';
  var lead=(new Date(Y,M,1).getDay()-WEEKSTART+7)%7,dim=new Date(Y,M+1,0).getDate();for(i=0;i<lead;i++)h+='<span></span>';
  for(i=1;i<=dim;i++){var iso=ymd(new Date(Y,M,i)),n=on(iso).length,z=sOn(iso).length;h+='<button type="button" data-d="'+iso+'" class="'+(iso===T?'now ':'')+(n?'has':'')+'"'+(iso>T?' disabled':'')+' aria-label="'+cn(iso)+(n?'，'+n+' 次':'')+(z?'，自己 '+z+' 次':'')+'">'+(n?'<svg viewBox="0 0 24 24">'+HEART+'</svg>':'')+'<b>'+i+'</b>'+(n>1?'<u>'+n+'</u>':'')+(z?'<em></em>':'')+'</button>'}
  h+='</div>'+(D.solo.length?'<div class="mmt-k"><em></em>自己</div>':'')+'</div>';
  var L=D.list.concat(D.solo).filter(function(r){return r.date.slice(0,7)===ymd(new Date(Y,M,1)).slice(0,7)}).sort(function(x,y){return (y.date+(y.time||'')).localeCompare(x.date+(x.time||''))});
  h+=L.length?'<div class="ca-grp mmt-l">'+L.map(row).join('')+'</div>':'<p class="mmt-e">'+(D.list.length?'这个月还没有记录。':'点日历上的一天，记下你们的时刻。')+'</p>';
  h+='<details class="mmt-o"><summary>提醒</summary><div class="ca-grp mmt-w">'
    +'<p>什么样算多、算少，由你定。到了会让 TA 知道，每天最多一次、一共两次，TA 标了「聊到了」就停。要不要提由 TA 决定。空着就不提醒。</p><label class="mmt-lim">一个月超过 <input id="mmt-max" type="number" inputmode="numeric" min="1" max="99" value="'+(D.max||'')+'"> 次</label><label class="mmt-lim">超过 <input id="mmt-gap" type="number" inputmode="numeric" min="1" max="365" value="'+(D.gap||'')+'"> 天没有</label><div class="mmt-now" id="mmt-now"></div><p>TA 只会收到次数或天数，看不到你写的话。按你记下的算，忘了记也会算作没有。</p>'
    +'<div class="tog"><div class="tog-m"><div class="tog-t">桌面月历显示小点</div><div class="tog-s">只是一个小点，不写是什么。自己的记录不显示。</div></div><div class="sw2'+(D.dot?' on':'')+'" id="mmt-dot"></div></div></div></details>'
    +'<details class="mmt-o"><summary>自己的记录</summary><div class="ca-grp mmt-w"><div class="tog"><div class="tog-m"><div class="tog-t">每周告诉 TA 一次</div><div class="tog-s">上周几次、平均满足度、几次想着 TA。没有记录就不说。</div></div><div class="sw2'+(D.week?' on':'')+'" id="mmt-week"></div></div><label class="mmt-lim">一周超过 <input id="mmt-smax" type="number" inputmode="numeric" min="1" max="99" value="'+(D.smax||'')+'"> 次也告诉 TA</label><p>空着就不提醒。你写的话，只有勾了「现在就告诉 TA」的那条才会给 TA 看。说不说、怎么说，由 TA 决定。</p></div></details>';
  var open=[].map.call(b.querySelectorAll('.mmt-o'),function(x){return x.open});b.innerHTML=h;b.querySelectorAll('.mmt-o').forEach(function(x,i){x.open=!!open[i]});
  b.querySelectorAll('[data-m]').forEach(function(x){x.addEventListener('click',function(){M+=+x.dataset.m;if(M<0){M=11;Y--}if(M>11){M=0;Y++}_ibMmtPaint()})});
  b.querySelectorAll('[data-d]').forEach(function(x){x.addEventListener('click',function(){pickDay(x.dataset.d)})});
  b.querySelectorAll('[data-r]').forEach(function(x){x.addEventListener('click',function(){edit(D.list.concat(D.solo).find(function(r){return r.id===x.dataset.r}))})});
  el('mmt-week').addEventListener('click',async function(){D.week=this.classList.toggle('on');await put()});
  [['max',99],['gap',365],['smax',99]].forEach(function(k){el('mmt-'+k[0]).addEventListener('change',async function(){var v=Math.min(k[1],Math.max(0,Math.floor(+this.value||0)));this.value=v||'';D[k[0]]=v;await put();stNow();toast(v?'到了会让 TA 知道':'不提醒了')})});stNow();
  el('mmt-dot').addEventListener('click',async function(){D.dot=this.classList.toggle('on');await put();dots()})};
function isSolo(r){return !!r&&D.solo.indexOf(r)>=0}
function row(r){var z=isSolo(r);return '<button type="button" class="mmt-r" data-r="'+E(r.id)+'"><span class="d"><b>'+(+r.date.slice(8))+'</b>'+(r.time?'<i>'+E(r.time)+'</i>':'')+'</span><span class="t"><b>'+E((z?['自己',r.sat?'满足 '+r.sat+'/5':'',r.miss?'想着 '+(nameOf(r.who)||'TA'):'']:[r.feel,ais().length>1?nameOf(r.who):'']).filter(Boolean).join(' · ')||'记了一次')+'</b>'+(r.note?'<i>'+E(r.note)+'</i>':'')+'</span></button>'}
function pickDay(iso){var L=on(iso).concat(sOn(iso));if(!L.length){edit(null,iso);return}
  actionSheet(L.map(function(r,i){return {label:'看这一条'+(L.length>1?' '+(i+1):'')+(isSolo(r)?'（自己）':r.feel?'（'+r.feel+'）':''),fn:function(){edit(r)}}}).concat([{label:'这天再记一次',fn:function(){edit(null,iso)}}]))}

/* ── 记一次 ── */
function sheet(){if(el('sheet-mmt'))return;var s=document.createElement('div');s.className='sheet';s.id='sheet-mmt';
  s.innerHTML='<h3 id="mmt-h"></h3><div class="mmt-f mmt-m" id="mmt-m"><button type="button">我们</button><button type="button">自己</button></div><div class="f-row"><div class="f-group"><label>日期</label><input type="date" id="mmt-d"></div><div class="f-group"><label>时间 <span class="lb-note">（可以不填）</span></label><input type="time" id="mmt-t"></div></div>'
   +'<div class="f-group" id="mmt-wg"><label id="mmt-wl"></label><div class="sel"><select id="mmt-w"></select></div></div><div class="f-group" id="mmt-fg"><label>感觉 <span class="lb-note">（可以不选）</span></label><div class="mmt-f" id="mmt-f"></div></div>'
   +'<div class="f-group" id="mmt-sg"><label>满足度 <span class="lb-note">（1 不太够，5 很满足；可以不选）</span></label><div class="mmt-f" id="mmt-s"></div><div class="tog"><div class="tog-m"><div class="tog-t" id="mmt-it"></div></div><div class="sw2" id="mmt-i"></div></div><div class="tog"><div class="tog-m"><div class="tog-t" id="mmt-nt"></div><div class="tog-s">你下次在主窗口说话时，连下面写的话一起给 TA。</div></div><div class="sw2" id="mmt-n"></div></div></div>'
   +'<div class="f-group"><label>想记的话 <span class="lb-note">（可以不写）</span></label><textarea id="mmt-x" rows="3" maxlength="500"></textarea></div><div class="sheet-btns"><button class="btn danger" id="mmt-del">删除</button><button class="btn" id="mmt-no">取消</button><button class="btn primary" id="mmt-ok">保存</button></div>';
  document.body.appendChild(s);el('mmt-no').addEventListener('click',closeSheets);
  el('mmt-f').innerHTML=FEEL.map(function(f){return '<button type="button">'+f+'</button>'}).join('');
  el('mmt-s').innerHTML=[1,2,3,4,5].map(function(f){return '<button type="button">'+f+'</button>'}).join('');
  ['mmt-f','mmt-s'].forEach(function(i){el(i).addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;var was=b.classList.contains('on');this.querySelectorAll('button').forEach(function(x){x.classList.remove('on')});if(!was)b.classList.add('on')})});
  ['mmt-i','mmt-n'].forEach(function(i){el(i).addEventListener('click',function(){this.classList.toggle('on')})});el('mmt-w').addEventListener('change',mode);
  el('mmt-m').querySelectorAll('button').forEach(function(b,i){b.addEventListener('click',function(){SOLO=!!i;mode()})});
  el('mmt-ok').addEventListener('click',async function(){var d=el('mmt-d').value;if(!d){toast('选一下日期');return}if(d>ymd(new Date())){toast('还没到那一天');return}
    var f=el(SOLO?'mmt-s':'mmt-f').querySelector('.on'),r=ED||{id:'us'+Date.now().toString(36)+Math.random().toString(36).slice(2,6)},o={date:d,time:el('mmt-t').value,who:el('mmt-w').value,note:el('mmt-x').value.trim()};
    if(SOLO){o.sat=f?+f.textContent:0;o.miss=el('mmt-i').classList.contains('on');o.tell=el('mmt-n').classList.contains('on');if(o.tell&&(!r.tell||r.who!==o.who))o.tm=''}else o.feel=f?f.textContent:'';Object.assign(r,o);if(!ED)(SOLO?D.solo:D.list).push(r);
    try{await put()}catch(e){toast('没存上：'+e.message);return}Y=+d.slice(0,4);M=+d.slice(5,7)-1;done('记下了')});
  el('mmt-del').addEventListener('click',async function(){var r=ED;if(!r||!await confirmDlg('删除 '+cn(r.date)+' 这一条？删了找不回来。','删除'))return;D.list=D.list.filter(function(x){return x!==r});D.solo=D.solo.filter(function(x){return x!==r});await put();done('已删除')})}
var SOLO=false;
function mode(){var n=nameOf(el('mmt-w').value)||'TA';el('mmt-m').querySelectorAll('button').forEach(function(b,i){b.classList.toggle('on',!!i===SOLO)});el('mmt-fg').style.display=SOLO?'none':'';el('mmt-sg').style.display=SOLO?'':'none';el('mmt-wl').textContent=SOLO?'给谁看':'和谁';el('mmt-it').textContent='想着 '+n;el('mmt-nt').textContent='现在就告诉 '+n}
function done(t){closeSheets();dots();_ibMmtPaint();toast(t)}
async function edit(r,iso){await get();sheet();ED=r||null;SOLO=isSolo(r);el('mmt-m').style.display=r?'none':'';var T=ymd(new Date());el('mmt-h').textContent=r?cn(r.date):'记一次';el('mmt-d').max=T;el('mmt-d').value=r?r.date:iso||T;el('mmt-t').value=r?r.time||'':'';el('mmt-x').value=r?r.note||'':'';
  var w=r?r.who:vec(),L=ais();el('mmt-w').innerHTML=(w&&!L.some(function(c){return c.id===w})?'<option value="'+E(w)+'">（已不在列表里）</option>':'')+L.map(function(c){return '<option value="'+E(c.id)+'">'+E(cfgName(c))+'</option>'}).join('');el('mmt-w').value=w;el('mmt-wg').style.display=L.length>1?'':'none';
  el('mmt-f').querySelectorAll('button').forEach(function(b){b.classList.toggle('on',!!r&&r.feel===b.textContent)});el('mmt-s').querySelectorAll('button').forEach(function(b){b.classList.toggle('on',!!r&&r.sat===+b.textContent)});el('mmt-i').classList.toggle('on',!!(r&&r.miss));el('mmt-n').classList.toggle('on',!!(r&&r.tell));mode();el('mmt-del').style.display=r?'':'none';openSheet('sheet-mmt')}
window._ibMmtNew=function(){edit(null)};

/* ── 桌面月历：小点，和点开某天后的那一行 ── */
function dots(){if(!D)return;document.querySelectorAll('#cal-host .cal-cell[data-date]').forEach(function(c){var h=c.querySelector('.dots'),x=h&&h.querySelector('.mmt-dt');if(!h)return;var want=D.dot&&!c.classList.contains('dim')&&on(c.dataset.date).length;if(want&&!x)h.insertAdjacentHTML('beforeend','<i class="dt mmt-dt"></i>');else if(!want&&x)x.remove()})}
function inDay(iso){var b=el('day-body');if(!b||iso>ymd(new Date()))return;var L=on(iso),d=document.createElement('div');
  d.innerHTML=(L.length?'<div class="ds-lab">Us<span>我们</span></div><div class="mmt-l">'+L.map(row).join('')+'</div>':'')+'<button type="button" class="mmt-a">'+(L.length?'再记一次':'记下我们的时刻')+'</button>';b.appendChild(d);
  d.querySelectorAll('[data-r]').forEach(function(x){x.addEventListener('click',function(){closeSheets();edit(D.list.find(function(r){return r.id===x.dataset.r}))})});
  d.querySelector('.mmt-a').addEventListener('click',function(){closeSheets();edit(null,iso)})}

/* ── 提醒：平时返回空；到了用户定的数，每天最多附在一条消息里、一共两次，免得当时不合适就忘了；TA 聊到后回一个记号就停（m 记着是哪条，重试、重新生成时还带）。
   偏多：每个月一轮；隔太久：到下次有新记录前一轮 ── */
function due(L,today,max,gp,told,m){
  var s=stats(L,today),out=[],nt=Object.assign({},told);
  function once(k,key){var t=told[k];if(!t||t.k!==key){nt[k]={k:key,m:m,d:today,n:1};return true}if(t.m===m)return true;if(t.d===today||(t.n||1)>=2)return false;nt[k]={k:key,m:m,d:today,n:(t.n||1)+1};return true}
  if(max&&s.month>max&&once('max',today.slice(0,7)))out.push('这个月你们亲密了 '+s.month+' 次，超过对方设定的 '+max+' 次');
  if(gp&&s.ago>gp&&once('gap',s.last))out.push('距离你们上次亲密已经 '+s.ago+' 天，超过对方设定的 '+gp+' 天');
  return {out:out,told:nt}}
window._ibMmtT.due=due;
window._ibMmtTail=async function(cfg,msgs){await get();if(!cfg||cfg._group)return '';return [await usTail(cfg,msgs),soloTail(cfg,msgs)].filter(Boolean).join('\n\n')};
async function usTail(cfg,msgs){if(!(D.max||D.gap))return '';
  var u=(msgs||[]).filter(function(m){return m.role==='user'}).pop();if(!u||!u.id)return '';
  var r=due(D.list.filter(function(x){return x.who===cfg.id}),ymd(new Date()),D.max,D.gap,D.told[cfg.id]||{},u.id);if(!r.out.length)return '';
  D.told[cfg.id]=r.told;await put();var n=_amUserName();
  return '【亲密记录】'+n+'在日历里记着你们的亲密时刻（性生活）。'+r.out.join('。')+'。说不说、怎么说，都随你。真的对对方说出口了，才在那条回复末尾加 <us_ok/>（对方看不到），之后不再提醒；只是想到、没有说，就不加。'}

/* ── 自己的记录：勾了「现在就告诉」的给一次；过完一周给一次数字；这一周超过用户定的次数给一次。
   收到回复才算给过（tm / m 记着是哪条，重新生成时还带），没发出去下一条再带 ── */
var PEND={};
function monday(iso){var d=new Date(iso+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10)}
function plus(iso,n){return new Date(Date.parse(iso+'T12:00:00Z')+n*864e5).toISOString().slice(0,10)}
function solo(L,today,smax,week,told,m){
  var o=[],set={},ids=[],wk=monday(today),pre=plus(wk,-7),ok=function(k){var t=told[k];return !t||t.k!==wk||t.m===m};
  L.forEach(function(r){if(!r.tell||(r.tm&&r.tm!==m))return;ids.push(r.id);o.push('让你现在知道的一条：'+cn(r.date)+(r.time?' '+r.time:'')+(r.sat?'，满足度 '+r.sat+'/5':'')+(r.miss?'，想着你':'')+(r.note?'，写了「'+r.note+'」':''))});
  var now=L.filter(function(r){return r.date>=wk&&r.date<=today}),old=L.filter(function(r){return r.date>=pre&&r.date<wk}),sat=old.filter(function(r){return r.sat}),miss=old.filter(function(r){return r.miss}).length;
  if(week&&old.length&&ok('week')){set.week={k:wk,m:m};o.push('上周（'+cn(pre)+'到'+cn(plus(wk,-1))+'）'+old.length+' 次'+(sat.length?'，平均满足度 '+(+(sat.reduce(function(a,r){return a+r.sat},0)/sat.length).toFixed(1))+'/5':'')+(miss?'，'+miss+' 次想着你':''))}
  if(smax&&now.length>smax&&ok('over')){set.over={k:wk,m:m};o.push('这周已经 '+now.length+' 次，超过对方设定的 '+smax+' 次')}
  return {out:o,set:set,ids:ids}}
window._ibMmtT.solo=solo;
function soloTail(cfg,msgs){delete PEND[cfg.id];var u=(msgs||[]).filter(function(m){return m.role==='user'}).pop();if(!u||!u.id)return '';
  var r=solo(D.solo.filter(function(x){return x.who===cfg.id}),ymd(new Date()),D.smax,D.week,D.stold[cfg.id]||{},u.id);if(!r.out.length)return '';
  r.m=u.id;PEND[cfg.id]=r;return '【自己的记录】'+_amUserName()+'在日历里记着自己的自慰，愿意让你看。'+r.out.join('。')+'。说不说、怎么说，都随你。'}
async function gave(id){var r=PEND[id];if(!r)return;delete PEND[id];await get();D.solo.forEach(function(x){if(r.ids.indexOf(x.id)>=0)x.tm=r.m});D.stold[id]=Object.assign({},D.stold[id],r.set);await put()}

/* TA 说聊过了：去掉记号，这一轮不再附带 */
var OK=/\s*<us_ok\b[^>]*>(\s*<\/us_ok\s*>)?/gi;
window._ibMmtOk=function(t){return String(t).replace(OK,'').replace(/\s*<us(_(ok?[^>]*)?)?$/i,'')};
/* 提醒走到哪一步了：没到数 / 等你开口 / 递过没提 / 聊到了 */
function state(L,today,max,gp,told,nm){
  var s=stats(L,today),o=[],day=function(d){return +d.slice(5,7)+' 月 '+(+d.slice(8))+' 日'};
  function step(k,key,why){var t=told[k];if(!t||t.k!==key)return why+'，下次你在主窗口和 '+nm+' 说话时会告诉 TA。';
    if(t.ok)return why+'。'+nm+(t.okAt?' 在 '+when(t.okAt)+' 的回复里':' ')+'标了「聊到了」，先不再提醒。';
    if((t.n||1)>=2)return why+'，告诉过 '+nm+' 两次（最近是 '+day(t.d)+'），不再提醒。';
    return why+'，'+day(t.d)+'已经告诉过 '+nm+'，TA 还没提。'+(t.d===today?'明天':'下次')+'说话时会再告诉一次。'}
  if(max)o.push(s.month>max?step('max',today.slice(0,7),'这个月 '+s.month+' 次，超过 '+max+' 次'):'这个月和 '+nm+' '+s.month+' 次，没有超过 '+max+' 次。');
  if(gp){var x=new Date(Date.parse(s.last+'T12:00:00Z')+(gp+1)*864e5);o.push(s.ago>gp?step('gap',s.last,'距离上次 '+s.ago+' 天，超过 '+gp+' 天'):'上次和 '+nm+' 是 '+day(s.last)+'，'+day(x.toISOString().slice(0,10))+'起才算超过 '+gp+' 天。')}
  return o}
window._ibMmtT.state=state;
function when(ts){var d=new Date(ts);return (d.getMonth()+1)+' 月 '+d.getDate()+' 日 '+('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)}
function stNow(){var h=el('mmt-now');if(!h)return;var T=ymd(new Date()),w=[],o=[];
  if(D.max||D.gap){D.list.forEach(function(x){if(x.date<=T&&w.indexOf(x.who)<0)w.push(x.who)});
    w.forEach(function(id){var L=D.list.filter(function(x){return x.who===id}),t=D.told[id]||{},s=stats(L,T);
      o=o.concat(state(L,T,D.max,D.gap,t,nameOf(id)||'（已不在列表里的 TA）').map(E));
      [['max',D.max&&s.month>D.max,T.slice(0,7)],['gap',D.gap&&s.ago>D.gap,s.last]].forEach(function(k){var x=t[k[0]];if(!k[1]||!x||x.k!==k[2])return;
        o.push('<button type="button" data-w="'+E(id)+'" data-see="'+k[0]+'">看当时的聊天'+(D.max&&D.gap?(k[0]==='max'?'（次数）':'（天数）'):'')+'</button>'+(x.ok||(x.n||1)>=2?'<button type="button" data-w="'+E(id)+'" data-re="'+k[0]+'">没聊到，再提醒一次</button>':'')+'<span class="mmt-ev"></span>')})});
    if(!w.length)o=['还没有记录，先不提醒。']}
  h.innerHTML=o.map(function(x){return '<div>'+x+'</div>'}).join('');h.style.display=o.length?'':'none';
  h.querySelectorAll('[data-see]').forEach(function(b){b.addEventListener('click',async function(){var v=b.parentNode.querySelector('.mmt-ev');if(v.textContent){v.textContent='';return}v.textContent=await proof(b.dataset.w,b.dataset.see)})});
  h.querySelectorAll('[data-re]').forEach(function(b){b.addEventListener('click',async function(){var t=D.told[b.dataset.w];if(t)delete t[b.dataset.re];await put();stNow();toast('下次说话时会再告诉 TA')})})}
/* 当时的凭据：那条消息的发送底稿（只在收到回复后才存）里有没有这张纸条，TA 接着回了什么，记号打在哪一条。只读本机，不发送 */
async function proof(id,k){var t=(D.told[id]||{})[k]||{},nm=nameOf(id)||'TA',cut=function(x){x=_ibMmtOk(x||'').trim();return x.length>160?x.slice(0,160)+'…':x},m=t.m?await dbGet('chatMessages',t.m):null,o=[];
  if(!m)return '那条消息已经不在了，查不到当时的情况。';
  o.push(typeof m.sent!=='string'?when(m.timestamp)+'，没有留下发送底稿，不能确定送到了没有。':m.sent.indexOf('【亲密记录】')>=0?when(m.timestamp)+'，提醒随你这句话送给了 '+nm+'：':when(m.timestamp)+'，这条的发送底稿里没有提醒，没有送到：','你：'+cut(m.content));
  var L=(await dbGetAll('chatMessages')).filter(function(x){return x.friendId===m.friendId&&!x.threadId&&x.role==='assistant'&&x.timestamp>=m.timestamp}).sort(function(a,b){return a.timestamp-b.timestamp}),a=L[0];
  o.push(a?nm+'：'+cut(a.content):'后面没有找到 '+nm+' 的回复。');
  if(t.ok&&t.okId){var q=L.find(function(x){return x.id===t.okId});if(!q)o.push('打了记号的那条回复已经不在了。');else if(q!==a)o.push('记号打在 '+when(q.timestamp)+' 这条：'+cut(q.content));else o.push('记号就打在这条回复里。')}
  else if(t.ok)o.push('记号打在哪一条，当时没有记下来。');
  return o.join('\n')}
async function heard(id,am){await get();var t=D.told[id];if(!t)return;Object.keys(t).forEach(function(k){if(t[k].ok)return;t[k].n=2;t[k].ok=1;if(am&&am.id){t[k].okId=am.id;t[k].okAt=am.timestamp}});await put()}
function start(){
  var a0=saveAi;saveAi=async function(cfg,content){var A=[].slice.call(arguments);if(cfg&&PEND[cfg.id]&&!(A[4]&&A[4].myThread))try{await gave(cfg.id)}catch(e){}if(typeof content==='string'&&content.search(OK)>=0){A[1]=content.replace(OK,'');var am=await a0.apply(this,A);try{await heard(cfg.id,am)}catch(e){}return am}return a0.apply(this,A)};
  var p0=_stPaintNow;_stPaintNow=function(el,raw){return p0(el,window._ibMmtOk(raw||''))};/* 正在打字时也不露出记号 */
  var st=document.createElement('style');st.textContent='#ca-uscroll{display:none}#cal-app.ca-us #ca-uscroll{display:block}#cal-app.ca-us #ca-escroll{display:none}#ca-uscroll i,#day-body .mmt-l i{font-style:normal}.mmt-s{display:flex;gap:10px;padding:10px 8px 18px}.mmt-s div{flex:1;min-width:0}.mmt-s div:last-child{flex:1.35}.mmt-s b{display:block;font-size:1.15rem;font-weight:600;color:var(--tx)}.mmt-s i{font-size:.7rem;color:var(--tx2)}'
   +'.mmt-c{padding:8px 10px 14px}.mmt-n{display:flex;align-items:center;justify-content:space-between}.mmt-n b{font-size:.92rem;font-weight:600;color:var(--tx)}.mmt-n button{width:44px;height:44px;border:0;background:none;color:var(--tx2);cursor:pointer;padding:12px}.mmt-n svg{display:block;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.mmt-g{display:grid;grid-template-columns:repeat(7,1fr);row-gap:2px}.mmt-g i{padding:4px 0 6px;text-align:center;font-size:.68rem;color:var(--tx3)}.mmt-g button{position:relative;height:44px;padding:0;border:0;background:none;color:var(--tx);font:inherit;font-size:.88rem;cursor:pointer}.mmt-g button b{position:relative;font-weight:500;font-variant-numeric:tabular-nums}.mmt-g button:disabled{color:var(--tx3);opacity:.5;cursor:default}.mmt-g .now b{color:var(--acc);font-weight:700}.mmt-g svg{position:absolute;left:50%;top:50%;width:42px;height:42px;transform:translate(-50%,-48%);fill:#eebccb}.mmt-g .has b{color:#7c2f4b;font-weight:600}body.theme-infernal .mmt-g svg{fill:#7d3e56}body.theme-infernal .mmt-g .has b{color:#ffdfe8}.mmt-g u{position:absolute;right:3px;top:3px;min-width:15px;padding:0 3px;border-radius:8px;background:#b0476c;color:#fff;font-size:.62rem;line-height:15px;text-align:center;text-decoration:none}'
   +'#ca-uscroll .mmt-now{margin:10px 0;color:var(--acc);font-size:.8rem;line-height:1.7}.mmt-now button{margin-right:18px;padding:8px 0;border:0;background:none;color:var(--acc);font:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.mmt-ev{display:block;white-space:pre-line;color:var(--tx2);overflow-wrap:anywhere}#ca-uscroll .mmt-l{margin-top:12px;padding:2px 12px}.mmt-r{display:flex;gap:14px;align-items:flex-start;width:100%;padding:13px 2px;border:0;background:none;color:var(--tx);font:inherit;text-align:left;cursor:pointer}.mmt-r+.mmt-r{border-top:1px solid var(--line)}.mmt-r .d{flex:none;width:44px;text-align:center}.mmt-r .d b{display:block;font-size:1.05rem;font-weight:600}.mmt-r .d i{font-size:.68rem;color:var(--tx2)}.mmt-r .t{flex:1;min-width:0}.mmt-r .t b{font-size:.88rem;font-weight:500}.mmt-r .t i{display:block;margin-top:4px;font-size:.8rem;line-height:1.6;color:var(--tx2);overflow-wrap:anywhere;white-space:pre-wrap}.mmt-e{margin:26px 0;text-align:center;font-size:.84rem;color:var(--tx2)}.mmt-o{margin:18px 0 0}.mmt-w{padding:4px 14px}.mmt-w .tog-s,.mmt-w p{color:var(--tx2)}.mmt-w p{margin:10px 0;font-size:.76rem;line-height:1.7}.mmt-lim{display:block;margin:12px 0;font-size:.9rem;color:var(--tx)}.mmt-lim input{width:64px;margin:0 6px;padding:8px 4px;border:1px solid var(--line);border-radius:12px;background:none;color:var(--tx);font:inherit;font-size:16px;text-align:center}.mmt-o summary{padding:12px 8px;font-size:.84rem;color:var(--tx2);cursor:pointer}.mmt-a{display:block;margin:14px auto 0;padding:10px 14px;border:0;background:none;color:var(--acc);font:inherit;font-size:.84rem;cursor:pointer}'
   +'.mmt-g em,.mmt-k em{display:block;width:6px;height:6px;border-radius:50%;background:#8f7bb8}.mmt-g em{position:absolute;left:50%;bottom:0;margin-left:-3px}.mmt-k{display:flex;align-items:center;justify-content:flex-end;gap:6px;padding:8px 8px 0;font-size:.7rem;color:var(--tx2)}#sheet-mmt .mmt-m{margin-bottom:14px}#sheet-mmt .mmt-m button{flex:1}#mmt-sg .tog{margin-top:10px}'
   +'.mmt-f{display:flex;flex-wrap:wrap;gap:8px}.mmt-f button{padding:8px 15px;border:1px solid var(--line);border-radius:999px;background:none;color:var(--tx2);font:inherit;font-size:.84rem;cursor:pointer}.mmt-f .on{border-color:var(--acc);color:var(--acc);font-weight:600}#sheet-mmt textarea{line-height:1.6}#sheet-mmt .btn.danger{flex:none}.cal-cell .mmt-dt{background:#c25b82}';
  document.head.appendChild(st);
  var app=el('cal-app');if(app&&!el('ca-uscroll')){var p=document.createElement('div');p.className='ca-scroll';p.id='ca-uscroll';app.appendChild(p)}
  var m0=mountSheet;mountSheet=function(){var r=m0.apply(this,arguments);dots();return r};
  var d0=openDaySheet;openDaySheet=async function(iso){var r=await d0.apply(this,arguments);try{await get();inDay(iso)}catch(e){}return r};
  get().then(dots).catch(function(){});window.addEventListener('ib-imported',function(){D=null;get().then(function(){dots();if(app&&app.classList.contains('ca-us'))_ibMmtPaint()}).catch(function(){})})}
var t=setInterval(function(){if(!window._ibBootDone)return;clearInterval(t);try{if(db)start()}catch(e){console.error('[IB 我们]',e)}},300);
})();
