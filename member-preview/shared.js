const memberStorage = window.TecIOS?.storage || {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key)
};
const $=selector=>document.querySelector(selector);
const icons={members:'<circle cx="9" cy="7" r="3"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 4 5v2"/>',home:'<path d="m3 10 9-7 9 7M5 9v12h5v-7h4v7h5V9"/>',events:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18M7 15h2m3 0h2m-7 3h2"/>',garage:'<path d="m3 10 9-6 9 6v11H3V10Zm3 11v-9h12v9M7 15h10m-10 3h10"/>',photos:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 6-5 4 3 4-5 4 5"/>',pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/>'};
icons.merch='<path d="m8 4-5 3 2 5 3-1v9h8v-9l3 1 2-5-5-3a4 4 0 0 1-8 0Z"/>';
icons.memberPerks='<path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4V7Z"/><path d="m12 9 .9 1.9 2.1.3-1.5 1.5.4 2.1-1.9-1-1.9 1 .4-2.1-1.5-1.5 2.1-.3Z"/>';
icons.garageSale='<path d="M3 4h9l9 9-8 8-10-10V4Z"/><circle cx="8" cy="8" r="1.2"/>';
icons.cruise='<path d="m7 21 3-18m7 18L14 3m-2 15v-3m0-4V8"/>';
icons.perks='<path d="M3 4h9l9 9-8 8-10-10z"/><circle cx="8" cy="8" r="1.2"/>';
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]||''}</svg>`;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function nav(){
  const tabbar=$('.tabbar');
  const labels=isMemberApp
    ? {home:'Home',events:'Events',liveMap:'Live',members:'Members',photos:'Gallery',shop:'Shop'}
    : {home:'Home',events:'Events',cruise:'Cruise',perks:'Perks',garage:'Garage',photos:'Photos'};
  const current=isMemberApp&&['perks','garageSale','merch'].includes(view)?'shop':view;
  tabbar.classList.toggle('dashboard-nav',isMemberApp);
  tabbar.dataset.current=current;
  if (!tabbar.firstElementChild) {
    tabbar.innerHTML=Object.entries(labels).map(([id,label])=>
      `<button type="button" class="tab" data-nav="${id}">${isMemberApp?'':icon(id)}<span>${label}</span></button>`
    ).join('');
    if (isMemberApp && window.TecIOS) {
      const artwork=$('#dashboard-live-overlay-template');
      if (artwork) tabbar.append(artwork.content.cloneNode(true));
    }
    if (isMemberApp) {
      // Keep the full-color art above both platforms' LIVE face and tint only the active overlay.
      for (const id of Object.keys(labels)) {
        const art = document.createElement('img');
        art.className = 'nav-art nav-art-' + id;
        art.alt = '';
        art.draggable = false;
        art.src = 'assets/tec-nav-' + id.toLowerCase() + '.webp';
        const lit = art.cloneNode(false);
        lit.classList.add('nav-art-lit');
        tabbar.append(art, lit);
      }
    }
  }
  for (const tab of tabbar.querySelectorAll('.tab')) {
    if (tab.dataset.nav===current) tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
}
function toast(message) {
  const node = $('#sheet').open ? $('#sheet-toast') : $('#toast');
  for (const target of [$('#toast'), $('#sheet-toast')]) target.classList.remove('toast-show');
  node.textContent = message;
  node.classList.add('toast-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('toast-show'),4500);
}
function eventTicket(e,compact=false,index=0){
  const poster=!e.thumbnail ? '' : `<button class="ticket-flyer" data-flyer="${esc(e.id)}" aria-label="View flyer: ${esc(e.title)}"><img src="${esc(e.thumbnail)}" alt="${esc(e.title)} — official event flyer" ${compact&&index===0?'fetchpriority="high"':'loading="lazy"'}></button>`;
  return `<article class="event-ticket event-ticket-compact ${compact?'event-hero':'event-card'}" aria-label="${esc(e.title)}"><div class="ticket-stub">${poster}<time datetime="${e.isoDate}" class="ticket-date"><span>${e.weekday}</span><b>${e.day}</b><span>${e.month}</span><small>${e.year}</small></time></div><div class="ticket-body"><p class="ticket-type">${esc(e.short)}</p><${compact?'h2':'h3'}>${esc(e.title)}</${compact?'h2':'h3'}><p class="ticket-time">${esc(compact?e.startLabel:e.time)}</p><p class="ticket-venue">${esc(e.location)}</p><p class="ticket-address">${esc(e.address)}</p><div class="ticket-footer">${rsvps[e.id]?`<span class="saved-status">${esc(rsvps[e.id])} ${isMemberApp ? "· RSVP" : "· Preview RSVP"}</span>`:''}<button type="button" class="action secondary event-view-icon" data-event="${esc(e.id)}" aria-label="View ${esc(e.title)}" title="View event"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></button></div></div></article>`
}
function hero(e,index){return eventTicket(e,true,index)}
function buildTile(v){return `<button class="build-tile" data-member-garage="${esc(v.id)}">${v.image ? `<img class="build-photo" src="${esc(v.image)}" alt="${esc(v.title)}" loading="lazy">` : '<span class="build-photo build-placeholder">No Pictures Yet</span>'}<span class="build-caption"><b>${esc(v.owner)}’s Garage</b><small>${esc(v.title)}${isMemberApp ? "" : " · SAMPLE MEMBER"}</small></span></button>`}
function personalGarage() {
  const own = vehicles.filter(vehicle => vehicle.personal);
  const heading = '<div class="section-head garage-section-heading"><h2>My Garage</h2></div>';
  if (!own.length) return heading + '<button class="action" data-action="add-vehicle">Create Garage</button>';
  return heading + '<div class="personal-vehicles">' + own.map(vehicle =>
    `<button class="personal-vehicle" data-vehicle="${esc(vehicle.id)}">
      ${vehicle.image ? `<img src="${esc(vehicle.image)}" alt="" loading="lazy">` : icon('garage')}
      <span>${esc(vehicle.title)}</span></button>`).join('') + '</div>';
}
function home(){return `<section class="page">${previewLabel()}<p class="greeting">Welcome, ${esc(firstName())}</p>${isMemberApp?'<div id="news-flash"></div><div id="tec-challenge"></div><div id="member-spotlight"></div>':''}<h2 class="events-glance">Events at a Glance</h2><div class="event-rail" role="region" aria-label="Upcoming events" aria-describedby="event-swipe-hint" tabindex="0">${events.map(hero).join('')}</div><p class="rail-hint event-rail-hint" id="event-swipe-hint">Swipe to explore upcoming events</p>${isMemberApp?'':personalGarage()}<div class="section-head garage-section-heading"><h2>Member Garages</h2><button class="small-link" data-nav="${isMemberApp?'members':'garage'}">Explore</button></div><p class="rail-hint" id="garage-swipe-hint">Swipe to explore member garages</p><div class="build-row" role="region" aria-label="Member garages" aria-describedby="garage-swipe-hint" tabindex="0">${memberGarages.map(buildTile).join('')}</div></section>`}
function eventCard(e){return eventTicket(e)}
let eventRegions = [
  {code:'tc',label:'Treasure Coast'}, {code:'north',label:'North PBC'},
  {code:'central',label:'Central PBC'}, {code:'south',label:'South PBC'}
];
function regionFilters(){
  const choices=[{code:'all',label:'All'},{code:'plans',label:'My Events'},...eventRegions];
  if(!choices.some(o=>o.code===filter)) filter='all';
  return '<div class="segmented event-filters" role="group" aria-label="Filter events">'+choices.map(o=>{
    const words=o.label.trim().split(/\s+/);
    const lines=words.length>1 ? [words.shift(),words.join(' ')] : words;
    return '<button type="button" data-filter="'+esc(o.code)+'" aria-label="'+esc(o.label)+'" aria-pressed="'+(filter===o.code)+'"><span>'+lines.map(esc).join('<br>')+'</span></button>';
  }).join('')+'</div>';
}
let eventObserver;
function fitRegionFilters(){
  eventObserver?.disconnect();
  const bar=document.querySelector('.event-filters');
  if(!bar)return;
  const labels=Array.from(bar.querySelectorAll('span'));
  function fit(){
    if(!bar.isConnected || !bar.clientWidth)return;
    const cell=Math.max(48,bar.clientWidth/labels.length);
    const widest=Math.max(...labels.map(s=>s.offsetWidth),1);
    // Use a common scale. Preserve readable type at large accessibility sizes.
    const scale=Math.max(.78, Math.min(1,(cell-5)/widest));
    bar.style.setProperty('--label-scale',scale);
    bar.style.setProperty('--region-min',Math.max(48,Math.ceil(widest*scale+4))+'px');
  }
  fit();
  eventObserver=new ResizeObserver(fit);
  eventObserver.observe(bar);
  labels.forEach(label=>eventObserver.observe(label));
  document.fonts?.ready.then(fit);
  const selected=bar.querySelector('[aria-pressed="true"]');
  if(selected)bar.scrollLeft=selected.offsetLeft-(bar.clientWidth-selected.clientWidth)/2;
}
function eventPage(){const buttons=regionFilters();const list=filter==="all"?events:filter==="plans"?events.filter(e=>["Going","Interested"].includes(rsvps[e.id])):events.filter(e=>e.regionCode===filter);return `<section class="page">${previewLabel()}${buttons}<button type="button" class="recommend-open" data-action="recommend-event"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-9 3v5m-2.5-2.5h5"/></svg>Recommend Event</button>${list.length?list.map(e=>`<section class="event-day"><h2 class="event-day-heading"><span>${e.dayName}</span><time datetime="${e.isoDate}">${e.monthName} ${Number(e.day)}, ${e.year}</time></h2>${eventCard(e)}</section>`).join(''):filter!=='plans'?'<div class="empty-state">No upcoming events here. <button type="button" class="action" data-filter="all">Show all events</button></div>':'<div class="empty-state">Your next plan starts here.<br>Open an event and choose Going or Interested.</div>'}</section>`}
function vehicleImage(vehicle) {
  return vehicle.image ? `<img src="${esc(vehicle.image)}" alt="${esc(vehicle.title)}">` : `<div class="garage-placeholder">${icon('garage')}</div>`;
}
function cruisePage() {
  return '<section class="page"><h1 class="page-title">Cruise</h1><p class="page-subtitle">Coming Soon</p></section>';
}
let publishedPerks = [];
let perksRequest = 0;

