/*
 * MEDIARR Speed test (v2.38) — admin page on the desktop and phone sites.
 * How fast this server's internet connection is, to the closest test server and around the world.
 * Talks to /api/admin/speedtest.   MediarrSpeedTest.open()
 */
(function(){
'use strict';
if(window.MediarrSpeedTest)return;
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PHONE=!!document.getElementById('mMonitor');
const sv=(d,w)=>'<svg viewBox="0 0 24 24" width="'+(w||18)+'" height="'+(w||18)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const I={
  meter:sv('<path d="M4 18a9 9 0 1 1 16 0"/><path d="M12 14l4-5"/><circle cx="12" cy="14" r="1.2"/>'),
  x:sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  down:sv('<path d="M12 4v14M6 12l6 6 6-6"/>',15),
  up:sv('<path d="M12 20V6M6 12l6-6 6 6"/>',15),
  world:sv('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',15),
  stop:sv('<rect x="6" y="6" width="12" height="12" rx="2"/>',15),
  warn:sv('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',16),
  chev:sv('<path d="M9 6l6 6-6 6"/>',14)
};
const CSS=`.sp-back{--a:var(--gold,var(--bs-warning,#e8b04a));--p:var(--panel,var(--bs-tertiary-bg,#171b25));--p2:var(--panel2,var(--bs-secondary-bg,#1d2230));--bg:var(--bg2,var(--bs-body-bg,#12151d));--l:var(--line,var(--bs-border-color,#2a3142));--t:var(--txt,var(--bs-body-color,#e8eaf0));--m:var(--muted,var(--bs-secondary-color,#8f97a8));--g:#35c98a;--w:#f0a73a;--b:#f0625d;
  position:fixed;inset:0;z-index:9400;display:flex;justify-content:center;align-items:flex-start;padding:4vh 16px 24px;overflow-y:auto;background:rgba(6,6,10,.62);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);font-size:14px;line-height:1.45;color:var(--t);text-align:left;animation:spF .18s ease;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.sp-back *{box-sizing:border-box}
@keyframes spF{from{opacity:0}}@keyframes spR{from{opacity:0;transform:translateY(14px)}}@keyframes spS{to{transform:rotate(360deg)}}
.sp{width:100%;max-width:1000px;background:var(--bg);border:1px solid var(--l);border-radius:20px;box-shadow:0 30px 80px -20px rgba(0,0,0,.6);animation:spR .24s cubic-bezier(.2,.8,.3,1);overflow:hidden}
.sp-head{display:flex;align-items:center;gap:14px;padding:18px 20px;border-bottom:1px solid var(--l);background:radial-gradient(120% 160% at 0 0,color-mix(in srgb,var(--a) 14%,transparent),transparent 60%)}
.sp-ic{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;flex:none;color:#17130a;background:linear-gradient(140deg,color-mix(in srgb,var(--a) 80%,#fff),var(--a))}
.sp-head h3{margin:0;font-size:18px;font-weight:800;color:var(--t)}.sp-head p{margin:1px 0 0;color:var(--m);font-size:13px}
.sp-x{margin-left:auto;width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--m);display:grid;place-items:center;cursor:pointer}.sp-x:hover{background:var(--p);color:var(--t)}
.sp-body{padding:18px 20px 24px;display:grid;gap:16px}
.sp-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap}
.sp-btn:hover{border-color:var(--a)}.sp-btn.pri{background:var(--a);border-color:var(--a);color:#17130a}.sp-btn.sm{height:30px;padding:0 10px;font-size:12.5px;border-radius:8px}.sp-btn[disabled]{opacity:.5;cursor:default}.sp-btn.dan{background:var(--b);border-color:var(--b);color:#fff}.sp-btn.ok{background:var(--g);border-color:var(--g);color:#06170f}
.sp-card{border:1px solid var(--l);border-radius:16px;background:var(--p);padding:16px}.sp-card>h4{margin:0 0 12px;font-size:15px;font-weight:800;display:flex;align-items:center;gap:8px;color:var(--t)}.sp-card>h4 small{margin-left:auto;font-weight:600;color:var(--m);font-size:12.5px}
.sp-spin{width:15px;height:15px;border:2px solid var(--l);border-top-color:var(--a);border-radius:50%;animation:spS .8s linear infinite;display:inline-block;vertical-align:-3px;margin-right:7px}
.sp-chip i{width:8px;height:8px;border-radius:50%;background:var(--g)}.sp-chip i.bad{background:var(--b)}.sp-chip i.no{background:var(--l)}
.sp-chip.r{color:var(--b);border-color:color-mix(in srgb,var(--b) 45%,var(--l))}.sp-chip.w{color:var(--w);border-color:color-mix(in srgb,var(--w) 45%,var(--l))}.sp-chip.g{color:var(--g);border-color:color-mix(in srgb,var(--g) 45%,var(--l))}
.sp-note{display:flex;gap:10px;padding:11px 14px;border-radius:12px;border:1px solid var(--l);background:var(--p);color:var(--m);font-size:13px}.sp-note>svg{flex:none;margin-top:1px;color:var(--a)}.sp-note b{color:var(--t)}.sp-note.bad{border-color:color-mix(in srgb,var(--b) 45%,var(--l))}.sp-note.bad>svg{color:var(--b)}
.sp-opt{display:flex;gap:12px;align-items:center;padding:11px 0;border-top:1px solid var(--l)}.sp-opt:first-of-type{border-top:0}.sp-opt .tx{flex:1;min-width:0}.sp-opt b{display:block;color:var(--t);font-size:13.5px}.sp-opt small{color:var(--m);font-size:12.5px}
.sp-sel{height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--l);background:var(--p2);color:var(--t);font:inherit;font-size:13px;max-width:100%}
.sp-sw{position:relative;width:42px;height:24px;flex:none}.sp-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;z-index:1}.sp-sw i{position:absolute;inset:0;border-radius:99px;background:var(--l);transition:.2s}.sp-sw i:after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:.2s}.sp-sw input:checked+i{background:var(--a)}.sp-sw input:checked+i:after{transform:translateX(18px)}
details.sp-det{border:1px solid var(--l);border-radius:16px;background:var(--p)}details.sp-det>summary{list-style:none;cursor:pointer;padding:14px 16px;font-weight:800;font-size:15px;display:flex;align-items:center;gap:8px;color:var(--t)}details.sp-det>summary::-webkit-details-marker{display:none}details.sp-det>summary>svg{transition:transform .2s;color:var(--m)}details.sp-det[open]>summary>svg{transform:rotate(90deg)}details.sp-det>summary small{color:var(--m);font-weight:600;margin-left:auto;font-size:12.5px}.sp-det .in{padding:0 16px 14px}
@media (max-width:760px){.sp-back{padding:0;align-items:flex-start}.sp{border-radius:0;border:0;min-height:100%;flex:none}.sp-head{padding:14px}.sp-body{padding:14px 12px 28px;gap:12px}.sp-card{padding:14px 12px}.sp-opt{flex-wrap:wrap}.sp-opt .tx{flex:1 1 100%}.sp-opt .sp-sel{flex:1 1 100%}}
.sp button:focus-visible,.sp input:focus-visible,.sp select:focus-visible,.sp summary:focus-visible,.sp-sw input:focus-visible+i{outline:2px solid var(--a);outline-offset:2px}
.sp{--sd:#338ced;--su:#e76624}[data-theme=light] .sp,[data-bs-theme=light] .sp{--sd:#257de0;--su:#f47230}
.sp button:focus-visible,.sp select:focus-visible,.sp summary:focus-visible,.sp-plot:focus-visible{outline:2px solid var(--a);outline-offset:2px}
.sp-big{display:grid;grid-template-columns:1fr 1fr .7fr;gap:12px}.sp-big>div{padding:14px 16px;border-radius:14px;background:var(--p2);border:1px solid var(--l);min-width:0}.sp-big>div.on{border-color:var(--a)}
.sp-big .k{display:flex;align-items:center;gap:7px;color:var(--m);font-size:13px;font-weight:700}.sp-big .k i{width:10px;height:10px;border-radius:3px}.sp-big .v{color:var(--t);font-size:36px;font-weight:800;line-height:1.15;margin-top:4px;white-space:nowrap;font-variant-numeric:tabular-nums}.sp-big .v small{font-size:15px;font-weight:700;color:var(--m);margin-left:5px}.sp-big .s{color:var(--m);font-size:12.5px;min-height:18px}
.sp-bar{height:6px;border-radius:99px;background:var(--p2);overflow:hidden;margin:14px 0 8px}.sp-bar i{display:block;height:100%;background:var(--a);border-radius:99px;transition:width .3s}
.sp-line{color:var(--m);font-size:13.5px;margin-top:12px}.sp-line b{color:var(--t)}.sp-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;align-items:center}
.sp-t{width:100%;border-collapse:collapse;font-size:13.5px}.sp-t th{text-align:left;color:var(--m);font-weight:700;font-size:12px;padding:0 10px 8px 0;white-space:nowrap}.sp-t td{padding:9px 10px 9px 0;border-top:1px solid var(--l);color:var(--t);vertical-align:middle}.sp-t td:last-child,.sp-t th:last-child{padding-right:0}.sp-t td:not(.n){overflow-wrap:anywhere}.sp-t .nr{display:none}.sp-t small{display:block;color:var(--m);font-size:12px}.sp-t .n{white-space:nowrap;font-variant-numeric:tabular-nums}.sp-t .bad{color:var(--m)}
.sp-m{display:flex;align-items:center;gap:8px;min-width:0}.sp-m .tr{flex:1;min-width:50px;height:10px}.sp-m .tr i{display:block;height:100%;min-width:3px;border-radius:0 4px 4px 0}.sp-m span{flex:none;width:80px;font-variant-numeric:tabular-nums;white-space:nowrap}
.sp-key{display:flex;gap:16px;color:var(--m);font-size:12.5px;margin-bottom:6px}.sp-key i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:6px;vertical-align:3px}
.sp-plot{position:relative;display:block;width:100%;border-radius:8px}.sp-plot svg{display:block;width:100%;height:190px;overflow:visible}.sp-plot text{fill:var(--m);font-size:11.5px;font-family:inherit}
.sp-tip{position:absolute;top:0;pointer-events:none;background:var(--bg);border:1px solid var(--l);border-radius:10px;padding:8px 11px;font-size:12.5px;color:var(--m);box-shadow:0 8px 24px -8px rgba(0,0,0,.5);white-space:nowrap;z-index:2}.sp-tip b{color:var(--t);font-variant-numeric:tabular-nums}.sp-tip i{display:inline-block;width:12px;height:3px;border-radius:2px;margin-right:6px;vertical-align:3px}
.sp-scroll{max-height:380px;overflow:auto;overscroll-behavior:contain}
@media (max-width:760px){.sp-big{grid-template-columns:1fr 1fr;gap:8px}.sp-big>div{padding:12px}.sp-big>div:last-child{grid-column:1/-1}.sp-big .v{font-size:27px}.sp-act .sp-btn{flex:1 1 auto}.sp-w td:nth-child(2),.sp-w th:nth-child(2){display:none}.sp-m{display:block}.sp-m .tr{height:7px;margin-bottom:3px}.sp-m span{width:auto}.sp-t .far{display:none}.sp-t .nr{display:block}.sp-t td{padding-right:8px}.sp-t td.n:first-child{white-space:normal}}
`;
async function api(url,body,method){
  const r=await fetch('/api/admin/speedtest'+url,{method:method||(body?'POST':'GET'),credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  let j={};try{j=await r.json();}catch(_){}
  if(!r.ok)throw new Error(j.message||('HTTP '+r.status));return j;
}
const parts=v=>v==null?['–','']:v>=1000?[(v/1000).toFixed(2),'Gbps']:v>=100?[Math.round(v)+'','Mbps']:v>=10?[v.toFixed(1),'Mbps']:[v.toFixed(2),'Mbps'];
const spd=v=>parts(v).join(' ').trim();
const ms=v=>v==null||v<0?'–':v<10?v.toFixed(1)+' ms':Math.round(v)+' ms';
const size=b=>b>=1e9?(b/1e9).toFixed(1)+' GB':Math.round(b/1e6)+' MB';
const when=t=>new Date(t).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
let cssDone=false,cur=null;
function open(){
  if(cur&&cur.el.isConnected)return cur;
  if(!cssDone){const s=document.createElement('style');s.id='spStyle';s.textContent=CSS;document.head.appendChild(s);cssDone=true;}
  const back=document.createElement('div');back.className='sp-back';back.id='speedTest';
  back.innerHTML='<div class="sp" role="dialog" aria-modal="true" aria-label="Speed test"><div class="sp-head"><div class="sp-ic">'+I.meter+'</div><div><h3>Speed test</h3><p>How fast this server’s internet connection is</p></div><button class="sp-x" aria-label="Close">'+I.x+'</button></div><div class="sp-body"></div></div>';
  (document.querySelector('.modal.show')||document.body).appendChild(back);
  const V={el:back,body:back.querySelector('.sp-body'),d:null,err:'',open:{},servers:null,sure:false,sig:''};
  const close=()=>{clearTimeout(V.timer);back.remove();window.removeEventListener('keydown',key,true);cur=null;};
  const key=e=>{if(e.key==='Escape'&&back.isConnected){e.stopPropagation();e.preventDefault();close();}};
  window.addEventListener('keydown',key,true);
  back.addEventListener('mousedown',e=>{V.down=e.target===back;});
  back.addEventListener('click',e=>{if(e.target===back&&V.down)close();});
  back.querySelector('.sp-x').onclick=close;
  cur=V;V.body.innerHTML='<div class="sp-note"><span class="sp-spin"></span>One moment…</div>';load(V);return V;
}
async function load(V){
  clearTimeout(V.timer);
  try{const was=V.d&&V.d.running;V.d=await api('');V.lost=0;if(was&&!V.d.running&&V.servers)loadServers(V);}catch(e){V.lost=(V.lost||0)+1;if(!V.d)V.err=e.message;}
  if(!V.el.isConnected)return;
  paint(V);
  if(V.d&&V.d.running)V.timer=setTimeout(()=>load(V),V.lost?2000:400);
}
async function loadServers(V){try{V.servers=(await api('/servers')).servers;}catch(e){V.err=e.message;}if(V.el.isConnected)paint(V);}
const PHASE={servers:'Getting the list of test servers…',survey:'Finding out which servers are closest…',ping:'Measuring the response time…',down:'Measuring the download speed…',up:'Measuring the upload speed…'};

/* the big numbers: live while testing, otherwise the last result */
function top(V){
  const R=V.d.running,main=V.d.history.find(h=>h.kind!=='world'),one=main&&main.results[0];
  const live=R&&R.kind!=='ping'&&!['servers','survey'].includes(R.phase),s=live?R.sofar||{}:R&&R.kind!=='ping'?{}:one||{};
  const down=live&&R.phase==='down'?R.mbps:s.down,up=live&&R.phase==='up'?R.mbps:s.up,srv=live?R.server:R&&R.kind!=='ping'?null:one&&one.server;
  const box=(k,label,v,color,on,sub)=>{const p=k==='ping'?(v==null?['–','']:[v<10?v.toFixed(1):Math.round(v),'ms']):parts(v);return '<div class="'+(on?'on':'')+'"><div class="k">'+(color?'<i style="background:var('+color+')"></i>':'')+label+'</div><div class="v">'+p[0]+(p[1]?'<small>'+p[1]+'</small>':'')+'</div><div class="s">'+sub+'</div></div>';};
  let h='<div class="sp-card"><div class="sp-big">'
    +box('down','Download',down,'--sd',live&&R.phase==='down','')+box('up','Upload',up,'--su',live&&R.phase==='up',srv&&up==null&&!live&&one&&!one.error?'This server only tests downloads':'')
    +box('ping','Ping',s.ping,'',live&&R.phase==='ping',s.jitter!=null?'varies by '+ms(s.jitter):'')+'</div>';
  if(R){
    const step={servers:0,survey:.06,ping:.1,down:.1,up:.55}[R.phase]||0,span={survey:.06,down:.45,up:.45}[R.phase]||0;
    let pct=R.kind==='ping'?R.part:R.phase==='survey'?R.part*.06:step+R.part*span;if(R.kind==='world'&&R.of)pct=.06+(R.n-1+pct)/R.of*.94;
    h+='<div class="sp-bar"><i style="width:'+Math.max(2,Math.min(100,pct*100)).toFixed(1)+'%"></i></div><div class="sp-line" style="margin-top:0" role="status">'+(R.kind==='world'&&R.of?'<b>'+R.n+' of '+R.of+'</b> · ':'')+PHASE[R.phase]+(R.server?' <b>'+esc(R.server.name)+'</b>':'')+'</div>';
  }else if(one){
    const n=Math.floor((one.up||0)*.8/10);
    h+='<div class="sp-line">'+esc(when(main.at))+' · to <b>'+esc(one.server.name)+'</b> · '+size(one.bytes)+' used'+(one.error?' · '+esc(one.error):'')+'</div>'
      +(one.up!=null&&main.kind==='quick'?'<div class="sp-line" style="margin-top:4px">'+(n?'Your upload is enough for about <b>'+n.toLocaleString()+'</b> '+(n===1?'person':'people')+' watching 1080p from outside your home at the same time (10 Mbps each).':'Your upload is low for watching 1080p from outside your home (about 10 Mbps per person). A lower quality will play better.')+'</div>':'');
  }else h+='<div class="sp-line">Not tested yet.</div>';
  h+='<div class="sp-act">'+(R?'<button class="sp-btn" data-stop>'+I.stop+'Stop</button>':'<button class="sp-btn pri" data-run="quick">'+I.meter.replace(/18/g,'15')+'Test my connection</button><button class="sp-btn" data-run="world">'+I.world+'Test around the world</button>')+'</div>'
    +'<div class="sp-line" style="font-size:12.5px">The first takes about 25 seconds, around the world about two minutes. A test uses the whole connection, so streams and downloads can slow down meanwhile. On a fast line it uses up to 3 GB, around the world up to about 6 GB.</div></div>';
  return h;
}
function meters(r,max){
  const m=(v,c,none)=>v==null?'<span class="bad">'+none+'</span>':'<div class="sp-m"><div class="tr"><i style="width:'+Math.max(1,v/max*100).toFixed(1)+'%;background:var('+c+')"></i></div><span>'+spd(v)+'</span></div>';
  return '<td style="width:29%">'+m(r.down,'--sd','–')+'</td><td style="width:29%">'+m(r.up,'--su',r.down!=null&&!r.error?'Not offered':'–')+'</td>';
}
function world(V){
  const R=V.d.running,run=R&&R.kind==='world',h=V.d.history.find(x=>x.kind==='world'),l=run?R.results:h?h.results:[];
  if(!l.length&&!run)return '';
  const max=Math.max(1,...l.flatMap(r=>[r.down||0,r.up||0]));
  return '<div class="sp-card"><h4>'+I.world+'Around the world<small>'+(run?'testing…':esc(when(h.at)))+'</small></h4><table class="sp-t sp-w"><thead><tr><th>Where</th><th>Ping</th><th>Download</th><th>Upload</th></tr></thead><tbody>'
    +l.map(r=>'<tr><td><b>'+esc(r.server.region)+'</b><small>'+esc(r.server.name)+'</small>'+(r.error?'<small>'+esc(r.error)+'</small>':'')+'</td><td class="n">'+ms(r.ping)+'</td>'+meters(r,max)+'</tr>').join('')+'</tbody></table>'
    +'<div class="sp-line" style="font-size:12.5px">The closest server that answered in each part of the world. Slower speeds far away are normal: distance slows every connection down.</div></div>';
}

/* results over time: one line for download, one for upload */
const series=V=>V.d.history.filter(h=>h.kind==='quick'&&h.results[0]&&h.results[0].down!=null).slice(0,100).reverse();
function nice(max){const p=10**Math.floor(Math.log10(max)),s=[1,2,2.5,5,10].map(x=>x*p).find(x=>x*4>=max)||max/4;return s;}
function history(V){
  const all=V.d.history;if(!all.length)return '';
  const l=series(V);
  return '<div class="sp-card"><h4>History<small>'+all.length+(all.length===200?'+':'')+' test'+(all.length===1?'':'s')+'</small></h4>'
    +(l.length>1?'<div class="sp-key"><span><i style="background:var(--sd)"></i>Download</span><span><i style="background:var(--su)"></i>Upload</span><span style="margin-left:auto">Tests to the closest server</span></div><div class="sp-plot" tabindex="0" role="img" aria-label="Download and upload speed over the last '+l.length+' tests. The table below has every value."></div>':'')
    +'<details class="sp-det" data-keep="hist" style="margin-top:12px"'+(V.open.hist?' open':'')+'><summary>'+I.chev+'All results</summary><div class="in"><div class="sp-scroll"><table class="sp-t"><thead><tr><th>When</th><th class="far">Server</th><th>Ping</th><th>Download</th><th>Upload</th></tr></thead><tbody>'
    +all.flatMap(h=>h.results.map(r=>'<tr><td class="n">'+esc(when(h.at))+(h.who==='automatic'?'<small>automatic</small>':'')+'<small class="nr" style="white-space:normal">'+esc(r.server.name)+'</small></td><td class="far">'+esc(r.server.name)+(r.error?'<small>'+esc(r.error)+'</small>':'')+'</td><td class="n">'+ms(r.ping)+'</td><td class="n">'+spd(r.down)+'</td><td class="n">'+spd(r.up)+'</td></tr>')).join('')
    +'</tbody></table></div><div class="sp-act"><button class="sp-btn sm'+(V.sure?' dan':'')+'" data-clear>'+(V.sure?'Clear it all?':'Clear history')+'</button></div></div></details></div>';
}
function plot(V,el){
  const l=series(V),W=Math.max(260,el.clientWidth),H=190,L=52,Rr=12,T=8,B=24,max0=Math.max(1,...l.flatMap(h=>[h.results[0].down||0,h.results[0].up||0])),st=nice(max0),max=st*Math.ceil(max0/st);
  const giga=max>=1000,lab=v=>giga?(+(v/1000).toFixed(2))+' Gbps':(+v.toFixed(2))+(v===max?' Mbps':''),t0=l[0].at,t1=l[l.length-1].at,x=h=>L+(W-L-Rr)*(t1>t0?(h.at-t0)/(t1-t0):.5),y=v=>T+(H-T-B)*(1-v/max);
  const pts=k=>{const o=[];let seg=[];l.forEach(h=>{const v=h.results[0][k];if(v==null){if(seg.length)o.push(seg);seg=[];}else seg.push([x(h),y(v)]);});if(seg.length)o.push(seg);return o;};
  const line=(k,c)=>pts(k).map(s=>'<path d="M'+s.map(p=>p[0].toFixed(1)+' '+p[1].toFixed(1)).join('L')+'" fill="none" stroke="var('+c+')" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>'+(l.length<=30?s.map(p=>'<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="4" fill="var('+c+')" stroke="var(--p)" stroke-width="2"/>').join(''):'')).join('');
  let g='';for(let v=0;v<=max+1e-6;v+=st)g+='<line x1="'+L+'" x2="'+(W-Rr)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="var(--l)"/><text x="'+(L-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+lab(v).replace(/ Mbps| Gbps/,'')+'</text>';
  const day=t=>new Date(t).toLocaleDateString([],{month:'short',day:'numeric'}),same=day(t0)===day(t1),fmt=t=>same?new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):day(t);
  el.innerHTML='<svg viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" aria-hidden="true">'+g+'<text x="'+L+'" y="'+(H-4)+'">'+esc(fmt(t0))+'</text><text x="'+(W-Rr)+'" y="'+(H-4)+'" text-anchor="end">'+esc(fmt(t1))+'</text><text x="'+((W+L)/2)+'" y="'+(H-4)+'" text-anchor="middle">'+(giga?'Gbps':'Mbps')+'</text><line class="ch" y1="'+T+'" y2="'+(H-B)+'" stroke="var(--m)" stroke-dasharray="3 3" style="display:none"/>'+line('down','--sd')+line('up','--su')+'</svg><div class="sp-tip" style="display:none"></div>';
  const ch=el.querySelector('.ch'),tip=el.querySelector('.sp-tip');let at=-1;
  const show=i=>{at=i;const h=l[i],r=h.results[0],px=x(h)/W*el.clientWidth;ch.style.display='';ch.setAttribute('x1',x(h));ch.setAttribute('x2',x(h));tip.style.display='';tip.textContent='';
    const add=(c,v,t)=>{const d=document.createElement('div');if(c){const k=document.createElement('i');k.style.background='var('+c+')';d.append(k);}if(v){const b=document.createElement('b');b.textContent=v+' ';d.append(b);}d.append(t);tip.append(d);};
    add('',null,when(h.at));add('--sd',spd(r.down),'download');add('--su',spd(r.up),'upload');add('',ms(r.ping),'ping');add('',null,r.server.name);
    const w=tip.offsetWidth;tip.style.left=Math.max(0,Math.min(el.clientWidth-w,px+(px>el.clientWidth/2?-w-12:12)))+'px';};
  const hide=()=>{at=-1;ch.style.display='none';tip.style.display='none';};
  el.onpointermove=el.onpointerdown=e=>{const px=(e.clientX-el.getBoundingClientRect().left)/el.clientWidth*W;let b=0;l.forEach((h,i)=>{if(Math.abs(x(h)-px)<Math.abs(x(l[b])-px))b=i;});show(b);};
  el.onpointerleave=hide;el.onblur=hide;el.onfocus=()=>{if(at<0&&el.matches(':focus-visible'))show(l.length-1);};
  el.onkeydown=e=>{const d={ArrowLeft:-1,ArrowRight:1}[e.key];if(d){e.preventDefault();show(Math.max(0,Math.min(l.length-1,(at<0?l.length-1:at)+d)));}};
}
function servers(V){
  const S=V.servers,busy=!!V.d.running;
  const order=S?[...S].sort((a,b)=>{const k=x=>x.ping==null?1e6:x.ping<0?1e7:x.ping;return k(a)-k(b)||a.name.localeCompare(b.name);}):[];
  return '<details class="sp-det" data-keep="srv"'+(V.open.srv?' open':'')+'><summary>'+I.chev+'Choose a test server'+(S?'<small>'+S.length+'</small>':'')+'</summary><div class="in">'
    +(!S?'<div class="sp-line"><span class="sp-spin"></span>Loading…</div>':'<div class="sp-act" style="margin:0 0 12px"><button class="sp-btn sm" data-run="ping"'+(busy?' disabled':'')+'>Check all pings</button><span class="sp-line" style="margin:0">Closest first. The ping is how long an answer takes.</span></div><div class="sp-scroll"><table class="sp-t"><thead><tr><th>Server</th><th class="far">Region</th><th>Ping</th><th></th></tr></thead><tbody>'
      +order.map(x=>'<tr><td>'+esc(x.name)+'<small>'+esc(x.by)+(x.upload?'':(x.by?' · ':'')+'download only')+'</small></td><td class="far">'+esc(x.region)+'</td><td class="n">'+(x.ping==null?'–':x.ping<0?'No answer':ms(x.ping))+'</td><td style="text-align:right"><button class="sp-btn sm" data-one="'+esc(x.id)+'" aria-label="Test '+esc(x.name)+'"'+(busy?' disabled':'')+'>Test</button></td></tr>').join('')+'</tbody></table></div>')+'</div></details>';
}
function paint(V){
  const B=V.body,d=V.d;
  if(!d){B.innerHTML='<div class="sp-note bad">'+I.warn+'<div>'+esc(V.err||'Couldn’t load')+'</div></div>';return;}
  const R=d.running,err=V.err||(!R&&d.last&&d.last.error&&(!d.history[0]||d.last.at>d.history[0].at)?d.last.error:'');
  const head=(V.lost>2?'<div class="sp-note">'+I.warn+'<div>MEDIARR isn’t answering right now. Trying again…</div></div>':'')+(err?'<div class="sp-note bad" role="alert">'+I.warn+'<div>'+esc(err)+'</div></div>':'')+top(V)+world(V);
  // while a test runs only the numbers change: leave the rest alone, so nothing jumps while someone reads it
  const sig=JSON.stringify([!!R,d.history.length,d.history[0]&&d.history[0].id,d.schedule,V.sure,V.servers&&V.servers.map(s=>s.ping),V.w=B.clientWidth]);
  if(!B.querySelector('[data-live]')||sig!==V.sig){
    V.sig=sig;const sc=[...B.querySelectorAll('.sp-scroll')].map(e=>e.scrollTop),f=document.activeElement,fs=f&&B.contains(f)&&['data-run','data-one','data-sched','data-clear'].filter(a=>f.hasAttribute(a)).map(a=>'['+a+'="'+f.getAttribute(a)+'"]')[0];
    B.innerHTML='<div data-live style="display:grid;gap:14px"></div>'+history(V)+servers(V)
      +'<div class="sp-card"><div class="sp-opt" style="padding:0"><span class="tx"><b>Test automatically</b><small>Builds up the history. Waits while someone is playing or downloading through MEDIARR.</small></span><select class="sp-sel" data-sched aria-label="Test automatically">'+[['off','Off'],['6h','Every 6 hours'],['daily','Every day'],['weekly','Every week']].map(o=>'<option value="'+o[0]+'"'+(d.schedule===o[0]?' selected':'')+'>'+o[1]+'</option>').join('')+'</select></div></div>'
      +'<div class="sp-line" style="margin:0;font-size:12.5px">Test servers are LibreSpeed’s public ones, run by volunteers and hosting companies, and Vultr’s test files for places they don’t cover. They see this server’s public IP address, as any website does.</div>';
    const ns=B.querySelectorAll('.sp-scroll');if(ns.length===sc.length)ns.forEach((e,i)=>{e.scrollTop=sc[i];});
    const p=B.querySelector('.sp-plot');if(p)plot(V,p);
    B.querySelectorAll('details[data-keep]').forEach(x=>x.addEventListener('toggle',()=>{V.open[x.dataset.keep]=x.open;if(x.dataset.keep==='srv'&&x.open&&!V.servers)loadServers(V);}));
    B.querySelector('[data-sched]').onchange=async e=>{try{V.d=await api('/settings',{schedule:e.target.value});V.err='';}catch(x){V.err=x.message;}paint(V);};
    const c=B.querySelector('[data-clear]');if(c)c.onclick=async()=>{if(!V.sure){V.sure=true;paint(V);setTimeout(()=>{if(V.sure&&V.el.isConnected){V.sure=false;paint(V);}},5000);return;}V.sure=false;try{V.d=await api('/history',null,'DELETE');}catch(x){V.err=x.message;}paint(V);};
    B.querySelectorAll('[data-one]').forEach(b=>b.onclick=()=>go(V,'one',b.dataset.one));
    if(fs){const n=B.querySelector(fs);if(n)n.focus({preventScroll:true});}
  }
  B.querySelector('[data-live]').innerHTML=head;
  B.querySelectorAll('[data-run]').forEach(b=>b.onclick=()=>go(V,b.dataset.run));
  const s=B.querySelector('[data-stop]');if(s)s.onclick=async()=>{s.disabled=true;try{await api('/stop',{});}catch(e){V.err=e.message;}load(V);};
}
async function go(V,kind,server){
  V.err='';V.body.querySelectorAll('[data-run],[data-one]').forEach(b=>b.disabled=true);
  try{V.d=await api('/run',{kind,server});if(kind!=='ping')V.el.scrollTop=0;}catch(e){V.err=e.message;V.sig='';}
  load(V);
}

/* menu entries after Indexers, admins only */
function install(){
  if(PHONE){
    const mon=document.getElementById('mMonitor');
    if(mon&&!document.getElementById('mSpeedTest')){
      const b=document.createElement('button');b.id='mSpeedTest';b.type='button';b.className=mon.className;b.textContent='⚡ Speed test';b.style.display=mon.style.display;
      (document.getElementById('mIndexers')||mon).after(b);
      b.onclick=()=>{try{const m=document.getElementById('menu');const oc=m&&window.bootstrap&&bootstrap.Offcanvas.getInstance(m);if(oc)oc.hide();}catch(_){}open();};
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }else{
    const mon=document.getElementById('openMonitor');
    if(mon&&!document.getElementById('openSpeedTest')){
      const b=document.createElement('div');b.className='settings-btn';b.id='openSpeedTest';b.title='How fast this server’s internet connection is';b.style.display=mon.style.display;
      b.innerHTML=I.meter.replace('width="18" height="18"','width="16" height="16"')+' Speed test';
      (document.getElementById('openIndexers')||mon).after(b);b.onclick=open;
      new MutationObserver(()=>{b.style.display=mon.style.display;}).observe(mon,{attributes:true,attributeFilter:['style']});
    }
  }
}
window.MediarrSpeedTest={open};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
})();
