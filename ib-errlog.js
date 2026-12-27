/* IB 报错记录
   报错的小条一闪就没，来不及看。这里把它们记在本机（localStorage 的 ib_errs，最近 60 条），小条多留几秒、点一下就能看全部。
   只记提示里的字和时间，不记聊天内容；看着像钥匙的字先抹掉；不发到任何地方，AI 也看不到。 */
(function(){'use strict';
var K='ib_errs',MAX=60,BAD=/失败|出错|错误|中断|没成功|没存上|没取到|没送到|没连上|没拿到|连不上|超时|拒收|HTTP \d{3}|Failed to|\berror\b/i;
function el(i){return document.getElementById(i)}
function E(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function load(){try{var a=JSON.parse(localStorage.getItem(K)||'[]');return Array.isArray(a)?a:[]}catch(e){return []}}
function save(a){try{localStorage.setItem(K,JSON.stringify(a.slice(-MAX)))}catch(e){}}
function clean(s){return String(s).replace(/\b(sk|wrk|gsk|xai|AIza)[-_A-Za-z0-9*]{6,}/g,'$1-…').replace(/(Bearer\s+)\S+/gi,'$1…').replace(/([?&](?:k|key|token)=)[^&\s]+/gi,'$1…').slice(0,600)}
/* 用普通话说大概是什么；认不出就不猜 */
function why(s){
  if(/insufficient_quota|exceeded your current quota|credit balance|余额|额度不足/i.test(s))return '服务商那边的额度用完了，要去充值或调高上限。';
  if(/HTTP 429|rate.?limit/i.test(s))return '一下子发得太多，服务商让先歇一会儿。过一分钟再试。';
  if(/HTTP 401|invalid.{0,12}api.?key|authentication/i.test(s))return 'API Key 不对，或者已经失效。';
  if(/HTTP 5\d\d|overloaded|server_error/i.test(s))return '服务商那边忙或出了故障，过一会儿再试。';
  if(/context_length|maximum context|too long/i.test(s))return '这次带的内容太长了。';
  if(/content_policy|safety|invalid_prompt|flagged/i.test(s))return '这一条被服务商的内容检查拦下了。';
  if(/Failed to fetch|Load failed|network|连接中断|没拿到服务商的回复|没连上|连不上|timed? ?out|超时/i.test(s))return '多半是信号断了一下，信号好了再试。';
  if(/返回为空|正文为空/.test(s))return '对方回了，但里面没有正文。';
  return ''}
function add(s){s=clean(s);var a=load(),l=a[a.length-1],now=Date.now();if(l&&l.s===s&&now-l.t<600000){l.n=(l.n||1)+1;l.t=now}else a.push({t:now,s:s,off:navigator.onLine===false?1:0});save(a)}
function when(t){var d=new Date(t),p=function(n){return ('0'+n).slice(-2)};return (d.getMonth()+1)+'月'+d.getDate()+'日 '+p(d.getHours())+':'+p(d.getMinutes())}
function paint(){var a=load().reverse();el('erl-b').innerHTML=(a.length?a.map(function(x){var w=why(x.s);return '<div class="erl-i"><i>'+when(x.t)+(x.n>1?' · 连续 '+x.n+' 次':'')+(x.off?' · 当时没有网':'')+'</i>'+(w?'<b>'+w+'</b>':'')+'<p>'+E(x.s)+'</p></div>'}).join('')+'<div class="erl-f"><button type="button" class="btn" id="erl-x">清空</button><button type="button" class="btn primary" id="erl-cp">复制全部</button></div>':'<p class="erl-0">还没有记到报错。</p>')+'<p class="erl-0">只存在这台手机里，最多 60 条。不含聊天内容，像钥匙的字已经抹掉。</p>';
  if(!a.length)return;
  el('erl-x').addEventListener('click',function(){save([]);paint()});
  el('erl-cp').addEventListener('click',function(){var t=a.map(function(x){return when(x.t)+(x.n>1?' ×'+x.n:'')+(x.off?'（当时没有网）':'')+'\n'+x.s}).join('\n\n');navigator.clipboard.writeText(t).then(function(){toast('已复制')},function(){toast('这里不让复制，可以截图')})})}
function open(){try{drawer(false)}catch(e){}if(!el('erl')){var p=document.createElement('div');p.id='erl';p.innerHTML='<div class="erl-h"><button type="button" class="btn" id="erl-c">关闭</button><b>报错记录</b><span></span></div><div id="erl-b"></div>';document.body.appendChild(p);el('erl-c').addEventListener('click',function(){p.style.display='none'})}el('erl').style.display='';paint()}
function start(){
  var st=document.createElement('style');st.textContent='#toast.erl{pointer-events:auto;border-radius:20px;cursor:pointer;overflow-wrap:anywhere}#erl{--ibk-bg:#f3f7fc;position:fixed;inset:0;z-index:4800;display:flex;flex-direction:column;background:linear-gradient(var(--sheet),var(--sheet)),var(--ibk-bg);color:var(--tx)}body.theme-infernal #erl{--ibk-bg:#141c30}.erl-h{display:flex;align-items:center;gap:10px;padding:calc(10px + var(--satR)) 14px 10px;border-bottom:1px solid var(--line)}.erl-h b{flex:1;text-align:center;font-weight:600}.erl-h span{width:72px}#erl-b{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:6px 18px calc(28px + var(--sab))}.erl-i{padding:14px 0;border-bottom:1px solid var(--line)}.erl-i i{font-style:normal;font-size:.76rem;color:var(--tx2)}.erl-i b{display:block;margin-top:5px;font-size:.92rem;font-weight:500;line-height:1.6}.erl-i p{margin:5px 0 0;font-size:.78rem;line-height:1.6;color:var(--tx2);overflow-wrap:anywhere;-webkit-user-select:text;user-select:text}.erl-f{display:flex;gap:10px;margin-top:18px}.erl-f .btn{flex:1}.erl-0{margin:18px 0 0;font-size:.78rem;line-height:1.7;color:var(--tx2)}';document.head.appendChild(st);
  var t0=toast,tm=0,box=el('toast');box.addEventListener('click',function(){if(box.classList.contains('erl')){box.classList.remove('show','erl');open()}});
  toast=function(m){var r=t0.apply(this,arguments),bad=BAD.test(String(m));clearTimeout(tm);box.classList.toggle('erl',bad);
    if(bad){add(m);clearTimeout(_toastTmr);tm=setTimeout(function(){box.classList.remove('show','erl')},7000)}return r};
  var k=0,w=setInterval(function(){var bx=el('dw-morebox');if(!bx){if(++k>40)clearInterval(w);return}clearInterval(w);
    var it=document.createElement('div');it.className='dw-item';it.style.cssText='--dh:212';it.id='dw-erl';it.innerHTML='<span class="dw-med"><svg viewBox="0 0 24 24"><path d="M12 4.500l8.500 15h-17z"/><path d="M12 10v4.500"/><path d="M12 17v.2"/></svg></span><span class="dw-en">Errors</span><span class="dw-cn">报错记录</span>';
    it.addEventListener('click',open);bx.appendChild(it)},300)}
window._ibErrT={why:why,clean:clean,open:open};
var t=setInterval(function(){if(!window._ibBootDone)return;clearInterval(t);try{start()}catch(e){console.error('[IB 报错记录]',e)}},300);
})();
