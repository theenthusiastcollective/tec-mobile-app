'use strict';

let liveAvailable = false;
let liveState = {mode:'off'};
let liveRequestId = 0;
let liveStatusToken = 0;
const livePending = new Map();
let liveReading = false;
let liveMapViewport;
let liveMapExpanded = false;
let pendingLiveStart = null;
let pendingLiveSkip = null;
let liveOwner;
let liveMessage = '';
let mapPoint = {lat:26.82,lng:-80.12};
let mapZoom = 11;
let liveCentered = false;
let followBackupMap = true;
let chosenPin = null;
const appleMapBridge = window.TecAppleMap;
const googleMapBridge = appleMapBridge || window.TecGoogleMap;
let googleMapAvailable = Boolean(googleMapBridge);
let googleTilesPending = false;
let googleSatellite = false;
let showE85 = false;
let e85Stations = [];
let e85Loading = false;
let e85LoadedAt = 0;
let showRadar = false;
let radarTimer;
const radarInterval = 5 * 60 * 1000;

function radarFrame() {
  return showRadar ? Math.floor(Date.now() / radarInterval) : 0;
}

function radarTile(x,y,z,frame) {
  const half = 20037508.342789244;
  const step = half * 2 / 2**z;
  const bbox = [-half+x*step,half-(y+1)*step,-half+(x+1)*step,half-y*step].join(',');
  return 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer/export'
    + '?bbox='+bbox+'&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image&frame='+frame;
}

async function loadE85() {
  if (e85Loading || Date.now()-e85LoadedAt < 3600000) return;
  e85Loading = true;
  try {
    const {stations} = await request('/api/e85-stations');
    e85Stations = Array.isArray(stations) ? stations.filter(
      station=>/^e85-[0-9]+$/.test(station.id)&&Number.isFinite(station.lat)&&Number.isFinite(station.lng)
    ) : [];
    e85LoadedAt = Date.now();
  } catch (error) {
    if(showE85)liveMessage = error.message || 'E85 stations are temporarily unavailable.';
  } finally {
    e85Loading = false;
    syncLiveMap();
  }
}

let googleDaylight = Boolean(appleMapBridge);
try {
  const savedDaylight=memberStorage.getItem('tec-map-daylight');
  if(savedDaylight!==null)googleDaylight=savedDaylight==='true';
} catch {}
let googleCameraVersion = 0;
let googleKeepZoom = false;
let googleMapFrame = 0;
let lastGoogleMapUpdate = '';
const mapTileSize = 256;
const mapProjection = {
  forward(lat,lng,zoom) {
    const span=mapTileSize*2**zoom;
    const angle=Math.max(-85.0511,Math.min(85.0511,lat))*Math.PI/180;
    return [(lng+180)/360*span,(1-Math.asinh(Math.tan(angle))/Math.PI)*span/2];
  },
  reverse(x,y,zoom) {
    const span=mapTileSize*2**zoom;
    return {lat:Math.atan(Math.sinh(Math.PI*(1-2*Math.max(0,Math.min(span,y))/span)))*180/Math.PI,
      lng:((x/span*360)%360+360)%360-180};
  }
};

const liveMapBridge = window.TecIOSLiveMap || window.TecAndroidLiveMap;

function liveBridge(action,memberId) {
  const bridge=liveMapBridge;
  if (!bridge) return Promise.reject(new Error('Live Map is unavailable on this device.'));
  const requestId=++liveRequestId;
  bridge.onmessage=event=>{
    let message;
    try {message=JSON.parse(event.data);} catch {return;}
    livePending.get(message.requestId)?.(message);
  };
  return new Promise((resolve,reject)=>{
    const expire=setTimeout(()=>{
      livePending.delete(requestId);
      reject(new Error('Live Map did not respond.'));
    },action==='start'?90000:action==='skip'?35000:4000);
    livePending.set(requestId,message=>{
      clearTimeout(expire);
      livePending.delete(requestId);
      if(message.error) reject(new Error(message.error));
      else resolve(message);
    });
    bridge.postMessage(JSON.stringify({action,memberId,requestId}));
  });
}

async function prepareLiveMap(owner) {
  if (!liveMapBridge || liveOwner===owner) return;
  liveOwner=owner;
  try {
    const {available}=await request('/api/live-map');
    if(member?.id!==owner) return;
    liveAvailable=available===true;
    liveMessage='';
    syncLiveMap();
    void readLiveState();
  }catch{
    if(member?.id===owner){liveMessage='Live Map could not connect. Try again shortly.';liveOwner=null;syncLiveMap();}
  }
}

function clearLiveMap(owner) {
  seenRoadAlerts.clear();
  dismissRoadBanner();
  if(owner&&liveMapBridge) void liveBridge('stop',owner).catch(()=>{});
  liveStatusToken++;
  liveOwner=null;
  liveAvailable=false;
  liveState={mode:'off'};
  liveMapExpanded=false;
  pendingLiveStart=null;
  pendingLiveSkip=null;
  liveMessage='';
  liveCentered=false;
  followBackupMap=true;
  chosenPin=null;
  mapPoint={lat:26.82,lng:-80.12};
  mapZoom=11;
  googleSatellite=false;
  googleKeepZoom=false;
  googleCameraVersion++;
  syncLiveMap();
}

async function readLiveState() {
  if(!member||!liveAvailable||document.hidden||liveReading)return;
  liveReading=true;
  const owner=member.id, token=++liveStatusToken;
  try {
    const update=await liveBridge('state',owner);
    if(token!==liveStatusToken||member?.id!==owner)return;
    applyLiveState(update);
  }catch{
    if(token===liveStatusToken&&member?.id===owner&&liveState.mode!=='off')applyLiveState({mode:'reconnecting'});
  }finally{liveReading=false;}
}

