/*
 * MEDIARR Indexers (v2.36) — admin page on the desktop and phone sites.
 * The indexers of Radarr, Sonarr and Lidarr: add, change, turn on or off, test and remove them.
 * Talks to /api/admin/indexers.   MediarrIndexers.open()
 */
(function(){
'use strict';
if(window.MediarrIndexers)return;
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PHONE=!!document.getElementById('mMonitor');
const sv=(d,w)=>'<svg viewBox="0 0 24 24" width="'+(w||18)+'" height="'+(w||18)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const I={
  idx:sv('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/><path d="M8 9h5M8 12h3"/>'),
  x:sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  back:sv('<path d="M15 6l-6 6 6 6"/>',16),
  plus:sv('<path d="M12 5v14M5 12h14"/>',15),
  test:sv('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',14),
  edit:sv('<path d="M4 20h4L19 9l-4-4L4 16z"/>',14),
  trash:sv('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',14),
  warn:sv('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',16),
  check:sv('<path d="M5 12l5 5 9-10"/>',14),
  chev:sv('<path d="M9 6l6 6-6 6"/>',14)
};
const CSS=`.ix-back{--a:var(--gold,var(--bs-warning,#e8b04a));--p:var(--panel,var(--bs-tertiary-bg,#171b25));--p2:var(--panel2,var(--bs-secondary-bg,#1d2230));--bg:var(--bg2,var(--bs-body-bg,#12151d));--l:var(--line,var(--bs-border-color,#2a3142));--t:var(--txt,var(--bs-body-color,#e8eaf0));--m:var(--muted,var(--bs-secondary-color,#8f97a8));--g:#35c98a;--w:#f0a73a;--b:#f0625d;
  position:fixed;inset:0;z-index:9400;display:flex;justify-content:center;align-items:flex-start;padding:4vh 16px 24px;overflow-y:auto;background:rgba(6,6,10,.62);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);font-size:14px;line-height:1.45;color:var(--t);text-align:left;animation:ixF .18s ease;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.ix-back *{box-sizing:border-box}
@keyframes ixF{from{opacity:0}}@keyframes ixR{from{opacity:0;transform:translateY(14px)}}@keyframes ixS{to{transform:rotate(360deg)}}
.ix{width:100%;max-width:1000px;background:var(--bg);border:1px solid var(--l);border-radius:20px;box-shadow:0 30px 80px -20px rgba(0,0,0,.6);animation:ixR .24s cubic-bezier(.2,.8,.3,1);overflow:hidden}
.ix-head{display:flex;align-items:center;gap:14px;padding:18px 20px;border-bottom:1px solid var(--l);background:radial-gradient(120% 160% at 0 0,color-mix(in srgb,var(--a) 14%,transparent),transparent 60%)}
.ix-ic{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;flex:none;color:#17130a;background:linear-gradient(140deg,color-mix(in srgb,var(--a) 80%,#fff),var(--a))}
.ix-head h3{margin:0;font-size:18px;font-weight:800;color:var(--t)}.ix-head p{margin:1px 0 0;color:var(--m);font-size:13px}
.ix-x{margin-left:auto;width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--m);display:grid;place-items:center;cursor:pointer}.ix-x:hover{background:var(--p);color:var(--t)}
.ix-body{padding:18px 20px 24px;display:grid;gap:16px}
.ix-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap}
.ix-btn:hover{border-color:var(--a)}.ix-btn.pri{background:var(--a);border-color:var(--a);color:#17130a}.ix-btn.sm{height:30px;padding:0 10px;font-size:12.5px;border-radius:8px}.ix-btn[disabled]{opacity:.5;cursor:default}.ix-btn.dan{background:var(--b);border-color:var(--b);color:#fff}.ix-btn.ok{background:var(--g);border-color:var(--g);color:#06170f}
.ix-card{border:1px solid var(--l);border-radius:16px;background:var(--p);padding:16px}.ix-card>h4{margin:0 0 12px;font-size:15px;font-weight:800;display:flex;align-items:center;gap:8px;color:var(--t)}.ix-card>h4 small{margin-left:auto;font-weight:600;color:var(--m);font-size:12.5px}
.ix-spin{width:15px;height:15px;border:2px solid var(--l);border-top-color:var(--a);border-radius:50%;animation:ixS .8s linear infinite;display:inline-block;vertical-align:-3px;margin-right:7px}
.ix-chip i{width:8px;height:8px;border-radius:50%;background:var(--g)}.ix-chip i.bad{background:var(--b)}.ix-chip i.no{background:var(--l)}
.ix-chip.r{color:var(--b);border-color:color-mix(in srgb,var(--b) 45%,var(--l))}.ix-chip.w{color:var(--w);border-color:color-mix(in srgb,var(--w) 45%,var(--l))}.ix-chip.g{color:var(--g);border-color:color-mix(in srgb,var(--g) 45%,var(--l))}
.ix-note{display:flex;gap:10px;padding:11px 14px;border-radius:12px;border:1px solid var(--l);background:var(--p);color:var(--m);font-size:13px}.ix-note>svg{flex:none;margin-top:1px;color:var(--a)}.ix-note b{color:var(--t)}.ix-note.bad{border-color:color-mix(in srgb,var(--b) 45%,var(--l))}.ix-note.bad>svg{color:var(--b)}
.ix-opt{display:flex;gap:12px;align-items:center;padding:11px 0;border-top:1px solid var(--l)}.ix-opt:first-of-type{border-top:0}.ix-opt .tx{flex:1;min-width:0}.ix-opt b{display:block;color:var(--t);font-size:13.5px}.ix-opt small{color:var(--m);font-size:12.5px}
.ix-sel{height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;max-width:100%}
.ix-sw{position:relative;width:42px;height:24px;flex:none}.ix-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;z-index:1}.ix-sw i{position:absolute;inset:0;border-radius:99px;background:var(--l);transition:.2s}.ix-sw i:after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:.2s}.ix-sw input:checked+i{background:var(--a)}.ix-sw input:checked+i:after{transform:translateX(18px)}
details.ix-det{border:1px solid var(--l);border-radius:16px;background:var(--p)}details.ix-det>summary{list-style:none;cursor:pointer;padding:14px 16px;font-weight:800;font-size:15px;display:flex;align-items:center;gap:8px;color:var(--t)}details.ix-det>summary::-webkit-details-marker{display:none}details.ix-det>summary>svg{transition:transform .2s;color:var(--m)}details.ix-det[open]>summary>svg{transform:rotate(90deg)}details.ix-det>summary small{color:var(--m);font-weight:600;margin-left:auto;font-size:12.5px}.ix-det .in{padding:0 16px 14px}
@media (max-width:760px){.ix-back{padding:0;align-items:flex-start}.ix{border-radius:0;border:0;min-height:100%;flex:none}.ix-head{padding:14px}.ix-body{padding:14px 12px 28px;gap:12px}.ix-card{padding:14px 12px}.ix-opt{flex-wrap:wrap}.ix-opt .tx{flex:1 1 100%}.ix-opt .ix-sel{flex:1 1 100%}}
.ix button:focus-visible,.ix input:focus-visible,.ix select:focus-visible,.ix summary:focus-visible,.ix-sw input:focus-visible+i{outline:2px solid var(--a);outline-offset:2px}
.ix-apph{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:4px}.ix-apph b{font-size:15.5px;color:var(--t)}.ix-apph .s{color:var(--m);font-size:12.5px;margin-right:auto}
.ix-row{display:flex;gap:12px;align-items:center;padding:12px 0;border-top:1px solid var(--l)}.ix-row .tx{flex:1;min-width:0}.ix-row .tx b{color:var(--t);font-size:14px;overflow-wrap:anywhere}.ix-row.off .tx b{color:var(--m)}
.ix-row .sub{display:flex;gap:4px 10px;flex-wrap:wrap;color:var(--m);font-size:12.5px;margin-top:2px}.ix-row .act{display:flex;gap:6px;flex:none}
.ix-res{font-size:12.5px;margin-top:4px;overflow-wrap:anywhere;display:flex;gap:6px;align-items:flex-start}.ix-res svg{flex:none;margin-top:2px}.ix-res.ok{color:var(--g)}.ix-res.bad{color:var(--b)}.ix-res.w{color:var(--w)}
.ix-apph+.ix-res,.ix-apph~.ix-res{margin:6px 0 10px}.ix-row:last-child{padding-bottom:0}.ix-none{color:var(--m);font-size:13px;padding:10px 0 2px}
.ix-kinds{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px}.ix-kind{display:block;text-align:left;padding:11px 13px;border-radius:11px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13.5px;font-weight:700;cursor:pointer}.ix-kind:hover{border-color:var(--a)}.ix-kind small{display:block;font-weight:500;color:var(--m);font-size:12px;margin-top:1px}
.ix-f{display:grid;gap:5px;margin-bottom:14px}.ix-f>label,.ix-f>.lb{font-weight:700;font-size:13px;color:var(--t)}.ix-f .h{color:var(--m);font-size:12.5px;line-height:1.45}.ix-f .h.w{color:var(--w)}.ix-f .e{color:var(--b);font-size:12.5px;font-weight:600}
.ix-in{width:100%;height:38px;padding:0 11px;border-radius:9px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:14px;min-width:0}.ix-in.num{max-width:160px}.ix-f.err .ix-in{border-color:var(--b)}
.ix-ck{display:inline-flex;gap:8px;align-items:flex-start;color:var(--t);font-size:13.5px;cursor:pointer}.ix-ck input{width:17px;height:17px;margin:1px 0 0;accent-color:var(--a);flex:none}.ix-cks{display:flex;gap:8px 18px;flex-wrap:wrap}
.ix-opts{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:7px 14px;max-height:230px;overflow-y:auto;padding:10px 12px;border:1px solid var(--l);border-radius:10px;background:var(--p2);overscroll-behavior:contain}.ix-opts .sub{padding-left:18px}.ix-opts .top{grid-column:1/-1;font-weight:700}
.ix-two{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}.ix-foot{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ix-foot .ix-res{flex:1 1 100%;margin:0 0 4px;font-size:13px}
@media (max-width:760px){.ix-row{flex-wrap:wrap}.ix-row .tx{flex:1 1 60%}.ix-row .act{flex:1 0 100%}.ix-row .act .ix-btn{flex:1}.ix-two{grid-template-columns:1fr}.ix-in{font-size:16px}.ix-apph .s{flex:1 1 60%}}
`;
async function api(url,body,method){
  const r=await fetch('/api/admin/indexers'+url,{method:method||(body?'POST':'GET'),credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  let j={};try{j=await r.json();}catch(_){}
  if(!r.ok)throw Object.assign(new Error(j.message||('HTTP '+r.status)),{data:j});return j;
}
let cssDone=false,cur=null;
function open(){
  if(cur&&cur.el.isConnected)return cur;
  if(!cssDone){const s=document.createElement('style');s.id='ixStyle';s.textContent=CSS;document.head.appendChild(s);cssDone=true;}
  const back=document.createElement('div');back.className='ix-back';back.id='arrIndexers';
  back.innerHTML='<div class="ix" role="dialog" aria-modal="true" aria-label="Indexers"><div class="ix-head"><div class="ix-ic">'+I.idx+'</div><div><h3>Indexers</h3><p>Where Radarr, Sonarr and Lidarr search for releases</p></div><button class="ix-x" aria-label="Close">'+I.x+'</button></div><div class="ix-body"></div></div>';
  (document.querySelector('.modal.show')||document.body).appendChild(back);
  const V={el:back,body:back.querySelector('.ix-body'),data:null,view:'list',tests:{},busy:{},sure:'',msg:null,seq:0};
  const close=()=>{V.seq++;back.remove();window.removeEventListener('keydown',key,true);cur=null;};
  // a form someone has typed in isn't thrown away by a stray click or Escape
  const leave=()=>{if(V.view==='form'&&V.dirty&&!confirm('Leave without saving?'))return false;return true;};
  const key=e=>{if(e.key==='Escape'&&back.isConnected){e.stopPropagation();e.preventDefault();if(!leave())return;if(V.view!=='list')toList(V);else close();}};
  window.addEventListener('keydown',key,true);
  back.addEventListener('mousedown',e=>{V.down=e.target===back;});
  back.addEventListener('click',e=>{if(e.target===back&&V.down&&leave())close();});
  back.querySelector('.ix-x').onclick=()=>{if(leave())close();};
  V.leave=leave;cur=V;V.body.innerHTML='<div class="ix-note"><span class="ix-spin"></span>Reading the indexers…</div>';load(V);return V;
}
async function load(V){
  const n=++V.seq;
  try{const d=await api('');if(n!==V.seq)return;V.data=d;V.err='';}catch(e){if(n!==V.seq)return;V.err=e.message;}
  if(V.view==='list')paint(V);
}
function toList(V){V.view='list';V.form=null;V.dirty=false;V.seq++;V.el.scrollTop=0;paint(V);load(V);}
const app=(V,id)=>V.data.apps.find(a=>a.id===id);
const spin='<span class="ix-spin" style="margin:0"></span>';
const tKey=(s,id)=>s+':'+id;
const secs=ms=>ms>=100?' ('+(ms/1000).toFixed(1)+' s)':'';
const proto=p=>p==='usenet'?'Usenet':p==='torrent'?'Torrent':p;

/* ---------- the list ---------- */
function row(V,a,x){
  const k=tKey(a.id,x.id),t=V.tests[k],busy=V.busy[k],uses=[x.rss&&'RSS',x.auto&&'automatic search',x.manual&&'manual search'].filter(Boolean);
  let res='';
  if(busy==='test')res='<div class="ix-res"><span class="ix-spin" style="margin:0"></span>Testing…</div>';
  else if(t)res='<div class="ix-res '+(t.ok?'ok':t.warn?'w':'bad')+'">'+(t.ok?I.check:I.warn)+'<span>'+esc(t.text)+'</span></div>';
  else if(x.failing)res='<div class="ix-res w">'+I.warn+'<span>'+esc(a.label)+' has paused it after failures. Test it to see why.</span></div>';
  const sure=V.sure===k;
  return '<div class="ix-row'+(x.on?'':' off')+'" data-k="'+k+'"><label class="ix-sw" title="'+(x.on?'Turn off':'Turn on')+'"><input type="checkbox" role="switch" data-sw aria-label="'+esc(x.name)+' on or off"'+(x.on?' checked':'')+(busy?' disabled':'')+'><i></i></label>'
    +'<div class="tx"><b>'+esc(x.name)+'</b><div class="sub"><span>'+esc(proto(x.protocol))+(x.kind&&x.kind.toLowerCase()!==x.name.toLowerCase()?' · '+esc(x.kind):'')+'</span><span>Priority '+esc(x.priority)+'</span><span>'+(x.on?'Used for '+esc(uses.join(', ')):'Off')+'</span>'+(x.prowlarr?'<span>From Prowlarr</span>':'')+'</div>'+res+'</div>'
    +'<div class="act"><button class="ix-btn sm" data-test'+(busy?' disabled':'')+'>'+I.test+'Test</button><button class="ix-btn sm" data-edit'+(busy?' disabled':'')+'>'+I.edit+'Edit</button><button class="ix-btn sm'+(sure?' dan':'')+'" data-del'+(busy?' disabled':'')+(sure?'':' aria-label="Remove '+esc(x.name)+'" title="Remove"')+'>'+(busy==='del'?spin:I.trash)+(sure?'Remove it?':'')+'</button></div></div>';
}
function paint(V){
  const B=V.body,d=V.data;
  if(!d){B.innerHTML='<div class="ix-note bad">'+I.warn+'<div>'+esc(V.err||'Couldn’t load')+'</div></div>';return;}
  let h='';
  if(V.msg)h+='<div class="ix-note'+(V.msg.bad?' bad':'')+'" role="status">'+(V.msg.bad?I.warn:I.check)+'<div>'+esc(V.msg.text)+'</div></div>';
  if(V.err)h+='<div class="ix-note bad">'+I.warn+'<div>'+esc(V.err)+'</div></div>';
  const on=d.apps.filter(a=>a.configured);
  if(!on.length)h+='<div class="ix-note">'+I.warn+'<div>Connect Radarr, Sonarr or Lidarr in Settings first.</div></div>';
  if(on.some(a=>a.indexers.some(x=>x.prowlarr)))h+='<div class="ix-note">'+I.warn+'<div>Indexers marked <b>From Prowlarr</b> are managed by Prowlarr, which can put back what you change or remove here. Change those in Prowlarr.</div></div>';
  for(const a of on){
    const act=a.indexers.filter(x=>x.on).length,testing=a.indexers.some(x=>V.busy[tKey(a.id,x.id)]==='test');
    h+='<div class="ix-card" data-app="'+a.id+'"><div class="ix-apph"><b>'+esc(a.label)+'</b><span class="s">'+(a.error?'':a.indexers.length?act+' of '+a.indexers.length+' on':'No indexers yet')+'</span>'
      +(a.error?'':(act?'<button class="ix-btn sm" data-all'+(testing?' disabled':'')+'>'+I.test+'Test all</button>':'')+'<button class="ix-btn sm pri" data-add>'+I.plus+'Add</button>')+'</div>'
      +(a.error?'<div class="ix-res bad">'+I.warn+'<span>'+esc(a.error)+'</span></div>':'')
      +a.health.map(x=>'<div class="ix-res '+(x.bad?'bad':'w')+'">'+I.warn+'<span>'+esc(x.message)+'</span></div>').join('')
      +(a.error?'':a.indexers.length?a.indexers.map(x=>row(V,a,x)).join(''):'<div class="ix-none">'+esc(a.label)+' can’t find anything until it has an indexer.</div>')+'</div>';
  }
  const f=document.activeElement,fk=f&&B.contains(f)&&f.closest('[data-k]'),fa=fk&&['data-sw','data-test','data-edit','data-del'].find(n=>f.hasAttribute(n)),fkey=fk&&fk.dataset.k;
  B.innerHTML=h;
  if(fkey&&fa){const r=B.querySelector('[data-k="'+fkey+'"] ['+fa+']');if(r)r.focus({preventScroll:true});}
  B.querySelectorAll('[data-app]').forEach(c=>{
    const a=app(V,c.dataset.app),q=s=>c.querySelector(s);
    if(q('[data-add]'))q('[data-add]').onclick=()=>pickKind(V,a);
    if(q('[data-all]'))q('[data-all]').onclick=()=>testAll(V,a);
    c.querySelectorAll('[data-k]').forEach(r=>{
      const x=a.indexers.find(i=>tKey(a.id,i.id)===r.dataset.k);
      r.querySelector('[data-sw]').onchange=e=>toggle(V,a,x,e.target.checked);
      r.querySelector('[data-test]').onclick=()=>test(V,a,x);
      r.querySelector('[data-edit]').onclick=()=>openForm(V,a,'id='+x.id);
      r.querySelector('[data-del]').onclick=()=>remove(V,a,x);
    });
  });
}
function flash(V,text,bad){V.msg={text,bad};clearTimeout(V.mt);V.mt=setTimeout(()=>{V.msg=null;if(V.view==='list'&&V.el.isConnected)paint(V);},7000);if(V.view==='list')paint(V);}
const again=V=>{if(V.view==='list')paint(V);};
async function test(V,a,x){
  const k=tKey(a.id,x.id);if(V.busy[k])return;V.busy[k]='test';delete V.tests[k];again(V);
  try{const r=await api('/'+a.id+'/test',{id:x.id});V.tests[k]={ok:true,text:'Works'+secs(r.ms)};}
  catch(e){const p=(e.data&&e.data.problems)||[];V.tests[k]={ok:false,warn:p.length>0&&p.every(i=>i.warning),text:e.message};}
  delete V.busy[k];again(V);
}
async function testAll(V,a){
  const l=a.indexers.filter(x=>x.on),one=async()=>{while(l.length)await test(V,a,l.shift());};
  await Promise.all([one(),one(),one()]);
}
async function toggle(V,a,x,on){
  const k=tKey(a.id,x.id);V.busy[k]='sw';x.on=on;V.sure='';again(V);
  try{const r=await api('/'+a.id+'/toggle',{id:x.id,on});Object.assign(x,r.indexer,{failing:x.failing&&on});delete V.busy[k];again(V);if(on)await test(V,a,x);else{delete V.tests[k];again(V);}}
  catch(e){x.on=!on;delete V.busy[k];V.tests[k]={ok:false,text:'Couldn’t be turned '+(on?'on':'off')+': '+e.message};again(V);}
}
async function remove(V,a,x){
  const k=tKey(a.id,x.id);
  if(V.sure!==k){V.sure=k;paint(V);clearTimeout(V.st);V.st=setTimeout(()=>{if(V.sure===k){V.sure='';again(V);}},5000);return;}
  V.sure='';V.busy[k]='del';paint(V);
  try{await api('/'+a.id+'/'+x.id,null,'DELETE');delete V.busy[k];delete V.tests[k];a.indexers=a.indexers.filter(i=>i!==x);flash(V,x.name+' was removed from '+a.label+'.');load(V);}
  catch(e){delete V.busy[k];flash(V,x.name+' couldn’t be removed: '+e.message,true);load(V);}
}

/* ---------- adding: which kind ---------- */
const bar=(V,title)=>'<div class="ix-foot"><button class="ix-btn sm" data-back>'+I.back+'Back</button><b style="color:var(--t);font-size:15.5px">'+esc(title)+'</b></div>';
async function pickKind(V,a){
  V.view='kinds';V.sure='';const n=++V.seq,B=V.body,title='Add an indexer to '+a.label;V.el.scrollTop=0;
  const wire=()=>{B.querySelector('[data-back]').onclick=()=>toList(V);};
  B.innerHTML=bar(V,title)+'<div class="ix-note"><span class="ix-spin"></span>Reading what '+esc(a.label)+' supports…</div>';wire();
  let kinds;try{kinds=(await api('/'+a.id+'/kinds')).kinds;}catch(e){if(n===V.seq){B.innerHTML=bar(V,title)+'<div class="ix-note bad">'+I.warn+'<div>'+esc(e.message)+'</div></div>';wire();}return;}
  if(n!==V.seq)return;
  const items=[];kinds.forEach(k=>{items.push({k,name:k.name,sub:k.implementation==='Newznab'?'Any Usenet indexer':k.implementation==='Torznab'?'Any torrent indexer (Jackett…)':'',p:k.protocol});k.presets.forEach(p=>items.push({k,preset:p,name:p,sub:k.name,p:k.protocol}));});
  B.innerHTML=bar(V,title)+'<input class="ix-in" type="search" placeholder="Find an indexer…" aria-label="Find an indexer" autocomplete="off"><div data-kinds style="display:grid;gap:16px"></div>';wire();
  const draw=q=>{
    q=q.trim().toLowerCase();const l=items.map((x,i)=>Object.assign({i},x)).filter(x=>!q||(x.name+' '+x.sub).toLowerCase().includes(q));
    B.querySelector('[data-kinds]').innerHTML=['usenet','torrent'].map(p=>{const s=l.filter(x=>x.p===p);return s.length?'<div class="ix-card"><h4>'+proto(p)+'</h4><div class="ix-kinds">'+s.map(x=>'<button class="ix-kind" data-i="'+x.i+'">'+esc(x.name)+(x.sub?'<small>'+esc(x.sub)+'</small>':'')+'</button>').join('')+'</div></div>':'';}).join('')||'<div class="ix-none">Nothing by that name. For most sites, choose Newznab (Usenet) or Torznab (torrents) and enter the address.</div>';
    B.querySelectorAll('[data-i]').forEach(b=>b.onclick=()=>{const x=items[b.dataset.i];openForm(V,a,'implementation='+encodeURIComponent(x.k.implementation)+(x.preset?'&preset='+encodeURIComponent(x.preset):''));});
  };
  const s=B.querySelector('[type=search]');s.oninput=()=>draw(s.value);draw('');if(!PHONE)s.focus();
}

/* ---------- the form ---------- */
async function openForm(V,a,query){
  const isNew=!query.startsWith('id='),from=V.view;V.view='form';V.dirty=false;V.sure='';const n=++V.seq,B=V.body;V.el.scrollTop=0;
  const goBack=()=>{if(!V.leave())return;if(isNew&&from==='kinds')pickKind(V,a);else toList(V);};
  B.innerHTML=bar(V,isNew?'Add to '+a.label:'Edit')+'<div class="ix-note"><span class="ix-spin"></span>One moment…</div>';B.querySelector('[data-back]').onclick=goBack;
  let r;try{r=await api('/'+a.id+'/form?'+query);}catch(e){if(n===V.seq){B.innerHTML=bar(V,a.label)+'<div class="ix-note bad">'+I.warn+'<div>'+esc(e.message)+'</div></div>';B.querySelector('[data-back]').onclick=goBack;}return;}
  if(n!==V.seq)return;
  const F=V.form=r.form,params=new URLSearchParams(query);
  const id=f=>'ixf-'+f.name.replace(/[^A-Za-z0-9]/g,'_');
  const control=f=>{
    const h=(f.warning?'<div class="h w">'+esc(f.warning)+'</div>':'')+(f.help?'<div class="h">'+esc(f.help)+'</div>':''),lab=esc(f.label)+(f.unit?' <span style="color:var(--m);font-weight:500">('+esc(f.unit)+')</span>':'');
    const wrap=(inner,forId)=>'<div class="ix-f" data-f="'+esc(f.name)+'">'+(forId?'<label for="'+forId+'">'+lab+'</label>':'<div class="lb">'+lab+'</div>')+inner+h+'<div class="e" role="alert"></div></div>';
    if(f.type==='other')return wrap('<div class="h">This one can only be set in '+esc(a.label)+' itself.</div>');
    if(f.type==='checkbox')return '<div class="ix-f" data-f="'+esc(f.name)+'"><label class="ix-ck" style="font-weight:700"><input type="checkbox" id="'+id(f)+'"'+(f.value===true?' checked':'')+'>'+lab+'</label>'+h+'<div class="e" role="alert"></div></div>';
    if(f.type==='select'&&(f.multi||f.dynamic))return wrap('<div class="ix-opts" data-opts></div>'+(f.dynamic?'<div><button type="button" class="ix-btn sm" data-reload>Load from the indexer</button></div>':''));
    if(f.type==='select')return wrap('<select class="ix-in" id="'+id(f)+'">'+(f.options||[]).map(o=>'<option value="'+esc(o.value)+'"'+(String(o.value)===String(f.value)?' selected':'')+'>'+esc(o.name)+'</option>').join('')+'</select>',id(f));
    const v=Array.isArray(f.value)?f.value.join(', '):f.value;
    return wrap('<input class="ix-in'+(f.type==='number'?' num':'')+'" id="'+id(f)+'" type="'+(f.secret?'password':'text')+'"'+(f.type==='number'?' inputmode="decimal"':'')+' value="'+esc(v)+'" placeholder="'+esc(f.placeholder)+'" autocomplete="'+(f.secret?'new-password':'off')+'" autocapitalize="none" spellcheck="false"'+(f.secret&&v?' data-saved="1"':'')+'>',id(f));
  };
  const basic=F.fields.filter(f=>!f.advanced),adv=F.fields.filter(f=>f.advanced);
  const ck=(k,label,ok)=>'<label class="ix-ck"><input type="checkbox" data-flag="'+k+'"'+(F[k]?' checked':'')+(ok?'':' disabled')+'>'+label+'</label>';
  B.innerHTML=bar(V,(isNew?'Add '+F.kind+' to ':'Edit '+F.name+' in ')+a.label)
    +(F.note?'<div class="ix-note">'+I.warn+'<div>'+esc(F.note)+'</div></div>':'')
    +(F.prowlarr?'<div class="ix-note">'+I.warn+'<div>Prowlarr manages this indexer and can put back what you change here.</div></div>':'')
    +'<form class="ix-card" autocomplete="off" novalidate><div class="ix-f" data-f="name"><label for="ixName">Name</label><input class="ix-in" id="ixName" maxlength="200" value="'+esc(F.name)+'" autocomplete="off"><div class="e" role="alert"></div></div>'
    +basic.map(control).join('')
    +'<div class="ix-f"><div class="lb">Use it for</div><div class="ix-cks">'+ck('rss','New releases (RSS)',F.hasRss)+ck('auto','Automatic search',F.hasSearch)+ck('manual','Manual search',F.hasSearch)+'</div><div class="h">With all three off, the indexer is turned off.</div></div>'
    +'<details class="ix-det" style="margin-bottom:16px"><summary>'+I.chev+'More options</summary><div class="in"><div class="ix-f" data-f="priority"><label for="ixPri">Priority</label><input class="ix-in num" id="ixPri" inputmode="numeric" value="'+esc(F.priority==null?25:F.priority)+'"><div class="h">1 to 50. When releases are equally good, the lowest number wins.</div><div class="e" role="alert"></div></div>'
    +(r.clients.length?'<div class="ix-f"><label for="ixDc">Download client</label><select class="ix-in" id="ixDc"><option value="0">Any</option>'+r.clients.map(c=>'<option value="'+c.id+'"'+(c.id===F.downloadClientId?' selected':'')+'>'+esc(c.name)+'</option>').join('')+'</select></div>':'')
    +(r.tagList.length?'<div class="ix-f"><div class="lb">Tags</div><div class="ix-cks">'+r.tagList.map(t=>'<label class="ix-ck"><input type="checkbox" data-tag="'+t.id+'"'+(F.tags.includes(t.id)?' checked':'')+'>'+esc(t.label)+'</label>').join('')+'</div><div class="h">With tags, it’s only used for items that have one of them.</div></div>':'')
    +adv.map(control).join('')+'</div></details>'
    +'<div class="ix-foot"><div class="ix-res" data-res role="status" style="display:none"></div><button type="submit" class="ix-btn pri" data-save>'+(isNew?'Test and add':'Test and save')+'</button><button type="button" class="ix-btn" data-try>'+I.test+'Test only</button><button type="button" class="ix-btn" data-force style="display:none"></button>'
    +(F.infoLink?'<a href="'+esc(F.infoLink)+'" target="_blank" rel="noopener noreferrer" style="margin-left:auto;color:var(--m);font-size:12.5px">Help for this kind</a>':'')+'</div></form>';
  const $=s=>B.querySelector(s),box=f=>[...B.querySelectorAll('[data-f]')].find(e=>e.dataset.f===f);
  B.querySelector('[data-back]').onclick=goBack;
  const form=$('form');form.addEventListener('input',()=>{V.dirty=true;});form.addEventListener('change',()=>{V.dirty=true;});
  // a saved key is replaced as a whole, not edited character by character
  form.querySelectorAll('[data-saved]').forEach(i=>{i.onfocus=()=>i.select();});

  const drawOpts=(f,opts)=>{
    const have=(Array.isArray(f.value)?f.value:[f.value]).map(String),known=new Set(opts.map(o=>String(o.value)));
    // what's saved stays visible, also when the indexer doesn't list it
    const all=opts.concat(have.filter(v=>v!==''&&!known.has(v)).map(v=>({value:v,name:v,parent:null})));
    const named=/\(\d+\)|^\d+$/,parents=new Set(all.map(o=>String(o.parent)));
    box(f.name).querySelector('[data-opts]').innerHTML=all.map(o=>'<label class="ix-ck'+(parents.has(String(o.value))?' top':o.parent!=null?' sub':'')+'"><input type="checkbox" value="'+esc(o.value)+'"'+(have.includes(String(o.value))?' checked':'')+'><span>'+esc(o.name)+(f.dynamic&&!named.test(o.name)?' <span style="color:var(--m)">'+esc(o.value)+'</span>':'')+'</span></label>').join('')||'<span class="ix-s" style="color:var(--m);font-size:13px">No choices</span>';
  };
  const picked=f=>[...box(f.name).querySelectorAll('[data-opts] input:checked')].map(i=>i.value);
  const collect=()=>{
    const fields={};
    F.fields.forEach(f=>{
      if(f.type==='other')return;
      if(f.type==='checkbox')fields[f.name]=form.querySelector('#'+id(f)).checked;
      else if(f.type==='select'&&(f.multi||f.dynamic)){const p=picked(f);fields[f.name]=f.multi?p:(p[0]==null?'':p[0]);}
      else fields[f.name]=form.querySelector('#'+id(f)).value;
    });
    const b={name:$('#ixName').value,priority:$('#ixPri').value,fields};
    ['rss','auto','manual'].forEach(k=>{b[k]=form.querySelector('[data-flag='+k+']').checked;});
    if(r.tagList.length)b.tags=[...form.querySelectorAll('[data-tag]:checked')].map(i=>Number(i.dataset.tag));
    if($('#ixDc'))b.downloadClientId=Number($('#ixDc').value);
    if(isNew){b.implementation=F.implementation;if(params.get('preset'))b.preset=params.get('preset');}else b.id=F.id;
    return b;
  };
  F.fields.filter(f=>f.type==='select'&&(f.multi||f.dynamic)).forEach(f=>drawOpts(f,f.options||[]));
  const dyn=F.fields.filter(f=>f.dynamic);
  const loadOpts=async(l,btn)=>{
    if(btn){btn.disabled=true;btn.innerHTML=spin+' Loading…';}
    for(const f of l){f.value=picked(f);try{const o=(await api('/'+a.id+'/options',Object.assign(collect(),{field:f.name}))).options;if(n!==V.seq)return;f.value=picked(f);if(o.length)drawOpts(f,o);}catch(e){if(n!==V.seq)return;if(btn)box(f.name).querySelector('.e').textContent=e.message;}}
    if(btn){btn.disabled=false;btn.textContent='Load from the indexer';}
  };
  if(dyn.length)loadOpts(dyn);
  B.querySelectorAll('[data-reload]').forEach(b=>b.onclick=()=>loadOpts([F.fields.find(f=>f.name===b.closest('[data-f]').dataset.f)],b));

  const res=$('[data-res]'),buttons=()=>[...form.querySelectorAll('.ix-foot button')];
  const show=(cls,html)=>{res.style.display='';res.className='ix-res '+cls;res.innerHTML=html;};
  const clear=()=>{form.querySelectorAll('.ix-f.err').forEach(e=>e.classList.remove('err'));form.querySelectorAll('.e').forEach(e=>{e.textContent='';});res.style.display='none';$('[data-force]').style.display='none';};
  const problems=e=>{
    const p=(e.data&&e.data.problems)||[],rest=[];
    p.forEach(i=>{const b=i.field&&box(i.field);if(b){b.classList.add('err');b.querySelector('.e').textContent=i.message;const dt=b.closest('details');if(dt)dt.open=true;}else rest.push(i.message);});
    const warn=p.length>0&&p.every(i=>i.warning);
    show(warn?'w':'bad',I.warn+'<span>'+esc(p.length?(rest.join(' · ')||'Check the marked field'+(p.length>1?'s':'')+'.'):e.message)+'</span>');
    return {warn,tested:p.length>0};
  };
  const work=async(label,fn)=>{clear();const bs=buttons();bs.forEach(b=>b.disabled=true);show('',spin+'<span>'+label+'</span>');try{return await fn();}finally{if(n===V.seq)bs.forEach(b=>b.disabled=false);}};
  const save=async extra=>{
    const b=Object.assign(collect(),extra||{}),on=b.rss||b.auto||b.manual;
    await work(extra?'Saving…':on?'Testing and saving…':'Saving…',async()=>{
      try{const s=await api('/'+a.id+'/save',b);V.dirty=false;delete V.tests[tKey(a.id,s.id)];V.msg=null;toList(V);flash(V,b.name.trim()+(isNew?' was added to ':' was saved in ')+a.label+(b.off?', turned off':'')+'.');}
      catch(e){
        if(n!==V.seq)return;const p=problems(e),fb=$('[data-force]');
        // the app refuses a new indexer that fails its test, unless it's added turned off
        if(p.tested&&!extra){fb.style.display='';const warnOnly=p.warn||!isNew;fb.textContent=warnOnly?'Save anyway':'Add it turned off';fb.onclick=()=>save(warnOnly?{force:true}:{force:true,off:true});}
      }
    });
  };
  form.onsubmit=e=>{e.preventDefault();if(!$('[data-save]').disabled)save();};
  $('[data-try]').onclick=()=>work('Testing…',async()=>{try{const t=await api('/'+a.id+'/test',collect());if(n===V.seq)show('ok',I.check+'<span>It works'+secs(t.ms)+(isNew?'. It isn’t added yet.':'. Nothing is saved yet.')+'</span>');}catch(e){if(n===V.seq)problems(e);}});
}

/* menu entries after the Download guard, admins only */
function install(){
  if(PHONE){
    const mon=document.getElementById('mMonitor');
    if(mon&&!document.getElementById('mIndexers')){
      const b=document.createElement('button');b.id='mIndexers';b.type='button';b.className=mon.className;b.textContent='🔎 Indexers';b.style.display=mon.style.display;
      (document.getElementById('mGuard')||document.getElementById('mArrCare')||mon).after(b);
      b.onclick=()=>{try{const m=document.getElementById('menu');const oc=m&&window.bootstrap&&bootstrap.Offcanvas.getInstance(m);if(oc)oc.hide();}catch(_){}open();};
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }else{
    const mon=document.getElementById('openMonitor');
    if(mon&&!document.getElementById('openIndexers')){
      const b=document.createElement('div');b.className='settings-btn';b.id='openIndexers';b.title='The indexers of Radarr, Sonarr and Lidarr';b.style.display=mon.style.display;
      b.innerHTML=I.idx.replace('width="18" height="18"','width="16" height="16"')+' Indexers';
      (document.getElementById('openGuard')||document.getElementById('openArrCare')||mon).after(b);b.onclick=open;
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }
}
window.MediarrIndexers={open};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
})();
