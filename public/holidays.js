/*
 * MEDIARR holidays (v2.26): the holidays the search can browse, shared by the desktop and phone sites.
 * Each holiday is a set of TMDB keywords (looked up by name once, then remembered), so a holiday search is a
 * TMDB "discover" by keyword: the same kind of search as Genre and Studio.
 *   MediarrHolidays.list(now)            holidays, the next one first, with when they are
 *   MediarrHolidays.match(text)          holidays matching what was typed ("xmas", "4th of july", "halloween movies")
 *   MediarrHolidays.keywordIds(id, tmdb) TMDB keyword ids for a holiday (tmdb = the page's TMDB helper)
 *   MediarrHolidays.discover(type, ids, page, {sort, year})  the TMDB discover path (sort: popular, imdb, rated, new)
 *   MediarrHolidays.imdbRatings(['movie:603',…], onProgress)  IMDb ratings (2.28)
 */
(function(){
'use strict';
if(window.MediarrHolidays)return;
const DAY=86400000;
const nth=(y,m,dow,n)=>{const d=new Date(y,m,1);const add=(dow-d.getDay()+7)%7;return new Date(y,m,1+add+7*(n-1));};   // n-th weekday of a month
function easter(y){   // Anonymous Gregorian algorithm
  const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),mo=Math.floor((h+l-7*m+114)/31),da=((h+l-7*m+114)%31)+1;
  return new Date(y,mo-1,da);
}
// date(y): the day it falls on that year. Holidays that follow the lunar or Hebrew calendar have no fixed
// date here; `around` is the month they usually fall in, used only to order the list.
const H=[
  {id:'newyear',name:'New Year’s',icon:'🎆',date:y=>new Date(y,0,1),eve:true,aliases:['new year','new years','new year’s eve','new years eve','nye','new year eve','ball drop'],keywords:['new year\'s eve','new year\'s day','new year','new year\'s party','new year\'s resolution']},
  {id:'lunar',name:'Lunar New Year',icon:'🧧',around:1,aliases:['lunar new year','chinese new year','tet','seollal','spring festival'],keywords:['chinese new year','lunar new year']},
  {id:'valentine',name:'Valentine’s Day',icon:'💘',date:y=>new Date(y,1,14),aliases:['valentine','valentines','valentine’s','valentines day','vday','v-day'],keywords:['valentine\'s day']},
  {id:'stpatrick',name:'St. Patrick’s Day',icon:'☘️',date:y=>new Date(y,2,17),aliases:['st patrick','st patricks','st. patrick’s','saint patrick','saint patricks','paddy','paddys day'],keywords:['saint patrick\'s day','st. patrick\'s day']},
  {id:'easter',name:'Easter',icon:'🐣',date:easter,aliases:['easter','easter bunny','easter sunday'],keywords:['easter','easter bunny','easter sunday']},
  {id:'mother',name:'Mother’s Day',icon:'💐',date:y=>nth(y,4,0,2),aliases:['mother','mothers day','mother’s day','moms day','mom'],keywords:['mother\'s day']},
  {id:'father',name:'Father’s Day',icon:'👔',date:y=>nth(y,5,0,3),aliases:['father','fathers day','father’s day','dads day','dad'],keywords:['father\'s day']},
  {id:'july4',name:'Fourth of July',icon:'🎇',date:y=>new Date(y,6,4),aliases:['fourth of july','4th of july','july 4','july 4th','july fourth','independence day','4th july'],keywords:['independence day','fourth of july','4th of july','july 4th']},
  {id:'halloween',name:'Halloween',icon:'🎃',date:y=>new Date(y,9,31),aliases:['halloween','hallowe’en','spooky','spooky season','trick or treat','trick-or-treat','all hallows eve'],keywords:['halloween','halloween party','trick or treating','halloween costume','jack-o\'-lantern']},
  {id:'dayofdead',name:'Day of the Dead',icon:'💀',date:y=>new Date(y,10,1),aliases:['day of the dead','dia de los muertos','día de muertos','dia de muertos'],keywords:['day of the dead','dia de los muertos','día de muertos']},
  {id:'diwali',name:'Diwali',icon:'🪔',around:10,aliases:['diwali','deepavali','festival of lights'],keywords:['diwali']},
  {id:'thanksgiving',name:'Thanksgiving',icon:'🦃',date:y=>nth(y,10,4,4),aliases:['thanksgiving','turkey day','thanks giving'],keywords:['thanksgiving','thanksgiving dinner']},
  {id:'hanukkah',name:'Hanukkah',icon:'🕎',around:11,aliases:['hanukkah','chanukah','hanukah','chanukkah','festival of lights'],keywords:['hanukkah','chanukah']},
  {id:'christmas',name:'Christmas',icon:'🎄',date:y=>new Date(y,11,25),aliases:['christmas','xmas','x-mas','x mas','christmas eve','santa','santa claus','holiday movies','holiday','noel','yuletide','yule'],keywords:['christmas','christmas eve','christmas party','christmas tree','santa claus','christmas carol','christmas spirit','christmas present','christmas morning','christmas holiday']},
  {id:'kwanzaa',name:'Kwanzaa',icon:'🕯️',date:y=>new Date(y,11,26),aliases:['kwanzaa'],keywords:['kwanzaa']}
];
const norm=s=>String(s||'').toLowerCase().replace(/[’`]/g,'\'').replace(/[^a-z0-9' -]+/g,' ').replace(/\b(movies?|films?|shows?|specials?|tv|series|themed|holiday movies?)\b/g,m=>m==='holiday movies'?m:'').replace(/\s+/g,' ').trim();
function nextDate(h,now){
  if(!h.date)return null;
  const t=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  let d=h.date(t.getFullYear());
  if(d<t)d=h.date(t.getFullYear()+1);
  return d;
}
function list(now){
  now=now||new Date();
  const t=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const out=H.map(h=>{
    const d=nextDate(h,now);
    let days=d?Math.round((d-t)/DAY):null;
    // New Year’s: count down to the eve
    if(h.eve&&d)days=Math.max(0,days-1);
    let order=days;
    if(order==null){ let mid=new Date(t.getFullYear(),h.around,15); if(mid<t)mid=new Date(t.getFullYear()+1,h.around,15); order=Math.round((mid-t)/DAY); }
    return {id:h.id,name:h.name,icon:h.icon,date:d,daysAway:days,order,
      when:d?(days===0?'Today':days===1?'Tomorrow':days<45?'In '+days+' days':d.toLocaleDateString([], {month:'short',day:'numeric'})):'Around '+new Date(2000,h.around,1).toLocaleDateString([], {month:'long'}),
      soon:days!=null&&days<=45};
  });
  out.sort((a,b)=>a.order-b.order);
  return out;
}
function match(text){
  const q=norm(text); if(q.length<2)return [];
  const hits=[];
  for(const h of H){
    const names=[norm(h.name)].concat(h.aliases.map(norm));
    let score=0;
    for(const n of names){ if(n===q)score=Math.max(score,3); else if(n.startsWith(q)||q.startsWith(n+' '))score=Math.max(score,2); else if(q.length>=3&&n.split(' ').some(w=>w.startsWith(q)))score=Math.max(score,1); }
    if(score)hits.push({h,score});
  }
  hits.sort((a,b)=>b.score-a.score);
  return hits.map(x=>x.h.id);
}
/* exactly one holiday, when what was typed clearly means it ("xmas", "halloween movies") */
function exact(text){
  const q=norm(text); if(q.length<3)return null;
  const ids=[];
  for(const h of H){ if([norm(h.name)].concat(h.aliases.map(norm)).some(n=>n===q))ids.push(h.id); }
  return ids.length===1?ids[0]:null;
}
const KEY='mediarr.holidayKeywords.v1';
let cache=null;
function readCache(){ if(cache)return cache; try{cache=JSON.parse(localStorage.getItem(KEY)||'{}')||{};}catch(_){cache={};} return cache; }
function writeCache(){ try{localStorage.setItem(KEY,JSON.stringify(cache));}catch(_){} }
async function keywordIds(id,tmdb){
  const h=H.find(x=>x.id===id); if(!h)return [];
  const c=readCache();
  if(c[id]&&c[id].ids&&c[id].ids.length&&Date.now()-c[id].at<30*DAY)return c[id].ids;
  const found=new Set();
  await Promise.all(h.keywords.map(async k=>{
    try{
      const r=await tmdb('/search/keyword?query='+encodeURIComponent(k)+'&page=1');
      const want=norm(k);
      for(const x of (r&&r.results)||[])if(norm(x.name)===want)found.add(x.id);
    }catch(_){}
  }));
  const ids=[...found];
  if(ids.length){c[id]={ids,at:Date.now()};writeCache();}
  return ids;
}
function discover(type,ids,page,o){
  o=o||{};
  const movie=type==='movie';
  let p='/discover/'+type+'?include_adult=false&page='+(page||1)+'&with_keywords='+encodeURIComponent(ids.join('|'));
  if(o.sort==='rated')p+='&sort_by=vote_average.desc&vote_count.gte='+(movie?150:60);
  // IMDb rating: TMDB has no IMDb scores, so take the best-known titles (most votes) and rank those by IMDb
  else if(o.sort==='imdb')p+='&sort_by=vote_count.desc&vote_count.gte='+(movie?50:20);
  else if(o.sort==='new'){const today=new Date().toISOString().slice(0,10);p+=(movie?'&sort_by=primary_release_date.desc&primary_release_date.lte=':'&sort_by=first_air_date.desc&first_air_date.lte=')+today+'&vote_count.gte=5';}
  else p+='&sort_by=popularity.desc';
  if(o.family)p+=movie?'&with_genres=10751':'&with_genres=10751|10762';
  if(o.year&&o.year!=='all')p+=movie?'&primary_release_year='+o.year:'&first_air_date_year='+o.year;
  return p;
}
/* IMDb ratings for TMDB titles, through MEDIARR (/api/imdb-ratings), remembered for this visit.
   keys like 'movie:603' / 'tv:1399'; onProgress(done,total). Resolves to {key:rating|null} */
const imdbMem=new Map();
async function imdbRatings(keys,onProgress){
  const want=[...new Set(keys)].filter(k=>!imdbMem.has(k));
  let done=keys.length-want.length;
  for(let i=0;i<want.length;i+=25){
    const part=want.slice(i,i+25);
    try{
      const r=await fetch('/api/imdb-ratings?ids='+encodeURIComponent(part.join(',')),{credentials:'same-origin'});
      const j=r.ok?await r.json():{};
      part.forEach(k=>{const v=j.ratings&&j.ratings[k];if(v!==undefined&&v!==null)imdbMem.set(k,v.rating);});
    }catch(_){}
    done+=part.length; if(onProgress)onProgress(Math.min(done,keys.length),keys.length);
  }
  const out={};keys.forEach(k=>{out[k]=imdbMem.has(k)?imdbMem.get(k):null;});return out;
}
/* the sort picked last time, for every holiday */
const SORTS=[['popular','Most popular'],['imdb','IMDb rating'],['rated','TMDB rating'],['new','Newest']];
function savedSort(){try{const v=localStorage.getItem('mediarr.holidaySort');return SORTS.some(s=>s[0]===v)?v:'popular';}catch(_){return 'popular';}}
function saveSort(v){try{localStorage.setItem('mediarr.holidaySort',v);}catch(_){}}
const get=id=>{const h=H.find(x=>x.id===id);return h?{id:h.id,name:h.name,icon:h.icon}:null;};
window.MediarrHolidays={list,match,exact,keywordIds,discover,imdbRatings,SORTS,savedSort,saveSort,get,all:H.map(h=>h.id)};
})();