const garagePaths={
 chevron:'M6 9l6 6 6-6',plus:'M5 12h14M12 5v14',close:'M6 6l12 12M6 18 18 6',
 copy:'M9 10a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2zM15 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h1',
 check:'M4 12l5 5L20 6',trash:'M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15M10 10v7m4-7v7',
 oil:'M3 9H2v3l4 2M6 8h8l3 3 4-4 1 2-5 7H6ZM10 8V5M7 5h6M21 14s-1.7 2.3-1.7 3.6a1.7 1.7 0 0 0 3.4 0C22.7 16.3 21 14 21 14Z',
 plug:'M9 2h6v4h-6zM9 6v4m6-4v4M8 8h8M7 10h10v4H7zM9 14v5h6v-5M8 16h8M8 18h8M12 19v1M9 19v3h4',
 wheel:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM18.5 12a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM12 5.5V12l6-2M12 12l4 5M12 12l-4 5M12 12l-6-2',
 brakes:'M20.8 14A9.5 9.5 0 1 1 10 2.7M13 2.5A9.5 9.5 0 0 1 22 11h-5.5a5 5 0 0 0-3.5-3.5ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM5.6 11.9h.2M7.7 7.5h.2M7.7 16.5h.2M12 18.5h.2M16.4 16.4h.2',
 drop:'M12 2c-1 3-7 8-7 12a7 7 0 1 0 14 0c0-4-6-9-7-12ZM8.5 14a3.5 3.5 0 0 0 3.5 3.5',
 wrench:'M21 5.8l-4.4 4.4-2.8-2.8L18.2 3a6.3 6.3 0 0 0-7.9 7.7l-7 7a2.2 2.2 0 0 0 3 3l7-7A6.3 6.3 0 0 0 21 5.8Z',
 person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4.5 21a7.5 7.5 0 0 1 15 0',
 gear:'M3 5v14M12 5v14M21 5v7H3M1.5 4h3M10.5 4h3M19.5 4h3M1.5 20h3M10.5 20h3'
};
Object.assign(garagePaths,{
search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
send:'M14 4l8 7-8 7v-4c-6.5 0-9 1.5-12 6 0-7 3-12 12-12z',
phone:'M6 3H4a2 2 0 0 0-2 2c1 9 8 16 17 17a2 2 0 0 0 2-2v-3l-5-2-2 2a18 18 0 0 1-7-7l2-2-2-5z',
pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
edit:'M14 5l5 5M3 21l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L4 16z',
nav:'M3 10L21 3l-7 18-3-8Z',
bubble:'M6 18H4a2 2 0 0 1-2-2V6c0-1 1-2 2-2h16c1 0 2 1 2 2v10c0 1-1 2-2 2h-9l-5 4ZM7 11h.2M12 11h.2M17 11h.2',
gauge:'M3 18a10 10 0 1 1 18 0H3ZM12 15l5-7M5.5 13h1M7 8l1 1M12 6v1M17.5 13h1M13 15a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
spark:'M10 4c.6 6.2 2.8 8.5 8 9-5.2.5-7.4 2.8-8 9-.6-6.2-2.8-8.5-8-9 5.2-.5 7.4-2.8 8-9ZM19 2v6M16 5h6M19 18v4M17 20h4',
bolt:'M14 2 4 14h7l-1 8 10-12h-7Z',
weld:'M4 18l6-6 3 3-6 6-3-3ZM11 13l3-3 3 1 1-1M18 6V2M21 7l2-2M21 11h2M15 7l-2-2M3 22l2-2',
shop:'M2 21V8l10-6 10 6v13ZM6 21V10h12v11M6 14h12M6 17.5h12'
});
garagePaths.sliders='M3 7h3M10 7h11M3 17h11M18 17h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0';
garagePaths.tag='M3 3h9l10 10-9 9L3 12ZM9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0';
garagePaths.pass='M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4ZM8 5v3M8 11v2M8 16v3';
Object.assign(garagePaths,{
 mail:'M3 4.5h18a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1ZM2 6l10 8 10-8',
 addperson:'M15 20v-1a6 6 0 0 0-12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM16 11h6M19 8v6',
 printer:'M6 8V3h12v5M6 17H3a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-3M6 14h12v7H6zM17 11h1M9 17.5h6'
});
function garageIcon(name) {
  return `<svg class="g-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${garagePaths[name]||garagePaths.shop}"/></svg>`;
}
// The artwork is decorative. Keep each original icon slot and accessible label.
function garageArt(name) {
  return `<span class="g-icon tec-part tec-part-${name}" aria-hidden="true"></span>`;
}
function buildArt(key) {
  const name={engine:'turbo',drive:'transmission',suspension:'suspension',wheels:'tires',mods:'flags'}[key];
  return garageArt(name||'tools');
}
function garageGlyph(label, fallback='shop') {
  const match=[
    [/coolant|anti[- ]?freeze|cooling system|radiator/i,'coolant'],
    [/transmission|gearbox|clutch/i,'transmission'],[/differential|driveline/i,'gears'],
    [/oil change|engine oil|lubric/i,'oil'],[/spark plug|ignition/i,'plugs'],[/brake/i,'brakes'],
    [/suspension|coilovers?|struts?|shocks?/i,'suspension'],
    [/tires?|wheels?|rotation|alignment|balance/i,'tires'],[/fluid|flush/i,'fluid'],
    [/tune|tuning|performance|dyno|upgrade|turbo/i,'turbo'],[/engine|motor rebuild/i,'engine'],
    [/fabrication|weld|exhaust|detail|ceramic|paint|wash|electric|battery|repair|service|install|mechanic/i,'tools']
  ].find(([test])=>test.test(label));
  return garageArt(match?.[1]||(fallback==='shop'?'contact':'tools'));
}
function garageSearch(id,placeholder) {
  return `<div class="g-search">${garageIcon('search')}<input id="${id}" type="search" autocomplete="off" placeholder="${placeholder}" aria-label="${placeholder}"></div>`;
}
function garageFilter(input,list,items,renderItem,empty){
  const q=input.value.toLowerCase().trim();
  const matches=items.filter(item=>item.search.toLowerCase().includes(q));
  list.parentElement.querySelector('.g-count').textContent=matches.length;
  list.innerHTML=matches.length?matches.map(item=>renderItem(item.data)).join(''):
    `<p class="empty-state">${q?'No matches. Try another search.':empty}</p>`;
}
function perksContent(){
  return `${garageSearch('perk-search','Search shops, services or offers')}
    <div class="g-bar"><b>${esc(perkSubtitle||'Member perks')} <span class="g-count"></span></b></div>
    <div class="g-list" id="perk-list" aria-live="polite">Loading offers…</div>`;
}
function perksPage(){
  return `<section class="page"><h1 class="page-title g-title">Member Perks</h1>${perksContent()}</section>`;
}
// Only label unambiguous discounts. Keep the full offer text for conditions and all other deals.
function offerBadge(title){
  const deal=title.trim().match(/^(?:save\s+)?(\$\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?%)\s+(off|discount|savings)\b/i);
  if(deal&&deal[1].length<=5)return `<b>${esc(deal[1])}</b><small>OFF</small>`;
  if(/^free\b/i.test(title.trim()))return '<b class="g-free">FREE</b>';
  return garageArt('perks');
}
function perkRow(p){
  const image=/^\/api\/media\/[A-Za-z0-9_-]+$/.test(p.imageUrl||'')?
    `<img class="perk-photo" loading="lazy" src="${esc(p.imageUrl)}" alt="${esc(p.business)} offer">`:'';
  let website='';
  try{
    const url=new URL(p.website);
    if(url.protocol==='https:'&&!url.username&&!url.password)website=`<a class="action secondary g-action" href="${esc(url.href)}">Visit website</a>`;
  }catch{}
  const contact=[['person','contactName'],['phone','phone'],['mail','email'],['pin','address']].map(([glyph,part])=>
    p[part]?`<div class="g-info">${garageIcon(glyph)}<span>${esc(p[part])}</span><button data-perk-copy="${esc(p.id)}" data-part="${part}" aria-label="Copy ${part}">${garageIcon('copy')}</button></div>`:'').join('');
  const badge=offerBadge(p.title);
  const sub=typeof p.category==='string'?p.category.trim():'';
  return `<details class="g-entry g-perk" name="tec-perks">
    <summary><span class="g-ticket">${badge}</span>
      <span class="g-label"><strong>${esc(p.business)}</strong><span class="g-meta">${garageGlyph(sub||p.business)}${esc(sub||p.title)}</span>
      ${sub&&badge===garageArt('perks')?`<span class="g-meta">${esc(p.title)}</span>`:''}</span>
      ${garageIcon('chevron')}</summary>
    <div class="g-more"><strong>${esc(p.title)}</strong>${image}
      ${p.description?`<p>${esc(p.description)}</p>`:''}
      ${contact||'<div class="g-claim">Mention The Enthusiast Collective to receive your member perk.</div>'}
      ${website}<button type="button" class="action secondary g-action g-save-shop" data-add-perk="${esc(p.id)}">${perkShopLabel(p.id)}</button></div></details>`;
}
function renderPerks(){
  const search=$('#perk-search'),list=$('#perk-list');
  if(!search||!list)return;
  garageFilter(search,list,publishedPerks.map(p=>({data:p,search:[p.business,p.category,p.title,p.description,p.contactName,p.phone,p.email,p.address].join(' ')})),perkRow,'No published offers at the moment.');
}
async function loadPerks() {
  const list = $('#perk-list');
  if (!list) return;
  const request = ++perksRequest;
  try {
    const response = await (window.TecIOS?.request || fetch)('/api/perks', {cache:'no-store', credentials:'omit'});
    if (!response.ok) throw new Error('Offer feed unavailable');
    const data = await response.json();
    if (!Array.isArray(data.perks)) throw new Error('Invalid offer feed');
    if (request !== perksRequest || list !== $('#perk-list')) return;
    publishedPerks = data.perks.filter(p => p && p.active && typeof p.business === 'string' && typeof p.title === 'string');
    $('#perk-search').oninput=renderPerks;
    renderPerks();
    void refreshPerkShops(list);
  } catch {
    if (request === perksRequest && list === $('#perk-list')) {
      list.innerHTML = '<p>Offers could not load. Check your connection and try again.</p><button class="action secondary" data-action="retry-perks">Try again</button>';
    }
  }
}
function closeButton(){return '<button class="close" data-action="close-sheet">Close</button>'}
function sheet(content, centered = false) {
  const dialog = $('#sheet');
  $('#sheet-toast').classList.remove('toast-show');
  dialog.classList.toggle('media-dialog', centered);
  $('#sheet-content').innerHTML = content;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  if (centered) dialog.querySelector('.close')?.focus({preventScroll:true});
}

