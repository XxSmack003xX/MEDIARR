/*
 * MEDIARR Download guard (v2.27) — admin page on the desktop and phone sites.
 * Checks what Radarr and Sonarr download through SABnzbd and removes downloads they can't import
 * (fake releases, password-protected, wrong movie/episode…), so they grab another release.
 * Talks to /api/admin/guard.   MediarrGuard.open()
 */
(function(){
'use strict';
if(window.MediarrGuard)return;
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PHONE=!!document.getElementById('mMonitor');
const sv=(d,w)=>'<svg viewBox="0 0 24 24" width="'+(w||18)+'" height="'+(w||18)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const I={
  shield:sv('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
  x:sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  scan:sv('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',16),
  warn:sv('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',16),
  check:sv('<path d="M5 12l5 5 9-10"/>',16),
  trash:sv('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',14),
  wrench:sv('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8V21h3.2l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.8-.6-.6-2.8z"/>',14),
  eye:sv('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',14),
  chev:sv('<path d="M9 6l6 6-6 6"/>',14)
};
const CSS=`
.dg-back{--a:var(--gold,var(--bs-warning,#e8b04a));--p:var(--panel,var(--bs-tertiary-bg,#171b25));--p2:var(--panel2,var(--bs-secondary-bg,#1d2230));--bg:var(--bg2,var(--bs-body-bg,#12151d));--l:var(--line,var(--bs-border-color,#2a3142));--t:var(--txt,var(--bs-body-color,#e8eaf0));--m:var(--muted,var(--bs-secondary-color,#8f97a8));--g:#35c98a;--w:#f0a73a;--b:#f0625d;
  position:fixed;inset:0;z-index:9400;display:flex;justify-content:center;align-items:flex-start;padding:4vh 16px 24px;overflow-y:auto;background:rgba(6,6,10,.62);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);font-size:14px;line-height:1.45;color:var(--t);text-align:left;animation:dgF .18s ease;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.dg-back *{box-sizing:border-box}
@keyframes dgF{from{opacity:0}}@keyframes dgR{from{opacity:0;transform:translateY(14px)}}@keyframes dgS{to{transform:rotate(360deg)}}
.dg{width:100%;max-width:1000px;background:var(--bg);border:1px solid var(--l);border-radius:20px;box-shadow:0 30px 80px -20px rgba(0,0,0,.6);animation:dgR .24s cubic-bezier(.2,.8,.3,1);overflow:hidden}
.dg-head{display:flex;align-items:center;gap:14px;padding:18px 20px;border-bottom:1px solid var(--l);background:radial-gradient(120% 160% at 0 0,color-mix(in srgb,var(--a) 14%,transparent),transparent 60%)}
.dg-ic{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;flex:none;color:#17130a;background:linear-gradient(140deg,color-mix(in srgb,var(--a) 80%,#fff),var(--a))}
.dg-head h3{margin:0;font-size:18px;font-weight:800;color:var(--t)}.dg-head p{margin:1px 0 0;color:var(--m);font-size:13px}
.dg-x{margin-left:auto;width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--m);display:grid;place-items:center;cursor:pointer}.dg-x:hover{background:var(--p);color:var(--t)}
.dg-body{padding:18px 20px 24px;display:grid;gap:16px}
.dg-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap}
.dg-btn:hover{border-color:var(--a)}.dg-btn.pri{background:var(--a);border-color:var(--a);color:#17130a}.dg-btn.sm{height:30px;padding:0 10px;font-size:12.5px;border-radius:8px}.dg-btn[disabled]{opacity:.5;cursor:default}.dg-btn.dan{background:var(--b);border-color:var(--b);color:#fff}.dg-btn.ok{background:var(--g);border-color:var(--g);color:#06170f}
.dg-card{border:1px solid var(--l);border-radius:16px;background:var(--p);padding:16px}.dg-card>h4{margin:0 0 12px;font-size:15px;font-weight:800;display:flex;align-items:center;gap:8px;color:var(--t)}.dg-card>h4 small{margin-left:auto;font-weight:600;color:var(--m);font-size:12.5px}
.dg-spin{width:15px;height:15px;border:2px solid var(--l);border-top-color:var(--a);border-radius:50%;animation:dgS .8s linear infinite;display:inline-block;vertical-align:-3px;margin-right:7px}
.dg-stat{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.dg-big{display:flex;gap:12px;align-items:center;flex:1;min-width:240px}.dg-big .o{width:46px;height:46px;border-radius:50%;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--g) 16%,transparent);color:var(--g)}.dg-big .o.w{background:color-mix(in srgb,var(--w) 16%,transparent);color:var(--w)}.dg-big .o.off{background:var(--p2);color:var(--m)}
.dg-big b{display:block;font-size:16px;color:var(--t)}.dg-big span{color:var(--m);font-size:13px}
.dg-svc{display:flex;gap:6px;flex-wrap:wrap}.dg-chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;padding:4px 9px;border-radius:99px;background:var(--p2);border:1px solid var(--l);color:var(--m);white-space:nowrap}
.dg-chip i{width:8px;height:8px;border-radius:50%;background:var(--g)}.dg-chip i.bad{background:var(--b)}.dg-chip i.no{background:var(--l)}
.dg-chip.r{color:var(--b);border-color:color-mix(in srgb,var(--b) 45%,var(--l))}.dg-chip.w{color:var(--w);border-color:color-mix(in srgb,var(--w) 45%,var(--l))}.dg-chip.g{color:var(--g);border-color:color-mix(in srgb,var(--g) 45%,var(--l))}
.dg-note{display:flex;gap:10px;padding:11px 14px;border-radius:12px;border:1px solid var(--l);background:var(--p);color:var(--m);font-size:13px}.dg-note>svg{flex:none;margin-top:1px;color:var(--a)}.dg-note b{color:var(--t)}.dg-note.bad{border-color:color-mix(in srgb,var(--b) 45%,var(--l))}.dg-note.bad>svg{color:var(--b)}
.dg-items{display:grid;gap:10px}
.dg-it{display:grid;gap:8px;padding:13px 14px;border:1px solid var(--l);border-left:3px solid var(--w);border-radius:12px;background:var(--p2)}
.dg-it .top{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}.dg-it .top .tx{flex:1;min-width:200px}
.dg-it b{color:var(--t);font-size:14px}.dg-it .fn{color:var(--m);font-size:12px;word-break:break-all;font-family:ui-monospace,Menlo,Consolas,monospace}
.dg-it .why{color:var(--t);font-size:13px}.dg-it .foot{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.dg-it .foot .s{color:var(--m);font-size:12.5px;margin-right:auto}
.dg-it.fixable{border-left-color:var(--g)}.dg-fix{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--g) 10%,transparent);color:var(--t);font-size:13px}.dg-fix svg{color:var(--g);flex:none;margin-top:2px}.dg-fix.bad{background:color-mix(in srgb,var(--b) 10%,transparent)}.dg-fix.bad svg{color:var(--b)}
.dg-li .d.fx{background:var(--a)}
.dg-empty{display:flex;gap:10px;align-items:center;color:var(--m);padding:4px 0}.dg-empty svg{color:var(--g)}
.dg-opt{display:flex;gap:12px;align-items:center;padding:11px 0;border-top:1px solid var(--l)}.dg-opt:first-of-type{border-top:0}.dg-opt .tx{flex:1;min-width:0}.dg-opt b{display:block;color:var(--t);font-size:13.5px}.dg-opt small{color:var(--m);font-size:12.5px}
.dg-sel{height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;max-width:100%}
.dg-sw{position:relative;width:42px;height:24px;flex:none}.dg-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;z-index:1}.dg-sw i{position:absolute;inset:0;border-radius:99px;background:var(--l);transition:.2s}.dg-sw i:after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:.2s}.dg-sw input:checked+i{background:var(--a)}.dg-sw input:checked+i:after{transform:translateX(18px)}
.dg-log{display:grid}.dg-li{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-top:1px solid var(--l)}.dg-li:first-child{border-top:0}.dg-li .d{width:9px;height:9px;border-radius:50%;background:var(--g);flex:none;margin-top:6px}.dg-li .d.bad{background:var(--b)}
.dg-li .tx{flex:1;min-width:0}.dg-li b{color:var(--t);font-size:13.5px}.dg-li .s{color:var(--m);font-size:12.5px}.dg-li .fn{color:var(--m);font-size:12px;word-break:break-all;font-family:ui-monospace,Menlo,Consolas,monospace}
details.dg-det{border:1px solid var(--l);border-radius:16px;background:var(--p)}details.dg-det>summary{list-style:none;cursor:pointer;padding:14px 16px;font-weight:800;font-size:15px;display:flex;align-items:center;gap:8px;color:var(--t)}details.dg-det>summary::-webkit-details-marker{display:none}details.dg-det>summary>svg{transition:transform .2s;color:var(--m)}details.dg-det[open]>summary>svg{transform:rotate(90deg)}details.dg-det>summary small{color:var(--m);font-weight:600;margin-left:auto;font-size:12.5px}.dg-det .in{padding:0 16px 14px}
.dg-how{display:grid;gap:6px;color:var(--m);font-size:13px}.dg-how b{color:var(--t)}
@media (max-width:760px){.dg-back{padding:0;align-items:flex-start}.dg{border-radius:0;border:0;min-height:100%;flex:none}.dg-head{padding:14px}.dg-body{padding:14px 12px 28px;gap:12px}.dg-card{padding:14px 12px}.dg-opt{flex-wrap:wrap}.dg-opt .tx{flex:1 1 100%}.dg-opt .dg-sel{flex:1 1 100%}.dg-it .foot .s{flex:1 1 100%}}
`;
function ago(ts){if(!ts)return '';const s=Math.round((Date.now()-ts)/1000);if(s<60)return 'just now';const m=Math.round(s/60);if(m<60)return m+' min ago';const h=Math.round(m/60);if(h<48)return h+' h ago';return Math.round(h/24)+' days ago';}
function inMin(ts){const s=Math.round((ts-Date.now())/1000);if(s<=60)return 'at the next check';const m=Math.ceil(s/60);return 'in '+m+' min';}
const when=ts=>new Date(ts).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
async function api(url,body){
  const r=await fetch(url,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  let j={};try{j=await r.json();}catch(_){}
  if(!r.ok)throw new Error(j.message||('HTTP '+r.status));return j;
}
let cssDone=false,cur=null;
function open(){
  if(cur&&cur.el.isConnected)return cur;
  if(!cssDone){const s=document.createElement('style');s.id='dgStyle';s.textContent=CSS;document.head.appendChild(s);cssDone=true;}
  const back=document.createElement('div');back.className='dg-back';back.id='dlGuard';
  back.innerHTML='<div class="dg" role="dialog" aria-modal="true" aria-label="Download guard"><div class="dg-head"><div class="dg-ic">'+I.shield+'</div><div><h3>Download guard</h3><p>Removes downloads Radarr and Sonarr can’t import from SABnzbd, so they grab another release</p></div><button class="dg-x" type="button" aria-label="Close">'+I.x+'</button></div><div class="dg-body"><div class="dg-card"><span class="dg-spin"></span>Loading…</div></div></div>';
  (document.querySelector('.modal.show')||document.body).appendChild(back);
  const V={el:back,body:back.querySelector('.dg-body'),data:null,timer:0,busy:'',msg:'',open:{}};
  const key=e=>{if(e.key==='Escape'&&back.isConnected){e.stopPropagation();e.preventDefault();close();}};
  const close=()=>{clearTimeout(V.timer);back.remove();window.removeEventListener('keydown',key,true);cur=null;};
  window.addEventListener('keydown',key,true);
  back.addEventListener('click',e=>{if(e.target===back)close();});
  back.querySelector('.dg-x').onclick=close;
  cur=V;load(V);return V;
}
async function load(V){
  clearTimeout(V.timer);if(!V.el.isConnected)return;
  try{V.data=await api('/api/admin/guard');V.err='';}catch(e){V.err=e.message;}
  paint(V);
  V.timer=setTimeout(()=>load(V),15000);
}
const MODES={off:'Off',report:'Only show me',remove:'Remove automatically'};
function statusCard(d){
  const L=d.last||{},S=d.settings,r=d.ready;
  const chip=(name,on,st)=>'<span class="dg-chip"><i class="'+(!on?'no':(st&&st.ok===false?'bad':''))+'"></i>'+name+(!on?' · not set up':(st&&st.ok===false?' · '+esc(st.error):''))+'</span>';
  const n=(L.flagged||[]).length;
  let o='g',head,sub;
  if(S.mode==='off'){o='off';head='Download guard is off';sub='Nothing is checked. Turn it on in Settings below.';}
  else if(!r.sab){o='off';head='SABnzbd isn’t set up';sub='Add SABnzbd in Settings → Downloads first.';}
  else if(!r.radarr&&!r.sonarr){o='off';head='Radarr and Sonarr aren’t set up';sub='The guard checks the downloads they send to SABnzbd.';}
  else{
    head=n?n+' download'+(n>1?'s':'')+' with a problem':(L.watching?(L.watching>1?'All '+L.watching+' downloads look fine':'The download in SABnzbd looks fine'):'Nothing from Radarr or Sonarr is downloading');
    if(n)o='w';
    sub=(S.mode==='remove'?'Bad downloads are removed automatically':'Only showing problems; nothing is removed for you')+(L.at?' · checked '+ago(L.at):'')+' · every '+(d.tickSeconds>=60?Math.round(d.tickSeconds/60)+' min':d.tickSeconds+' s');
  }
  const svc=L.arrs||{};
  return '<div class="dg-card"><div class="dg-stat"><div class="dg-big"><div class="o '+o+'">'+(o==='w'?I.warn:I.shield)+'</div><div><b>'+esc(head)+'</b><span>'+esc(sub)+'</span></div></div>'
    +'<button class="dg-btn pri" data-act="run"'+(S.mode==='off'||!r.sab?' disabled':'')+'>'+(L.running?'<span class="dg-spin"></span>':I.scan)+'Check now</button></div>'
    +'<div class="dg-svc" style="margin-top:12px">'+chip('SABnzbd',r.sab,L.sab)+chip('Radarr',r.radarr,svc.radarr)+chip('Sonarr',r.sonarr,svc.sonarr)+'</div></div>';
}
function itemCard(V,it,S){
  const auto=it.removesAt&&S.mode==='remove';
  const foot=!it.enabled?'This check is turned off, so it won’t be removed for you.':auto?'Will be removed '+inMin(it.removesAt)+' unless it’s fixed by then.':'Found '+ago(it.firstSeen)+(it.inSab?' · '+Math.round(it.percent)+'% downloaded':' · finished downloading');
  const busy=V.busy===it.downloadId;
  const fx=it.fix?'<div class="dg-fix">'+I.wrench+'<div>'+esc(it.fix.summary)+'</div></div>':(it.fixError?'<div class="dg-fix bad">'+I.warn+'<div>'+esc(it.fixError)+'</div></div>':'');
  return '<div class="dg-it'+(it.fix?' fixable':'')+'"><div class="top"><div class="tx"><b>'+esc(it.what)+'</b>'+(it.title?'<div class="fn">'+esc(it.title)+'</div>':'')+'</div><span class="dg-chip r">'+esc(it.label)+'</span><span class="dg-chip">'+esc(it.app)+'</span></div>'
    +'<div class="why">'+esc(it.detail)+'</div>'+fx
    +'<div class="foot"><span class="s">'+esc(foot)+'</span><button class="dg-btn sm" data-ignore="'+esc(it.downloadId)+'"'+(busy?' disabled':'')+'>'+I.eye+'Leave it</button><button class="dg-btn sm dan" data-remove="'+esc(it.downloadId)+'"'+(busy?' disabled':'')+'>'+(busy?'<span class="dg-spin"></span>':I.trash)+'Remove now</button>'+(it.fix?'<button class="dg-btn sm ok" data-fix="'+esc(it.downloadId)+'"'+(busy?' disabled':'')+'>'+(busy?'<span class="dg-spin"></span>':I.wrench)+'Fix import</button>':'')+'</div></div>';
}
function settingsCard(V,d){
  const S=d.settings,R=d.reasons;
  const sel=(k,opts,v)=>'<select class="dg-sel" data-set="'+k+'">'+opts.map(o=>'<option value="'+o[0]+'"'+(String(o[0])===String(v)?' selected':'')+'>'+esc(o[1])+'</option>').join('')+'</select>';
  const sw=(k,on)=>'<label class="dg-sw"><input type="checkbox" data-check="'+k+'"'+(on?' checked':'')+'><i></i></label>';
  const help={dangerous:'Programs or scripts (.exe, .scr, .lnk…) instead of a video. Fake releases do this.',encrypted:'SABnzbd found a password-protected archive, so it can’t be unpacked.',noVideo:'Nothing in it can be a video, or it’s only a sample.',wrongName:'Radarr or Sonarr reads the name as a different movie, show or episode than the one it was grabbed for.',notUpgrade:'Radarr or Sonarr won’t import it because your file is already as good.',importBlocked:'Radarr or Sonarr says it can’t import it for another reason.'};
  const wait={dangerous:1,encrypted:1,noVideo:1};
  return '<details class="dg-det" data-keep="set"'+(V.open.set?' open':'')+'><summary>'+I.chev+'Settings<small>'+esc(MODES[S.mode])+'</small></summary><div class="in">'
    +'<div class="dg-opt"><div class="tx"><b>When a download has a problem</b><small>“Only show me” lists problems here and removes nothing.</small></div>'+sel('mode',[['remove',MODES.remove],['report',MODES.report],['off',MODES.off]],S.mode)+'</div>'
    +'<div class="dg-opt"><div class="tx"><b>How it’s removed</b><small>Through Radarr/Sonarr, the release is blocklisted so it isn’t grabbed again, and they look for another one.</small></div>'+sel('action',[['blocklist','Blocklist and find another'],['delete','Only delete it from SABnzbd']],S.action)+'</div>'
    +'<div class="dg-opt"><div class="tx"><b>Fix imports first</b><small>When a finished download is blocked only over its name, Radarr/Sonarr are told which movie or episodes the files are and import them, instead of it being removed. Never for another movie or episode, a sample, or one that isn’t an upgrade.</small></div><label class="dg-sw"><input type="checkbox" data-fiximports'+(S.fixImports?' checked':'')+'><i></i></label></div>'
    +'<div class="dg-opt"><div class="tx"><b>Wait before removing name and import problems</b><small>Gives Radarr/Sonarr time to sort it out first. Programs, passwords and missing videos are removed straight away.</small></div>'+sel('graceMinutes',[[2,'2 minutes'],[5,'5 minutes'],[10,'10 minutes'],[15,'15 minutes'],[30,'30 minutes'],[60,'1 hour'],[120,'2 hours']],S.graceMinutes)+'</div>'
    +Object.keys(R).map(k=>'<div class="dg-opt"><div class="tx"><b>'+esc(R[k].label)+(wait[k]?'':' <span class="dg-chip" style="margin-left:4px">waits</span>')+'</b><small>'+esc(help[k]||'')+'</small></div>'+sw(k,S.checks[k])+'</div>').join('')
    +'</div></details>';
}
function logCard(V,d){
  const L=d.log||[];
  return '<details class="dg-det" data-keep="log"'+(V.open.log!==false?' open':'')+'><summary>'+I.chev+'Removed and fixed<small>'+(L.length?L.length+(L.length>=100?'+':''):'none yet')+'</small></summary><div class="in">'
    +(L.length?'<div class="dg-log">'+L.slice(0,60).map(x=>'<div class="dg-li"><span class="d'+(x.fixed?' fx':(x.ok?'':' bad'))+'"></span><div class="tx"><b>'+esc(x.what||x.title)+'</b> <span class="dg-chip'+(x.fixed?' g':(x.ok?'':' r'))+'">'+esc(x.label)+'</span>'+(x.title?'<div class="fn">'+esc(x.title)+'</div>':'')+'<div class="s">'+esc(x.detail)+'</div><div class="s">'+esc(x.note)+' · '+when(x.at)+(x.how&&x.how!=='auto'&&x.how!=='check'?' · by '+esc(x.how):'')+'</div></div></div>').join('')+'</div>'
      :'<div class="dg-how">Nothing has been removed or fixed yet.</div>')
    +'</div></details>';
}
function howCard(V){
  return '<details class="dg-det" data-keep="how"'+(V.open.how?' open':'')+'><summary>'+I.chev+'What it checks</summary><div class="in"><div class="dg-how">'
    +'<div>Only downloads that <b>Radarr or Sonarr</b> sent to SABnzbd are checked. Anything else in SABnzbd is left alone.</div>'
    +'<div><b>While it downloads:</b> the files inside (programs or scripts instead of a video, nothing that can be a video, only a sample), whether SABnzbd found a password, and whether Radarr/Sonarr read the name as the movie or episode it was grabbed for.</div>'
    +'<div><b>After it downloads:</b> what Radarr/Sonarr say when they can’t import it, such as “No files found are eligible for import” or “Unable to parse”.</div>'
    +'<div><b>Fix import:</b> when a finished download is blocked only because of its name (“matched by ID”, “unable to parse”…), Radarr/Sonarr’s Manual Import is asked what the files are. If they’re the movie or episodes that were grabbed, they’re imported, the way you would on the Manual Import screen. Otherwise it’s removed as usual.</div>'
    +'<div>Removing goes through Radarr/Sonarr, so it’s deleted from SABnzbd, that release is blocklisted, and they look for another one.</div>'
    +'</div></div></details>';
}
function paint(V){
  const B=V.body,d=V.data;
  if(!d){B.innerHTML='<div class="dg-note bad">'+I.warn+'<div>'+esc(V.err||'Couldn’t load')+'</div></div>';return;}
  const S=d.settings,L=d.last||{},items=L.flagged||[];
  let h=statusCard(d);
  if(V.msg)h+='<div class="dg-note'+(V.msgBad?' bad':'')+'">'+(V.msgBad?I.warn:I.check)+'<div>'+esc(V.msg)+'</div></div>';
  if(V.err)h+='<div class="dg-note bad">'+I.warn+'<div>'+esc(V.err)+'</div></div>';
  if(S.mode!=='off'&&d.ready.sab)h+='<div class="dg-card"><h4>'+I.warn+'Problems<small>'+(items.length?items.length:'')+'</small></h4>'+(items.length?'<div class="dg-items">'+items.map(it=>itemCard(V,it,S)).join('')+'</div>':'<div class="dg-empty">'+I.check+'No problems found'+(L.at?' at the last check':'')+'.</div>')+'</div>';
  h+=logCard(V,d)+settingsCard(V,d)+howCard(V);
  B.innerHTML=h;
  const flash=(m,bad)=>{V.msg=m;V.msgBad=!!bad;clearTimeout(V.mt);V.mt=setTimeout(()=>{V.msg='';paint(V);},8000);};
  const run=B.querySelector('[data-act=run]');
  if(run)run.onclick=async()=>{run.disabled=true;run.innerHTML='<span class="dg-spin"></span>Checking…';try{const r=await api('/api/admin/guard/run',{});d.last=r;const n=(r.flagged||[]).length;flash(n?'Found '+n+' problem'+(n>1?'s':'')+'.':'Checked '+(r.watching||0)+' download'+(r.watching===1?'':'s')+'. No problems.');}catch(e){flash(e.message,true);}load(V);};
  B.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{const id=b.dataset.remove;V.busy=id;paint(V);try{const r=await api('/api/admin/guard/remove',{downloadId:id});flash(r.note);V.open.log=true;}catch(e){flash(e.message,true);}V.busy='';load(V);});
  B.querySelectorAll('[data-fix]').forEach(b=>b.onclick=async()=>{const id=b.dataset.fix;V.busy=id;paint(V);try{const r=await api('/api/admin/guard/fix',{downloadId:id});flash(r.note);V.open.log=true;}catch(e){flash(e.message,true);}V.busy='';load(V);});
  const fi=B.querySelector('[data-fiximports]');if(fi)fi.onchange=async()=>{try{await api('/api/admin/guard/settings',{fixImports:fi.checked});}catch(e){flash(e.message,true);}load(V);};
  B.querySelectorAll('[data-ignore]').forEach(b=>b.onclick=async()=>{try{await api('/api/admin/guard/ignore',{downloadId:b.dataset.ignore});flash('Left alone. The guard won’t flag that download again.');}catch(e){flash(e.message,true);}load(V);});
  B.querySelectorAll('[data-set]').forEach(el=>el.onchange=async()=>{const b={};b[el.dataset.set]=el.dataset.set==='graceMinutes'?Number(el.value):el.value;try{await api('/api/admin/guard/settings',b);}catch(e){flash(e.message,true);}load(V);});
  B.querySelectorAll('[data-check]').forEach(el=>el.onchange=async()=>{const c={};c[el.dataset.check]=el.checked;try{await api('/api/admin/guard/settings',{checks:c});}catch(e){flash(e.message,true);}load(V);});
  B.querySelectorAll('details[data-keep]').forEach(x=>x.addEventListener('toggle',()=>{V.open[x.dataset.keep]=x.open;}));
}
/* menu entries after Radarr & Sonarr maintenance, admins only */
function install(){
  if(PHONE){
    const mon=document.getElementById('mMonitor');
    if(mon&&!document.getElementById('mGuard')){
      const b=document.createElement('button');b.id='mGuard';b.type='button';b.className=mon.className;b.textContent='🛡️ Download guard';b.style.display=mon.style.display;
      (document.getElementById('mArrCare')||document.getElementById('mPlexCare')||mon).after(b);
      b.onclick=()=>{try{const m=document.getElementById('menu');const oc=m&&window.bootstrap&&bootstrap.Offcanvas.getInstance(m);if(oc)oc.hide();}catch(_){}open();};
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }else{
    const mon=document.getElementById('openMonitor');
    if(mon&&!document.getElementById('openGuard')){
      const b=document.createElement('div');b.className='settings-btn';b.id='openGuard';b.title='Removes downloads Radarr and Sonarr can’t import from SABnzbd';b.style.display=mon.style.display;
      b.innerHTML=I.shield.replace('width="18" height="18"','width="16" height="16"')+' Download guard';
      (document.getElementById('openArrCare')||document.getElementById('openPlexCare')||mon).after(b);b.onclick=open;
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }
}
window.MediarrGuard={open};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
})();
