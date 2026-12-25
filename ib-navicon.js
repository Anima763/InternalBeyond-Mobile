/* 左侧菜单：长按一项，换它的颜色和图标。存在 apiSettings 的 navIcons，跟着备份走。 */
(function(){'use strict';
var ID='navIcons',D={},ORI={},KEY='',LIST='#drawer .dw-item';
function el(i){return document.getElementById(i)}
var HUE=[212,188,155,95,44,22,348,318,262];
var ICO=['M12 20s-7-4.300-7-9.700A4 4 0 0 1 12 7.600a4 4 0 0 1 7 2.700C19 15.700 12 20 12 20z','M12 4l2.300 5 5.400.600-4 3.700 1.100 5.400L12 16l-4.800 2.700 1.100-5.400-4-3.700 5.400-.600z','M19 14.500A7.500 7.500 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z','M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400','M4.500 11 12 4.500 19.500 11M6.500 9.500V19h11V9.500M10 19v-5h4v5','M5 5.500h14v10.500H11l-4 3.500V16H5z','M12 6.500C10 5 7.500 4.500 4 4.500v13c3.500 0 6 .500 8 2 2-1.500 4.500-2 8-2v-13c-3.500 0-6 .500-8 2zM12 6.500v13','M5 19l1-4L16 5l3 3L9 18zM14 7l3 3','M9 17.500V6l10-2v11.500M9 17.500a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0zM19 15.500a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z','M4 8h3l1.500-2.500h7L17 8h3v11H4zM12 10a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z','M4 6h16v12H4zM8 6v12M16 6v12M4 10h4M4 14h4M16 10h4M16 14h4','M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10.500h1.500a2.500 2.500 0 0 1 0 5H16M8.500 3.500v2.500M12 3.500v2.500','M12 21v-8M7 5c0 5 1.500 8 5 8s5-3 5-8l-2.500 2L12 4 9.500 7zM12 18.500c-2.500 0-4.200-1-5-3.200','M5 20c0-9 5-14 14-15-.500 10-5 14-11 13M5 20c2-5 5-8 9-10','M7 10.500V8a5 5 0 0 1 10 0v2.500M5.500 10.500h13V20h-13zM12 14v2.500','M8 9a4 4 0 1 0 2.800 6.800L12 14.600l1.500 1.500h2l1.500-1.500 1.500 1.500 2-2-1.700-1.700H11.500A4 4 0 0 0 8 9zM7 13h.010','M4.500 9.500h15V20h-15zM3.500 6.500h17v3h-17zM12 6.500V20M12 6.500C9 6.500 7.500 3.500 9.500 3.500S12 6.500 12 6.500s.500-3 2.500-3 .500 3-2.500 3z','M6 4.500h12V20l-6-4-6 4z','M17.500 17.800a4 4 0 0 0 0-8 5.500 5.500 0 0 0-10.700 1A3.600 3.600 0 0 0 7 17.800z','M12 4c.500 5 3 7.500 8 8-5 .500-7.500 3-8 8-.500-5-3-7.500-8-8 5-.500 7.500-3 8-8z'];
function keyOf(n){return n.id||n.dataset.page||''}
function svg(d){return '<svg viewBox="0 0 24 24"><path d="'+d+'"/></svg>'}
function one(n){
  var k=keyOf(n),m=n.querySelector('.dw-med');if(!k||!m||k==='dw-more')return;if(!ORI[k])ORI[k]={html:m.innerHTML,dh:n.style.getPropertyValue('--dh')};
  var c=D[k]||{},dk=document.body.classList.contains('theme-infernal'),h=c.h,s=m.style,set=function(p,v){if(v)s.setProperty(p,v,'important');else s.removeProperty(p)};
  n.style.setProperty('--dh',h==null?ORI[k].dh:h);
  set('color',h==null?'':'hsl('+h+','+(dk?'66%,74%':'52%,42%')+')');
  set('background',c.img?'none':h==null?'':'linear-gradient(150deg,hsla('+h+',62%,'+(dk?'60%':'72%')+',.3),hsla('+h+',62%,'+(dk?'50%':'72%')+',.14))');
  set('border-color',h==null?'':'hsla('+h+',60%,60%,.38)');
  m.innerHTML=c.img?'<img alt="" src="'+c.img+'">':ICO[c.i]?svg(ICO[c.i]):ORI[k].html;
  var g=m.querySelector('svg');if(g&&h!=null){g.style.setProperty('color','inherit','important');g.style.setProperty('stroke','currentColor','important')}}
function all(){document.querySelectorAll(LIST).forEach(one)}
async function load(){try{D=((await dbGet('apiSettings',ID))||{}).map||{}}catch(e){}all()}
async function put(c){c=Object.assign({},D[KEY],c);Object.keys(c).forEach(function(k){if(c[k]==null)delete c[k]});if(Object.keys(c).length)D[KEY]=c;else delete D[KEY];all();paint();try{await dbPut('apiSettings',{id:ID,map:D})}catch(e){toast('没存上，再试一次')}}
function close(){var o=el('nvi');if(o)o.remove();document.querySelectorAll('.dw-item.nvi-on').forEach(function(n){n.classList.remove('nvi-on')})}
function paint(){var b=el('nvi-b');if(!b)return;var c=D[KEY]||{},o=ORI[KEY],on=document.querySelector('.dw-item.nvi-on .dw-med'),pv=document.querySelector('.nvi-pv');if(on&&pv){pv.textContent='';pv.style.setProperty('--dh',on.parentNode.style.getPropertyValue('--dh'));pv.appendChild(on.cloneNode(true))}
  b.innerHTML='<h4>颜色</h4><div class="nvi-g"><button type="button" class="nvi-c nvi-d'+(c.h==null?' on':'')+'" data-h="">原来</button>'+HUE.map(function(h){return '<button type="button" aria-label="颜色" class="nvi-c'+(c.h===h?' on':'')+'" data-h="'+h+'" style="--h:'+h+'"></button>'}).join('')+'</div><h4>图标</h4><div class="nvi-g"><button type="button" aria-label="原来的图标" class="nvi-i'+(c.i==null&&!c.img?' on':'')+'" data-i="">'+o.html+'</button>'+ICO.map(function(d,i){return '<button type="button" aria-label="图标" class="nvi-i'+(c.i===i&&!c.img?' on':'')+'" data-i="'+i+'">'+svg(d)+'</button>'}).join('')+'</div>'}
function openFor(n){close();KEY=keyOf(n);n.classList.add('nvi-on');var o=document.createElement('div');o.id='nvi';
  o.innerHTML='<div id="nvi-s"><div class="nvi-t"><span class="nvi-pv"></span><b></b><button type="button" class="btn" id="nvi-x">好了</button></div><div id="nvi-b"></div><div class="nvi-f"><button type="button" class="btn" id="nvi-p">用相册里的图</button><button type="button" class="btn" id="nvi-r">恢复原样</button></div><input type="file" id="nvi-file" accept="image/*" hidden></div>';
  o.querySelector('b').textContent=(n.querySelector('.dw-cn')||n).textContent;document.body.appendChild(o);paint();
  o.addEventListener('click',function(e){var t=e.target;if(t===o||t.id==='nvi-x'){close();return}if(t.id==='nvi-r'){put({h:null,i:null,img:null});return}if(t.id==='nvi-p'){el('nvi-file').click();return}
    var b=t.closest('[data-h],[data-i]');if(!b)return;if(b.dataset.h!==undefined)put({h:b.dataset.h===''?null:+b.dataset.h});else put({i:b.dataset.i===''?null:+b.dataset.i,img:null})});
  el('nvi-file').addEventListener('change',function(){var f=this.files[0];this.value='';if(!f)return;var u=URL.createObjectURL(f),i=new Image();
    i.onerror=function(){URL.revokeObjectURL(u);toast('这张图打不开，换一张')};
    i.onload=function(){var s=Math.min(i.naturalWidth,i.naturalHeight),c=document.createElement('canvas');c.width=c.height=99;c.getContext('2d').drawImage(i,(i.naturalWidth-s)/2,(i.naturalHeight-s)/2,s,s,0,0,99,99);URL.revokeObjectURL(u);put({img:c.toDataURL('image/png')})};i.src=u});
  setTimeout(function(){n.scrollIntoView({block:'start',behavior:'smooth'})},60)}
function start(){
  var st=document.createElement('style');st.textContent='#drawer .dw-item{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}.dw-item .dw-med{transition:transform .2s}.dw-item.nvi-h .dw-med{transform:scale(.86)!important}.dw-item.nvi-on{background:rgba(120,160,220,.16)}.dw-med img{width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block;pointer-events:none}'
   +'#nvi{position:fixed;inset:0;z-index:5000;display:flex;align-items:flex-end}#nvi-s{--ibk-bg:#f3f7fc;width:100%;max-height:62vh;overflow-y:auto;border-radius:24px 24px 0 0;border-top:1px solid var(--line);background:linear-gradient(var(--sheet),var(--sheet)),var(--ibk-bg);color:var(--tx);padding:16px 18px calc(18px + var(--sab));box-shadow:0 -10px 40px rgba(40,70,120,.18)}body.theme-infernal #nvi-s{--ibk-bg:#141c30}.nvi-t{display:flex;gap:12px;align-items:center}.nvi-t b{flex:1}.nvi-pv .dw-med{width:42px;height:42px;border-radius:14px}#nvi h4{margin:14px 0 10px;font-size:.8rem;font-weight:600;color:var(--tx2)}.nvi-g{display:grid;grid-template-columns:repeat(7,1fr);gap:10px}#nvi-b .nvi-g:first-of-type{grid-template-columns:repeat(5,1fr)}.nvi-c,.nvi-i{height:40px;border-radius:12px;border:1px solid var(--line);background:none;color:var(--tx2);font:inherit;font-size:.78rem;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}.nvi-c:not(.nvi-d){background:linear-gradient(150deg,hsl(var(--h),62%,76%),hsl(var(--h),52%,60%))}.nvi-i svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}#nvi .on{outline:2px solid var(--acc);outline-offset:2px}.nvi-f{display:flex;gap:10px;margin-top:18px}.nvi-f .btn{flex:1}.nvi-tip{padding:8px 18px 14px;font-size:.74rem;color:var(--tx2)}';document.head.appendChild(st);
  var bx=el('dw-morebox');if(bx){var tip=document.createElement('div');tip.className='nvi-tip';tip.textContent='长按任意一项，可以换颜色和图标。';bx.appendChild(tip)}
  var dr=el('drawer'),tm=null,at=null,eat=0;function stop(){clearTimeout(tm);tm=null;if(at)at.n.classList.remove('nvi-h');at=null}
  dr.addEventListener('pointerdown',function(e){stop();eat=0;var n=e.target.closest('.dw-item');if(!n||n.id==='dw-more'||e.button)return;at={n:n,x:e.clientX,y:e.clientY};n.classList.add('nvi-h');tm=setTimeout(function(){stop();eat=Date.now();openFor(n)},480)});
  dr.addEventListener('pointermove',function(e){if(at&&Math.hypot(e.clientX-at.x,e.clientY-at.y)>9)stop()});
  ['pointerup','pointercancel','pointerleave'].forEach(function(k){dr.addEventListener(k,stop)});dr.addEventListener('scroll',stop,true);
  /* 松手那一下不算点击：菜单里的，和正好落在小窗上的 */
  document.addEventListener('pointerup',function(){if(eat)eat=Date.now()},true);
  document.addEventListener('click',function(e){if(eat&&Date.now()-eat<350){e.stopPropagation();e.preventDefault()}eat=0},true);
  dr.addEventListener('contextmenu',function(e){if(e.target.closest('.dw-item'))e.preventDefault()});
  new MutationObserver(all).observe(document.body,{attributes:true,attributeFilter:['class']});
  window.addEventListener('ib-imported',load);load()}
var t=setInterval(function(){if(!window._ibBootDone||!el('dw-more')||!el('dw-wb'))return;clearInterval(t);try{start()}catch(e){console.error('[IB 菜单图标]',e)}},300);
})();