function applyLiveState(update) {
  liveState=update;
  receiveRoadAlerts(update);
  const me=update.mode==='live'&&update.members?.find(pin=>pin.id===member?.id);
  if(me&&!liveCentered){
    mapPoint={lat:me.lat,lng:me.lng};
    mapZoom=13;
    liveCentered=true;
    followBackupMap=true;
    googleKeepZoom=false;
    googleCameraVersion++;
  }
  if(update.mode==='off'){
    liveCentered=false;
    chosenPin=null;
  }
  syncLiveMap();
}

const mapIconGroups = [
  ['Vehicles', [
    ['c6-corvette','C6 Corvette'], ['mustang-gt','2017 Mustang GT'], ['mustang-cobra','1995 Mustang Cobra'],
    ['viper-acr','Viper ACR'], ['huracan','Lamborghini Huracán'], ['mx5-miata','2025 Mazda MX-5 Miata'],
    ['bmw-m3','2026 BMW M3'], ['porsche-911','2023 Porsche 911 Turbo S'], ['vw-gti','2016 VW GTI'],
    ['infiniti-g37','2010 Infiniti G37 Coupe'], ['f150','F-150 Regular Cab'],
    ['lifted-ram','Lifted Ram Crew Cab'], ['wrangler','2015 Jeep Wrangler'],
    ['explorer-st','Ford Explorer ST'], ['trackhawk','Jeep Grand Cherokee Trackhawk'],
    ['ninja-zx10r','Kawasaki Ninja ZX-10R'], ['harley-road-king','Harley-Davidson Road King'],
    ['road-bike','Road racing bicycle'], ['unicycle','Unicycle'], ['golf-cart','Golf cart'],
    ['stagecoach','Stagecoach'], ['top-fuel-dragster','Top Fuel dragster'], ['m1-abrams','M1 Abrams'],
    ['at-at','AT-AT walker'], ['cessna-172','Cessna 172'], ['flying-saucer','Flying saucer'],
    ['tie-fighter','TIE fighter'], ['x-wing','X-wing'],
    ['dumpster','Green dumpster'], ['shopping-cart','Shopping cart']
  ]],
  ['Animals', [
    ['tortoise','Giant Tortoise'], ['camel','Camel'], ['ostrich','Ostrich'],
    ['snail','Snail'], ['squirrel','Squirrel']
  ]],
  ['Flags', [
    ['flag-us','United States flag'], ['flag-kr','South Korea flag'], ['flag-jp','Japan flag'],
    ['flag-de','Germany flag'], ['flag-se','Sweden flag'], ['flag-au','Australia flag']
  ]],
  ['Emblems', [
    ['demon-emblem','Dodge Demon emblem'], ['hellcat-emblem','Dodge Hellcat emblem'],
    ['gt500-cobra-emblem','GT500 Cobra emblem'], ['mustang-horse-emblem','Mustang running horse emblem'],
    ['corvette-crossflags-emblem','Corvette crossed flags emblem'],
    ['chevrolet-bowtie-emblem','Chevrolet bowtie emblem'], ['lamborghini-bull-emblem','Lamborghini bull emblem']
  ]]
];
const mapIcons = new Map(mapIconGroups.flatMap(([,icons])=>icons));
let pickerIconGroups = mapIconGroups;
let mapPins = [];
let mapPinOwner;
let mapContentLoadedAt = 0;
let mapContentRequest;
const customMapIcon = /^custom-[0-9a-f]{16}$/;

async function refreshMapIcons() {
  const {icons} = (await appAppearance()) || {};
  if (!Array.isArray(icons)) return;
  const grouped = new Map(mapIconGroups.map(([name])=>[name,[]]));
  for (const entry of icons) {
    if (!entry || typeof entry.name!=='string' || !grouped.has(entry.category) ||
        (!mapIcons.has(entry.id) && !customMapIcon.test(entry.id))) continue;
    mapIcons.set(entry.id,entry.name);
    if(entry.visible)grouped.get(entry.category).push([entry.id,entry.name]);
  }
  pickerIconGroups=[...grouped].filter(([,entries])=>entries.length);
}

function clearCruisePins() {
  mapPinOwner=null;
  mapPins=[];
  mapContentLoadedAt=0;
  mapContentRequest=null;
}

function refreshCruisePins() {
  const owner=member?.id;
  if (!owner) return;
  if(mapPinOwner!==owner){clearCruisePins();mapPinOwner=owner;}
  if(mapContentRequest || Date.now()-mapContentLoadedAt<30000) return;
  const pending = Promise.allSettled([refreshMapIcons(),request('/api/cruise-pins')]).then(([,result])=>{
    if(mapContentRequest!==pending || member?.id!==owner) return;
    if(result.status==='fulfilled' && Array.isArray(result.value.pins)) {
      mapPins=result.value.pins.filter(pin=>/^place-[0-9a-f-]{36}$/.test(pin.id) && Number.isFinite(pin.lat) && Number.isFinite(pin.lng));
    }
    mapContentLoadedAt=Date.now();
    mapContentRequest=null;
    drawLiveMap();
  });
  mapContentRequest=pending;
}

const mapEasternDay = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});

function mappedLandmarks() {
  if (member?.id!==mapPinOwner) return [];
  const time=Date.now();
  const fields=Object.fromEntries(mapEasternDay.formatToParts(time).map(({type,value})=>[type,value]));
  const date=`${fields.year}-${fields.month}-${fields.day}`;
  return mapPins.filter(pin=>!(pin.expiresAt<time || pin.expiresAfterEasternDay<date))
    .map(pin=>({...pin,label:pin.name,own:false,opensMaps:true,icon:mapIcons.has(pin.icon)?pin.icon:null}));
}