let appAppearanceRequest;
function appAppearance() {
  if (!appAppearanceRequest) {
    const send = window.TecIOS?.request || fetch;
    appAppearanceRequest = send('/api/app-appearance', {cache:'no-store'})
      .then(response=>response.ok ? response.json() : null)
      .catch(()=>null)
      .finally(()=>{appAppearanceRequest=null;});
  }
  return appAppearanceRequest;
}

// TEC responsive welcome
const introIcons={
  "Calendar": "<svg aria-hidden=\"true\" viewBox=\"-1 -1 34 34\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"5\" width=\"28\" height=\"24\" rx=\"4\" stroke=\"#ffffff\" stroke-width=\"1.7\"/><path d=\"M3 12H29 M9 2V8 M23 2V8\" stroke=\"#ff383c\" stroke-width=\"1.8\"/><path d=\"M9 20L13 24L22 16\" stroke=\"#ff383c\" stroke-width=\"2.3\"/></svg>",
  "Map": "<svg aria-hidden=\"true\" viewBox=\"-1 -1 34 34\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 8L10 5L21 9L30 6V26L21 29L10 25L2 28Z M10 17V25 M21 23V29\" stroke=\"#ffffff\" stroke-width=\"1.5\"/><path d=\"M24 9C24 -0.5 10 -0.5 10 9Q10 13 17 21Q24 13 24 9Z\" fill=\"#101115\"/><path d=\"M24 9C24 -0.5 10 -0.5 10 9Q10 13 17 21Q24 13 24 9Z\" stroke=\"#ff383c\" stroke-width=\"1.8\"/><path d=\"M19 9A2 2 0 1 1 15 9A2 2 0 1 1 19 9\" fill=\"#ff383c\"/></svg>",
  "Community": "<svg aria-hidden=\"true\" viewBox=\"-1 -1 34 34\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M22 9C22 2 11 2 11 9S22 16 22 9 M6 28V25Q6 18 16 18T26 25V28\" stroke=\"#ffffff\" stroke-width=\"1.8\"/><path d=\"M6 7Q1 7 2 12Q2 15 6 15M1 25Q0 20 5 19 M27 7Q32 7 31 12Q31 15 27 15 M32 25Q33 20 28 19\" stroke=\"#ff383c\" stroke-width=\"1.8\"/></svg>",
  "Garage": "<svg aria-hidden=\"true\" viewBox=\"-1 -1 34 34\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 28V10L16 3L30 10V28 M6 12H26\" stroke=\"#ffffff\" stroke-width=\"1.7\"/><path d=\"M6 28V22L8 20L10 16H22L24 20L26 22V28 M6 26H26M9 21H23 M9 23.5H11 M21 23.5H23\" stroke=\"#ff383c\" stroke-width=\"1.65\"/></svg>",
  "Contacts": "<svg aria-hidden=\"true\" viewBox=\"-1 -1 34 34\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5\" y=\"2\" width=\"24\" height=\"28\" rx=\"3\" stroke=\"#ffffff\" stroke-width=\"1.7\"/><path d=\"M2 8H8 M2 16H8 M2 24H8\" stroke=\"#ffffff\" stroke-width=\"1.7\"/><path d=\"M20.7 12A3.7 3.7 0 1 1 13.3 12A3.7 3.7 0 1 1 20.7 12M10.5 24Q10.5 18.5 17 18.5T23.5 24\" stroke=\"#ff383c\" stroke-width=\"1.9\"/></svg>",
  "Price tag": "<svg aria-hidden=\"true\" viewBox=\"-1 -1 34 34\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 5Q3 3 5 3H16L30 17L17 30L3 16Z\" stroke=\"#ffffff\" stroke-width=\"1.7\"/><path d=\"M12 9A2.6 2.6 0 1 1 6.8 9A2.6 2.6 0 1 1 12 9 M14 22L22 14\" stroke=\"#ff383c\" stroke-width=\"2\"/></svg>",
  "Discount": "<svg aria-hidden=\"true\" viewBox=\"-1 -1 34 34\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M16 1L20 4L25 4L26 9L30.5 12L29 16L30.5 21L26 24L25 28L20 28L16 31L12 28L7 28L6 24L1.5 21L3 16L1.5 12L6 9L7 4L12 4Z\" stroke=\"#ffffff\" stroke-width=\"1.6\"/><path d=\"M10 22L22 10 M13 11A2 2 0 1 1 9 11A2 2 0 1 1 13 11M23 21A2 2 0 1 1 19 21A2 2 0 1 1 23 21\" stroke=\"#ff383c\" stroke-width=\"1.9\"/></svg>"
};
const sunsetAsset='/api/app-assets/landing-152e98e4fcd93b7b';
const introDefaults={
  image:sunsetAsset, x:50, y:51, zoom:100, top:0, bottom:0,
  region:'Palm Beach & The Treasure Coast', features:[]
};

