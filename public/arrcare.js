/*
 * MEDIARR Radarr & Sonarr maintenance (v2.25) — admin page on the desktop and phone sites.
 * Zipped backups of Radarr, Sonarr and Lidarr (on demand or on a schedule) and database defragmenting.
 * Talks to /api/admin/arrcare.   MediarrArrCare.open()
 */
(function(){
'use strict';
if(window.MediarrArrCare)return;
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PHONE=!!document.getElementById('mMonitor');
const sv=(d,w)=>'<svg viewBox="0 0 24 24" width="'+(w||18)+'" height="'+(w||18)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const I={
  arch:sv('<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9"/><path d="M10 13h4"/>'),
  x:sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  zip:sv('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/><path d="M10 7h1M10 10h1M10 13h1M9.5 16h2v2h-2z"/>',16),
  bolt:sv('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',16),
  scan:sv('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',16),
  shield:sv('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',16),
  dl:sv('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',14),
  trash:sv('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',14),
  folder:sv('<path d="M3 6h6l2 2h10v11H3z"/>',14),
  save:sv('<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',16),
  chev:sv('<path d="M9 6l6 6-6 6"/>',14),
  warn:sv('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',16),
  check:sv('<path d="M5 12l5 5 9-10"/>',14),
  film:sv('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',16)
};
const CSS=`
.ac-back{--a:var(--gold,var(--bs-warning,#e8b04a));--p:var(--panel,var(--bs-tertiary-bg,#171b25));--p2:var(--panel2,var(--bs-secondary-bg,#1d2230));--bg:var(--bg2,var(--bs-body-bg,#12151d));--l:var(--line,var(--bs-border-color,#2a3142));--t:var(--txt,var(--bs-body-color,#e8eaf0));--m:var(--muted,var(--bs-secondary-color,#8f97a8));--g:#35c98a;--w:#f0a73a;--b:#f0625d;
  position:fixed;inset:0;z-index:9400;display:flex;justify-content:center;align-items:flex-start;padding:4vh 16px 24px;overflow-y:auto;background:rgba(6,6,10,.62);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);font-size:14px;line-height:1.45;color:var(--t);text-align:left;animation:acF .18s ease}
.ac-back *{box-sizing:border-box}
.ac-back{-webkit-overflow-scrolling:touch;overscroll-behavior:contain}@keyframes acF{from{opacity:0}}@keyframes acR{from{opacity:0;transform:translateY(14px)}}@keyframes acS{to{transform:rotate(360deg)}}@keyframes acSl{from{transform:translateX(-100%)}to{transform:translateX(250%)}}
.ac{width:100%;max-width:1080px;background:var(--bg);border:1px solid var(--l);border-radius:20px;box-shadow:0 30px 80px -20px rgba(0,0,0,.6);animation:acR .24s cubic-bezier(.2,.8,.3,1);overflow:hidden}
.ac-head{display:flex;align-items:center;gap:14px;padding:18px 20px;border-bottom:1px solid var(--l);background:radial-gradient(120% 160% at 0 0,color-mix(in srgb,var(--a) 14%,transparent),transparent 60%)}
.ac-ic{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;flex:none;color:#17130a;background:linear-gradient(140deg,color-mix(in srgb,var(--a) 80%,#fff),var(--a))}
.ac-head h3{margin:0;font-size:18px;font-weight:800;color:var(--t)}.ac-head p{margin:1px 0 0;color:var(--m);font-size:13px}
.ac-x{margin-left:auto;width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--m);display:grid;place-items:center;cursor:pointer}.ac-x:hover{background:var(--p);color:var(--t)}
.ac-body{padding:18px 20px 24px;display:grid;gap:16px}
.ac-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap;text-decoration:none}
.ac-btn:hover{border-color:var(--a)}.ac-btn.pri{background:var(--a);border-color:var(--a);color:#17130a}.ac-btn.sm{height:30px;padding:0 10px;font-size:12.5px;border-radius:8px}.ac-btn[disabled]{opacity:.5;cursor:default}.ac-btn.warn{background:var(--w);border-color:var(--w);color:#1d1305}.ac-btn.dan{color:var(--b)}
.ac-card{border:1px solid var(--l);border-radius:16px;background:var(--p);padding:16px}.ac-card>h4{margin:0 0 12px;font-size:15px;font-weight:800;display:flex;align-items:center;gap:8px;color:var(--t)}.ac-card>h4 small{margin-left:auto;font-weight:600;color:var(--m);font-size:12.5px}
.ac-busy{display:grid;gap:8px;padding:12px 16px;border-radius:14px;border:1px solid color-mix(in srgb,var(--a) 40%,var(--l));background:color-mix(in srgb,var(--a) 9%,var(--p))}.ac-busy b{color:var(--t)}.ac-busy .s{color:var(--m);font-size:13px}
.ac-bar{height:6px;border-radius:99px;background:var(--l);overflow:hidden}.ac-bar i{display:block;height:100%;background:var(--a);border-radius:99px;transition:width .4s}.ac-bar.ind i{width:40%;animation:acSl 1.3s ease-in-out infinite}
.ac-spin{width:15px;height:15px;border:2px solid var(--l);border-top-color:var(--a);border-radius:50%;animation:acS .8s linear infinite;display:inline-block;vertical-align:-3px;margin-right:7px}
.ac-apps{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.ac-app{display:grid;gap:10px;padding:14px;border:1px solid var(--l);border-radius:14px;background:var(--p2);align-content:start}
.ac-app .top{display:flex;gap:10px;align-items:center}.ac-app .top b{font-size:15.5px;color:var(--t)}.ac-app .top span{color:var(--m);font-size:12.5px}
.ac-dot{width:9px;height:9px;border-radius:50%;background:var(--g);flex:none}.ac-dot.bad{background:var(--b)}
.ac-meta{display:flex;gap:6px;flex-wrap:wrap}.ac-chip{font-size:11.5px;font-weight:700;padding:3px 8px;border-radius:99px;background:var(--p);border:1px solid var(--l);color:var(--m);white-space:nowrap}
.ac-chip.ok{color:var(--g);border-color:color-mix(in srgb,var(--g) 40%,var(--l))}.ac-chip.w{color:var(--w);border-color:color-mix(in srgb,var(--w) 40%,var(--l))}.ac-chip.b{color:var(--b);border-color:color-mix(in srgb,var(--b) 40%,var(--l))}
.ac-db{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.ac-db div{padding:8px 10px;border-radius:10px;background:var(--p);border:1px solid var(--l)}.ac-db b{display:block;font-size:16px;color:var(--t);line-height:1.2}.ac-db span{font-size:11.5px;color:var(--m)}
.ac-db .g b{color:var(--g)}.ac-db .w b{color:var(--w)}.ac-db .b b{color:var(--b)}
.ac-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ac-s{color:var(--m);font-size:12.5px}
.ac-note{display:flex;gap:10px;padding:11px 14px;border-radius:12px;border:1px solid var(--l);background:var(--p);color:var(--m);font-size:13px}.ac-note>svg{flex:none;margin-top:1px;color:var(--a)}.ac-note b{color:var(--t)}.ac-note.bad{border-color:color-mix(in srgb,var(--b) 45%,var(--l))}.ac-note.bad>svg{color:var(--b)}
.ac-list{display:grid}.ac-li{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--l)}.ac-li:first-child{border-top:0}.ac-li .tx{flex:1;min-width:0}.ac-li b{color:var(--t);font-size:13.5px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ac-li .s{color:var(--m);font-size:12.5px}
.ac-zip{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--a) 14%,transparent);color:var(--a);flex:none}
.ac-opt{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--l)}.ac-opt .tx{flex:1}.ac-opt b{display:block;color:var(--t);font-size:13.5px}.ac-opt small{color:var(--m);font-size:12.5px}
.ac-sel,.ac-in{height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px}.ac-in{min-width:0}
.ac-sw{position:relative;width:42px;height:24px;flex:none}.ac-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;z-index:1}.ac-sw i{position:absolute;inset:0;border-radius:99px;background:var(--l);transition:.2s}.ac-sw i:after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:.2s}.ac-sw input:checked+i{background:var(--a)}.ac-sw input:checked+i:after{transform:translateX(18px)}
details.ac-det{border:1px solid var(--l);border-radius:16px;background:var(--p)}details.ac-det>summary{list-style:none;cursor:pointer;padding:14px 16px;font-weight:800;font-size:15px;display:flex;align-items:center;gap:8px;color:var(--t)}details.ac-det>summary::-webkit-details-marker{display:none}details.ac-det>summary>svg{transition:transform .2s;color:var(--m)}details.ac-det[open]>summary>svg{transform:rotate(90deg)}details.ac-det>summary small{color:var(--m);font-weight:600;margin-left:auto;font-size:12.5px}.ac-det .in{padding:0 16px 14px}
.ac-hdot{width:9px;height:9px;border-radius:50%;flex:none;background:var(--g)}.ac-hdot.bad{background:var(--b)}
.ac-body>*{min-width:0}.ac-s,.ac-note,.ac-li .s{overflow-wrap:anywhere}
.ac-cl-types{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 4px}
.ac-cb{display:inline-flex;align-items:center;gap:8px;cursor:pointer;color:var(--t);font-size:13.5px}.ac-cb input{width:17px;height:17px;accent-color:var(--a);margin:0;flex:none;cursor:pointer}
.ac-cl-types .ac-cb{padding:7px 12px;border:1px solid var(--l);border-radius:10px;background:var(--p2);font-weight:700}
.ac-cl-types .ac-cb.own{padding-right:6px}.ac-tagx{width:24px;height:24px;border:0;border-radius:7px;background:none;color:var(--m);font:inherit;font-size:16px;line-height:1;cursor:pointer;display:grid;place-items:center;padding:0}.ac-tagx:hover{color:var(--t);background:var(--p)}
.ac-tagadd{display:inline-flex;gap:6px;align-items:center}.ac-tagadd .ac-in{height:36px;width:190px}.ac-tage{color:var(--b);font-size:12.5px;font-weight:600;margin-top:6px}.ac-cl-row .q.t{color:var(--a)}
.ac-cl-opts{display:grid;gap:8px;margin:12px 0}.ac-cl-opts .ac-cb small{display:block;color:var(--m);font-size:12px;font-weight:400}.ac-cl-opts .ac-cb{align-items:flex-start}.ac-cl-opts .ac-cb input{margin-top:2px}
.ac-cl-sum{margin:12px 0 8px;font-size:13.5px;color:var(--t)}.ac-cl-sum .k{color:var(--m);font-size:12.5px;display:block;margin-top:3px}
.ac-cl-list{max-height:360px;overflow-y:auto;border:1px solid var(--l);border-radius:12px;background:var(--p2);overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
.ac-cl-row{display:flex;gap:10px;align-items:center;padding:8px 12px;border-top:1px solid var(--l);cursor:pointer}.ac-cl-row:first-child{border-top:0}.ac-cl-row .tx{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--t);font-size:13.5px}.ac-cl-row .q{font-size:11.5px;font-weight:700;color:var(--m);white-space:nowrap}.ac-cl-row .sz{font-size:12px;color:var(--m);white-space:nowrap;min-width:56px;text-align:right}
.ac-cl-row input{width:16px;height:16px;accent-color:var(--a);margin:0;flex:none}
.ac-cl-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px}.ac-cl-bar .ac-s{margin-right:auto}
@media (max-width:760px){.ac-li{flex-wrap:wrap}.ac-li .tx{flex:1 1 60%}.ac-li>span.s{white-space:normal!important}.ac-back{padding:0;align-items:flex-start}.ac{border-radius:0;border:0;min-height:100%;flex:none}.ac-head{padding:14px}.ac-body{padding:14px 12px 28px;gap:12px}.ac-card{padding:14px 12px}.ac-apps{grid-template-columns:1fr}.ac-opt{flex-wrap:wrap}.ac-opt .tx{flex:1 1 100%}.ac-opt .ac-in{flex:1 1 100%;width:auto!important}}
`;
const fmtB=n=>{n=Number(n)||0;const u=['B','KB','MB','GB','TB'];let i=0;while(n>=1024&&i<u.length-1){n/=1024;i++;}return (i?n.toFixed(n<10?1:0):n)+' '+u[i];};
const pct=x=>x==null?'–':(x>0&&x<0.01?'<1':Math.round(x*100))+'%';
function ago(ts){if(!ts)return '';const s=Math.round((Date.now()-ts)/1000);if(s<60)return 'just now';const m=Math.round(s/60);if(m<60)return m+' min ago';const h=Math.round(m/60);if(h<48)return h+' h ago';return Math.round(h/24)+' days ago';}
const when=ts=>new Date(ts).toLocaleString([], {month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'});
async function api(url,body,method){
  const r=await fetch(url,{method:method||(body?'POST':'GET'),credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  let j={};try{j=await r.json();}catch(_){}
  if(!r.ok)throw new Error(j.message||('HTTP '+r.status));return j;
}
let cssDone=false,cur=null;
function open(){
  if(cur&&cur.el.isConnected)return cur;
  if(!cssDone){const s=document.createElement('style');s.id='acStyle';s.textContent=CSS;document.head.appendChild(s);cssDone=true;}
  const back=document.createElement('div');back.className='ac-back';back.id='arrCare';
  back.innerHTML='<div class="ac" role="dialog" aria-modal="true" aria-label="Radarr and Sonarr maintenance"><div class="ac-head"><div class="ac-ic">'+I.arch+'</div><div><h3>Radarr &amp; Sonarr maintenance</h3><p>Zipped backups, and defragmenting their databases</p></div><button class="ac-x" type="button" aria-label="Close">'+I.x+'</button></div><div class="ac-body"><div class="ac-card"><span class="ac-spin"></span>Loading…</div></div></div>';
  (document.querySelector('.modal.show')||document.body).appendChild(back);
  const V={el:back,body:back.querySelector('.ac-body'),data:null,timer:0,sure:'',open:{}};
  const key=e=>{if(e.key==='Escape'&&back.isConnected&&!document.getElementById('pcPicker')){e.stopPropagation();e.preventDefault();close();}};
  const close=()=>{clearTimeout(V.timer);back.remove();window.removeEventListener('keydown',key,true);cur=null;};
  window.addEventListener('keydown',key,true);
  back.addEventListener('click',e=>{if(e.target===back)close();});
  back.querySelector('.ac-x').onclick=close;
  cur=V;load(V);return V;
}
async function load(V){
  clearTimeout(V.timer);if(!V.el.isConnected)return;
  try{V.data=await api('/api/admin/arrcare');V.err='';}catch(e){V.err=e.message;}
  const nowJob=!!(V.data&&V.data.job);
  if(V.hadJob&&!nowJob){   // a job just ended: the kept list and this page's copy of Radarr's movies may have changed
    if(V.cl)V.cl.kept=null;
    if(V.hadJob==='cleanup'&&typeof window.refreshLibrary==='function')setTimeout(()=>{try{window.refreshLibrary(true);}catch(_){}},1500);
  }
  V.hadJob=nowJob?(V.data.job.kind||true):false;
  paint(V);
  V.timer=setTimeout(()=>load(V),V.data&&V.data.job?1500:20000);
}
function lastOf(d,act,app){const h=(d.history||[]).find(x=>x.action===act&&(!app||x.app===app));return h;}
/* the app isn't answering (stopped, or won't start): its database can still be measured, checked and compacted directly */
function stoppedCard(V,a){
  const busy=!!V.data.job,m=a.measure,v=a.verdict,found=a.folder&&a.folder.found,s=V.sure==='offline:'+a.id;
  let h='<div class="ac-app" data-app="'+a.id+'"><div class="top"><span class="ac-dot bad"></span><b>'+esc(a.label)+'</b><span>not answering</span></div>'
    +'<div class="ac-note bad">'+I.warn+'<div>'+esc(a.error||'Not reachable')+'</div></div>';
  if(!found)return h+'<div class="ac-s" style="margin-top:8px">If you stopped '+esc(a.label)+' on purpose, MEDIARR can check and compact '+esc(a.db)+' directly. Show it '+esc(a.label)+'’s data folder first.</div><div class="ac-row"><button class="ac-btn sm" data-folder="'+a.id+'">'+I.folder+'Find data folder…</button></div></div>';
  if(m&&m.header)h+='<div class="ac-db"><div><b>'+fmtB(m.header.size)+'</b><span>'+esc(a.db)+'</span></div><div class="'+(v&&v.freePct>=0.2?'b':v&&v.freePct>=0.1?'w':'')+'"><b>'+pct(v&&v.freePct)+'</b><span>empty space</span></div><div class="'+(v&&v.level==='good'?'g':v&&v.level==='soon'?'w':v?'b':'')+'"><b>'+(m.deep?pct(m.deep.frag):'–')+'</b><span>out of order</span></div></div><div class="ac-s">Measured '+esc(ago(m.at))+'</div>';
  if(a.integrity)h+='<div class="ac-s">'+(a.integrity.ok?'<span style="color:var(--g)">✓</span> No damage found':a.integrity.indexOnly?'<span style="color:var(--w)">⚠ An index is damaged</span> ('+esc((a.integrity.problems||[]).slice(0,1).join(''))+'). The data is fine: Compact while stopped, or the movie cleanup below, rebuilds it first.':'<span style="color:var(--b)">✗ Damaged:</span> '+esc((a.integrity.problems||[]).slice(0,1).join('')))+' · '+esc(ago(a.integrity.at))+'</div>';
  h+='<div class="ac-s" style="margin-top:8px">If you stopped '+esc(a.label)+' on purpose, MEDIARR can compact '+esc(a.db)+' directly: it backs it up, checks it for damage, then rewrites it in order and drops the empty space. Start '+esc(a.label)+' again afterwards.</div>'
    +'<div class="ac-row"><button class="ac-btn sm '+(s?'warn':'pri')+'" data-offline="'+a.id+'"'+(busy?' disabled':'')+'>'+I.bolt+(s?'Sure? Compact now':'Compact while stopped')+'</button>'
    +(s?'<button class="ac-btn sm" data-offcancel>Cancel</button>':'')
    +'<button class="ac-btn sm" data-measure="'+a.id+'"'+(busy?' disabled':'')+'>'+I.scan+(m?'Measure again':'Measure')+'</button><button class="ac-btn sm" data-check="'+a.id+'"'+(busy?' disabled':'')+'>'+I.shield+'Check for damage</button><button class="ac-btn sm" data-folder="'+a.id+'">'+I.folder+'Data folder…</button></div>';
  if(s)h+='<div class="ac-note">'+I.warn+'<div>Keep '+esc(a.label)+' stopped until this finishes. MEDIARR locks '+esc(a.db)+', saves a backup of it with your backups here, checks it, and only then compacts it. If anything still has it open, or it’s damaged, nothing is changed. A big database can take several minutes. MEDIARR needs write access to the data folder.</div></div>';
  const lo=lastOf(V.data,'offline',a.id);if(lo)h+='<div class="ac-s">'+(lo.ok?'Last compacted ':'Last try: ')+esc(ago(lo.at))+(lo.note?': '+esc(lo.note):'')+'</div>';
  return h+'</div>';
}
function appCard(V,a){
  if(!a.ok)return stoppedCard(V,a);
  const pg=/postgres/i.test(a.dbType||''),busy=!!V.data.job,v=a.verdict,m=a.measure;
  let h='<div class="ac-app" data-app="'+a.id+'"><div class="top"><span class="ac-dot"></span><b>'+esc(a.label)+'</b><span>'+esc(a.version)+'</span></div>'
    +'<div class="ac-meta"><span class="ac-chip">'+(pg?'PostgreSQL':'SQLite')+(a.dbVersion?' '+esc(a.dbVersion):'')+'</span>'+(a.docker?'<span class="ac-chip">Docker</span>':'')+(a.ownBackups!=null?'<span class="ac-chip">'+a.ownBackups+' backup'+(a.ownBackups===1?'':'s')+' in '+esc(a.label)+(a.lastOwnBackup?', newest '+esc(ago(a.lastOwnBackup)):'')+'</span>':'')+'</div>';
  if(m&&m.header){
    const lv=v?v.level:'';
    h+='<div class="ac-db"><div><b>'+fmtB(m.header.size)+'</b><span>'+esc(a.db)+'</span></div><div class="'+(v&&v.freePct>=0.2?'b':v&&v.freePct>=0.1?'w':'')+'"><b>'+pct(v&&v.freePct)+'</b><span>empty space</span></div><div class="'+(lv==='good'?'g':lv==='soon'?'w':lv?'b':'')+'"><b>'+(m.deep?pct(m.deep.frag):'–')+'</b><span>out of order</span></div></div>'
      +'<div class="ac-s">Measured '+esc(ago(m.at))+(lv==='good'?' · in good shape':lv==='soon'?' · defragmenting soon would help':lv?' · defragmenting is recommended':'')+'</div>';
  }else if(!pg)h+='<div class="ac-s">'+(a.folder.found?'Not measured yet.':'To see how fragmented '+esc(a.db)+' is, give MEDIARR read access to '+esc(a.label)+'’s data folder (optional).')+'</div>';
  if(a.integrity)h+='<div class="ac-s">'+(a.integrity.ok?'<span style="color:var(--g)">✓</span> No damage found':a.integrity.indexOnly?'<span style="color:var(--w)">⚠ An index is damaged</span> ('+esc((a.integrity.problems||[]).slice(0,1).join(''))+'). The data is fine and this is repairable: stop '+esc(a.label)+', then use Compact while stopped, which rebuilds it.':'<span style="color:var(--b)">✗ Damaged:</span> '+esc((a.integrity.problems||[]).slice(0,1).join(''))+' Restore a backup in '+esc(a.label)+' (System → Backup).')+' · '+esc(ago(a.integrity.at))+'</div>';
  const s=V.sure==='defrag:'+a.id;
  h+='<div class="ac-row">'+(pg?'<span class="ac-s">'+esc(a.label)+' keeps its data in PostgreSQL, which has its own maintenance.</span>':'<button class="ac-btn sm '+(s?'warn':v&&v.level==='good'?'':'pri')+'" data-defrag="'+a.id+'"'+(busy?' disabled':'')+'>'+I.bolt+(s?'Sure? Defragment':'Defragment')+'</button>')
    +(a.folder.found&&!pg?'<button class="ac-btn sm" data-measure="'+a.id+'"'+(busy?' disabled':'')+'>'+I.scan+(m?'Measure again':'Measure')+'</button><button class="ac-btn sm" data-check="'+a.id+'"'+(busy?' disabled':'')+'>'+I.shield+'Check for damage</button>':'')
    +(!pg?'<button class="ac-btn sm" data-folder="'+a.id+'">'+I.folder+(a.folder.found?'Data folder…':'Find data folder…')+'</button>':'')+'</div>';
  if(s)h+='<div class="ac-note">'+I.warn+'<div>'+esc(a.label)+' runs its Housekeeping task: it cleans out old data, then rewrites its database in order. It may be slow to answer for a moment.'+(V.data.settings.backupBeforeDefrag?' A backup is made first.':'')+'</div></div>';
  const ld=lastOf(V.data,'defrag',a.id);if(ld)h+='<div class="ac-s">'+(ld.ok?'Last defragmented ':'Last try failed ')+esc(ago(ld.at))+(ld.note?': '+esc(ld.note):'')+'</div>';
  return h+'</div>';
}
/* clean up finished movies (2.30): Radarr movies whose file is WEB / BluRay / Remux come off Radarr's list; files stay */
function cleanCard(V,d){
  const ra=d.apps.find(a=>a.id==='radarr'&&a.configured);
  // Radarr stopped: the cleanup works on radarr.db directly, if MEDIARR can see it
  if(!ra||!(ra.ok||(ra.folder&&ra.folder.found)))return '';
  const off=!ra.ok;
  const C=V.cl||(V.cl={types:Object.assign({},d.cleanup.types),tags:(d.cleanup.tags||[]).map(t=>Object.assign({},t)),tagDraft:'',tagErr:'',backupFirst:d.cleanup.backupFirst,exclusion:d.cleanup.exclusion,compact:true,pv:null,sel:new Set(),sure:false,loading:false,err:''});
  if(C.pv&&(C.pv.mode==='database')!==off){C.pv=null;C.sel.clear();C.sure=false;}   // Radarr stopped or started since the list was made
  const busy=!!d.job, P=C.pv, n=C.sel.size;
  const T=[['web','WEB','WEB-DL, WEBRip'],['bluray','BluRay','Blu-ray encodes, BR-DISK'],['remux','Remux','Untouched Blu-ray video']];
  let h='<div class="ac-card" id="acClean"><h4>'+I.film+'Clean up finished movies<small>'+(off?'Radarr is stopped: works on radarr.db':'Radarr')+'</small></h4>'
    +(off?'<div class="ac-note" style="margin-bottom:10px">'+I.warn+'<div>Radarr isn’t answering, so MEDIARR works on <b>radarr.db</b> directly. Keep Radarr stopped until it’s done. MEDIARR locks the database, always backs it up first, checks it for damage, and changes nothing if anything still has it open. Needs write access to Radarr’s data folder.</div></div>':'')
    +'<div class="ac-s">Takes movies off Radarr’s list once their file is a finished copy, so Radarr stops watching them. <b style="color:var(--t)">The files stay on disk</b>, so Plex keeps them. Movies with a CAM, TS or other early copy, and movies without a file yet, are kept so Radarr keeps looking for them.</div>'
    +'<div class="ac-cl-types">'+T.map(([k,l,t])=>'<label class="ac-cb" title="'+esc(t)+'"><input type="checkbox" data-cltype="'+k+'"'+(C.types[k]?' checked':'')+'>'+l+'</label>').join('')
      +C.tags.map((t,i)=>'<span class="ac-cb own"><label class="ac-cb" style="padding:0;border:0;background:none"><input type="checkbox" data-cltag="'+i+'"'+(t.on?' checked':'')+'>'+esc(t.name)+'</label><button type="button" class="ac-tagx" data-cltagx="'+i+'" aria-label="Remove the tag '+esc(t.name)+'" title="Remove this tag">×</button></span>').join('')
      +'<form class="ac-tagadd" data-cltagadd><input class="ac-in" maxlength="40" placeholder="Add a tag, e.g. HDTV" aria-label="Add a tag" list="acTagIdeas" autocomplete="off" value="'+esc(C.tagDraft)+'"><button class="ac-btn sm">Add</button></form><datalist id="acTagIdeas">'+['HDTV','DVD','2160p','1080p','720p','4K','HDR','x265','x264','AV1'].map(x=>'<option value="'+x+'">').join('')+'</datalist></div>'
    +(C.tagErr?'<div class="ac-tage" role="alert">'+esc(C.tagErr)+'</div>':'')
    +'<div class="ac-s" style="margin-top:6px">A movie counts as finished if it matches any ticked choice. Your own tag can be a word from the quality or file name, or a tag you use in Radarr. CAM, TS and screener copies are always kept.</div>'
    +'<div class="ac-cl-opts">'+(off?'<label class="ac-cb"><input type="checkbox" checked disabled><span>Back up radarr.db before removing<small>Always, while Radarr is stopped: MEDIARR changes its database itself.</small></span></label>'
      +'<label class="ac-cb"><input type="checkbox" data-clopt="compact"'+(C.compact?' checked':'')+'><span>Compact the database afterwards<small>Rewrites it in order and drops the space the removed movies leave behind. Takes longer with a big database.</small></span></label>'
      :'<label class="ac-cb"><input type="checkbox" data-clopt="backupFirst"'+(C.backupFirst?' checked':'')+'><span>Back up Radarr before removing<small>A fresh Radarr backup, plus the list of removed movies, saved with your backups here. If the backup fails, nothing is removed.</small></span></label>')
    +'<label class="ac-cb"><input type="checkbox" data-clopt="exclusion"'+(C.exclusion?' checked':'')+'><span>Don’t let import lists add them back<small>Radarr adds each one to its list exclusions.</small></span></label></div>'
    +'<div class="ac-row"><button class="ac-btn'+(P?'':' pri')+'" data-cl="find"'+(busy||C.loading||!(Object.values(C.types).some(Boolean)||C.tags.some(t=>t.on))?' disabled':'')+'>'+(C.loading?'<span class="ac-spin"></span>Reading Radarr…':I.scan+(P?'Find again':'Find movies'))+'</button></div>';
  if(C.err)h+='<div class="ac-note bad" style="margin-top:10px">'+I.warn+'<div>'+esc(C.err)+'</div></div>';
  if(P){
    const kl=P.keptLabels||{}, kept=Object.keys(P.kept||{}).sort((a,b)=>P.kept[b]-P.kept[a]);
    const keptN=kept.reduce((t,k)=>t+P.kept[k],0);
    h+='<div class="ac-cl-sum"><b>'+P.remove.length.toLocaleString()+'</b> of '+P.total.toLocaleString()+' movies have a '+T.filter(t=>P.types[t[0]]).map(t=>t[1]).concat((P.tags||[]).map(esc)).join(' / ')+' file and can be removed.'
      +(keptN?'<span class="k">Kept ('+keptN.toLocaleString()+'): '+kept.map(k=>P.kept[k].toLocaleString()+' '+esc(kl[k]||k)).join(' · ')+'</span>':'')+'</div>';
    if(P.remove.length){
      h+='<div class="ac-cl-list">'+P.remove.map(m=>'<label class="ac-cl-row"><input type="checkbox" data-clid="'+m.id+'"'+(C.sel.has(m.id)?' checked':'')+'><span class="tx" title="'+esc(m.path)+'">'+esc(m.title)+(m.year?' ('+m.year+')':'')+'</span>'+(m.tag?'<span class="q t" title="Matches your tag">'+esc(m.tag)+'</span>':'')+'<span class="q">'+esc(m.quality)+'</span><span class="sz">'+(m.size?fmtB(m.size):'')+'</span></label>').join('')+'</div>'
        +'<div class="ac-cl-bar"><span class="ac-s">'+n.toLocaleString()+' selected · <a href="#" data-cl="all">all</a> · <a href="#" data-cl="none">none</a></span>'
        +(C.sure?'<button class="ac-btn sm" data-cl="cancel">Cancel</button>':'')
        +'<button class="ac-btn '+(C.sure?'warn':'pri')+'" data-cl="remove"'+(busy||!n?' disabled':'')+'>'+I.trash+(C.sure?'Sure? Remove '+n.toLocaleString()+' from '+(off?'radarr.db':'Radarr'):'Remove '+n.toLocaleString()+' movie'+(n===1?'':'s')+' from '+(off?'radarr.db':'Radarr'))+'</button></div>';
      if(C.sure)h+='<div class="ac-note" style="margin-top:10px">'+I.warn+'<div>'+n.toLocaleString()+' movie'+(n===1?'':'s')+' will come off Radarr’s list. Their files stay on disk'+(C.exclusion?' and import lists won’t add them back':'')+'.'+(off?' radarr.db is backed up first'+(C.compact?' and compacted afterwards':'')+'. Keep Radarr stopped until it’s done.':C.backupFirst?' Radarr is backed up first.':' <b>No backup is made first.</b>')+' To bring one back, add it in Radarr again and it finds the file.</div></div>';
    }
  }
  const lc=lastOf(d,'cleanup');
  if(lc)h+='<div class="ac-s" style="margin-top:10px">'+(lc.ok?'Last cleanup ':'Last cleanup had problems ')+esc(ago(lc.at))+': '+esc(lc.note||'')+'</div>'
    +((lc.movies||[]).length?'<details class="ac-det" data-keep="clmov" style="margin-top:8px"'+(V.open.clmov?' open':'')+'><summary>'+I.chev+'Removed movies<small>'+lc.movies.length+'</small></summary><div class="in"><div class="ac-s" style="column-width:260px">'+lc.movies.map(t=>esc(t)).join('<br>')+'</div></div></details>':'');
  if(d.kept){
    const K=C.kept;
    h+='<details class="ac-det" data-keep="kept" style="margin-top:8px"'+(V.open.kept?' open':'')+'><summary>'+I.chev+'Kept by MEDIARR<small>'+d.kept.toLocaleString()+'</small></summary><div class="in">'
      +'<div class="ac-s" style="margin-bottom:8px">Movies taken off Radarr’s list. MEDIARR still shows them as added in search and on the Movies page, and plays them from their files. Adding one to Radarr again hands it back to Radarr. <b style="color:var(--t)">Forget</b> one if its file is gone.</div>'
      +(!K?'<div class="ac-s"><span class="ac-spin"></span>Loading…</div>':'<div class="ac-cl-list">'+K.map(m=>{const sure=C.forget===m.tmdbId;return '<div class="ac-cl-row" style="cursor:default"><span class="tx" title="'+esc(m.path)+'">'+esc(m.title)+(m.year?' ('+m.year+')':'')+'</span><span class="q">'+esc(m.quality)+'</span><button class="ac-btn sm'+(sure?' warn':'')+'" data-forget="'+m.tmdbId+'">'+(sure?'Sure? Forget':'Forget')+'</button></div>';}).join('')+'</div>')
      +'</div></details>';
  }
  return h+'</div>';
}
function paint(V){
  if(!V.el.isConnected)return;
  const d=V.data;
  if(!d){V.body.innerHTML='<div class="ac-note bad">'+I.warn+'<div>'+esc(V.err||'Couldn’t load')+'</div></div>';return;}
  const apps=d.apps.filter(a=>a.configured);
  if(!apps.length){V.body.innerHTML='<div class="ac-note">'+I.warn+'<div><b>Connect Radarr or Sonarr first.</b> Add their address and API key in Settings, then come back.</div></div>';return;}
  if(document.activeElement&&V.body.contains(document.activeElement)&&document.activeElement.matches('.ac-in'))return;
  let h='';
  if(d.job){const j=d.job,p=j.progress;h+='<div class="ac-busy" role="status"><div><b><span class="ac-spin"></span>'+esc(j.title)+'</b>'+(j.phase?'<div class="s">'+esc(j.phase)+'</div>':'')+'</div><div class="ac-bar'+(p==null?' ind':'')+'"><i style="'+(p==null?'':'width:'+Math.max(3,Math.round(p*100))+'%')+'"></i></div></div>';}
  // backups
  const S=d.settings,bk=d.backups||[],bs=V.sure==='backup';
  const names=apps.filter(a=>a.ok).map(a=>a.label);
  h+='<div class="ac-card"><h4>'+I.zip+'Backups<small>'+(S.schedule==='off'?'Only when you ask':S.schedule==='daily'?'Every night':'Every week')+'</small></h4>'
    +'<div class="ac-row" style="margin-bottom:6px"><button class="ac-btn pri" data-act="backup"'+(d.job||!names.length?' disabled':'')+'>'+I.save+'Back up '+esc(names.join(' & ')||'now')+'</button><span class="ac-s">Each app makes a fresh backup of its settings and library; MEDIARR packs them into one ZIP.</span></div>';
  if(bk.length)h+='<div class="ac-list" style="margin-top:8px">'+bk.map(b=>{const s2=V.sure==='del:'+b.name;return '<div class="ac-li"><span class="ac-zip">'+I.zip+'</span><div class="tx"><b title="'+esc(b.name)+'">'+esc(when(b.created))+(b.beforeCompact?' · before compacting while stopped':b.beforeCleanup?' · before a movie cleanup':b.beforeDefrag?' · before defragmenting':'')+'</b><span class="s">'+fmtB(b.bytes)+' · '+esc((b.apps||[]).join(', ')||'?')+'</span></div><a class="ac-btn sm" href="/api/admin/arrcare/backups/'+encodeURIComponent(b.name)+'" download>'+I.dl+'Download</a><button class="ac-btn sm '+(s2?'warn':'dan')+'" data-del="'+esc(b.name)+'" aria-label="Delete">'+I.trash+(s2?'Sure?':'')+'</button></div>';}).join('')+'</div>';
  else h+='<div class="ac-s" style="margin-top:8px">No backups yet.</div>';
  const lb=lastOf(d,'backup');if(lb&&!lb.ok)h+='<div class="ac-note bad" style="margin-top:10px">'+I.warn+'<div><b>The last backup '+(bk.length&&lb.title.includes('partly')?'was only partly made':'failed')+'.</b> '+esc(lb.note)+'</div></div>';
  h+='<div style="margin-top:10px">'
    +'<div class="ac-opt"><span class="tx"><b>Back up automatically</b><small>At night (3–6 am). You get a notification each time.</small></span><select class="ac-sel" data-set="schedule">'+[['off','No, only when I ask'],['daily','Every night'],['weekly','Every week']].map(([v,l])=>'<option value="'+v+'"'+(S.schedule===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div>'
    +'<div class="ac-opt"><span class="tx"><b>Keep</b><small>Older backups are deleted.</small></span><select class="ac-sel" data-set="keep">'+[3,5,7,10,14,30,60].map(v=>'<option value="'+v+'"'+(Number(S.keep)===v?' selected':'')+'>The newest '+v+'</option>').join('')+'</select></div>'
    +'<div class="ac-opt"><span class="tx"><b>Also copy each backup to</b><small>Another drive or a network share, so a backup survives if this computer doesn’t.</small></span><input class="ac-in" data-copy style="width:220px" placeholder="Not copied" value="'+esc(S.copyTo||'')+'"><button class="ac-btn sm" data-act="copybrowse">'+I.folder+'Browse…</button><button class="ac-btn sm" data-act="copysave">Save</button></div>'
    +'<label class="ac-opt"><span class="tx"><b>Remove the copy left in each app</b><small>The apps keep manual backups forever; MEDIARR has the copy.</small></span><span class="ac-sw"><input type="checkbox" data-set="removeFromApps"'+(S.removeFromApps?' checked':'')+'><i></i></span></label>'
    +'</div><div class="ac-s" style="margin-top:6px">Saved in <code>'+esc(d.dir)+'</code>. To restore, unzip and pick the app’s file in its System → Backup → Restore Backup.</div></div>';
  // apps
  h+='<div class="ac-card"><h4>'+I.bolt+'Databases</h4><div class="ac-note" style="margin-bottom:12px">'+I.warn+'<div>Defragmenting rewrites an app’s database in order and drops empty space, so lists, searches and its activity pages get quicker. Radarr and Sonarr already do this once a day as part of their Housekeeping task; use <b>Defragment</b> to do it now, for example after removing a lot of movies, shows or history.</div></div>'
    +'<div class="ac-apps">'+apps.map(a=>appCard(V,a)).join('')+'</div>'
    +'<label class="ac-opt" style="margin-top:10px"><span class="tx"><b>Back up before defragmenting</b><small>Just that app, kept apart from the regular backups (the newest 3).</small></span><span class="ac-sw"><input type="checkbox" data-set="backupBeforeDefrag"'+(S.backupBeforeDefrag?' checked':'')+'><i></i></span></label></div>';
  h+=cleanCard(V,d);
  if((d.history||[]).length)h+='<details class="ac-det" data-keep="hist"'+(V.open.hist?' open':'')+'><summary>'+I.chev+'History<small>'+d.history.length+'</small></summary><div class="in"><div class="ac-list">'+d.history.map(x=>'<div class="ac-li"><span class="ac-hdot '+(x.ok?'':'bad')+'"></span><div class="tx"><b>'+esc(x.title)+'</b><span class="s">'+esc(x.note||'')+'</span></div><span class="s" style="white-space:nowrap">'+esc(ago(x.at))+(x.who==='schedule'?' · automatic':x.who?' · '+esc(x.who):'')+'</span></div>').join('')+'</div></div></details>';
  const ls=V.body.querySelector('.ac-cl-list'),lsTop=ls?ls.scrollTop:0;
  V.body.innerHTML=h;
  const ls2=V.body.querySelector('.ac-cl-list');if(ls2)ls2.scrollTop=lsTop;
  wire(V);
}
function wire(V){
  const B=V.body,d=V.data;
  const C=V.cl;
  if(C){
    // your own tags
    const saveTags=async next=>{
      try{await api('/api/admin/arrcare/settings',{cleanup:{tags:next}});C.tags=next;C.tagErr='';C.pv=null;C.sel.clear();C.sure=false;return true;}
      catch(e){C.tagErr=e.message;return false;}
    };
    B.querySelectorAll('[data-cltag]').forEach(x=>x.onchange=async()=>{await saveTags(C.tags.map((t,i)=>i===Number(x.dataset.cltag)?{name:t.name,on:x.checked}:t));paint(V);});
    B.querySelectorAll('[data-cltagx]').forEach(x=>x.onclick=async()=>{await saveTags(C.tags.filter((t,i)=>i!==Number(x.dataset.cltagx)));paint(V);});
    const ta=B.querySelector('[data-cltagadd]');
    if(ta){
      const inp=ta.querySelector('input');inp.oninput=()=>{C.tagDraft=inp.value;};
      ta.onsubmit=async e=>{
        e.preventDefault();const same=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
        const add=inp.value.split(',').map(s=>s.trim()).filter(Boolean).filter((s,i,l)=>l.findIndex(o=>same(o)===same(s))===i);if(!add.length){inp.focus();return;}
        // a tag that's there already is ticked again instead of added twice
        const names=add.map(same),next=C.tags.map(t=>names.includes(same(t.name))?{name:t.name,on:true}:t).concat(add.filter(s=>!C.tags.some(t=>same(t.name)===same(s))).map(name=>({name,on:true})));
        if(await saveTags(next))C.tagDraft='';
        inp.blur();paint(V);const i2=V.body.querySelector('[data-cltagadd] input');if(i2)i2.focus();
      };
    }
    const saveCl=()=>api('/api/admin/arrcare/settings',{cleanup:{types:C.types,backupFirst:C.backupFirst,exclusion:C.exclusion}}).catch(()=>{});
    B.querySelectorAll('[data-cltype]').forEach(x=>x.onchange=()=>{C.types[x.dataset.cltype]=x.checked;C.pv=null;C.sel.clear();C.sure=false;saveCl();paint(V);});
    B.querySelectorAll('[data-clopt]').forEach(x=>x.onchange=()=>{C[x.dataset.clopt]=x.checked;C.sure=false;if(x.dataset.clopt!=='compact')saveCl();paint(V);});
    B.querySelectorAll('[data-clid]').forEach(x=>x.onchange=()=>{const id=Number(x.dataset.clid);if(x.checked)C.sel.add(id);else C.sel.delete(id);C.sure=false;paint(V);});
    const cl=k=>B.querySelector('[data-cl='+k+']');
    if(cl('find'))cl('find').onclick=async()=>{C.loading=true;C.err='';C.sure=false;paint(V);try{C.pv=await api('/api/admin/arrcare/cleanup/preview',{types:C.types,tags:C.tags});C.sel=new Set(C.pv.remove.map(m=>m.id));}catch(e){C.err=e.message;C.pv=null;}C.loading=false;paint(V);};
    if(cl('all'))cl('all').onclick=e=>{e.preventDefault();C.sel=new Set(C.pv.remove.map(m=>m.id));C.sure=false;paint(V);};
    if(cl('none'))cl('none').onclick=e=>{e.preventDefault();C.sel.clear();C.sure=false;paint(V);};
    if(cl('cancel'))cl('cancel').onclick=()=>{C.sure=false;paint(V);};
    const kd=B.querySelector('details[data-keep=kept]');
    const loadKept=async()=>{try{C.kept=(await api('/api/admin/arrcare/kept')).movies;}catch(e){C.kept=[];C.err=e.message;}paint(V);};
    if(kd){kd.addEventListener('toggle',()=>{V.open.kept=kd.open;if(kd.open&&!C.kept)loadKept();});if(kd.open&&!C.kept)loadKept();}
    B.querySelectorAll('[data-forget]').forEach(b=>b.onclick=async()=>{const id=Number(b.dataset.forget);if(C.forget!==id){C.forget=id;paint(V);return;}b.disabled=true;try{await api('/api/admin/arrcare/kept/forget',{tmdbIds:[id]});}catch(e){C.err=e.message;}C.forget=0;C.kept=null;load(V);});
    if(cl('remove'))cl('remove').onclick=async()=>{
      if(!C.sure){C.sure=true;paint(V);return;}
      cl('remove').disabled=true;
      try{await api('/api/admin/arrcare/cleanup',{ids:[...C.sel],types:C.types,tags:C.tags,backupFirst:C.backupFirst,exclusion:C.exclusion,compact:C.compact});C.pv=null;C.sel.clear();C.sure=false;C.kept=null;V.open.clmov=true;}
      catch(e){C.err=e.message;C.sure=false;}
      load(V);
    };
  }
  const act=async(fn)=>{try{await fn();}catch(e){alert(e.message);}V.sure='';load(V);};
  B.querySelectorAll('[data-act=backup]').forEach(b=>b.onclick=()=>{b.disabled=true;act(()=>api('/api/admin/arrcare/backup',{}));});
  B.querySelectorAll('[data-defrag]').forEach(b=>b.onclick=()=>{const id=b.dataset.defrag;if(V.sure!=='defrag:'+id){V.sure='defrag:'+id;paint(V);return;}b.disabled=true;act(()=>api('/api/admin/arrcare/defrag',{app:id}));});
  B.querySelectorAll('[data-offline]').forEach(b=>b.onclick=()=>{const id=b.dataset.offline;if(V.sure!=='offline:'+id){V.sure='offline:'+id;paint(V);return;}V.sure='';b.disabled=true;act(()=>api('/api/admin/arrcare/offline',{app:id}));});
  B.querySelectorAll('[data-offcancel]').forEach(b=>b.onclick=()=>{V.sure='';paint(V);});
  B.querySelectorAll('[data-measure]').forEach(b=>b.onclick=()=>{b.disabled=true;act(()=>api('/api/admin/arrcare/measure',{app:b.dataset.measure}));});
  B.querySelectorAll('[data-check]').forEach(b=>b.onclick=()=>{b.disabled=true;act(()=>api('/api/admin/arrcare/integrity',{app:b.dataset.check}));});
  B.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>{const n=b.dataset.del;if(V.sure!=='del:'+n){V.sure='del:'+n;paint(V);return;}act(()=>api('/api/admin/arrcare/backups/'+encodeURIComponent(n),null,'DELETE'));});
  B.querySelectorAll('[data-set]').forEach(el=>el.onchange=()=>{const b={};b[el.dataset.set]=el.type==='checkbox'?el.checked:(el.dataset.set==='keep'?Number(el.value):el.value);act(()=>api('/api/admin/arrcare/settings',b));});
  const cs=B.querySelector('[data-act=copysave]'),ci=B.querySelector('[data-copy]');
  if(cs){cs.onclick=()=>{const v=ci.value;ci.blur();act(()=>api('/api/admin/arrcare/settings',{copyTo:v}));};ci.onkeydown=e=>{if(e.key==='Enter')cs.click();};}
  const pick=window.MediarrPlexCare&&MediarrPlexCare.pickFolder;
  const cb=B.querySelector('[data-act=copybrowse]');
  if(cb)cb.onclick=()=>{if(!pick)return;pick({host:V.el,title:'Copy backups to…',start:ci.value||'',any:true,hint:'Backups are copied into the folder that’s open.',onUse:async p=>{await api('/api/admin/arrcare/settings',{copyTo:p});load(V);}});};
  B.querySelectorAll('[data-folder]').forEach(b=>b.onclick=()=>{
    const a=d.apps.find(x=>x.id===b.dataset.folder);if(!pick||!a)return;
    pick({host:V.el,title:'Choose '+a.label+'’s data folder',start:a.folder.found?a.folder.db.replace(/[\\/][^\\/]+$/,''):'',want:a.db,label:a.label+' data',foundText:a.db+' is here.',hint:'Open the folder with '+a.db+' and config.xml in it (in Docker, the folder mounted as /config for '+a.label+').',
      onUse:async p=>{const f={};f[a.id]=p;await api('/api/admin/arrcare/settings',{folders:f});try{await api('/api/admin/arrcare/measure',{app:a.id});}catch(_){}load(V);}});
  });
  B.querySelectorAll('details[data-keep]').forEach(x=>x.addEventListener('toggle',()=>{V.open[x.dataset.keep]=x.open;}));
}
/* menu entries after Plex maintenance, admins only */
function install(){
  if(PHONE){
    const mon=document.getElementById('mMonitor');
    if(mon&&!document.getElementById('mArrCare')){
      const b=document.createElement('button');b.id='mArrCare';b.type='button';b.className=mon.className;b.textContent='🗄️ Radarr & Sonarr maintenance';b.style.display=mon.style.display;
      (document.getElementById('mPlexCare')||mon).after(b);
      b.onclick=()=>{try{const m=document.getElementById('menu');const oc=m&&window.bootstrap&&bootstrap.Offcanvas.getInstance(m);if(oc)oc.hide();}catch(_){}open();};
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }else{
    const mon=document.getElementById('openMonitor');
    if(mon&&!document.getElementById('openArrCare')){
      const b=document.createElement('div');b.className='settings-btn';b.id='openArrCare';b.title='Zipped backups of Radarr and Sonarr, and defragmenting their databases';b.style.display=mon.style.display;
      b.innerHTML=I.arch.replace('width="18" height="18"','width="16" height="16"')+' Radarr &amp; Sonarr maintenance';
      (document.getElementById('openPlexCare')||mon).after(b);b.onclick=open;
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }
}
window.MediarrArrCare={open};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
})();