function mapIconImage(icon) {
  if(!mapIcons.has(icon))return '';
  const src=customMapIcon.test(icon)?'/api/app-assets/'+icon:'assets/map-icons/'+icon+'.png';
  return `<img src="${src}" alt="" width="80" height="36" draggable="false">`;
}

async function showMapIconSettings() {
  const owner = member.id;
  const token = ++modalRequest;
  const heading = `${closeButton()}<h2 id="sheet-title">Map Icons</h2>
    <button type="button" class="small-link map-icon-back" data-action="settings">Back to Settings</button>`;
  sheet(`<div class="form-sheet">${heading}<p role="status">Loading map icons…</p></div>`,true);
  try {
    const [{icon}] = await Promise.all([request('/api/map-icon'),refreshMapIcons()]);
    if (token !== modalRequest || !dialog.open || member?.id !== owner) return;
    const selected = mapIcons.has(icon) ? icon : '';
    const choice = ([key,label])=>`<label class="map-icon-option">
      <input type="radio" name="icon" value="${key}" aria-label="${esc(label)}" ${key===selected?'checked':''}>
      ${mapIconImage(key) || '<span class="map-icon-default" aria-hidden="true"></span>'}
    </label>`;
    const groups = pickerIconGroups.map(([label,icons])=>`<div class="map-icon-group" role="group" aria-label="${esc(label)}">
      <div class="map-icon-options">${icons.map(choice).join('')}</div>
    </div>`).join('');
    sheet(`<div class="form-sheet">${heading}<form data-form="map-icon">
      <fieldset class="map-icon-picker" aria-label="Choose a map icon">
        <div class="map-icon-options">${choice(['','Default marker'])}</div>
        ${groups}
      </fieldset>
      <p class="map-icon-status" data-map-icon-status role="status"></p>
      ${errorLine}<button class="action full">Save Map Icon</button>
    </form></div>`,true);
    const form=dialog.querySelector('[data-form="map-icon"]');
    form.addEventListener('change',()=>{form.querySelector('[data-map-icon-status]').textContent='';});
  } catch (error) {
    if (token !== modalRequest || !dialog.open || member?.id !== owner) return;
    sheet(`<div class="form-sheet">${heading}<p role="alert">${esc(error.message)}</p>
      <button class="action secondary full" data-action="map-icons">Try again</button></div>`,true);
  }
}

function livePins() {
  if (liveState.mode !== 'live') return [];
  return (liveState.members || []).filter(pin =>
    typeof pin.id === 'string' && /^[\w-]{1,80}$/.test(pin.id) &&
    Number.isFinite(pin.lat) && Number.isFinite(pin.lng));
}

function updateLiveMemberList() {
  const list = dialog.open && dialog.querySelector('[data-live-member-list]');
  if (!list) return;
  const members = livePins().filter(pin => pin.id !== member?.id)
    .map(pin => ({id:pin.id, name:String(pin.name || 'TEC member')}));
  members.sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const emptyMessage = liveState.mode === 'live'
    ? 'No other nearby members are sharing right now.'
    : 'Go live to see nearby TEC members who are sharing.';
  const roster = JSON.stringify(members.length ? members : emptyMessage);
  if (list.dataset.roster === roster) return;
  list.dataset.roster = roster;
  const focused = list.contains(document.activeElement) && document.activeElement.dataset.liveMember;
  list.innerHTML = members.length
    ? members.map(pin => `<button type="button" class="action secondary" data-live-member="${pin.id}">${esc(pin.name)}</button>`).join('')
    : `<p class="empty-state">${emptyMessage}</p>`;
  if (focused) {
    const button = list.querySelector(`[data-live-member="${CSS.escape(focused)}"]`) || dialog.querySelector('.close');
    button.focus({preventScroll:true});
  }
}

function showLiveMemberList() {
  sheet(`<div class="media-dialog-tools">${closeButton()}</div>
    <div class="sheet-body"><h2 id="sheet-title">Who’s Live</h2>
      <div class="live-member-list" data-live-member-list aria-live="polite"></div>
    </div>`, true);
  updateLiveMemberList();
}

function focusLiveMember(id) {
  const pin = livePins().find(candidate => candidate.id === id);
  if (!pin) { updateLiveMemberList(); return; }
  chosenPin = pin.id;
  followBackupMap = false;
  mapPoint = {lat:pin.lat, lng:pin.lng};
  googleKeepZoom = true;
  googleCameraVersion++;
  dialog.close();
  if (!liveMapExpanded) $('.live-map')?.scrollIntoView({block:'center'});
  drawLiveMap();
}

