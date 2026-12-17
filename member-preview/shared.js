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
function eventPage(){const list=filter==='plans'?events.filter(e=>rsvps[e.id]==='Going'||rsvps[e.id]==='Interested'):events;return `<section class="page">${previewLabel()}<h1 class="page-title">Good Times Ahead</h1><div class="segmented" aria-label="Filter events"><button data-filter="all" aria-pressed="${filter==='all'}">Upcoming events</button><button data-filter="plans" aria-pressed="${filter==='plans'}">My plans</button></div>${list.length?list.map(e=>`<section class="event-day"><h2 class="event-day-heading"><span>${e.dayName}</span><time datetime="${e.isoDate}">${e.monthName} ${Number(e.day)}, ${e.year}</time></h2>${eventCard(e)}</section>`).join(''):'<div class="empty-state">Your next plan starts here.<br>Open an event and choose Going or Interested.</div>'}</section>`}
function vehicleImage(vehicle) {
  return vehicle.image ? `<img src="${esc(vehicle.image)}" alt="${esc(vehicle.title)}">` : `<div class="garage-placeholder">${icon('garage')}</div>`;
}
function cruisePage() {
  return '<section class="page"><h1 class="page-title">Cruise</h1><p class="page-subtitle">Coming Soon</p></section>';
}
let publishedPerks = [];
let perksRequest = 0;

function perksContent() {
  return '<p class="page-subtitle"><small>Mention The Enthusiast Collective to receive a discount.</small></p><div class="perk-list" id="perk-list" aria-live="polite">Loading offers…</div>';
}
function perksPage() {
  return `<section class="page"><h1 class="page-title">Member Perks</h1>${perksContent()}</section>`;
}
const perkCategory = perk => typeof perk.category==='string' && perk.category.trim()
  ? `<p class="perk-category">${esc(perk.category)}</p>` : '';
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
    list.innerHTML = publishedPerks.length ? publishedPerks.map(p =>
      `<article class="event-venue-details"><strong>${esc(p.business)}</strong>${perkCategory(p)}<div style="margin-top:8px"><button type="button" class="action" style="font-size:11px;padding:6px 12px" data-perk="${esc(p.id)}" aria-label="View offer from ${esc(p.business)}" aria-haspopup="dialog">View Offer</button></div></article>`
    ).join('') : 'No published offers at the moment.';
  } catch {
    if (request === perksRequest && list === $('#perk-list')) {
      list.innerHTML = '<p>Offers could not load. Check your connection and try again.</p><button class="action" data-action="retry-perks">Try again</button>';
    }
  }
}
function showPerk(id) {
  const p = publishedPerks.find(offer => offer.id === id);
  if (!p) return;
  const photo = /^\/api\/media\/[A-Za-z0-9_-]+$/.test(p.imageUrl || '') ?
    `<img class="perk-photo" src="${esc(p.imageUrl)}" alt="${esc(p.business)} offer">` : '';
  let website = '';
  try {
    const url = new URL(p.website);
    if (url.protocol === 'https:' && !url.username && !url.password) website = `<a class="action secondary" href="${esc(url.href)}">Visit website</a>`;
  } catch {}
  sheet(`<div class="media-dialog-tools">${closeButton()}</div><div class="sheet-body perk-details"><p class="eyebrow">${esc(p.business)}</p>${perkCategory(p)}<h2 id="sheet-title">${esc(p.title)}</h2>${photo}<p class="perk-terms">${esc(p.description)}</p>${website}</div>`, true);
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

const landingDefaultImage='assets/tec-splash-corvette.webp';
const landingCacheKey='tec-landing-appearance-v2';
const landingCustomPath=/^\/api\/app-assets\/landing-[0-9a-f]{16}$/;
let landingAppearancePending=false;
let landingCacheRestored=false;
let landingFreshApplied=false;

// Ship the published image for first paint. Keep later organizer uploads dynamic.
const bundledLanding = document.querySelector('.launch-art img')?.getAttribute('src');
function landingSource(landing) {
  if (landingCustomPath.test(landing?.image||'') && 'assets/'+landing.image.split('/').pop()+'.jpg'===bundledLanding) return bundledLanding;
  return landingCustomPath.test(landing?.image||'')?landing.image:landingDefaultImage;
}
function readLandingCache() {
  try { return JSON.parse(memberStorage.getItem(landingCacheKey)||'null'); } catch { return null; }
}
function writeLandingCache(landing) {
  try { memberStorage.setItem(landingCacheKey,JSON.stringify(landing)); } catch {}
}
function landingCrop(image,landing) {
  const clamp=(n,min,max,fallback)=>Number.isFinite(Number(n))?Math.min(max,Math.max(min,Number(n))):fallback;
  const x=clamp(landing?.x,0,100,50),y=clamp(landing?.y,0,100,57);
  const scale=clamp(landing?.zoom,100,250,100)/100;
  image.style.objectPosition=image.style.transformOrigin=`${x}% ${y}%`;
  image.style.transform=`scale(${scale})`;
}
function landingTagline(screen,landing) {
  if(Array.isArray(landing?.tagline)&&landing.tagline.length===3) {
    screen.querySelectorAll('.launch-slogan > *').forEach((node,i)=>{node.textContent=landing.tagline[i];});
  }
}
async function decodedLanding(screen,landing,stillCurrent) {
  const source=landingSource(landing);
  const current=screen.querySelector('.launch-art img');
  if(!current||!stillCurrent())return false;
  // Reuse the currently displayed image if it is already decoded.
  if(current.getAttribute('src')===source&&current.complete&&current.naturalWidth){
    landingCrop(current,landing);landingTagline(screen,landing);return true;
  }
  const candidate=new Image();
  candidate.alt='';candidate.decoding='async';candidate.fetchPriority='high';
  candidate.src=source;
  let timer;
  try {
    const ready=await Promise.race([candidate.decode().then(()=>true,()=>false),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(false),8000);})]);
    if(!ready||!stillCurrent())return false;
    const previous=screen.querySelector('.launch-art img');
    if(!previous)return false;
    landingCrop(candidate,landing);
    previous.replaceWith(candidate);
    landingTagline(screen,landing);
    return true;
  } finally {clearTimeout(timer);}
}
async function applyLandingAppearance() {
  const screen=$('#tec-splash');
  const image=screen?.querySelector('.launch-art img');
  if(!image)return;
  // The packaged image stays visible until any replacement has decoded.
  if(screen.hidden||landingAppearancePending)return;
  landingAppearancePending=true;
  let timer;
  try {
    // Try the last successful published settings immediately, in parallel with refresh.
    if(!landingCacheRestored){
      landingCacheRestored=true;
      const cached=readLandingCache();
      if(cached&&typeof cached==='object'&&landingCustomPath.test(cached.image||''))void decodedLanding(screen,cached,()=>!landingFreshApplied).catch(()=>{});
    }
    const response=await Promise.race([appAppearance(),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),8000);})]);
    const landing=response?.landing;
    if(!landing)return;
    if(await decodedLanding(screen,landing,()=>true)){landingFreshApplied=true;writeLandingCache(landing);}
  } finally {
    clearTimeout(timer);
    landingAppearancePending=false;
  }
}
void applyLandingAppearance();
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)void applyLandingAppearance();
});
