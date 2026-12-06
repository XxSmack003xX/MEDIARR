/*
 * MEDIARR Plex maintenance (v2.21) — admin page on the desktop and phone sites.
 * Database health (size, empty space, fragmentation) with Optimize, cleanups, Plex's performance
 * settings with recommended values, Plex's scheduled tasks, storage and history.
 * Talks to /api/admin/plexcare.   MediarrPlexCare.open()
 */
(function(){
'use strict';
if(window.MediarrPlexCare)return;
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PHONE=!!document.getElementById('mMonitor');
const sv=(d,w)=>'<svg viewBox="0 0 24 24" width="'+(w||18)+'" height="'+(w||18)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const I={
  gauge:sv('<path d="M12 14l4-4"/><path d="M3.3 17a10 10 0 1 1 17.4 0"/>'),
  db:sv('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',16),
  bolt:sv('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',16),
  x:sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  scan:sv('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',16),
  shield:sv('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',16),
  box:sv('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',18),
  trash:sv('<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13M9 7V4h6v3"/>',18),
  broom:sv('<path d="M14 3l-4 9"/><path d="M6 13h8l3 8H3z"/><path d="M9 17v4M12 17v4"/>',18),
  save:sv('<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',18),
  image:sv('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',18),
  play:sv('<path d="M7 4l13 8-13 8z"/>',14),
  check:sv('<path d="M5 12l5 5 9-10"/>',14),
  chev:sv('<path d="M9 6l6 6-6 6"/>',14),
  warn:sv('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',16),
  folder:sv('<path d="M3 6h6l2 2h10v11H3z"/>',16),
  up:sv('<path d="M12 19V5M5 12l7-7 7 7"/>',16),
  stop:sv('<rect x="6" y="6" width="12" height="12" rx="2"/>',18),
  eye:sv('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',14)
};
const CSS=`
.pc-back,.pc-pick{--a:var(--gold,var(--bs-warning,#e8b04a));--p:var(--panel,var(--bs-tertiary-bg,#171b25));--p2:var(--panel2,var(--bs-secondary-bg,#1d2230));--bg:var(--bg2,var(--bs-body-bg,#12151d));--l:var(--line,var(--bs-border-color,#2a3142));--t:var(--txt,var(--bs-body-color,#e8eaf0));--m:var(--muted,var(--bs-secondary-color,#8f97a8));--g:#35c98a;--w:#f0a73a;--b:#f0625d;--bl:#5fa8ff;
}
.pc-back{position:fixed;inset:0;z-index:9400;display:flex;justify-content:center;align-items:flex-start;padding:4vh 16px 24px;overflow-y:auto;background:rgba(6,6,10,.62);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);font-size:14px;line-height:1.45;color:var(--t);animation:pcFade .18s ease;text-align:left}
.pc-back *{box-sizing:border-box}
.pc-back{-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
@keyframes pcFade{from{opacity:0}}@keyframes pcRise{from{opacity:0;transform:translateY(14px)}}@keyframes pcSpin{to{transform:rotate(360deg)}}@keyframes pcSlide{from{transform:translateX(-100%)}to{transform:translateX(250%)}}
.pc{width:100%;max-width:1080px;background:var(--bg);border:1px solid var(--l);border-radius:20px;box-shadow:0 30px 80px -20px rgba(0,0,0,.6);animation:pcRise .24s cubic-bezier(.2,.8,.3,1);overflow:hidden}
.pc-head{display:flex;align-items:center;gap:14px;padding:18px 20px;border-bottom:1px solid var(--l);background:radial-gradient(120% 160% at 0 0,color-mix(in srgb,var(--a) 14%,transparent),transparent 60%)}
.pc-ic{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;flex:none;color:#17130a;background:linear-gradient(140deg,color-mix(in srgb,var(--a) 80%,#fff),var(--a))}
.pc-head h3{margin:0;font-size:18px;font-weight:800;color:var(--t)}.pc-head p{margin:1px 0 0;color:var(--m);font-size:13px}
.pc-x{margin-left:auto;width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--m);display:grid;place-items:center;cursor:pointer}.pc-x:hover{background:var(--p);color:var(--t)}
.pc-body{padding:18px 20px 22px;display:grid;gap:16px}
.pc-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:38px;padding:0 14px;border-radius:10px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13.5px;font-weight:700;cursor:pointer;white-space:nowrap;text-decoration:none}
.pc-btn:hover{border-color:var(--a)}.pc-btn.pri{background:var(--a);border-color:var(--a);color:#17130a}.pc-btn.pri:hover{filter:brightness(1.07)}
.pc-btn.sm{height:32px;padding:0 11px;font-size:12.5px;border-radius:8px}.pc-btn[disabled]{opacity:.5;cursor:default;filter:none}.pc-btn.warn{background:var(--w);border-color:var(--w);color:#1d1305}
.pc-card{border:1px solid var(--l);border-radius:16px;background:var(--p);padding:16px}
.pc-card>h4{margin:0 0 12px;font-size:15px;font-weight:800;display:flex;align-items:center;gap:8px;color:var(--t)}.pc-card>h4 small{margin-left:auto;font-weight:600;color:var(--m);font-size:12.5px}
.pc-busy{display:grid;gap:8px;padding:12px 16px;border-radius:14px;border:1px solid color-mix(in srgb,var(--a) 40%,var(--l));background:color-mix(in srgb,var(--a) 9%,var(--p))}
.pc-busy b{color:var(--t)}.pc-busy .s{color:var(--m);font-size:13px}
.pc-bar{height:6px;border-radius:99px;background:var(--l);overflow:hidden;position:relative}.pc-bar i{display:block;height:100%;background:var(--a);border-radius:99px;transition:width .4s}
.pc-bar.ind i{width:40%;animation:pcSlide 1.3s ease-in-out infinite}
.pc-spin{width:15px;height:15px;border:2px solid var(--l);border-top-color:var(--a);border-radius:50%;animation:pcSpin .8s linear infinite;display:inline-block;vertical-align:-3px;margin-right:7px}
.pc-db{display:grid;grid-template-columns:190px 1fr;gap:22px;align-items:center}
.pc-ring{position:relative;width:170px;height:170px;margin:0 auto}.pc-ring svg{width:100%;height:100%;transform:rotate(-90deg)}
.pc-ring .c{position:absolute;inset:0;display:grid;place-content:center;text-align:center}.pc-ring .n{font-size:38px;font-weight:800;letter-spacing:-1px;line-height:1;color:var(--t)}.pc-ring .k{font-size:12px;color:var(--m);margin-top:4px}
.pc-verdict{font-size:19px;font-weight:800;margin:0 0 4px;color:var(--t)}.pc-verdict.good{color:var(--g)}.pc-verdict.soon{color:var(--w)}.pc-verdict.optimize{color:var(--b)}
.pc-lead{color:var(--m);font-size:13.5px;margin:0 0 12px;max-width:640px}
.pc-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px}
.pc-tile{padding:10px 12px;border:1px solid var(--l);border-radius:12px;background:var(--p2)}.pc-tile .n{font-size:18px;font-weight:800;color:var(--t);line-height:1.15}.pc-tile .k{font-size:11.5px;color:var(--m)}
.pc-tile.w .n{color:var(--w)}.pc-tile.b .n{color:var(--b)}.pc-tile.g .n{color:var(--g)}
.pc-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.pc-row .s{color:var(--m);font-size:12.5px}
.pc-note{display:flex;gap:10px;padding:12px 14px;border-radius:12px;border:1px solid color-mix(in srgb,var(--w) 40%,var(--l));background:color-mix(in srgb,var(--w) 8%,var(--p));color:var(--m);font-size:13px}.pc-note>svg{flex:none;color:var(--w);margin-top:1px}.pc-note b{color:var(--t)}
.pc-note.bad{border-color:color-mix(in srgb,var(--b) 45%,var(--l));background:color-mix(in srgb,var(--b) 8%,var(--p))}.pc-note.bad>svg{color:var(--b)}
.pc-note code,.pc-card code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;background:var(--p2);border:1px solid var(--l);border-radius:6px;padding:1px 5px;color:var(--t);word-break:break-all}
.pc-in{height:36px;padding:0 12px;border-radius:10px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13.5px;outline:none;min-width:0}.pc-in:focus{border-color:var(--a)}
.pc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
.pc-act{display:flex;flex-direction:column;gap:8px;padding:14px;border-radius:14px;border:1px solid var(--l);background:var(--p2)}
.pc-act .ti{display:flex;gap:10px;align-items:center;font-weight:800;color:var(--t)}.pc-act .ti span{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--a) 14%,transparent);color:var(--a);flex:none}
.pc-act p{margin:0;color:var(--m);font-size:12.5px;flex:1}.pc-act .last{font-size:12px;color:var(--m)}.pc-act .last b{color:var(--g);font-weight:700}.pc-act .last b.bad{color:var(--b)}
.pc-act .pc-btn{align-self:flex-start}
.pc-group{margin:14px 0 6px;font-size:12px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--m)}.pc-group:first-of-type{margin-top:0}
.pc-pref{display:grid;grid-template-columns:1fr auto;gap:6px 16px;align-items:center;padding:11px 0;border-top:1px solid var(--l)}
.pc-pref:first-of-type{border-top:0}.pc-pref b{color:var(--t);font-size:13.5px}.pc-pref .why{grid-column:1;color:var(--m);font-size:12.5px}
.pc-pref .ctl{grid-row:1/3;grid-column:2;display:flex;gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap}
.pc-chip{font-size:11.5px;font-weight:700;padding:3px 8px;border-radius:99px;white-space:nowrap;display:inline-flex;gap:4px;align-items:center}
.pc-chip.ok{color:var(--g);background:color-mix(in srgb,var(--g) 14%,transparent)}.pc-chip.rec{color:var(--w);background:color-mix(in srgb,var(--w) 14%,transparent)}
.pc-sel{height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;max-width:260px}
.pc-sw{position:relative;width:44px;height:26px;flex:none}.pc-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;z-index:1}
.pc-sw i{position:absolute;inset:0;border-radius:99px;background:var(--l);transition:.2s}.pc-sw i:after{content:"";position:absolute;left:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:.2s}
.pc-sw input:checked+i{background:var(--a)}.pc-sw input:checked+i:after{transform:translateX(18px)}.pc-sw input:focus-visible+i{outline:2px solid var(--a);outline-offset:2px}
.pc-list{display:grid}.pc-li{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--l)}.pc-li:first-child{border-top:0}
.pc-li .tx{flex:1;min-width:0}.pc-li b{color:var(--t);font-size:13.5px}.pc-li .s{color:var(--m);font-size:12.5px}
.pc-li .h{color:var(--m);font-size:12px;white-space:nowrap}
.pc-dot{width:9px;height:9px;border-radius:50%;flex:none;background:var(--g)}.pc-dot.bad{background:var(--b)}.pc-dot.off{background:var(--l)}
.pc-tbl{width:100%;border-collapse:collapse;font-size:13px}.pc-tbl td,.pc-tbl th{padding:7px 8px;border-top:1px solid var(--l);text-align:left}.pc-tbl th{color:var(--m);font-weight:700;font-size:12px;border-top:0}.pc-tbl td.r,.pc-tbl th.r{text-align:right;white-space:nowrap}
.pc-tbl .bar{display:inline-block;width:60px;height:6px;border-radius:9px;background:var(--l);vertical-align:middle;margin-left:8px;overflow:hidden}.pc-tbl .bar i{display:block;height:100%;background:var(--w)}
details.pc-det{border:1px solid var(--l);border-radius:16px;background:var(--p)}
details.pc-det>summary{list-style:none;cursor:pointer;padding:14px 16px;font-weight:800;font-size:15px;display:flex;align-items:center;gap:8px;color:var(--t)}
details.pc-det>summary::-webkit-details-marker{display:none}details.pc-det>summary>svg{transition:transform .2s;color:var(--m)}details.pc-det[open]>summary>svg{transform:rotate(90deg)}
details.pc-det>summary small{color:var(--m);font-weight:600;margin-left:auto;font-size:12.5px}
.pc-det .in{padding:0 16px 16px}
details.pc-sub{margin-top:6px}details.pc-sub>summary{cursor:pointer;color:var(--m);font-size:13px;font-weight:700;list-style:none}details.pc-sub>summary::-webkit-details-marker{display:none}
.pc-opt{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--l)}.pc-opt:first-child{border-top:0}.pc-opt .tx{flex:1}.pc-opt b{display:block;color:var(--t);font-size:13.5px}.pc-opt small{color:var(--m);font-size:12.5px}
.pc-pick{position:fixed;inset:0;z-index:9450;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(6,6,10,.55);animation:pcFade .15s ease;font-size:14px;line-height:1.45;color:var(--t);text-align:left}.pc-pick *{box-sizing:border-box}
.pc-pick .box{width:100%;max-width:640px;max-height:min(720px,90vh);display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--l);border-radius:18px;box-shadow:0 30px 80px -20px rgba(0,0,0,.7);overflow:hidden;animation:pcRise .2s ease}
.pc-pick .top{padding:14px 16px;border-bottom:1px solid var(--l);display:grid;gap:10px}
.pc-pick .top h5{margin:0;font-size:16px;font-weight:800;color:var(--t);display:flex;align-items:center;gap:8px}.pc-pick .top h5 button{margin-left:auto}
.pc-pick .chips{display:flex;gap:6px;flex-wrap:wrap}.pc-pick .chips button{border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:12px;font-weight:700;border-radius:99px;padding:4px 10px;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pc-pick .chips button.plex{border-color:color-mix(in srgb,var(--g) 50%,var(--l));color:var(--g)}.pc-pick .chips button:hover{border-color:var(--a)}
.pc-pick .list{flex:1;overflow-y:auto;padding:6px 8px;min-height:180px}
.pc-pick .it{display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px;border:0;background:transparent;color:var(--t);font:inherit;font-size:13.5px;text-align:left;border-radius:9px;cursor:pointer}
.pc-pick .it:hover,.pc-pick .it:focus-visible{background:var(--p2);outline:none}.pc-pick .it svg{color:var(--a);flex:none}.pc-pick .it.hid{opacity:.6}
.pc-pick .it span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pc-pick .it .pc-chip{flex:none}
.pc-pick .msg{padding:20px;text-align:center;color:var(--m);font-size:13px}
.pc-pick .bot{padding:12px 16px;border-top:1px solid var(--l);display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:var(--p)}
.pc-pick .bot .s{flex:1;min-width:180px;font-size:12.5px;color:var(--m)}.pc-pick .bot .s b{color:var(--g)}
.pc-busy .pc-row{justify-content:space-between}
@media (max-width:760px){
  .pc-pick{padding:0;align-items:stretch}.pc-pick .box{max-width:none;max-height:none;height:100%;border-radius:0;border:0}
  .pc-back{padding:0;align-items:flex-start}.pc{border-radius:0;border:0;min-height:100%;flex:none}
  .pc-head{padding:14px}.pc-body{padding:14px 12px 28px;gap:12px}.pc-card{padding:14px 12px}
  .pc-db{grid-template-columns:1fr;gap:12px}.pc-ring{width:150px;height:150px}.pc-verdict,.pc-lead{text-align:center}
  .pc-tiles{grid-template-columns:repeat(2,1fr)}
  .pc-pref{grid-template-columns:1fr}.pc-pref .ctl{grid-row:auto;grid-column:1;justify-content:flex-start}
  .pc-tbl .bar{display:none}
}
`;
const fmtB=n=>{n=Number(n)||0;const u=['B','KB','MB','GB','TB'];let i=0;while(n>=1024&&i<u.length-1){n/=1024;i++;}return (i?n.toFixed(n<10?1:0):n)+' '+u[i];};
const pct=x=>x==null?'–':(x>0&&x<0.01?'<1':Math.round(x*100))+'%';
function ago(ts){if(!ts)return '';const s=Math.round((Date.now()-ts)/1000);if(s<60)return 'just now';const m=Math.round(s/60);if(m<60)return m+' min ago';const h=Math.round(m/60);if(h<48)return h+' h ago';return Math.round(h/24)+' days ago';}
async function api(url,body){
  const r=await fetch(url,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  let j={};try{j=await r.json();}catch(_){}
  if(!r.ok)throw new Error(j.message||('HTTP '+r.status));
  return j;
}
const ACTS=[
  ['stopscans','stop','Stop all scans','Stops every library scan Plex is running now, and the work scans set off (thumbnails, analysis, intro detection). Nothing is lost: it all continues at the next scan.'],
  ['bundles','box','Clean bundles','Removes artwork and metadata left behind by media you’ve deleted. Frees space and shrinks what Plex has to look through.'],
  ['trash','trash','Empty trash','Removes items whose files are gone from every library. Make sure all drives and shares are online first, or their items are removed too.'],
  ['cache','broom','Clean old cache files','Plex removes old transcoder and other cache files it no longer needs.'],
  ['photocache','image','Clear old photo cache','Removes resized posters and thumbnails not used in 30 days. Plex remakes any it needs. Often frees gigabytes.'],
  ['backup','save','Back up database','Plex saves a copy of its database now, so changes can always be undone. A good idea before optimizing.']
];
let cssDone=false,cur=null;
function open(){
  if(cur&&cur.el.isConnected)return cur;
  if(!cssDone){const s=document.createElement('style');s.id='pcStyle';s.textContent=CSS;document.head.appendChild(s);cssDone=true;}
  const back=document.createElement('div');back.className='pc-back';back.id='plexCare';
  back.innerHTML='<div class="pc" role="dialog" aria-modal="true" aria-label="Plex maintenance"><div class="pc-head"><div class="pc-ic">'+I.gauge+'</div><div><h3>Plex maintenance</h3><p class="sub">Keep Plex quick: database, cleanups and settings</p></div><button class="pc-x" type="button" aria-label="Close">'+I.x+'</button></div><div class="pc-body"><div class="pc-card"><span class="pc-spin"></span>Loading…</div></div></div>';
  const host=[...document.querySelectorAll('.modal.show')].pop()||document.body;
  host.appendChild(back);
  const V={el:back,body:back.querySelector('.pc-body'),sub:back.querySelector('.sub'),data:null,timer:0,sure:'',open:{}};
  const key=e=>{if(e.key==='Escape'&&back.isConnected){e.stopPropagation();e.preventDefault();if(V.picker)V.picker();else close();}};
  const close=()=>{clearTimeout(V.timer);if(V.picker)V.picker();back.remove();window.removeEventListener('keydown',key,true);cur=null;};
  window.addEventListener('keydown',key,true);
  back.addEventListener('click',e=>{if(e.target===back)close();});
  back.querySelector('.pc-x').onclick=close;
  cur=V;load(V);return V;
}
async function load(V){
  clearTimeout(V.timer);
  if(!V.el.isConnected)return;
  try{V.data=await api('/api/admin/plexcare');V.err='';}catch(e){V.err=e.message;}
  paint(V);
  const d=V.data,busy=d&&(d.job||(d.activities&&d.activities.length));
  V.timer=setTimeout(()=>load(V),busy?2000:15000);
}
function ring(v){
  const f=v&&v.frag!=null?v.frag:null,C=2*Math.PI*70,col=!v?'var(--l)':v.level==='good'?'var(--g)':v.level==='soon'?'var(--w)':'var(--b)';
  return '<div class="pc-ring"><svg viewBox="0 0 170 170"><circle cx="85" cy="85" r="70" fill="none" stroke="var(--l)" stroke-width="14"/><circle cx="85" cy="85" r="70" fill="none" stroke="'+col+'" stroke-width="14" stroke-linecap="round" stroke-dasharray="'+(f==null?0:Math.max(0.01,f)*C)+' '+C+'" style="transition:stroke-dasharray .6s"/></svg><div class="c"><div class="n">'+(f==null?'–':pct(f))+'</div><div class="k">'+(f==null?'not measured':'fragmented')+'</div></div></div>';
}
function lastOf(d,a){const h=(d.history||[]).find(x=>x.action===a);return h?'<div class="last"><b class="'+(h.ok?'':'bad')+'">'+(h.ok?'Done':'Failed')+'</b> '+esc(ago(h.at))+(h.note?' · '+esc(h.note):'')+'</div>':'';}
function dbCard(d){
  const db=d.db,m=d.measure,v=d.verdict,busy=!!d.job;
  let h='<div class="pc-card"><h4>'+I.db+'Database'+(m?'<small>Measured '+esc(ago(m.at))+'</small>':'')+'</h4>';
  if(db.found&&db.sameServer===false)h+='<div class="pc-note bad" style="margin-bottom:12px">'+I.warn+'<div><b>This database belongs to a different Plex server</b> than the one MEDIARR is connected to. Check the data folder below.</div></div>';
  if(!db.found){
    h+='<div class="pc-db">'+ring(null)+'<div><p class="pc-verdict">Fragmentation can’t be measured yet</p><p class="pc-lead">To measure it, MEDIARR reads Plex’s database file (read-only, it never changes it). It couldn’t find Plex’s data folder'+(db.error?': '+esc(db.error):'')+'. You can still optimize: Plex does that itself.</p>'
      +'<div class="pc-row" style="margin-bottom:10px"><input class="pc-in" data-path style="flex:1;min-width:220px" placeholder="Plex’s data folder, e.g. /plex or …/Plex Media Server" value="'+esc(d.settings.dataPath||'')+'"><button class="pc-btn" data-act="browse">'+I.folder+'Browse…</button><button class="pc-btn pri" data-act="setpath">Use this folder</button></div>'
      +'<details class="pc-sub"><summary>'+I.chev+' Where is it?</summary><div class="pc-lead" style="margin-top:8px"><b>Docker:</b> mount Plex’s config folder into MEDIARR, e.g. <code>-v /path/to/plex/config:/plex:ro</code>, and MEDIARR finds it by itself (<code>:ro</code> is enough to measure; clearing the photo cache needs it writable).<br><b>Linux:</b> <code>/var/lib/plexmediaserver/Library/Application Support/Plex Media Server</code><br><b>Windows:</b> <code>%LOCALAPPDATA%\\Plex Media Server</code><br><b>macOS:</b> <code>~/Library/Application Support/Plex Media Server</code></div></details>'
      +'<div class="pc-row" style="margin-top:12px">'+optBtn(d)+'</div></div></div>';
    return h+'</div>';
  }
  const hd=m&&m.header,dp=m&&m.deep;
  let title='Not measured yet',lead='Measuring reads the whole database once (read-only) to see how much of it is out of order. On a large library that takes a minute.';
  if(v){
    if(v.level==='good'){title='Your database is in good shape';lead=(v.frag!=null?pct(v.frag)+' of it is out of order on disk and ':'')+pct(v.freePct)+' is empty space. Nothing to do.';}
    else{title=v.level==='optimize'?'Optimizing is recommended':'Optimizing soon would help';lead=(v.frag!=null?pct(v.frag)+' of the database is out of order on disk':'')+(v.frag!=null?' and ':'')+pct(v.freePct)+' is empty space'+(v.wasted>1048576?' ('+fmtB(v.wasted)+')':'')+'. Optimizing rewrites it in order and drops the empty space, so browsing, searching and library scans get quicker.';}
  }
  if(m&&m.deepError)lead+=' Only the quick check worked: '+m.deepError+'.';
  h+='<div class="pc-db">'+ring(v)+'<div><p class="pc-verdict '+(v?v.level:'')+'">'+esc(title)+'</p><p class="pc-lead">'+esc(lead)+'</p>';
  if(hd){
    const fp=v?v.freePct:0;
    h+='<div class="pc-tiles"><div class="pc-tile"><div class="n">'+fmtB(hd.size)+'</div><div class="k">database size</div></div>'
      +'<div class="pc-tile '+(fp>=0.2?'b':fp>=0.1?'w':'')+'"><div class="n">'+pct(fp)+'</div><div class="k">empty space'+(v&&v.wasted>1048576?' · '+fmtB(v.wasted):'')+'</div></div>'
      +'<div class="pc-tile '+(!v||v.frag==null?'':v.level==='good'?'g':v.level==='soon'?'w':'b')+'"><div class="n">'+(dp?pct(dp.frag):'–')+'</div><div class="k">out of order</div></div>'
      +'<div class="pc-tile"><div class="n">'+(hd.wal?fmtB(hd.wal):'0 B')+'</div><div class="k">pending writes (WAL)</div></div></div>';
  }
  h+='<div class="pc-row">'+optBtn(d)+'<button class="pc-btn" data-act="measure"'+(busy?' disabled':'')+'>'+I.scan+(m?'Measure again':'Measure now')+'</button><button class="pc-btn" data-act="integrity"'+(busy?' disabled':'')+'>'+I.shield+'Check for damage</button></div>';
  if(d.integrity&&d.integrity.ok)h+='<div class="pc-row" style="margin-top:8px"><span class="s"><span style="color:var(--g)">✓</span> No damage found · checked '+esc(ago(d.integrity.at))+'</span></div>';
  else if(d.integrity)h+='<div class="pc-note bad" style="margin-top:10px">'+I.warn+'<div><b>Plex’s database is damaged</b> ('+(d.integrity.count||d.integrity.problems.length)+' problem'+((d.integrity.count||0)===1?'':'s')+', checked '+esc(ago(d.integrity.at))+'). Don’t optimize it. Stop Plex and restore its newest backup: Plex keeps them next to the database as <code>'+esc('com.plexapp.plugins.library.db-YYYY-MM-DD')+'</code>, or follow Plex’s guide to repairing a corrupted database.<details class="pc-sub"><summary>'+I.chev+' Details</summary><div style="margin-top:6px;font-family:ui-monospace,monospace;font-size:11.5px">'+(d.integrity.problems||[]).map(esc).join('<br>')+'</div></details></div></div>';
  h+='</div></div>';
  if(dp&&dp.biggest&&dp.biggest.length){
    h+='<details class="pc-sub" style="margin-top:12px"'+(cur&&cur.open.tables?' open':'')+' data-keep="tables"><summary>'+I.chev+' Biggest tables</summary><table class="pc-tbl" style="margin-top:6px"><tr><th>Table</th><th class="r">Size</th><th class="r">Out of order</th></tr>'
      +dp.biggest.filter(t=>t.bytes>=8192).slice(0,10).map(t=>'<tr><td>'+esc(t.name)+(t.table!==t.name?' <span style="color:var(--m)">(index of '+esc(t.table)+')</span>':'')+'</td><td class="r">'+fmtB(t.bytes)+'</td><td class="r">'+pct(t.frag)+'<span class="bar"><i style="width:'+Math.round(t.frag*100)+'%"></i></span></td></tr>').join('')+'</table></details>';
  }
  h+='<div class="pc-row" style="margin-top:10px"><span class="s" style="flex:1;min-width:0">'+I.folder+' <code>'+esc(db.path)+'</code>'+(db.how==='found'?' (found automatically)':'')+'</span><button class="pc-btn sm" data-act="browse">Change…</button></div>';
  return h+'</div>';
}
function optBtn(d){
  const busy=!!d.job,s=cur&&cur.sure==='optimize',calm=d.verdict&&d.verdict.level==='good';
  return '<button class="pc-btn '+(s?'warn':calm?'':'pri')+'" data-act="optimize"'+(busy?' disabled':'')+'>'+I.bolt+(s?'Sure? Optimize now':'Optimize database')+'</button>';
}
function prefCtl(p){
  if(p.type==='bool')return '<label class="pc-sw" title="'+(p.value?'On':'Off')+'"><input type="checkbox" data-pref="'+esc(p.id)+'"'+(p.value?' checked':'')+' aria-label="'+esc(p.label)+'"><i></i></label>';
  if(p.choices)return '<select class="pc-sel" data-pref="'+esc(p.id)+'" aria-label="'+esc(p.label)+'">'+p.choices.map(c=>'<option value="'+esc(c.value)+'"'+(String(c.value)===String(p.value)?' selected':'')+'>'+esc(c.label)+'</option>').join('')+'</select>';
  return '<input class="pc-in" data-pref="'+esc(p.id)+'" data-text="1" value="'+esc(p.value)+'" style="width:'+(p.type==='text'?'220px':'90px')+'" aria-label="'+esc(p.label)+'" placeholder="'+(p.type==='text'?'Plex’s default':'')+'">';
}
const recText=p=>p.type==='bool'?(p.rec?'on':'off'):((p.choices||[]).find(c=>String(c.value)===String(p.rec))||{label:p.rec}).label;
function prefsCard(d){
  if(d.prefsError)return '<div class="pc-note">'+I.warn+'<div><b>Plex’s settings couldn’t be read.</b> '+esc(d.prefsError)+'</div></div>';
  const list=d.prefs||[];if(!list.length)return '';
  const todo=list.filter(p=>p.rec!=null&&!p.ok),s=cur&&cur.sure==='recommended';
  let h='<details class="pc-det" data-keep="prefs"'+(cur&&cur.open.prefs!==false?' open':'')+'><summary>'+I.chev+'Performance settings<small>'+(todo.length?todo.length+' to improve':'All as recommended')+'</small></summary><div class="in">';
  if(todo.length)h+='<div class="pc-row" style="margin-bottom:10px"><span class="s" style="flex:1">'+todo.length+' setting'+(todo.length===1?' differs':'s differ')+' from what keeps Plex quickest. They’re changed in Plex straight away.</span><button class="pc-btn sm '+(s?'warn':'pri')+'" data-act="recommended">'+I.check+(s?'Sure? Change '+todo.length:'Use recommended ('+todo.length+')')+'</button></div>';
  let g='';
  for(const p of list){
    if(p.group!==g){g=p.group;h+='<div class="pc-group">'+esc(g)+'</div>';}
    const chip=p.rec==null?'':p.ok?'<span class="pc-chip ok">'+I.check+'Recommended</span>':'<span class="pc-chip rec">Recommended: '+esc(recText(p))+'</span>';
    h+='<div class="pc-pref"><b>'+esc(p.label)+'</b><div class="ctl">'+chip+prefCtl(p)+'</div><div class="why">'+esc(p.why)+'</div></div>';
  }
  return h+'</div></details>';
}
function butlerCard(d){
  const list=d.butler||[];if(!list.length)return '';
  const iv=n=>!n?'':n===1?'every day':n===7?'every week':'every '+n+' days';
  return '<details class="pc-det" data-keep="butler"'+(cur&&cur.open.butler?' open':'')+'><summary>'+I.chev+'Plex’s scheduled tasks<small>'+list.filter(t=>t.enabled).length+' of '+list.length+' on</small></summary><div class="in"><div class="pc-list">'
    +list.map(t=>'<div class="pc-li"><span class="pc-dot '+(t.enabled?'':'off')+'" title="'+(t.enabled?'On':'Off')+'"></span><div class="tx"><b>'+esc(t.title)+'</b><div class="s">'+esc(t.description)+(t.enabled&&t.interval?' · '+iv(t.interval):'')+(t.enabled?'':' · off')+'</div></div><button class="pc-btn sm" data-butler="'+esc(t.name)+'" data-title="'+esc(t.title)+'">'+I.play+'Run now</button></div>').join('')
    +'</div></div></details>';
}
function storageCard(d){
  const f=d.folders,names={databases:'Databases (with backups)',photo:'Photo cache',cache:'All cache',metadata:'Metadata (artwork)',media:'Media (thumbnails, previews)',logs:'Logs',codecs:'Codecs',crash:'Crash reports'};
  let h='<details class="pc-det" data-keep="storage"'+(cur&&cur.open.storage?' open':'')+'><summary>'+I.chev+'Storage<small>'+(f?'Measured '+esc(ago(f.at)):'Not measured')+'</small></summary><div class="in">';
  if(!d.db.found)return h+'<div class="pc-lead">Needs Plex’s data folder (see Database).</div></div></details>';
  if(f){const rows=Object.keys(names).filter(k=>f.sizes[k]);h+='<table class="pc-tbl"><tr><th>Folder</th><th class="r">Files</th><th class="r">Size</th></tr>'+rows.map(k=>'<tr><td>'+names[k]+'</td><td class="r">'+f.sizes[k].files.toLocaleString()+'</td><td class="r">'+(f.sizes[k].partial?'at least ':'')+fmtB(f.sizes[k].bytes)+'</td></tr>').join('')+'</table>';}
  return h+'<div class="pc-row" style="margin-top:10px"><button class="pc-btn sm" data-act="folders"'+(d.job?' disabled':'')+'>'+I.scan+(f?'Measure again':'Measure folders')+'</button><span class="s">Counts every file, so large libraries take a while.</span></div></div></details>';
}
function settingsCard(d){
  const s=d.settings;
  return '<details class="pc-det" data-keep="settings"'+(cur&&cur.open.settings?' open':'')+'><summary>'+I.chev+'Automatic optimize<small>'+({off:'Off',weekly:'Weekly',monthly:'Monthly'}[s.autoOptimize]||'')+'</small></summary><div class="in">'
    +'<div class="pc-opt"><div class="tx"><b>Optimize automatically</b><small>At night (3–6 am). '+(d.db.found?'Only when the database is fragmented: otherwise it’s just measured.':'Plex’s data folder isn’t reachable, so it optimizes on schedule.')+'</small></div><select class="pc-sel" data-set="autoOptimize">'+[['off','Off'],['weekly','Weekly'],['monthly','Monthly']].map(([v,l])=>'<option value="'+v+'"'+(s.autoOptimize===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div>'
    +'<div class="pc-opt"><div class="tx"><b>Fragmented means over</b><small>How much of the database must be out of order before it’s optimized.</small></div><select class="pc-sel" data-set="threshold">'+[10,15,20,30].map(v=>'<option value="'+v+'"'+(Number(s.threshold)===v?' selected':'')+'>'+v+'%</option>').join('')+'</select></div>'
    +'<div class="pc-opt"><div class="tx"><b>Only when nobody is watching</b><small>Optimizing can make playback stutter while it runs.</small></div><label class="pc-sw"><input type="checkbox" data-set="onlyIdle"'+(s.onlyIdle?' checked':'')+' aria-label="Only when nobody is watching"><i></i></label></div>'
    +(d.db.found?'<div class="pc-opt"><div class="tx"><b>Plex’s data folder</b><small><code>'+esc(d.db.root)+'</code></small></div><input class="pc-in" data-path style="width:240px" placeholder="Found automatically" value="'+esc(s.dataPath||'')+'"><button class="pc-btn sm" data-act="browse">'+I.folder+'Browse…</button><button class="pc-btn sm" data-act="setpath">Save</button></div>':'')
    +'</div></details>';
}
function historyCard(d){
  const hs=d.history||[];if(!hs.length)return '';
  return '<details class="pc-det" data-keep="history"'+(cur&&cur.open.history?' open':'')+'><summary>'+I.chev+'History<small>'+hs.length+'</small></summary><div class="in"><div class="pc-list">'
    +hs.map(x=>'<div class="pc-li"><span class="pc-dot '+(x.ok?'':'bad')+'"></span><div class="tx"><b>'+esc(x.title)+'</b>'+(x.note?'<div class="s">'+esc(x.note)+'</div>':'')+'</div><span class="h">'+esc(ago(x.at))+(x.who&&x.who!=='schedule'?' · '+esc(x.who):x.who==='schedule'?' · automatic':'')+'</span></div>').join('')+'</div></div></details>';
}
function paint(V){
  if(!V.el.isConnected)return;
  const d=V.data;
  V.body.querySelectorAll('details[data-keep]').forEach(x=>{V.open[x.dataset.keep]=x.open;});
  if(!d){V.body.innerHTML='<div class="pc-note bad">'+I.warn+'<div>'+esc(V.err||'Couldn’t load')+'</div></div>';return;}
  if(!d.ready){V.body.innerHTML='<div class="pc-note">'+I.warn+'<div><b>Connect Plex first.</b> Add the Plex address and the server owner’s token in Settings → Plex, then come back.</div></div>';return;}
  if(d.info&&d.info.error){V.body.innerHTML='<div class="pc-note bad">'+I.warn+'<div><b>Plex didn’t answer.</b> '+esc(d.info.error)+'</div></div>';return;}
  V.sub.textContent=[d.info.name,d.info.version&&('Plex '+d.info.version.split('-')[0]),d.info.platform].filter(Boolean).join(' · ');
  let h='';
  const acts=d.activities||[],scanWork=acts.filter(a=>a.scan),scanning=d.scanning||[];
  const stopBtn='<button class="pc-btn sm" data-act="stopscans">'+I.stop+'Stop all scans</button>';
  if(!d.job&&(scanning.length||scanWork.length)&&!acts.some(a=>!a.scan)){
    const a=scanWork[0],p=a&&a.progress!=null?a.progress/100:null;
    h+='<div class="pc-busy" role="status"><div class="pc-row"><div><b><span class="pc-spin"></span>'+(scanning.length?'Plex is scanning '+esc(scanning.join(', ')):esc(a.title))+'</b>'+(scanWork.length?'<div class="s">'+esc(scanWork.map(x=>x.title+(x.subtitle?' — '+x.subtitle:'')+(x.progress!=null?' ('+Math.round(x.progress)+'%)':'')).join(' · '))+'</div>':'')+'</div>'+stopBtn+'</div><div class="pc-bar'+(p==null?' ind':'')+'"><i style="'+(p==null?'':'width:'+Math.max(3,Math.round(p*100))+'%')+'"></i></div></div>';
  }
  else if(d.job||acts.length){
    const j=d.job,a=acts[0],p=j&&j.progress!=null?j.progress:(a&&a.progress!=null?a.progress/100:null);
    h+='<div class="pc-busy" role="status"><div><b><span class="pc-spin"></span>'+esc(j?j.title:a.title)+'</b>'+(j&&j.phase?'<div class="s">'+esc(j.phase)+'</div>':(!j&&a.subtitle?'<div class="s">'+esc(a.subtitle)+'</div>':''))+'</div><div class="pc-bar'+(p==null?' ind':'')+'"><i style="'+(p==null?'':'width:'+Math.max(3,Math.round(p*100))+'%')+'"></i></div>'
      +(acts.length>(j?0:1)?'<div class="s">Plex is also busy with: '+esc(acts.slice(j?0:1).map(x=>x.title+(x.progress!=null?' ('+Math.round(x.progress)+'%)':'')).join(', '))+'</div>':'')
      +(scanning.length||scanWork.length?'<div class="pc-row"><span class="s">'+(scanning.length?'Scanning: '+esc(scanning.join(', ')):'')+'</span>'+stopBtn+'</div>':'')+'</div>';
  }
  if(d.watching)h+='<div class="pc-note">'+I.eye+'<div><b>'+d.watching+(d.watching===1?' person is':' people are')+' watching right now.</b> Optimizing and cleaning can make playback stutter while they run.</div></div>';
  if(V.sure==='optimize')h+='<div class="pc-note">'+I.warn+'<div><b>While Plex optimizes</b> it rewrites its whole database. That takes from a few seconds to several minutes, and Plex may be slow to answer until it’s done. '+(d.butler&&d.butler.some(b=>b.name==='BackupDatabase')?'Plex keeps backups of its database, and you can make one first under Cleanups.':'')+'</div></div>';
  h+=dbCard(d);
  h+='<div class="pc-card"><h4>'+I.broom+'Cleanups and scans</h4><div class="pc-grid">'+ACTS.map(([k,ic,t,desc])=>{
    const need=k==='photocache'&&!(d.db.found&&d.db.writable),s=V.sure===k,free=k==='stopscans';
    return '<div class="pc-act"><div class="ti"><span>'+I[ic]+'</span>'+t+'</div><p>'+desc+(need?' <i>'+(d.db.found?'Plex’s data folder is read-only for MEDIARR.':'Needs Plex’s data folder.')+'</i>':'')+'</p>'+lastOf(d,k)+'<button class="pc-btn sm '+(s?'warn':'')+'" data-act="'+k+'"'+((d.job&&!free)||need?' disabled':'')+'>'+(free?I.stop+(scanning.length?'Stop '+scanning.length+' scan'+(scanning.length===1?'':'s'):'Stop all scans'):(s?'Sure? Run it':'Run'))+'</button></div>';
  }).join('')+'</div></div>';
  h+=prefsCard(d)+butlerCard(d)+storageCard(d)+settingsCard(d)+historyCard(d);
  const focus=document.activeElement&&V.body.contains(document.activeElement)&&document.activeElement.matches('input.pc-in')?document.activeElement.getAttribute('data-pref')||'path':'';
  if(focus)return;   // don't repaint under someone typing
  V.body.innerHTML=h;
  wire(V);
}
function wire(V){
  const B=V.body;
  const confirmFirst=new Set(['optimize','trash','photocache','recommended']);
  B.querySelectorAll('[data-act]').forEach(b=>b.onclick=async()=>{
    const a=b.dataset.act;
    if(a==='browse'){const i=V.body.querySelector('[data-path]');picker(V,(i&&i.value)||(V.data.db.found?V.data.db.root:V.data.settings.dataPath)||'');return;}
    if(confirmFirst.has(a)&&V.sure!==a){V.sure=a;paint(V);return;}
    V.sure='';b.disabled=true;
    try{
      if(a==='measure')await api('/api/admin/plexcare/measure',{deep:true});
      else if(a==='integrity')await api('/api/admin/plexcare/integrity',{});
      else if(a==='folders')await api('/api/admin/plexcare/folders',{});
      else if(a==='recommended')await api('/api/admin/plexcare/prefs',{recommended:true});
      else if(a==='stopscans'){const r=await api('/api/admin/plexcare/stopscans',{});toast(V,r.note);}
      else if(a==='setpath'){const i=b.parentNode.querySelector('[data-path]');await api('/api/admin/plexcare/settings',{dataPath:i?i.value:''});}
      else await api('/api/admin/plexcare/action',{action:a});
    }catch(e){alert(e.message);}
    load(V);
  });
  B.querySelectorAll('[data-butler]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api('/api/admin/plexcare/butler',{task:b.dataset.butler,title:b.dataset.title});b.innerHTML=I.check+'Started';}catch(e){alert(e.message);b.disabled=false;}setTimeout(()=>load(V),1500);});
  B.querySelectorAll('[data-pref]').forEach(el=>{
    const send=async()=>{const v=el.type==='checkbox'?el.checked:el.value;el.disabled=true;try{await api('/api/admin/plexcare/prefs',{id:el.dataset.pref,value:v});}catch(e){alert(e.message);}el.disabled=false;el.blur();load(V);};
    if(el.dataset.text){el.onkeydown=e=>{if(e.key==='Enter')send();};el.onchange=send;}else el.onchange=send;
  });
  B.querySelectorAll('[data-set]').forEach(el=>el.onchange=async()=>{const b={};b[el.dataset.set]=el.type==='checkbox'?el.checked:el.value;try{await api('/api/admin/plexcare/settings',b);}catch(e){alert(e.message);}load(V);});
  B.querySelectorAll('[data-path]').forEach(el=>el.onkeydown=e=>{if(e.key==='Enter'){const b=el.parentNode.querySelector('[data-act="setpath"]');if(b)b.click();}});
  B.querySelectorAll('details[data-keep]').forEach(x=>x.addEventListener('toggle',()=>{V.open[x.dataset.keep]=x.open;}));
}

function toast(V,msg){
  const t=document.createElement('div');t.className='pc-note';t.setAttribute('role','status');t.style.cssText='position:sticky;bottom:12px;z-index:2;box-shadow:0 10px 30px -10px rgba(0,0,0,.6);border-color:color-mix(in srgb,var(--g) 50%,var(--l));background:color-mix(in srgb,var(--g) 10%,var(--p))';
  t.innerHTML=I.check+'<div>'+esc(msg)+'</div>';V.el.querySelector('.pc').appendChild(t);setTimeout(()=>t.remove(),7000);
}
/* folder picker: browses where MEDIARR runs (inside its container, in Docker). Also used by other pages:
   MediarrPlexCare.pickFolder({ title, start, want: 'radarr.db', label: 'Radarr data', hint, onUse: async path => {} }) */
function pickFolder(o){
  o=o||{};
  const host=o.host||document.querySelector('.pc-back,.ac-back')||document.body;
  if(!cssDone){const s=document.createElement('style');s.id='pcStyle';s.textContent=CSS;document.head.appendChild(s);cssDone=true;}
  const P=document.createElement('div');P.className='pc-pick';P.id='pcPicker';
  P.innerHTML='<div class="box" role="dialog" aria-modal="true" aria-label="'+esc(o.title||'Choose a folder')+'"><div class="top"><h5>'+I.folder+esc(o.title||'Choose a folder')+'<button class="pc-x" type="button" aria-label="Close">'+I.x+'</button></h5><div class="pc-row"><button class="pc-btn sm" data-up title="Up one folder">'+I.up+'</button><input class="pc-in" data-where style="flex:1" aria-label="Folder"></div><div class="chips"></div></div><div class="list"><div class="msg"><span class="pc-spin"></span>Loading…</div></div><div class="bot"><span class="s"></span><button class="pc-btn" data-cancel>Cancel</button><button class="pc-btn pri" data-use disabled>Use this folder</button></div></div>';
  (host.parentNode&&host!==document.body?host.parentNode:document.body).appendChild(P);
  const where=P.querySelector('[data-where]'),list=P.querySelector('.list'),chips=P.querySelector('.chips'),use=P.querySelector('[data-use]'),info=P.querySelector('.bot .s'),up=P.querySelector('[data-up]');
  let curP='',found=null,parent=null;
  const close=()=>{P.remove();window.removeEventListener('keydown',key,true);if(o.onClose)o.onClose();};
  const key=e=>{if(e.key==='Escape'&&P.isConnected){e.stopPropagation();e.preventDefault();close();}};
  window.addEventListener('keydown',key,true);
  P.querySelector('.pc-x').onclick=close;P.querySelector('[data-cancel]').onclick=close;
  P.addEventListener('click',e=>{if(e.target===P)close();});
  const mark=o.label||'Plex data';
  async function go(p){
    list.innerHTML='<div class="msg"><span class="pc-spin"></span>Loading…</div>';
    let r;
    try{r=await api('/api/admin/plexcare/browse?path='+encodeURIComponent(p||'')+(o.want?'&want='+encodeURIComponent(o.want):''));}
    catch(e){list.innerHTML='<div class="msg">'+esc(e.message)+'</div>';where.value=p;return;}
    curP=r.path;parent=r.parent;found=r.plex;where.value=r.path;up.disabled=!parent;
    if(!chips.childElementCount){chips.innerHTML=(r.shortcuts||[]).map(s=>'<button type="button" class="plex" data-go="'+esc(s)+'" title="'+esc(s)+'">✓ '+esc(s)+'</button>').join('')+(r.roots||[]).map(s=>'<button type="button" data-go="'+esc(s)+'">'+esc(s)+'</button>').join('');chips.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));}
    const dirs=r.dirs||[];
    list.innerHTML=dirs.length?dirs.map((x,i)=>'<button type="button" class="it'+(x.hidden?' hid':'')+'" data-i="'+i+'">'+I.folder+'<span>'+esc(x.name)+'</span>'+(x.plex?'<em class="pc-chip ok">'+I.check+esc(mark)+'</em>':'')+'</button>').join('')+(r.more?'<div class="msg">Only the first 2,000 folders are shown.</div>':''):'<div class="msg">No folders in here.</div>';
    list.querySelectorAll('[data-i]').forEach(b=>b.onclick=()=>go(dirs[+b.dataset.i].path));
    use.disabled=!(found||o.any);
    info.innerHTML=o.any?esc(o.hint||'Use the folder that’s open.'):found?'<b>✓ '+esc(o.foundText||'Plex’s database is here.')+'</b>':esc(o.hint||'Open the folder called Plex Media Server (or one that contains it).');
    list.scrollTop=0;
  }
  up.onclick=()=>{if(parent)go(parent);};
  where.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go(where.value);}};
  use.onclick=async()=>{use.disabled=true;try{await o.onUse(curP);close();}catch(e){info.textContent=e.message;use.disabled=false;}};
  go(o.start||'');
  setTimeout(()=>where.focus(),50);
  return {close};
}
function picker(V,start){
  const h=pickFolder({host:V.el,title:'Choose Plex’s data folder',start,onClose:()=>{V.picker=null;},
    onUse:async p=>{await api('/api/admin/plexcare/settings',{dataPath:p});toast(V,'Plex’s data folder set. Measuring the database now.');try{await api('/api/admin/plexcare/measure',{deep:true});}catch(_){}load(V);}});
  V.picker=h.close;
}

/* menu entries after Unplayable media (or Resource Monitor), admins only like them */
function install(){
  if(PHONE){
    const mon=document.getElementById('mMonitor');
    if(mon&&!document.getElementById('mPlexCare')){
      const b=document.createElement('button');b.id='mPlexCare';b.type='button';b.className=mon.className;b.textContent='🧰 Plex maintenance';b.style.display=mon.style.display;
      (document.getElementById('mLibHealth')||mon).after(b);
      b.onclick=()=>{try{const m=document.getElementById('menu');const oc=m&&window.bootstrap&&bootstrap.Offcanvas.getInstance(m);if(oc)oc.hide();}catch(_){}open();};
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }else{
    const mon=document.getElementById('openMonitor');
    if(mon&&!document.getElementById('openPlexCare')){
      const b=document.createElement('div');b.className='settings-btn';b.id='openPlexCare';b.title='Optimize Plex’s database, clean up and tune its settings';b.style.display=mon.style.display;
      b.innerHTML=I.gauge.replace('width="18" height="18"','width="16" height="16"')+' Plex maintenance';
      (document.getElementById('openLibHealth')||mon).after(b);b.onclick=open;
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }
}
window.MediarrPlexCare={open,pickFolder};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
})();