function liveMapPage() {
  prepareRoadMenu();
  refreshCruisePins();
  return `<section class="page live-map-page${liveMapExpanded?' live-map-expanded':''}" aria-label="Live Map"><h1 class="page-title">Live Map</h1>
    <button class="action full" type="button" data-live-map="share">Go Live</button>
    <p class="live-map-intro">Go live to see nearby TEC members who are also sharing. Location history is never saved.</p>
    <div class="live-map-expanded-status">
      <div role="status"><span></span><strong hidden></strong></div>
      <button class="action" type="button" data-live-map="skip" hidden>Go Live Now</button>
    </div>
    <div class="live-map" aria-label="Live street map">
      <div class="live-map-native-surface"></div>
      <div class="live-map-tiles"></div><div class="live-map-tiles live-radar-tiles" aria-hidden="true"></div><div class="live-map-pins"></div>
      <div class="live-map-tools" aria-label="Map controls">
        <button type="button" class="live-map-member-list" data-live-map="member-list">Who’s Live</button>
        <button type="button" class="live-map-size" data-live-map="toggle-size" aria-label="Expand map">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path class="live-map-expand-icon" d="M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5"/></svg>
          <span class="live-map-return" aria-hidden="true">RETURN</span>
        </button>
        <button type="button" data-live-map="zoom-in" aria-label="Zoom in">+</button>
        <button type="button" data-live-map="zoom-out" aria-label="Zoom out">−</button>
        <button type="button" data-live-map="recenter">Recenter</button>
        <button type="button" class="live-map-satellite" data-live-map="satellite" aria-pressed="false">Satellite</button>
        <button type="button" class="live-map-theme" data-live-map="theme" aria-label="Switch to Daylight">☀</button>
        <button type="button" class="live-map-e85" data-live-map="e85" aria-pressed="false">E85</button>
        <button type="button" data-live-map="radar" aria-pressed="false">Radar</button>
        <button type="button" class="tec-road-open" data-live-map="alert" aria-label="Live Alerts" title="Live Alerts" aria-haspopup="dialog"><svg class="hazard-symbol" viewBox="0 0 32 32" aria-hidden="true"><path d="M13.4 4.5Q16 0 18.6 4.5L30 25Q32 29 27.4 29H4.6Q0 29 2 25Z" fill="#cd131e" stroke="#a92216" stroke-width="1"/><path stroke="#fff4c3" stroke-linecap="round" stroke-width="3.3" d="M16 11v7.5M16 23v.15"/></svg></button>
      </div>
      <a class="live-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>
    </div>
    <button type="button" class="action secondary live-map-backup" data-live-map="backup" hidden>Map slow to load? Use backup map</button>
    <div class="live-member-detail" hidden></div>
    <p class="live-map-message" role="status"></p>
  </section>`;
}

function setLiveMapExpanded(expanded) {
  liveMapExpanded=expanded;
  $('.live-map-page')?.classList.toggle('live-map-expanded',expanded);
  syncLiveMap();
}

function shrinkLiveMap() {
  if(!liveMapExpanded||view!=='liveMap')return false;
  setLiveMapExpanded(false);
  $('[data-live-map="toggle-size"]')?.focus({preventScroll:true});
  return true;
}

function mountLiveMap(viewport) {
  if(viewport===liveMapViewport)return;
  liveMapViewport=viewport;
  const fingers=new Map();
  let pinchDistance=0;
  viewport.addEventListener('pointerdown',event=>{
    if(event.target.closest('button,a'))return;
    fingers.set(event.pointerId,[event.clientX,event.clientY]);
    viewport.setPointerCapture(event.pointerId);
    if(fingers.size===2){
      const [a,b]=fingers.values();
      pinchDistance=Math.hypot(a[0]-b[0],a[1]-b[1]);
    }
  });
  viewport.addEventListener('pointermove',event=>{
    const before=fingers.get(event.pointerId);
    if(!before)return;
    followBackupMap=false;
    fingers.set(event.pointerId,[event.clientX,event.clientY]);
    if(fingers.size===2){
      const [a,b]=fingers.values();
      const current=Math.hypot(a[0]-b[0],a[1]-b[1]);
      if(current>pinchDistance*1.35||current<pinchDistance/1.35){
        changeMapZoom(current>pinchDistance?1:-1);
        pinchDistance=current;
      }
      return;
    }
    const [x,y]=mapProjection.forward(mapPoint.lat,mapPoint.lng,mapZoom);
    mapPoint=mapProjection.reverse(x+before[0]-event.clientX,y+before[1]-event.clientY,mapZoom);
    drawLiveMap();
  });
  for(const action of ['pointerup','pointercancel','lostpointercapture']){
    viewport.addEventListener(action,event=>fingers.delete(event.pointerId));
  }
}

function updateGoogleMap() {
  googleMapFrame=0;
  if(!googleMapAvailable)return;
  const surface=$(':is(.google-live-map,.apple-live-map) .live-map-native-surface');
  const clip=$('.live-map-expanded')||$('#app-scroll');
  let update={action:'hide'};
  if(member && surface && clip && !dialog.open && !document.hidden){
    const area=surface.getBoundingClientRect().toJSON();
    const bounds=clip.getBoundingClientRect().toJSON();
    const end=parseFloat(document.documentElement.style.getPropertyValue('--road-banner-bottom'));
    if(end>bounds.top){
      bounds.top=bounds.y=Math.min(end,bounds.bottom);
      bounds.height=bounds.bottom-bounds.top;
    }
    if(area.width>0 && area.height>0 && area.bottom>bounds.top && area.top<bounds.bottom){
      const pins=livePins()
        .map(pin=>({id:pin.id,lat:pin.lat,lng:pin.lng,own:pin.id===member.id,
          icon:mapIcons.has(pin.icon)?pin.icon:null,
          label:pin.id===member.id?'You':Array.from(String(pin.name||'TEC member')).slice(0,32).join('')}));
      pins.push(...mappedLandmarks());
      if(showE85) for(const station of e85Stations) {
        pins.push({...station,icon:'e85-station',label:station.name,own:false,opensMaps:true});
      }
      const viewportWidth=appleMapBridge ? $('#member-app').getBoundingClientRect().width : innerWidth;
      update={action:'update',area,clip:bounds,viewportWidth,pins,radarFrame:radarFrame(),
        satellite:googleSatellite,daylight:googleDaylight,center:mapPoint,zoom:mapZoom,
        cameraVersion:googleCameraVersion,keepZoom:googleKeepZoom,followOwn:followBackupMap,selectedId:chosenPin};
      if(liveMapExpanded){
        const share=$('[data-live-map="share"]');
        const skip=$('.live-map-page [data-live-map="skip"]');
        const status=$('.live-map-expanded-status');
        update.controls={action:share.textContent,enabled:!share.disabled,
          status:status.querySelector('span').textContent,seconds:status.querySelector('strong').textContent,
          e85:showE85,radar:showRadar,backup:googleTilesPending,skip:!skip.hidden,skipEnabled:!skip.disabled};
      }
    }
  }
  postMapUpdate(update);
}

