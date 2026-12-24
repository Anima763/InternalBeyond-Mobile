/* IB 指令 · 说到才用
   用户亲手写的一组组指令，平时不进提示；聊到定好的词（或手动点「下一句就用」）时，才跟在那句话后面带给 TA，不写进聊天记录。
   存在 apiSettings 的 butlerCues 里，跟着 IB 的备份走。和 index.html 分开放，方便以后更新 IB 本体。 */
(function(){'use strict';
var D=null,ED=null,MAX=3,LONG=4000;
function el(i){return document.getElementById(i)}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
async function get(){if(!D){var r=await dbGet('apiSettings','butlerCues');D=r&&Array.isArray(r.list)?r:{id:'butlerCues',list:[]}}return D}
async function put(){await dbPut('apiSettings',D)}
function title(r){return r.name||r.keys.split(/[,，、;；\n]/)[0].trim()||'没起名'}
/* 逗号隔开的任意一个词算说到；「A+B」要两个都出现；纯英文的词按整词算 */
function said(keys,text){
  var t=String(text||'').toLowerCase();if(!t)return false;
  return String(keys||'').toLowerCase().split(/[,，、;；\n]/).some(function(k){
    var ps=k.split(/[+＋]/).map(function(x){return x.trim()}).filter(Boolean);
    return ps.length>0&&ps.every(function(p){if(!/^[\x20-\x7e]+$/.test(p))return t.indexOf(p)>=0;
      for(var i=t.indexOf(p);i>=0;i=t.indexOf(p,i+1))if(!/[a-z0-9]/.test(t.charAt(i-1))&&!/[a-z0-9]/.test(t.charAt(i+p.length)))return true;return false})})}
/* 用户最近说的话，一口气连发的几条算一句；新的在前 */
function turns(msgs){var T=[],cut=true;for(var i=msgs.length-1;i>=0&&T.length<=10;i--){var m=msgs[i];if(!m)continue;if(m.role!=='user'){cut=true;continue}if(m.mark||m.nb||typeof m.content!=='string')continue;if(cut){T.push([]);cut=false}T[T.length-1].push(m)}return T.slice(0,10)}
function pick(fid,T){return D.list.filter(function(r){return r.on&&r.text&&(!r.who||r.who===fid)&&T.slice(0,r.span||1).some(function(t){return t.some(function(m){return (r.mid&&m.id===r.mid)||said(r.keys,m.content)})})}).slice(0,MAX)}
window._ibCueM=function(cfg,msgs,hist){try{
  if(!D||!D.list.length||!cfg)return '';var m=msgs&&msgs[msgs.length-1],h=hist&&hist[hist.length-1];
  if(!m||m.role!=='user'||m.nb||!h||h.role!=='user'||h.id!==m.id||typeof h.content!=='string')return '';
  D.list.forEach(function(r){if(r.next&&r.on&&(!r.who||r.who===cfg.id)){r.next=false;r.mid=m.id}});
  var L=pick(cfg.id,turns(msgs));if(!L.length)return '';
  L.forEach(function(r){r.used=Date.now()});put().catch(function(){});
  try{toast('已带上指令：'+L.map(title).join('、'))}catch(e){}
  var u=_amUserName();
  return '\n\n【'+u+'定下的指令】\n这是'+u+'事先亲手写好、只在这类时候才用的，刚才说到了，所以随这句话带给你。这一轮把它放在最优先：和平时的习惯或前面的参考资料不一致时，照这里做；它没提到的照平常来。直接照做，不用复述，也不用说收到了。\n\n'+L.map(function(r){return (r.name?'〔'+r.name+'〕\n':'')+r.text}).join('\n\n')
}catch(e){return ''}};
function who(r){if(!r.who)return '所有 AI';var c=_cfgs.find(function(x){return x.id===r.who});return c?cfgName(c):'（已删除的好友）'}
function vec(){try{return JSON.parse(localStorage.getItem('ib_butler')||'{}').fid||''}catch(e){return ''}}
function shut(){ED=null;if(el('ibq'))el('ibq').remove()}
async function open(){
  try{drawer(false)}catch(e){}if(el('ibq'))return;await get();
  var w=document.createElement('div');w.id='ibq';w.innerHTML='<div class="ibq-h"><button type="button" class="btn" id="ibq-c"></button><b id="ibq-t"></b><button type="button" class="btn" id="ibq-a"></button></div><div id="ibq-b"></div>';document.body.appendChild(w);
  el('ibq-c').addEventListener('click',function(){if(ED){ED=null;paint()}else shut()});
  el('ibq-a').addEventListener('click',function(){if(ED)keep();else edit(null)});paint()}
function paint(){
  el('ibq-t').textContent='指令';el('ibq-c').textContent='关闭';el('ibq-a').textContent='新加';var b=el('ibq-b');b.scrollTop=0;
  b.innerHTML='<p class="ibq-p">平时聊天不会带上。说到你定的词，才跟着那句话带给 TA，并请 TA 最优先照做。</p>'
   +(D.list.length?D.list.map(function(r,i){return '<button type="button" class="ibq-i'+(r.on?'':' off')+'" data-i="'+i+'"><b>'+esc(title(r))+'</b><i>'+(r.on?(r.next?'下一句就用':esc(who(r))):'已停用')+'</i><span>'+(r.keys?'说到：'+esc(r.keys):'没设词，手动用')+'</span></button>'}).join('')
     +'<div class="f-group ibq-try"><label>试一下</label><input type="text" id="ibq-q" placeholder="打一句平时会说的话，看会带上哪条" autocomplete="off"><p class="ibq-p" id="ibq-r"></p></div>'
    :'<p class="ibq-e">还没有指令。点右上角「新加」写第一条。</p>');
  b.querySelectorAll('[data-i]').forEach(function(x){x.addEventListener('click',function(){edit(D.list[+x.dataset.i])})});
  if(el('ibq-q'))el('ibq-q').addEventListener('input',function(){var q=this.value.trim(),L=q?D.list.filter(function(r){return r.on&&said(r.keys,q)}):[];
    el('ibq-r').textContent=!q?'':L.length?'会带上：'+L.slice(0,MAX).map(title).join('、')+(L.length>MAX?'。一次最多 '+MAX+' 条，后面的这次不带':''):'不会带上任何指令'})}
function edit(r){
  ED=r||{id:'q'+Date.now().toString(36),name:'',keys:'',text:'',span:3,who:_cfgs.some(function(c){return c.id===vec()})?vec():'',on:true,_new:true};
  el('ibq-t').textContent=ED._new?'新指令':title(ED);el('ibq-c').textContent='返回';el('ibq-a').textContent='保存';
  function fg(l,n,x){return '<div class="f-group"><label>'+l+(n?' <span class="lb-note">（'+n+'）</span>':'')+'</label>'+x+'</div>'}
  function op(L,v){return L.map(function(o){return '<option value="'+esc(o[0])+'"'+(String(o[0])===String(v)?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')}
  var b=el('ibq-b');b.scrollTop=0;
  b.innerHTML=fg('名字','可以不填','<input type="text" id="ibq-n" maxlength="40" value="'+esc(ED.name)+'">')
   +fg('说到什么词就用','几个词用逗号隔开','<input type="text" id="ibq-k" maxlength="300" value="'+esc(ED.keys)+'" placeholder="复盘，总结一下，今天+怎么样">')
   +'<p class="ibq-p">说到其中一个就算。「今天+怎么样」是两个都说到才算。</p>'
   +fg('指令','','<textarea id="ibq-x" rows="10" maxlength="'+LONG+'" placeholder="想让 TA 这时候怎么做，直接写给 TA">'+esc(ED.text)+'</textarea>')
   +fg('管多久','','<div class="sel"><select id="ibq-s">'+op([[1,'只管那一句'],[3,'那一句，加后面两句'],[10,'那一句，加后面九句']],ED.span)+'</select></div>')
   +fg('给谁','','<div class="sel"><select id="ibq-w">'+op([['','所有 AI']].concat(_cfgs.filter(function(c){return !c._group}).map(function(c){return [c.id,cfgName(c)]})),ED.who)+'</select></div>')
   +'<div class="tog"><div class="tog-m"><div class="tog-t">启用</div></div><div class="sw2'+(ED.on?' on':'')+'" id="ibq-o"></div></div>'
   +(ED._new?'':'<div class="ibq-f"><button type="button" class="btn" id="ibq-now">'+(ED.next?'取消「下一句就用」':'下一句就用')+'</button><button type="button" class="btn danger" id="ibq-d">删除</button></div>');
  el('ibq-o').addEventListener('click',function(){this.classList.toggle('on')});
  if(ED._new)return;
  el('ibq-now').addEventListener('click',function(){var n=!ED.next;keep(n)});
  el('ibq-d').addEventListener('click',async function(){var r=ED;if(!await confirmDlg('删除「'+title(r)+'」？删了就找不回来。','删除'))return;D.list=D.list.filter(function(x){return x!==r});ED=null;await put();paint()})}
async function keep(next){
  var r=ED,k=el('ibq-k').value.trim(),x=el('ibq-x').value.trim();if(!x){toast('指令还没写');return}
  var isNew=r._new;delete r._new;Object.assign(r,{name:el('ibq-n').value.trim(),keys:k,text:x,span:+el('ibq-s').value,who:el('ibq-w').value,on:el('ibq-o').classList.contains('on')});
  if(typeof next==='boolean'){r.next=next;if(next)r.on=true}if(!r.on)r.next=false;
  if(isNew)D.list.push(r);ED=null;
  try{await put();toast(r.next?'好，下一句会带上它':k?'已保存':'已保存。没设词，要用时点「下一句就用」')}catch(e){toast('没存上：'+e.message)}paint()}
function start(){
  var st=document.createElement('style');st.textContent='#ibq{--ibk-bg:#f3f7fc;position:fixed;inset:0;z-index:300;display:flex;flex-direction:column;background:linear-gradient(var(--sheet),var(--sheet)),var(--ibk-bg);color:var(--tx)}body.theme-infernal #ibq{--ibk-bg:#141c30}.ibq-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:calc(10px + var(--satR)) 14px 10px;border-bottom:1px solid var(--line)}.ibq-h b{flex:1;text-align:center;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#ibq-b{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:18px 18px calc(32px + var(--sab))}.ibq-p{margin:0 0 14px;font-size:.8rem;line-height:1.7;color:var(--tx2)}.f-group+.ibq-p{margin-top:-8px}.ibq-e{margin:64px 0;text-align:center;color:var(--tx2)}.ibq-i{display:flex;flex-wrap:wrap;align-items:baseline;gap:5px 12px;width:100%;padding:16px 2px;border:0;border-bottom:1px solid var(--line);background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}.ibq-i b{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}.ibq-i i{font-style:normal;font-size:.76rem;color:var(--tx2)}.ibq-i span{flex:0 0 100%;font-size:.8rem;color:var(--tx2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ibq-i.off{opacity:.55}.ibq-try{margin-top:28px}.ibq-try .ibq-p{margin:10px 2px 0}#ibq textarea{line-height:1.7;resize:vertical}.ibq-f{display:flex;gap:10px;margin-top:22px}.ibq-f .btn{flex:1}';
  document.head.appendChild(st);
  var ref=document.querySelector('.dw-item[data-page="icode"]'),it=document.createElement('div');if(!ref)return;
  it.className='dw-item';it.style.cssText='--dh:262';it.id='dw-cue';it.innerHTML='<span class="dw-med"><svg viewBox="0 0 24 24"><path d="M5 5h14v10.500h-7.500L7.500 19v-3.500H5z"/><path d="M9 9h6M9 12h3.500"/></svg></span><span class="dw-en">Cues</span><span class="dw-cn">指令</span>';
  it.addEventListener('click',open);ref.parentNode.insertBefore(it,ref);
  get().catch(function(){});window.addEventListener('ib-imported',function(){D=null;shut();get().catch(function(){})})}
var t=setInterval(function(){if(!window._ibBootDone)return;clearInterval(t);try{if(db)setTimeout(start,400)}catch(e){console.error('[IB 指令]',e)}},300);
})();
