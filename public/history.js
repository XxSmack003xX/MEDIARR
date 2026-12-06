/*
 * MEDIARR Watch history (v2.24) — admin page on the desktop and phone sites.
 * Every play from Plex, MEDIARR's player and direct links: who, what, when, how long, direct play or
 * transcode, IP and device. Talks to /api/history.   MediarrHistory.open()
 */
(function(){
'use strict';
if(window.MediarrHistory)return;
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PHONE=!!document.getElementById('mMonitor');
const sv=(d,w)=>'<svg viewBox="0 0 24 24" width="'+(w||18)+'" height="'+(w||18)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const I={
  hist:sv('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>'),
  x:sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  film:sv('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4"/>',16),
  tv:sv('<rect x="2" y="6" width="20" height="13" rx="2"/><path d="M8 2l4 4 4-4"/>',16),
  note:sv('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',16),
  dl:sv('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',16),
  imp:sv('<path d="M12 21V9M7 14l5-5 5 5"/><path d="M5 3h14"/>',16),
  chev:sv('<path d="M9 6l6 6-6 6"/>',14),
  trash:sv('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',14),
  play:sv('<path d="M7 4l13 8-13 8z"/>',12),
  pause:sv('<path d="M7 4v16M17 4v16"/>',12),
  check:sv('<path d="M5 12l5 5 9-10"/>',12),
  link:sv('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',14),
  warn:sv('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',16)
};
const CSS=`
.wh-back{--a:var(--gold,var(--bs-warning,#e8b04a));--p:var(--panel,var(--bs-tertiary-bg,#171b25));--p2:var(--panel2,var(--bs-secondary-bg,#1d2230));--bg:var(--bg2,var(--bs-body-bg,#12151d));--l:var(--line,var(--bs-border-color,#2a3142));--t:var(--txt,var(--bs-body-color,#e8eaf0));--m:var(--muted,var(--bs-secondary-color,#8f97a8));--dp:#35c98a;--ds:#5fa8ff;--tc:#f0a73a;--b:#f0625d;
  position:fixed;inset:0;z-index:9400;display:flex;justify-content:center;align-items:flex-start;padding:3vh 16px 24px;overflow-y:auto;background:rgba(6,6,10,.62);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);font-size:14px;line-height:1.45;color:var(--t);text-align:left;animation:whF .18s ease}
.wh-back *{box-sizing:border-box}
.wh-back{-webkit-overflow-scrolling:touch;overscroll-behavior:contain}@keyframes whF{from{opacity:0}}@keyframes whR{from{opacity:0;transform:translateY(14px)}}@keyframes whS{to{transform:rotate(360deg)}}@keyframes whP{50%{opacity:.35}}
.wh{width:100%;max-width:1240px;background:var(--bg);border:1px solid var(--l);border-radius:20px;box-shadow:0 30px 80px -20px rgba(0,0,0,.6);animation:whR .24s cubic-bezier(.2,.8,.3,1);overflow:hidden}
.wh-head{display:flex;align-items:center;gap:14px;padding:18px 20px;border-bottom:1px solid var(--l);background:radial-gradient(120% 160% at 0 0,color-mix(in srgb,var(--a) 14%,transparent),transparent 60%)}
.wh-ic{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;flex:none;color:#17130a;background:linear-gradient(140deg,color-mix(in srgb,var(--a) 80%,#fff),var(--a))}
.wh-head h3{margin:0;font-size:18px;font-weight:800;color:var(--t)}.wh-head p{margin:1px 0 0;color:var(--m);font-size:13px}
.wh-x{margin-left:auto;width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--m);display:grid;place-items:center;cursor:pointer}.wh-x:hover{background:var(--p);color:var(--t)}
.wh-body{padding:18px 20px 24px;display:grid;gap:18px}
.wh-h{display:flex;align-items:center;gap:10px;margin:0 0 10px;font-size:13px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--m)}.wh-h .sp{flex:1}
.wh-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap;text-decoration:none}
.wh-btn:hover{border-color:var(--a)}.wh-btn.sm{height:30px;padding:0 10px;font-size:12.5px;border-radius:8px}.wh-btn[disabled]{opacity:.5;cursor:default}.wh-btn.dan{color:var(--b)}.wh-btn.warn{background:var(--b);border-color:var(--b);color:#fff}
.wh-now{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
.wh-card{display:flex;gap:12px;padding:12px;border:1px solid var(--l);border-radius:14px;background:var(--p);min-width:0}
.wh-post{width:58px;height:86px;border-radius:8px;flex:none;background:var(--p2) center/cover no-repeat;display:grid;place-items:center;color:var(--m)}
.wh-card .tx{flex:1;min-width:0;display:grid;gap:3px;align-content:start}.wh-card b{color:var(--t);font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wh-card .s{color:var(--m);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wh-bar{height:5px;border-radius:99px;background:var(--l);overflow:hidden;margin-top:5px}.wh-bar i{display:block;height:100%;background:var(--a)}
.wh-st{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:800;color:var(--dp)}.wh-st.paused{color:var(--m)}.wh-st:not(.paused) svg{animation:whP 1.6s infinite}
.wh-pill{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:800;padding:3px 8px;border-radius:99px;white-space:nowrap}
.wh-pill.dp{color:var(--dp);background:color-mix(in srgb,var(--dp) 14%,transparent)}.wh-pill.ds{color:var(--ds);background:color-mix(in srgb,var(--ds) 14%,transparent)}.wh-pill.tc{color:var(--tc);background:color-mix(in srgb,var(--tc) 15%,transparent)}.wh-pill.no{color:var(--m);background:var(--p2)}
.wh-seg{display:inline-flex;gap:3px;padding:3px;border:1px solid var(--l);border-radius:11px;background:var(--p);flex-wrap:wrap}
.wh-seg button{border:0;background:transparent;color:var(--m);font:inherit;font-size:12.5px;font-weight:700;padding:6px 11px;border-radius:8px;cursor:pointer}.wh-seg button.on{background:var(--p2);color:var(--t);box-shadow:inset 0 0 0 1px var(--l)}
.wh-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.wh-tile{padding:12px 14px;border:1px solid var(--l);border-radius:14px;background:var(--p)}.wh-tile .n{font-size:24px;font-weight:800;letter-spacing:-.5px;color:var(--t);line-height:1.1}.wh-tile .k{font-size:12px;color:var(--m);margin-top:2px}
.wh-grid2{display:grid;grid-template-columns:1.4fr 1fr;gap:10px}
.wh-panel{padding:14px 16px;border:1px solid var(--l);border-radius:14px;background:var(--p);min-width:0}.wh-panel h5{margin:0 0 10px;font-size:13.5px;font-weight:800;color:var(--t)}
.wh-chart svg{width:100%;height:120px;display:block}.wh-chart .ax{display:flex;justify-content:space-between;font-size:11px;color:var(--m);margin-top:4px}
.wh-split{display:flex;height:10px;border-radius:99px;overflow:hidden;background:var(--l);margin:4px 0 10px}.wh-split i{display:block;height:100%}
.wh-leg{display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--m)}.wh-leg b{color:var(--t)}.wh-leg span:before{content:"";display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:6px;background:var(--c)}
.wh-tops{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.wh-top{display:grid;gap:7px}.wh-top div{display:flex;gap:8px;align-items:center;font-size:13px;min-width:0}.wh-top div span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--t)}.wh-top div em{font-style:normal;color:var(--m);font-size:12px;white-space:nowrap}
.wh-top .r{width:20px;height:20px;border-radius:6px;display:grid;place-items:center;font-size:11px;font-weight:800;background:var(--p2);color:var(--m);flex:none}
.wh-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.wh-in,.wh-sel{height:36px;padding:0 11px;border-radius:10px;border:1px solid var(--l);background:var(--p);color:var(--t);font:inherit;font-size:13px;outline:none}.wh-in{flex:1;min-width:180px}.wh-in:focus,.wh-sel:focus{border-color:var(--a)}
.wh-tbl{border:1px solid var(--l);border-radius:14px;overflow:hidden;background:var(--p)}
.wh-row{display:grid;grid-template-columns:118px 120px minmax(200px,1.6fr) 130px 120px minmax(140px,1fr) 140px;gap:12px;align-items:center;padding:10px 14px;border-top:1px solid var(--l);cursor:pointer;font-size:13px}
.wh-row.hd{cursor:default;border-top:0;background:var(--p2);font-size:11.5px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:var(--m);padding:9px 14px}
.wh-row:not(.hd):hover{background:color-mix(in srgb,var(--p2) 60%,transparent)}
.wh-row>div{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.wh-row .ti b{color:var(--t);font-weight:700}.wh-row .ti span,.wh-row .m{color:var(--m);font-size:12px}
.wh-row .wb{display:grid;gap:3px}.wh-row .wb .wh-bar{margin:0}
.wh-src{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:5px;background:var(--p2);color:var(--m);font-size:10px;font-weight:800;vertical-align:-3px;margin-right:6px}
.wh-loc{font-size:10.5px;font-weight:800;padding:1px 5px;border-radius:5px;background:var(--p2);color:var(--m);margin-left:5px}.wh-loc.wan{color:var(--tc)}
.wh-det{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 20px;padding:4px 0 6px;cursor:default;white-space:normal}
.wh-det div{display:flex;gap:8px;font-size:12.5px;white-space:normal}.wh-det dt{color:var(--m);min-width:92px;flex:none}.wh-det dd{margin:0;color:var(--t);word-break:break-word}
.wh-det .act{grid-column:1/-1;justify-content:flex-end}
.wh-empty{padding:30px 18px;text-align:center;color:var(--m)}.wh-empty b{display:block;color:var(--t);font-size:15px;margin-bottom:4px}
.wh-pager{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;font-size:12.5px;color:var(--m)}
.wh-spin{width:15px;height:15px;border:2px solid var(--l);border-top-color:var(--a);border-radius:50%;animation:whS .8s linear infinite;display:inline-block;vertical-align:-3px;margin-right:7px}
details.wh-set{border:1px solid var(--l);border-radius:14px;background:var(--p)}details.wh-set>summary{list-style:none;cursor:pointer;padding:13px 16px;font-weight:800;display:flex;gap:8px;align-items:center;color:var(--t)}details.wh-set>summary::-webkit-details-marker{display:none}
details.wh-set>summary svg{transition:transform .2s;color:var(--m)}details.wh-set[open]>summary svg{transform:rotate(90deg)}details.wh-set>summary small{margin-left:auto;color:var(--m);font-weight:600}
.wh-opt{display:flex;gap:12px;align-items:center;padding:10px 16px;border-top:1px solid var(--l)}.wh-opt .tx{flex:1}.wh-opt b{display:block;color:var(--t);font-size:13.5px}.wh-opt small{color:var(--m);font-size:12.5px}
.wh-sw{position:relative;width:42px;height:24px;flex:none}.wh-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;z-index:1}.wh-sw i{position:absolute;inset:0;border-radius:99px;background:var(--l);transition:.2s}.wh-sw i:after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:.2s}.wh-sw input:checked+i{background:var(--a)}.wh-sw input:checked+i:after{transform:translateX(18px)}
.wh-note{display:flex;gap:10px;padding:11px 14px;border-radius:12px;border:1px solid var(--l);background:var(--p);color:var(--m);font-size:13px}.wh-note b{color:var(--t)}
@media (max-width:980px){.wh-row{grid-template-columns:100px minmax(160px,1fr) 120px 110px}.wh-row .c-dev,.wh-row .c-ip,.wh-row .c-user{display:none}.wh-row .ti .who{display:inline}.wh-grid2{grid-template-columns:1fr}.wh-tops{grid-template-columns:1fr 1fr}}
@media (min-width:981px){.wh-row .ti .who,.wh-row .ti .m2{display:none}}
.wh-row .ti .m2{color:var(--m);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
@media (max-width:640px){
  .wh-back{padding:0;align-items:flex-start}.wh{border-radius:0;border:0;min-height:100%;flex:none}.wh-head{padding:14px}.wh-body{padding:14px 12px 28px;gap:14px}
  .wh-tiles{grid-template-columns:1fr 1fr}.wh-tops{grid-template-columns:1fr}.wh-now{grid-template-columns:1fr}
  .wh-row{grid-template-columns:1fr auto;gap:4px 10px;padding:11px 12px}.wh-row.hd{display:none}.wh-row .c-when{grid-column:1/-1;order:-1;font-size:11.5px;color:var(--m)}.wh-row .c-watch{display:none}
  .wh-row .ti{white-space:normal}
}
`;
const fmtDur=ms=>{ms=Math.max(0,Number(ms)||0);const m=Math.round(ms/60000);if(m<1)return Math.round(ms/1000)+' s';if(m<60)return m+' min';const h=Math.floor(m/60);return h+' h'+(m%60?' '+(m%60)+' min':'');};
const fmtBig=ms=>{const h=(Number(ms)||0)/3600000;if(h<1)return Math.round(h*60)+' min';if(h<48)return (h<10?h.toFixed(1):Math.round(h))+' h';return Math.round(h/24)+' days';};
const pad=n=>String(n).padStart(2,'0');
function when(ts){const d=new Date(ts),n=new Date();const t=d.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});const y=new Date(n);y.setDate(n.getDate()-1);if(d.toDateString()===n.toDateString())return 'Today '+t;if(d.toDateString()===y.toDateString())return 'Yesterday '+t;return d.toLocaleDateString([], {month:'short',day:'numeric',year:d.getFullYear()===n.getFullYear()?undefined:'numeric'})+' '+t;}
const full=ts=>ts?new Date(ts).toLocaleString([], {weekday:'short',month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'–';
const pillOf=d=>d==='Direct play'?'dp':d==='Direct stream'?'ds':d==='Transcode'?'tc':'no';
const titleOf=r=>r.mediaType==='episode'&&r.showTitle?r.showTitle+(r.season!=null&&r.episode!=null?' · S'+pad(r.season)+'E'+pad(r.episode):''):r.mediaType==='track'&&r.artist?r.artist:r.title+(r.year?' ('+r.year+')':'');
const subOf=r=>r.mediaType==='episode'&&r.showTitle?r.title:r.mediaType==='track'?r.title+(r.album?' · '+r.album:''):(r.library||'');
const iconOf=r=>r.mediaType==='episode'?I.tv:r.mediaType==='track'?I.note:I.film;
const thumbOf=r=>r.thumb&&r.source==='plex'?'/api/plex/img?h=pms&p='+encodeURIComponent(r.thumb):'';
const SRC={plex:['P','Plex'],mediarr:['M','MEDIARR player'],link:['L','Direct link']};
async function api(url,opt){
  opt=opt||{};const r=await fetch(url,{method:opt.method||(opt.body?'POST':'GET'),credentials:'same-origin',headers:opt.body?{'Content-Type':'application/json'}:{},body:opt.body?JSON.stringify(opt.body):undefined});
  let j={};try{j=await r.json();}catch(_){}
  if(!r.ok)throw new Error(j.message||('HTTP '+r.status));return j;
}
const PERIODS=[['1','Today'],['7','7 days'],['30','30 days'],['90','90 days'],['0','All time']];
let cssDone=false,cur=null;
function open(){
  if(cur&&cur.el.isConnected)return cur;
  if(!cssDone){const s=document.createElement('style');s.id='whStyle';s.textContent=CSS;document.head.appendChild(s);cssDone=true;}
  const back=document.createElement('div');back.className='wh-back';back.id='watchHistory';
  back.innerHTML='<div class="wh" role="dialog" aria-modal="true" aria-label="Watch history"><div class="wh-head"><div class="wh-ic">'+I.hist+'</div><div><h3>Watch history</h3><p>Every play from Plex, MEDIARR’s player and direct links</p></div><button class="wh-x" type="button" aria-label="Close">'+I.x+'</button></div><div class="wh-body"><section id="whNow"></section><section id="whStats"></section><section id="whList"><div class="wh-empty"><span class="wh-spin"></span>Loading…</div></section><section id="whMore"></section></div></div>';
  (document.querySelector('.modal.show')||document.body).appendChild(back);
  const V={el:back,period:'30',f:{q:'',user:'',type:'',decision:'',source:''},offset:0,limit:50,open:new Set(),timer:0,data:null,users:[],sure:''};
  const key=e=>{if(e.key==='Escape'&&back.isConnected){e.stopPropagation();e.preventDefault();close();}};
  const close=()=>{clearTimeout(V.timer);back.remove();window.removeEventListener('keydown',key,true);cur=null;};
  window.addEventListener('keydown',key,true);
  back.addEventListener('click',e=>{if(e.target===back)close();});
  back.querySelector('.wh-x').onclick=close;
  cur=V;
  api('/api/history/users').then(r=>{V.users=r.users||[];paintFilters(V);}).catch(()=>{});
  loadStats(V);loadList(V);tick(V);
  return V;
}
function from(V){if(V.period==='0')return 0;const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-(Number(V.period)-1));return d.getTime();}
function qs(V,extra){const p=new URLSearchParams();const f=V.f;if(f.q)p.set('q',f.q);if(f.user)p.set('user',f.user);if(f.type)p.set('type',f.type);if(f.decision)p.set('decision',f.decision);if(f.source)p.set('source',f.source);const fr=from(V);if(fr)p.set('from',fr);for(const k in (extra||{}))p.set(k,extra[k]);return p.toString();}
async function tick(V){
  clearTimeout(V.timer);if(!V.el.isConnected)return;
  try{const r=await api('/api/history?limit=1&offset=0');paintNow(V,r.now||[]);}catch(_){}
  V.timer=setTimeout(()=>tick(V),10000);
}
function paintNow(V,now){
  const el=V.el.querySelector('#whNow');if(!el)return;
  if(!now.length){el.innerHTML='';el.style.display='none';return;}
  el.style.display='';
  el.innerHTML='<div class="wh-h">Watching now <span class="sp"></span>'+now.length+'</div><div class="wh-now">'+now.map(r=>{
    const th=thumbOf(r);
    return '<div class="wh-card"><div class="wh-post" style="'+(th?'background-image:url(\''+esc(th)+'\')':'')+'">'+(th?'':iconOf(r))+'</div><div class="tx"><span class="wh-st '+(r.state==='paused'?'paused':'')+'">'+(r.state==='paused'?I.pause+'Paused':I.play+'Playing')+' · '+esc(r.username)+'</span><b title="'+esc(titleOf(r))+'">'+esc(titleOf(r))+'</b><span class="s">'+esc(subOf(r)||' ')+'</span><span class="s">'+esc(r.device)+(r.ip?' · '+esc(r.ip):'')+(r.location?'<span class="wh-loc '+r.location+'">'+(r.location==='lan'?'LAN':'Remote')+'</span>':'')+'</span><span><span class="wh-pill '+pillOf(r.decision)+'">'+esc(r.decision||'Unknown')+'</span>'+(r.stream&&r.stream.transcodeTo?' <span class="s">→ '+esc(r.stream.transcodeTo)+'</span>':'')+'</span>'+(r.percent!=null?'<div class="wh-bar"><i style="width:'+r.percent+'%"></i></div>':'')+'</div></div>';
  }).join('')+'</div>';
}
async function loadStats(V){
  const el=V.el.querySelector('#whStats');
  let s;try{s=await api('/api/history/stats?'+qs(V));}catch(e){el.innerHTML='';return;}
  if(!V.el.isConnected)return;
  const D=s.decisions||{},tot=(D['Direct play']||0)+(D['Direct stream']||0)+(D['Transcode']||0);
  const tcPct=tot?Math.round((D['Transcode']||0)/tot*100):0;
  // plays per day
  const n=V.period==='0'?Math.max(1,(s.days.length?s.days[s.days.length-1].d+1:1)):Number(V.period);
  const by={};for(const x of s.days)by[x.d]=x.plays;
  const days=[];for(let i=0;i<n&&i<400;i++)days.push(by[i]||0);
  const max=Math.max(1,...days),W=600,H=110,bw=W/days.length;
  const bars=days.map((v,i)=>'<rect x="'+(i*bw+bw*.15).toFixed(1)+'" y="'+(H-v/max*(H-8)).toFixed(1)+'" width="'+Math.max(1,bw*.7).toFixed(1)+'" height="'+(v/max*(H-8)).toFixed(1)+'" rx="2" fill="var(--a)" opacity="'+(v?0.9:0.15)+'"><title>'+v+' play'+(v===1?'':'s')+'</title></rect>').join('');
  const d0=new Date(s.dayZero||Date.now()),dN=new Date((s.dayZero||Date.now())+(days.length-1)*86400000);
  const top=(t,list,fn)=>'<div class="wh-panel wh-top"><h5>'+t+'</h5>'+(list.length?list.slice(0,6).map((x,i)=>'<div><i class="r">'+(i+1)+'</i><span title="'+esc(x.k)+'">'+esc(x.k)+'</span><em>'+fn(x)+'</em></div>').join(''):'<div><span style="color:var(--m)">Nothing yet</span></div>')+'</div>';
  el.innerHTML='<div class="wh-h">Overview <span class="sp"></span><div class="wh-seg" role="tablist">'+PERIODS.map(([v,l])=>'<button type="button" data-per="'+v+'" class="'+(V.period===v?'on':'')+'">'+l+'</button>').join('')+'</div></div>'
    +'<div class="wh-tiles"><div class="wh-tile"><div class="n">'+s.plays.toLocaleString()+'</div><div class="k">plays</div></div><div class="wh-tile"><div class="n">'+fmtBig(s.watchMs)+'</div><div class="k">watched</div></div><div class="wh-tile"><div class="n">'+s.users+'</div><div class="k">'+(s.users===1?'person':'people')+'</div></div><div class="wh-tile"><div class="n" style="color:'+(tcPct>40?'var(--tc)':'var(--t)')+'">'+tcPct+'%</div><div class="k">transcoded</div></div></div>'
    +'<div class="wh-grid2" style="margin-top:10px"><div class="wh-panel wh-chart"><h5>Plays per day</h5><svg viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" role="img" aria-label="Plays per day">'+bars+'</svg><div class="ax"><span>'+d0.toLocaleDateString([], {month:'short',day:'numeric'})+'</span><span>'+dN.toLocaleDateString([], {month:'short',day:'numeric'})+'</span></div></div>'
    +'<div class="wh-panel"><h5>How it was played</h5><div class="wh-split">'+[['Direct play','var(--dp)'],['Direct stream','var(--ds)'],['Transcode','var(--tc)']].map(([k,c])=>tot&&D[k]?'<i style="width:'+(D[k]/tot*100)+'%;background:'+c+'" title="'+k+'"></i>':'').join('')+'</div><div class="wh-leg">'+[['Direct play','var(--dp)'],['Direct stream','var(--ds)'],['Transcode','var(--tc)']].map(([k,c])=>'<span style="--c:'+c+'"><b>'+(D[k]||0).toLocaleString()+'</b> '+k.toLowerCase()+'</span>').join('')+'</div><div style="margin-top:10px;font-size:12.5px;color:var(--m)">Direct play sends the file as it is. Direct stream changes only the container or the sound. Transcode converts the video, which is what costs CPU.</div></div></div>'
    +'<div class="wh-tops" style="margin-top:10px">'+top('Most watched',s.topTitles||[],x=>x.plays+' · '+fmtBig(x.ms))+top('Most active',s.topUsers||[],x=>x.plays+' · '+fmtBig(x.ms))+top('Devices',s.topDevices||[],x=>x.plays+(x.x?' · '+esc(x.x):''))+'</div>';
  el.querySelectorAll('[data-per]').forEach(b=>b.onclick=()=>{V.period=b.dataset.per;V.offset=0;loadStats(V);loadList(V);});
}
function paintFilters(V){
  const el=V.el.querySelector('#whFilters');if(!el)return;
  const sel=el.querySelector('[data-f=user]');if(sel&&V.users.length&&sel.options.length<2)sel.innerHTML='<option value="">Everyone</option>'+V.users.map(u=>'<option value="'+esc(u.username)+'"'+(V.f.user===u.username?' selected':'')+'>'+esc(u.username)+' ('+u.plays+')</option>').join('');
}
async function loadList(V){
  const el=V.el.querySelector('#whList');
  let r;try{r=await api('/api/history?'+qs(V,{limit:V.limit,offset:V.offset}));}catch(e){el.innerHTML='<div class="wh-note">'+I.warn+'<div>'+esc(e.message)+'</div></div>';return;}
  if(!V.el.isConnected)return;
  V.data=r;if(r.settings){V.settings=r.settings;if(!V.moreDone){V.moreDone=true;paintMore(V);}}
  if(r.now)paintNow(V,r.now);
  const focus=document.activeElement&&document.activeElement.matches('.wh-in')?document.activeElement.selectionStart:null;
  const s=(k,opts)=>'<select class="wh-sel" data-f="'+k+'" aria-label="'+k+'">'+opts.map(([v,l])=>'<option value="'+v+'"'+(V.f[k]===v?' selected':'')+'>'+l+'</option>').join('')+'</select>';
  let h='<div class="wh-h">History <span class="sp"></span>'+r.total.toLocaleString()+' play'+(r.total===1?'':'s')+'</div>'
    +'<div class="wh-filters" id="whFilters" style="margin-bottom:10px"><input class="wh-in" type="search" placeholder="Search title, person, device or IP" value="'+esc(V.f.q)+'" aria-label="Search">'
    +'<select class="wh-sel" data-f="user" aria-label="Person"><option value="">Everyone</option>'+V.users.map(u=>'<option value="'+esc(u.username)+'"'+(V.f.user===u.username?' selected':'')+'>'+esc(u.username)+'</option>').join('')+'</select>'
    +s('type',[['','Everything'],['movie','Movies'],['episode','TV'],['track','Music']])
    +s('decision',[['','Any stream'],['Direct play','Direct play'],['Direct stream','Direct stream'],['Transcode','Transcode']])
    +s('source',[['','Plex, MEDIARR and links'],['plex','Plex'],['mediarr','MEDIARR player'],['link','Direct links']])+'</div>';
  if(!r.items.length){
    const any=V.f.q||V.f.user||V.f.type||V.f.decision||V.f.source;
    h+='<div class="wh-tbl"><div class="wh-empty"><b>'+(any?'No plays match':'No plays yet')+'</b>'+(any?'Try other filters.':'Plays from Plex, MEDIARR’s player and direct links appear here as they happen.'+(r.plex?' You can also bring in Plex’s own history below.':''))+'</div></div>';
  }else{
    h+='<div class="wh-tbl"><div class="wh-row hd"><div>When</div><div class="c-user">Person</div><div>Title</div><div class="c-watch">Watched</div><div>Stream</div><div class="c-dev">Device</div><div class="c-ip">IP address</div></div>'
      +r.items.map(x=>rowHtml(V,x)).join('')+'</div>';
    const a=r.offset+1,b=Math.min(r.total,r.offset+r.items.length);
    h+='<div class="wh-pager" style="margin-top:10px"><span>'+a.toLocaleString()+'–'+b.toLocaleString()+' of '+r.total.toLocaleString()+'</span><span style="display:flex;gap:8px"><button class="wh-btn sm" data-pg="-1"'+(r.offset<=0?' disabled':'')+'>Newer</button><button class="wh-btn sm" data-pg="1"'+(b>=r.total?' disabled':'')+'>Older</button></span></div>';
  }
  el.innerHTML=h;
  const q=el.querySelector('.wh-in');let qt=0;
  q.oninput=()=>{clearTimeout(qt);qt=setTimeout(()=>{V.f.q=q.value.trim();V.offset=0;loadList(V);},300);};
  if(focus!=null){q.focus();try{q.setSelectionRange(focus,focus);}catch(_){}}
  el.querySelectorAll('[data-f]').forEach(x=>x.onchange=()=>{V.f[x.dataset.f]=x.value;V.offset=0;loadList(V);if(x.dataset.f!=='decision')loadStats(V);});
  el.querySelectorAll('[data-pg]').forEach(b=>b.onclick=()=>{V.offset=Math.max(0,V.offset+Number(b.dataset.pg)*V.limit);loadList(V);V.el.querySelector('#whList').scrollIntoView({block:'start',behavior:'smooth'});});
  loadList.rewire(V,r);
}
loadList.rewire=(V,r)=>{
  const el=V.el.querySelector('#whList');
  el.querySelectorAll('.wh-row[data-id]').forEach(row=>row.onclick=e=>{if(e.target.closest('.wh-det'))return;const id=Number(row.dataset.id);if(V.open.has(id))V.open.delete(id);else V.open.add(id);row.outerHTML=rowHtml(V,r.items.find(x=>x.id===id));loadList.rewire(V,r);});
  el.querySelectorAll('[data-del]').forEach(b=>b.onclick=async e=>{e.stopPropagation();if(b.dataset.sure!=='1'){b.dataset.sure='1';b.classList.add('warn');b.innerHTML=I.trash+'Sure? Delete';return;}try{await api('/api/history/'+b.dataset.del,{method:'DELETE'});loadList(V);loadStats(V);}catch(err){alert(err.message);}});
};
function rowHtml(V,x){
  const watched=fmtDur(x.watchedMs);
  const st=x.stream||{};
  let h='<div class="wh-row" data-id="'+x.id+'" title="'+esc(SRC[x.source]?SRC[x.source][1]:x.source)+'">'
    +'<div class="c-when">'+(x.active?'<span class="wh-st">'+I.play+'Now</span>':esc(when(x.started)))+'</div>'
    +'<div class="c-user"><b>'+esc(x.username||'–')+'</b></div>'
    +'<div class="ti"><span class="wh-src">'+(SRC[x.source]?SRC[x.source][0]:'?')+'</span><b>'+esc(titleOf(x))+'</b>'+(subOf(x)?' <span>· '+esc(subOf(x))+'</span>':'')+'<span class="who"> · '+esc(x.username)+'</span><div class="m2">'+esc([x.device,x.ip].filter(Boolean).join(' · '))+(x.location?'<span class="wh-loc '+x.location+'">'+(x.location==='lan'?'LAN':'Remote')+'</span>':'')+'</div></div>'
    +'<div class="c-watch wb"><span>'+watched+(x.completed?' <span style="color:var(--dp)">✓</span>':'')+(x.percent!=null?' <span class="m">· '+x.percent+'%</span>':'')+'</span>'+(x.percent!=null?'<div class="wh-bar"><i style="width:'+x.percent+'%"></i></div>':'')+'</div>'
    +'<div><span class="wh-pill '+pillOf(x.decision)+'">'+esc(x.decision||'Unknown')+'</span></div>'
    +'<div class="c-dev" title="'+esc([x.device,x.product,x.platform].filter(Boolean).join(' · '))+'">'+esc(x.device||'–')+'<div class="m">'+esc([x.product,x.platform].filter(Boolean).join(' · '))+'</div></div>'
    +'<div class="c-ip">'+esc(x.ip||'–')+(x.location?'<span class="wh-loc '+x.location+'">'+(x.location==='lan'?'LAN':'Remote')+'</span>':'')+'</div>';
  if(V.open.has(x.id)){
    const rows=[['Started',full(x.started)],['Stopped',x.active?'Still playing':full(x.stopped)],['Watched',fmtDur(x.watchedMs)+(x.pausedMs>1000?' (paused '+fmtDur(x.pausedMs)+')':'')],['Progress',x.percent!=null?x.percent+'%'+(x.completed?', watched':''):'–'],['Length',x.durationMs?fmtDur(x.durationMs):'–'],
      ['Stream',st.mode||x.decision||'–'],['Video',x.videoDecision||'–'],['Audio',x.audioDecision||'–'],
      ['Source',[st.resolution,st.videoCodec&&st.videoCodec.toUpperCase(),st.audioCodec&&st.audioCodec.toUpperCase()+(st.audioChannels?' '+st.audioChannels+'ch':''),st.container&&st.container.toUpperCase(),st.sourceKbps?(st.sourceKbps/1000).toFixed(1)+' Mbps':''].filter(Boolean).join(' · ')||'–'],
      ['Converted to',st.transcodeTo?(st.transcodeTo.toUpperCase()+(st.transcodeSize?' · '+st.transcodeSize:'')+(st.hw?' · hardware':'')+(st.streamKbps?' · '+(st.streamKbps/1000).toFixed(1)+' Mbps':'')):(x.decision==='Transcode'&&st.quality&&st.quality!=='orig'?st.quality+'p':'–')],
      ['Person',x.username||'–'],['Device',x.device||'–'],['App',x.product||'–'],['Platform',x.platform||'–'],
      ['IP address',(x.ip||'–')+(x.location?' ('+(x.location==='lan'?'local network':'remote')+')':'')],['Public IP',x.publicIp||'–'],['Bandwidth',x.bandwidthKbps?(x.bandwidthKbps/1000).toFixed(1)+' Mbps':'–'],
      ['Recorded by',SRC[x.source]?SRC[x.source][1]:x.source],['File',x.path||x.library||'–']];
    h+='<div class="wh-det">'+rows.filter(([,v])=>v&&v!=='–').map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'<div class="act"><button class="wh-btn sm dan" data-del="'+x.id+'">'+I.trash+'Delete</button></div></div>';
  }
  return h+'</div>';
}
function paintMore(V){
  const el=V.el.querySelector('#whMore');
  const s=V.settings||{enabled:true,plex:true,mediarr:true,links:true,minSeconds:30,watchedPercent:85,keepDays:0};
  const sw=(k,l,sub)=>'<label class="wh-opt"><span class="tx"><b>'+l+'</b><small>'+sub+'</small></span><span class="wh-sw"><input type="checkbox" data-s="'+k+'"'+(s[k]?' checked':'')+' aria-label="'+l+'"><i></i></span></label>';
  const sel=(k,l,sub,opts)=>'<div class="wh-opt"><span class="tx"><b>'+l+'</b><small>'+sub+'</small></span><select class="wh-sel" data-s="'+k+'">'+opts.map(([v,t])=>'<option value="'+v+'"'+(Number(s[k])===v?' selected':'')+'>'+t+'</option>').join('')+'</select></div>';
  el.innerHTML='<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><a class="wh-btn" id="whCsv" href="#" download>'+I.dl+'Download as CSV</a><button class="wh-btn" id="whImp">'+I.imp+'Bring in Plex’s history</button></div>'
    +'<details class="wh-set"'+(V.setOpen?' open':'')+'><summary>'+I.chev+'Settings<small>'+(s.enabled?'Recording':'Off')+'</small></summary>'
    +sw('enabled','Record watch history','Saves every play: who, what, when, how long, how it was played, IP address and device.')
    +sw('plex','Plays on Plex','Read from Plex’s live sessions every 10 seconds, like Tautulli.')
    +sw('mediarr','Plays in MEDIARR’s player','Including watch parties.')
    +sw('links','Plays from direct links','Who the link belongs to, and the IP and device that opened it.')
    +sel('minSeconds','Ignore plays shorter than','Skips quick previews and mis-clicks.',[[0,'Keep everything'],[10,'10 seconds'],[30,'30 seconds'],[60,'1 minute'],[120,'2 minutes'],[300,'5 minutes']])
    +sel('watchedPercent','Count as watched at','Plays that get this far are marked watched.',[[80,'80%'],[85,'85%'],[90,'90%'],[95,'95%'],[100,'The very end']])
    +sel('keepDays','Keep history','Older plays are deleted automatically.',[[0,'Forever'],[730,'2 years'],[365,'1 year'],[180,'6 months'],[90,'90 days'],[30,'30 days']])
    +'<div class="wh-opt"><span class="tx"><b>Clear all history</b><small>Deletes every saved play. Can’t be undone.</small></span><button class="wh-btn sm dan" id="whClear">'+I.trash+'Clear all</button></div></details>';
  el.querySelector('#whCsv').onclick=e=>{e.preventDefault();location.href='/api/history/export.csv?'+qs(V);};
  el.querySelector('details').addEventListener('toggle',e=>{V.setOpen=e.target.open;});
  el.querySelectorAll('[data-s]').forEach(x=>x.onchange=async()=>{const b={};b[x.dataset.s]=x.type==='checkbox'?x.checked:Number(x.value);try{const r=await api('/api/history/settings',{body:b});V.settings=r.settings;paintMore(V);}catch(e){alert(e.message);}});
  const imp=el.querySelector('#whImp');
  imp.onclick=async()=>{imp.disabled=true;imp.innerHTML='<span class="wh-spin"></span>Bringing in Plex’s history…';try{const r=await api('/api/history/import-plex',{body:{}});imp.innerHTML=I.check+(r.added?'Added '+r.added.toLocaleString()+' play'+(r.added===1?'':'s'):'Nothing new')+(r.skipped?' ('+r.skipped.toLocaleString()+' already here)':'');loadStats(V);loadList(V);api('/api/history/users').then(u=>{V.users=u.users||[];}).catch(()=>{});}catch(e){imp.disabled=false;imp.innerHTML=I.imp+'Bring in Plex’s history';alert(e.message);}};
  imp.title='Plex keeps when each item was watched, by whom and on which device, but not IP addresses or how it was played.';
  const cl=el.querySelector('#whClear');
  cl.onclick=async()=>{if(cl.dataset.sure!=='1'){cl.dataset.sure='1';cl.classList.add('warn');cl.innerHTML=I.trash+'Sure? Clear everything';return;}try{const r=await api('/api/history/purge',{body:{}});cl.innerHTML=I.check+'Cleared '+r.removed.toLocaleString();loadStats(V);loadList(V);}catch(e){alert(e.message);}};
}
/* menu entries after Plex maintenance (or Resource Monitor), admins only like it */
function install(){
  if(PHONE){
    const mon=document.getElementById('mMonitor');
    if(mon&&!document.getElementById('mWatchHistory')){
      const b=document.createElement('button');b.id='mWatchHistory';b.type='button';b.className=mon.className;b.textContent='📜 Watch history';b.style.display=mon.style.display;
      (document.getElementById('mPlexCare')||document.getElementById('mLibHealth')||mon).after(b);
      b.onclick=()=>{try{const m=document.getElementById('menu');const oc=m&&window.bootstrap&&bootstrap.Offcanvas.getInstance(m);if(oc)oc.hide();}catch(_){}open();};
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }else{
    const mon=document.getElementById('openMonitor');
    if(mon&&!document.getElementById('openWatchHistory')){
      const b=document.createElement('div');b.className='settings-btn';b.id='openWatchHistory';b.title='Every play: who, what, when, direct play or transcode, IP and device';b.style.display=mon.style.display;
      b.innerHTML=I.hist.replace('width="18" height="18"','width="16" height="16"')+' Watch history';
      (document.getElementById('openPlexCare')||document.getElementById('openLibHealth')||mon).after(b);b.onclick=open;
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }
}
window.MediarrHistory={open};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
})();