function postMapUpdate(update) {
  const payload=JSON.stringify(update);
  if(payload!==lastGoogleMapUpdate){
    lastGoogleMapUpdate=payload;
    googleMapBridge.postMessage(payload);
  }
}

function scheduleGoogleMap() {
  if(googleMapAvailable&&!googleMapFrame)googleMapFrame=requestAnimationFrame(updateGoogleMap);
}

function drawLiveMap() {
  const viewport=$('.live-map');
  scheduleGoogleMap();
  if(!viewport)return;
  viewport.querySelector('[data-live-map="e85"]').setAttribute('aria-pressed',String(showE85));
  viewport.querySelector('[data-live-map="radar"]').setAttribute('aria-pressed',String(showRadar));
  viewport.classList.toggle(appleMapBridge?'apple-live-map':'google-live-map',googleMapAvailable);
  $('[data-live-map="backup"]').hidden=!googleMapAvailable||!googleTilesPending;
  if(googleMapAvailable){
    viewport.querySelector('.live-map-satellite').setAttribute('aria-pressed',String(googleSatellite));
    const theme=viewport.querySelector('.live-map-theme');
    theme.textContent=googleDaylight?'☾':'☀';
    theme.setAttribute('aria-label',googleDaylight?'Switch to Night':'Switch to Daylight');
    theme.hidden=googleSatellite;
    return;
  }
  mountLiveMap(viewport);
  const tileLayer=viewport.querySelector('.live-map-tiles');
  const pinLayer=viewport.querySelector('.live-map-pins');
  const radarLayer=viewport.querySelector('.live-radar-tiles');
  const frame=radarFrame();
  const radarKeep=new Set();
  const rect=viewport.getBoundingClientRect();
  const own=followBackupMap&&liveState.mode==='live'&&liveState.members?.find(pin=>pin.id===member?.id);
  if(own&&rect.width>0&&rect.height>0){
    const [cx,cy]=mapProjection.forward(mapPoint.lat,mapPoint.lng,mapZoom);
    const [px,py]=mapProjection.forward(own.lat,own.lng,mapZoom);
    const span=mapTileSize*2**mapZoom;
    const dx=((px-cx+span*1.5)%span)-span/2;
    if(Math.abs(dx)>rect.width*.34||Math.abs(py-cy)>rect.height*.32)mapPoint={lat:own.lat,lng:own.lng};
  }
  const [x,y]=mapProjection.forward(mapPoint.lat,mapPoint.lng,mapZoom);
  const left=x-rect.width/2,top=y-rect.height/2;
  const keep=new Set();
  const tiles=2**mapZoom;
  for(let tx=Math.floor(left/256);tx<=Math.floor((left+rect.width)/256);tx++){
    for(let ty=Math.max(0,Math.floor(top/256));ty<tiles&&ty<=Math.floor((top+rect.height)/256);ty++){
      const key=`${mapZoom},${tx},${ty}`;
      keep.add(key);
      let tile=tileLayer.querySelector(`[data-tile="${key}"]`);
      if(!tile){
        const wrapped=(tx%tiles+tiles)%tiles;
        tile=document.createElement('img');
        tile.alt='';
        tile.draggable=false;
        tile.dataset.tile=key;
        tile.src=`https://tile.openstreetmap.org/${mapZoom}/${wrapped}/${ty}.png`;
        tileLayer.append(tile);
      }
      if(frame){
        const radarKey=key+','+frame;
        radarKeep.add(radarKey);
        let radar=radarLayer.querySelector(`[data-tile="${radarKey}"]`);
        if(!radar){
          radar=document.createElement('img');
          radar.alt='';
          radar.draggable=false;
          radar.dataset.tile=radarKey;
          radar.src=radarTile((tx%tiles+tiles)%tiles,ty,mapZoom,frame);
          radarLayer.append(radar);
        }
        radar.style.transform=`translate(${tx*256-left}px,${ty*256-top}px)`;
      }
      tile.style.transform=`translate(${tx*256-left}px,${ty*256-top}px)`;
    }
  }
  for(const tile of [...tileLayer.children])if(!keep.has(tile.dataset.tile))tile.remove();
  for(const tile of [...radarLayer.children])if(!radarKeep.has(tile.dataset.tile))tile.remove();
  const pins=[...livePins(),...mappedLandmarks()];
  if(showE85) for(const station of e85Stations) pins.push({...station,icon:'e85-station'});
  const visible=new Set();
  for(const pin of pins){
    if(!/^[\w-]{1,80}$/.test(pin.id))continue;
    const [px,py]=mapProjection.forward(pin.lat,pin.lng,mapZoom);
    const offset=(px-x+tiles*256*1.5)%(tiles*256)-tiles*128;
    const pxOnMap=offset+rect.width/2,pyOnMap=py-top;
    if(pxOnMap<0||pxOnMap>rect.width||pyOnMap<0||pyOnMap>rect.height)continue;
    visible.add(pin.id);
    let marker=pinLayer.querySelector(`[data-live-pin="${pin.id}"]`);
    if(!marker){
      marker=document.createElement('button');
      marker.type='button';
      marker.className='live-member-pin';
      marker.dataset.livePin=pin.id;
      pinLayer.append(marker);
    }
    const label=pin.id===member?.id?'You':String(pin.name||'TEC member');
    const icon=pin.icon==='e85-station'||mapIcons.has(pin.icon)?pin.icon:'';
    if(marker.dataset.icon!==icon || marker.getAttribute('aria-label')!==label){
      marker.dataset.icon=icon;
      marker.setAttribute('aria-label',label);
      marker.innerHTML=(icon==='e85-station'?'<img src="assets/map-icons/e85-station.png" alt="">':mapIconImage(icon))+`<span>${esc(label)}</span>`;
    }
    marker.classList.toggle('live-pin-self',pin.id===member?.id);
    marker.style.left=pxOnMap+'px';
    marker.style.top=pyOnMap+'px';
  }
  for(const marker of [...pinLayer.children])if(!visible.has(marker.dataset.livePin))marker.remove();
  const detail=$('.live-member-detail');
  const chosen=pins.find(pin=>pin.id===chosenPin);
  detail.hidden=!chosen;
  const name=chosen?.id===member?.id?'You':chosen?.name;
  detail.textContent=chosen?.opensMaps
    ? [name, chosen.note || (chosen.event?'Cruise pin':'Landmark')].join(' · ')
    : chosen?.icon==='e85-station'
    ? [name, chosen.address || 'E85 station'].join(' · ')
    : chosen ? name+' · Live now' : '';
  if(chosen?.opensMaps || chosen?.icon==='e85-station'){
    const maps=document.createElement('a');
    const mapUrl=appleMapBridge ? 'https://maps.apple.com/?ll=' : 'https://www.google.com/maps/search/?api=1&query=';
    maps.href=mapUrl+encodeURIComponent(`${chosen.lat},${chosen.lng}`);
    maps.textContent='Open in Maps';
    detail.append(' · ',maps);
  }
}