// Render only plain text and the supported typography properties.
function drawLandingRuns(node,runs) {
  node.replaceChildren();
  for(const run of runs){
    const span=document.createElement('span');
    span.textContent=run.text;
    if(/^#[0-9a-f]{6}$/i.test(run.color))span.style.color=run.color;
    if(Number.isInteger(run.size))span.style.fontSize=run.size+'px';
    if(Number.isInteger(run.spacing))span.style.letterSpacing=run.spacing+'px';
    if(Number.isInteger(run.wordGap))span.style.wordSpacing=run.wordGap+'px';
    if(Number.isInteger(run.lineHeight))span.style.lineHeight=String(run.lineHeight/100);
    if(typeof run.shadow==='boolean')span.style.textShadow=run.shadow?'0 2px 3px #000, 0 2px 9px #000':'none';
    node.append(span);
  }
  node.hidden=!node.textContent;
}

// Shared by the app and the organizer's live device preview.
function paintIntro(root,config){
  root.classList.toggle('welcome-scenic', !config.features.some(row=>row.visible));
  const list=root.querySelector('.intro-features');
  const region=root.querySelector('.intro-area');
  const names=config.region.split('|').map(s=>s.trim()).filter(Boolean);
  region.replaceChildren();
  for(const name of names){
    const part=document.createElement('span');
    part.textContent=name;
    region.append(part);
  }
  region.hidden=!names.length;
  const stops=[];
  for(let i=0;i<=10;i++){
    const alpha=config.bottom-(config.bottom-config.top)*Math.pow(1-i/10,1.88);
    stops.push('rgba(0,0,0,'+(alpha/100).toFixed(3)+') '+i*10+'%');
  }
  root.style.setProperty('--intro-shade','linear-gradient(180deg,'+stops.join(',')+')');
  const fragment=document.createDocumentFragment();
  for(const feature of config.features){
    if(!feature.visible)continue;
    const item=document.createElement('li');
    const icon=document.createElement('div');
    // The SVG markup always comes from the packaged catalog.
    icon.innerHTML=introIcons[feature.icon]||introIcons.Calendar;
    const copy=document.createElement('div');
    const heading=document.createElement('div');
    heading.className='intro-name';
    heading.textContent=feature.heading;
    copy.append(heading);
    if(feature.description){
      const description=document.createElement('div');
      description.className='intro-info';
      description.textContent=feature.description;
      copy.append(description);
    }
    item.append(icon,copy);
    fragment.append(item);
  }
  list.replaceChildren(fragment);
}

const introPhoto='assets/tec-viper.webp';
const introCacheKey='tec-responsive-landing-v2';
let introPending=false;
let introGeneration=0;
let appliedIntro='';
function updateIntro(screen,config) {
  const version=JSON.stringify(config);
  if(version===appliedIntro)return;
  const generation=++introGeneration;
  paintIntro(screen,config);
  const runs=config.lettering||[[{text:'Your ride. Your community.'}],[],[],[]];
  screen.querySelectorAll('.intro-tagline > span, .intro-desc').forEach((node,i)=>drawLandingRuns(node,runs[i]));
  fitWelcome(screen);
  const img=screen.querySelector('.intro-art img');
  const custom=/^\/api\/app-assets\/landing-[0-9a-f]{16}$/.test(config.image);
  const src=config.image===sunsetAsset ? 'assets/tec-sunset.webp' : custom ? config.image : introPhoto;
  const setCrop=photo=>{
    photo.style.objectPosition=photo.style.transformOrigin=config.x+'% '+config.y+'%';
    photo.style.transform='scale('+config.zoom/100+')';
    appliedIntro=version;
  };
  if(img.getAttribute('src')===src){setCrop(img);return;}
  const next=new Image();
  next.alt='';
  next.onload=()=>{if(generation===introGeneration){setCrop(next);img.replaceWith(next);}};
  next.src=src;
}
async function applyLandingAppearance() {
  const screen=$('#tec-splash');
  if(!screen||screen.hidden||introPending)return;
  introPending=true;
  try{
    const result=await appAppearance();
    if(!result?.landing)return;
    const config=result.landing.showcase||introDefaults;
    updateIntro(screen,config);
    try{memberStorage.setItem(introCacheKey,JSON.stringify(config));}catch{}
  }finally{introPending=false;}
}
// Fit actual WebView glyph widths, including OS font zoom. Use one scale for
// both actions so the type stays matched without resizing the buttons or icons.
function fitWelcomeLabels(screen) {
  const actions=screen.querySelector('.intro-actions');
  const area=screen.querySelector('.intro-area');
  const range=document.createRange();
  const width=node=>{
    range.selectNodeContents(node);
    return range.getBoundingClientRect().width;
  };
  actions.style.removeProperty('--action-fit');
  area.style.removeProperty('--region-fit');
  const buttons=[...actions.children];
  const region=area.querySelector('span:only-child');
  let scale=1, regionScale=1;
  // A second pass allows for device font rounding and letter spacing.
  for(let pass=0;pass<2;pass++){
    let ratio=1;
    for(const button of buttons){
      const icon=parseFloat(getComputedStyle(button,'::before').width)||0;
      const gap=parseFloat(getComputedStyle(button).columnGap)||0;
      const available=button.clientWidth*.89-icon-gap;
      const label=width(button);
      if(label>0 && available>0)ratio=Math.min(ratio,available/label);
    }
    const regionWidth=region && !area.hidden ? width(region) : 0;
    const limit=area.clientWidth*.865;
    if(ratio<1){
      scale*=ratio*.985;
      actions.style.setProperty('--action-fit',String(scale));
    }
    if(limit>0 && regionWidth>limit){
      regionScale*=limit/regionWidth*.985;
      area.style.setProperty('--region-fit',String(regionScale));
    }
    if(ratio>=1 && regionWidth<=limit)break;
  }
}

// Prefer a stationary welcome screen. If larger type or custom content
// needs more room, reclaim padding before allowing the list to scroll.
function fitWelcome(screen) {
  if (screen.hidden || !screen.clientHeight) return;
  fitWelcomeLabels(screen);
  if (screen.classList.contains('welcome-scenic')) {
    screen.classList.remove('intro-tight','intro-compact','intro-overflow');
    screen.querySelector('.intro-scroll').tabIndex=-1;
    return;
  }
  const panel = screen.querySelector('.intro-scroll');
  const features = screen.querySelector('.intro-features');
  const fits = () => features.getBoundingClientRect().bottom <= panel.getBoundingClientRect().bottom + 0.5;
  const previousTop = panel.scrollTop;
  screen.classList.remove('intro-tight', 'intro-compact', 'intro-overflow');
  if (!fits()) screen.classList.add('intro-tight');
  if (!fits()) screen.classList.add('intro-compact');
  const overflow = !fits();
  screen.classList.toggle('intro-overflow', overflow);
  panel.tabIndex = overflow ? 0 : -1;
  panel.scrollTop = overflow ? previousTop : 0;
}

const introRoot=$('#tec-splash');
if(introRoot){
  const refit = () => fitWelcome(introRoot);
  new ResizeObserver(refit).observe(introRoot);
  document.fonts.ready.then(refit);
  document.fonts.addEventListener('loadingdone', refit);
  try{updateIntro(introRoot,JSON.parse(memberStorage.getItem(introCacheKey))||introDefaults);}
  catch{updateIntro(introRoot,introDefaults);}
  void applyLandingAppearance();
  new MutationObserver(()=>{if(!introRoot.hidden)void applyLandingAppearance();}).observe(introRoot,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void applyLandingAppearance();});
}