function changeMapZoom(delta) {
  followBackupMap=false;
  if(googleMapAvailable){
    googleMapBridge.postMessage(JSON.stringify({action:'zoom',delta}));
    return;
  }
  mapZoom=Math.max(5,Math.min(18,mapZoom+delta));
  drawLiveMap();
}

function syncLiveMap() {
  syncRoadMenu();
  updateLiveMemberList();
  const phase=pendingLiveStart&&liveState.mode==='off'?'starting':liveState.mode;
  const active=phase!=='off';
  const countdown=phase==='countdown';
  const canSkip=countdown && liveState.canSkipCountdown;
  for(const button of document.querySelectorAll('[data-live-map="skip"]')){
    button.hidden=!canSkip;
    button.disabled=!canSkip||Boolean(pendingLiveSkip);
  }
  const starting=countdown||phase==='starting'||phase==='locating';
  const banner=$('#live-map-session');
  const note=phase==='countdown'?`Going live in ${liveState.seconds}s…`:
    phase==='starting'?'Starting Live Map…':phase==='locating'?'Waiting for your location…':
    phase==='reconnecting'?'Live Map is reconnecting…':phase==='live'?'Live location sharing is on.':'';
  if(banner){
    const timer=banner.querySelector('.live-session-countdown');
    banner.hidden=!active;
    banner.querySelector('.live-session-label').textContent=countdown?'Going live in':note;
    timer.hidden=!countdown;
    if(countdown)timer.textContent=`${liveState.seconds}s`;
    banner.querySelector('[data-live-map="stop"]').textContent=starting?'Cancel':'Stop Sharing';
  }
  const share=$('[data-live-map="share"]');
  if(!share){scheduleGoogleMap();return;}
  share.disabled=!active&&!liveAvailable;
  share.textContent=starting?'Cancel':active?'Stop Sharing':'Go Live';
  const idleNote=liveAvailable
    ?'Your location stays private during the countdown.'
    :liveMapBridge
      ?'Live Map is unavailable while the live location service is offline.'
      :'Live location sharing is unavailable in this build.';
  $('.live-map-message').textContent=liveMessage||note||idleNote;
  const expandedStatus=$('.live-map-expanded-status');
  const statusLabel=expandedStatus.querySelector('span');
  const seconds=expandedStatus.querySelector('strong');
  const statusText=liveMessage||(countdown?'Going live in':phase==='live'?'You’re Live':note)||idleNote;
  const secondsText=countdown?`${liveState.seconds}s`:'';
  if(statusLabel.textContent!==statusText)statusLabel.textContent=statusText;
  seconds.hidden=!countdown;
  if(seconds.textContent!==secondsText)seconds.textContent=secondsText;
  $('[data-live-map="toggle-size"]').setAttribute('aria-label',liveMapExpanded?'Return to normal map view':'Expand map');
  drawLiveMap();
}

async function handleLiveMapClick(button) {
  const action=button.dataset.liveMap;
  if(action==='alert'){openRoadChoices();return;}
  if(action==='member-list'){showLiveMemberList();return;}
  if(action==='toggle-size'){setLiveMapExpanded(!liveMapExpanded);return;}
  if(action==='backup'){
    googleMapBridge.postMessage(JSON.stringify({action:'hide'}));
    googleMapAvailable=false;
    drawLiveMap();
    return;
  }
  if(action==='e85'){
    showE85=!showE85;
    if(showE85)void loadE85();
    drawLiveMap();return;
  }
  if(action==='radar'){
    showRadar=!showRadar;
    clearInterval(radarTimer);
    if(showRadar)radarTimer=setInterval(drawLiveMap,30000);
    drawLiveMap();return;
  }
  if(action==='satellite'){googleSatellite=!googleSatellite;drawLiveMap();return;}
  if(action==='theme'){
    googleDaylight=!googleDaylight;
    try { memberStorage.setItem('tec-map-daylight',String(googleDaylight)); } catch {}
    drawLiveMap();return;
  }
  if(action==='zoom-in'){changeMapZoom(1);return;}
  if(action==='zoom-out'){changeMapZoom(-1);return;}
  if(action==='recenter'){
    followBackupMap=true;
    chosenPin=null;
    const me=liveState.members?.find(pin=>pin.id===member?.id);
    mapPoint=me?{lat:me.lat,lng:me.lng}:{lat:26.82,lng:-80.12};
    googleKeepZoom=true;
    googleCameraVersion++;
    drawLiveMap();return;
  }
  if(!member)return;
  const owner=member.id;
  if(action==='skip'){
    if(liveState.mode!=='countdown'||!liveState.canSkipCountdown||pendingLiveSkip)return;
    const skip={};
    pendingLiveSkip=skip;
    liveMessage='';
    syncLiveMap();
    try{
      const response=await liveBridge('skip',owner);
      if(member?.id===owner&&pendingLiveSkip===skip){
        liveStatusToken++;
        applyLiveState(response);
      }
    }catch(error){
      if(member?.id===owner&&pendingLiveSkip===skip&&liveState.mode==='countdown')liveMessage=error.message;
    }finally{
      if(pendingLiveSkip===skip){pendingLiveSkip=null;syncLiveMap();}
    }
    return;
  }
  const stop=action==='stop'||pendingLiveStart||liveState.mode!=='off';
  if(!stop&&!liveAvailable)return;
  if(!stop&&action!=='confirm'){
    sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Share your live location?</h2>
      <p>Nearby TEC members who are also live can see your current location and display name after the countdown, or sooner if you tap Go Live Now. Sharing continues when you leave this screen or lock your phone. Stop sharing from TEC${window.TecAndroidLiveMap ? ' or the Android notification' : ''}. No route history is saved.</p>
      <button type="button" class="action full" data-live-map="confirm">Go Live</button></div>`,true);
    return;
  }
  const start=stop?null:{};
  if(stop)pendingLiveSkip=null;
  pendingLiveStart=start;
  button.disabled=true;
  try{
    liveMessage='';
    let response;
    if(stop)response=await liveBridge('stop',owner);
    else {
      dialog.close();
      setLiveMapExpanded(true);
      $('[data-live-map="toggle-size"]')?.focus({preventScroll:true});
      response=await liveBridge('start',owner);
    }
    if(member?.id===owner&&(!start||pendingLiveStart===start)){
      pendingLiveStart=null;
      liveStatusToken++;
      applyLiveState(response);
    }
  }catch(error){
    if(member?.id===owner&&(!start||pendingLiveStart===start)){
      pendingLiveStart=null;
      liveMessage=error.message;
      syncLiveMap();
    }
  }finally{button.disabled=false;}
}

document.addEventListener('click',event=>{
  const listItem=event.target.closest('[data-live-member]');
  if(listItem){focusLiveMember(listItem.dataset.liveMember);return;}
  const pin=event.target.closest('[data-live-pin]');
  if(pin){chosenPin=pin.dataset.livePin;drawLiveMap();return;}
  const action=event.target.closest('button[data-live-map]');
  if(action&&!action.disabled)void handleLiveMapClick(action);
});
window.addEventListener('resize',drawLiveMap);
if(googleMapAvailable){
  googleMapBridge.onmessage=event=>{
    if(event.data.startsWith('control:')){
      const action=event.data.slice(8);
      const button=$(`.live-map-page [data-live-map="${CSS.escape(action)}"]`);
      if(button&&!button.disabled)void handleLiveMapClick(button);
      return;
    }
    if(event.data==='unavailable')googleMapAvailable=false;
    googleTilesPending=event.data==='tiles-pending';
    if(event.data==='tiles-loaded')lastGoogleMapUpdate='';
    drawLiveMap();
  };
  document.addEventListener('scroll',scheduleGoogleMap,{capture:true,passive:true});
  document.addEventListener('animationend',scheduleGoogleMap);
  new MutationObserver(scheduleGoogleMap).observe($('#sheet'),{attributes:true,attributeFilter:['open']});
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){if(googleMapAvailable)updateGoogleMap();}
  else{scheduleGoogleMap();void readLiveState();}
});
setInterval(()=>{void readLiveState();},1000);

setInterval(()=>{if(view==='liveMap' && !document.hidden)refreshCruisePins();},30000);

// Road alerts arrive with the existing live map response, never via push.
const seenRoadAlerts=new Set();
let roadSending=false;
function roadTicket(){
  return liveState.mode==='live' && member && liveState.members?.find(p=>p.id===member.id)?.roadTicket;
}
function receiveRoadAlerts(update){
  if(update.mode!=='live'||!member){
    dismissRoadBanner();
    if(update.mode==='off')seenRoadAlerts.clear();
    return;
  }
  if(document.hidden||dialog.open||document.querySelector('.tec-road-banner'))return;
  const time=roadTicket()?.at;
  if(!Number.isSafeInteger(time))return;
  for(const pin of update.members||[]){
    const alert=pin.roadAlert;
    if(pin.id===member.id||!alert||!alert.id||seenRoadAlerts.has(alert.id)||!Number.isSafeInteger(alert.at)||time-alert.at>=20000)continue;
    const i=tecRoadChoices.findIndex(([kind])=>kind===alert.kind);
    if(i<0)continue;
    if(seenRoadAlerts.size>=128)seenRoadAlerts.delete(seenRoadAlerts.values().next().value);
    seenRoadAlerts.add(alert.id);
    showRoadBanner(i,pin.name);
    break;
  }
}
async function sendLiveAlert(index){
  if(!member||roadSending||!tecRoadChoices[index])return;
  const owner=member.id,ticket=roadTicket();
  if(!ticket){toast('Go live and wait for the map to connect before sending an alert.');return;}
  const [kind]=tecRoadChoices[index];
  roadSending=true;
  try{
    const reply=await request('/api/road-alerts','POST',{kind,ticket});
    if(member?.id===owner)toast(reply.ok?'Live alert sent.':'Unable to send alert.');
  }catch(e){if(member?.id===owner)toast(e.message||'Unable to send alert.');}
  finally{roadSending=false;syncRoadMenu();}
}
const tecRoadChoices=[
  ['police','Police Activity Ahead'],['signal','We Split Up'],
  ['fuel','I’m stopping for gas'],['work','Construction Delay Ahead'],['watch','Be Right There']
];
let roadMenuHTML, roadMenuArt;
function prepareRoadMenu(){
  if(roadMenuHTML)return;
  roadMenuHTML=`<div class="form-sheet private-garage-panel tec-road">
    ${closeButton()}<h2 id="sheet-title" class="g-title">Live Alerts</h2>
    <p role="status" data-road-status></p>
    <div class="g-list">${tecRoadChoices.map(([art,label],i)=>`
      <button type="button" class="g-entry tec-alert-card" data-road-choice="${i}">
        ${garageArt(art)}<span>${label}</span>${garageIcon('chevron')}
      </button>`).join('')}</div>
    <button type="button" class="action secondary full" data-action="close-sheet">Cancel</button>
  </div>`;
  // Decode the bundled icon sheet while entering the map, never on the tap path.
  roadMenuArt=new Image();
  roadMenuArt.decoding='async';
  roadMenuArt.src='assets/motor.webp';
  roadMenuArt.decode?.().catch(()=>{});
}

function syncRoadMenu(){
  if(!dialog.open)return;
  const status=dialog.querySelector('[data-road-status]');
  if(!status)return;
  const ready=!roadSending && Boolean(roadTicket());
  const message=roadSending?'Sending your previous alert…':ready
    ?'Tap to share an alert with nearby live members.'
    :liveState.mode==='off'?'Go live to send an alert.':'Waiting for the live map to connect…';
  if(status.textContent===message)return;
  status.textContent=message;
  for(const button of dialog.querySelectorAll('[data-road-choice]'))button.disabled=!ready;
}

function openRoadChoices(){
  if(!member||dialog.open||document.hidden||view!=='liveMap')return;
  prepareRoadMenu();
  // Send this before modal layout. A map covering the WebView can delay
  // requestAnimationFrame, especially with the full-screen native controls.
  if(googleMapAvailable)postMapUpdate({action:'hide'});
  dismissRoadBanner();
  modalRequest++;
  sheet(roadMenuHTML,true);
  syncRoadMenu();
  dialog.querySelector('.tec-road').addEventListener('click',event=>{
    const button=event.target.closest('[data-road-choice]');
    if(!button||button.disabled||!member||roadSending||!roadTicket())return;
    const i=Number(button.dataset.roadChoice);
    dialog.close();
    void sendLiveAlert(i);
  });
}

// Retain TEC Test's exact alert sound and per-member mute preference.
const soundKey = () => 'tec-alert-audio:' + member.id;
function roadAudioEnabled() {
  try { return memberStorage.getItem(soundKey()) !== 'off'; } catch { return true; }
}
let alertAudio;
function playRoadTone() {
  if (!roadAudioEnabled()) return;
  try {
    const context = alertAudio ||= new (window.AudioContext || window.webkitAudioContext)();
    context.resume().catch(()=>{});
    for (const delay of [0.02,0.215,0.41]) {
      const start = context.currentTime + delay, vol = context.createGain();
      vol.gain.setValueAtTime(0,start);
      vol.gain.linearRampToValueAtTime(0.43,start+.006);
      vol.gain.linearRampToValueAtTime(0.32,start+.091);
      vol.gain.linearRampToValueAtTime(0,start+.123);
      vol.connect(context.destination);
      for(const [multiple,level] of [[1,1],[2,.127],[3,.04]]){
        const wave = context.createOscillator(), gain=context.createGain();
        gain.gain.value=level;
        wave.frequency.value=988*multiple;
        wave.connect(gain).connect(vol);
        wave.start(start); wave.stop(start+.124);
      }
    }
  } catch { toast('Sound unavailable on this device.'); }
}
function roadAudioControl(){
  return `<button type="button" class="tec-audio-setting" role="switch" data-road-audio aria-checked="${roadAudioEnabled()}">
    <span>Audible Alerts</span><i aria-hidden="true"></i></button>`;
}
document.addEventListener('click',event=>{
  const toggle=event.target.closest('[data-road-audio]');
  if(!toggle||!member||!dialog.contains(toggle))return;
  const on=!roadAudioEnabled();
  try{memberStorage.setItem(soundKey(),on?'on':'off');}
  catch{toast('Unable to save your sound setting.');return;}
  toggle.setAttribute('aria-checked',String(on));
});
let roadExpiry, roadResize;
function dismissRoadBanner(){
  clearTimeout(roadExpiry);
  roadResize?.disconnect();
  roadResize=null;
  const node=document.querySelector('.tec-road-banner');
  if(!node)return;
  node.remove();
  document.documentElement.style.removeProperty('--road-banner-bottom');
  scheduleGoogleMap();
}
function showRoadBanner(index, sender){
  if(!member||liveState.mode!=='live'||document.hidden||!Number.isInteger(index)||!tecRoadChoices[index])return;
  dismissRoadBanner();
  const [art,label]=tecRoadChoices[index];
  const name=String(sender||'').trim()||'TEC member';
  const node=document.createElement('aside');
  node.className='tec-road-banner';
  node.setAttribute('aria-label','Live alert');
  node.innerHTML=`${garageArt(art)}
    <div class="tec-road-copy" role="alert" aria-atomic="true">
      <span class="tec-road-kicker">Live Alert</span>
      <strong>${label}</strong>
      <small>Sent by <bdi></bdi></small>
    </div>
    <button type="button" aria-label="Dismiss alert">×</button>`;
  node.querySelector('bdi').textContent=name;
  node.querySelector('button').onclick=dismissRoadBanner;
  document.body.appendChild(node);
  function position(){
    if(!node.isConnected)return;
    document.documentElement.style.setProperty('--road-banner-bottom',Math.ceil(node.offsetTop+node.offsetHeight+7)+'px');
    scheduleGoogleMap();
  }
  position();
  if(window.ResizeObserver){roadResize=new ResizeObserver(position);roadResize.observe(node);}
  playRoadTone();
  roadExpiry=setTimeout(dismissRoadBanner,6000);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)dismissRoadBanner()});
