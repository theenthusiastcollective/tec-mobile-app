'use strict';
const isMemberApp = true;
const statusLabels = {going:'Going', interested:'Interested', declined:'Can’t make it'};
const previewLabel = () => '';
const firstName = () => member.name.trim().split(/\s+/)[0];
let member = null, vehicles = [], memberGarages = [], events = [], photos = [];
const homeFeatureSlots = new Map();
let primaryVehicleSave;
let rsvps = {}, view = 'home', filter = 'all', toastTimer, revision = 0, modalRequest = 0;
let previousEvents = [], galleryEventId = '', eventPhotos = [], galleryStatus = '', galleryRequest = 0;
let dataError = '', loading = false;
const splash = $('#tec-splash'), shell = $('#member-app'), dialog = $('#sheet');
const launchOptions = new URLSearchParams(location.search);
const splashLaunch = launchOptions.has('launch');
let announcementRequest = 0;
let announcementOpening = 0;
let pendingAnnouncement;
let pushSequence = 0;
let pushOperation = Promise.resolve();
const lastPushSync = new Map();
const pushReplies = new Map();
const bell = $('[data-action="updates"]');
const myGarageShortcut=document.createElement('button');
myGarageShortcut.type='button';
myGarageShortcut.className='my-garage-shortcut';
myGarageShortcut.dataset.nav='garage';
myGarageShortcut.setAttribute('aria-label','My Garage');
myGarageShortcut.innerHTML=icon('garage');
shell.querySelector('.app-header').prepend(myGarageShortcut);
const setWeatherMember = installTecConditions(myGarageShortcut);
const liveMapSession = document.createElement('div');
liveMapSession.id='live-map-session';
liveMapSession.hidden=true;
liveMapSession.innerHTML=`<div class="live-session-status">
  <span class="live-session-label"></span><strong class="live-session-countdown" hidden></strong>
  <button type="button" class="action" data-live-map="skip" hidden>Go Live Now</button></div>
  <button type="button" class="action secondary" data-live-map="stop">Stop Sharing</button>`;
$('.app-footer').prepend(liveMapSession);

if (window.TecAndroidPush) window.TecAndroidPush.onmessage = ({data}) => {
  let answer;
  try { answer = JSON.parse(data); } catch { return; }
  const reply = pushReplies.get(answer.requestId);
  if (reply) reply(answer);
};

function pushDevice(action, memberId, channel = 'announcements') {
  const requestId = ++pushSequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pushReplies.delete(requestId);
      reject(new Error('Android did not respond. Please try again.'));
    }, action === 'enable' ? 120000 : 15000);
    pushReplies.set(requestId, answer => {
      clearTimeout(timer);
      pushReplies.delete(requestId);
      if (answer.error) reject(new Error(answer.error));
      else resolve(answer);
    });
    try {
      window.TecAndroidPush.postMessage(JSON.stringify({action,memberId,requestId,channel}));
    } catch (error) {
      clearTimeout(timer);
      pushReplies.delete(requestId);
      reject(error);
    }
  });
}

function queuePushUpdate(update) {
  const work = pushOperation.then(update);
  pushOperation = work.catch(() => undefined);
  return work;
}

function syncPush(memberId) {
  if (!window.TecAndroidPush) return;
  for (const channel of ['announcements',directPushChannel]) {
    const needsSync = () => Date.now() - (lastPushSync.get(channel) || 0) >= 3600000;
    if (!needsSync()) continue;
    void queuePushUpdate(async () => {
      if (member?.id !== memberId || !needsSync()) return;
      const {enabled,allowed} = await pushDevice('state',memberId,channel);
      if (!enabled || !allowed) return;
      const {installationId,token} = await pushDevice('sync',memberId,channel);
      if (member?.id !== memberId) return;
      await request('/api/android/push-device','PUT',{installationId,token,channel});
      lastPushSync.set(channel,Date.now());
    }).catch(() => undefined);
  }
}

async function changePush(enable, memberId, channel = 'announcements') {
  await queuePushUpdate(async () => {
    if (member?.id !== memberId) return;
    if (enable) {
      const {installationId,token} = await pushDevice('enable',memberId,channel);
      if (member?.id !== memberId) return;
      await request('/api/android/push-device','PUT',{installationId,token,channel});
      if (member?.id !== memberId) return;
      await pushDevice('activate',memberId,channel);
      lastPushSync.set(channel,Date.now());
    } else {
      const {installationId} = await pushDevice('clear',memberId,channel);
      await request('/api/android/push-device','DELETE',{installationId,channel});
      lastPushSync.delete(channel);
    }
  });
}

async function showPushAnnouncement() {
  if (!member || !pendingAnnouncement) return false;
  const {id, memberId} = pendingAnnouncement;
  pendingAnnouncement = null;
  if (member.id !== memberId) return false;
  const token = ++modalRequest;
  try {
    const {announcement} = await request('/api/announcements/' + encodeURIComponent(id));
    if (member?.id !== memberId || token !== modalRequest) return true;
    sheet(`<div class="sheet-body">${closeButton()}<h2 id="sheet-title">${esc(announcement.title)}</h2>
      <p>${esc(announcement.body)}</p><button class="action secondary" data-action="updates">All notifications</button></div>`, true);
    const seen = [...new Set([id,...readAnnouncements(memberId)])].slice(0,250);
    try { localStorage.setItem(announcementKey(memberId),JSON.stringify(seen)); } catch {}
  } catch (error) {
    if (member?.id === memberId && token === modalRequest) toast(error.message);
  }
  if (member?.id === memberId) void refreshAnnouncements();
  return true;
}

window.tecOpenAnnouncement = (id, memberId) => {
  if (!/^news_[a-f0-9]{32}$/.test(id) || typeof memberId !== 'string') return;
  pendingAnnouncement = {id, memberId};
  void showPushAnnouncement();
};

function announcementKey(memberId) {
  return 'tec-announcements-read:' + memberId;
}

function readAnnouncements(memberId) {
  try {
    const ids = JSON.parse(localStorage.getItem(announcementKey(memberId)) || '[]');
    return new Set(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set();
  }
}

function setBellUnread(unread) {
  bell.setAttribute('aria-label', unread ? 'Notifications, unread updates' : 'Notifications');
  bell.style.color = unread ? '#fff' : '';
  bell.style.filter = unread ? 'drop-shadow(0 0 4px #ff3b46)' : '';
  bell.style.position = 'relative';
  bell.querySelector('.notification-dot')?.remove();
  if (!unread) return;
  const dot = document.createElement('span');
  dot.className = 'notification-dot';
  dot.setAttribute('aria-hidden', 'true');
  dot.style.cssText = 'position:absolute;top:7px;right:7px;width:7px;height:7px;border-radius:50%;background:#ff3b46;box-shadow:0 0 5px #ff3b46;pointer-events:none';
  bell.append(dot);
}

async function refreshAnnouncements({open = false} = {}) {
  const memberId = member?.id;
  if (!memberId || (!open && announcementOpening)) return;
  const token = open ? ++modalRequest : modalRequest;
  const requestId = ++announcementRequest;
  if (open) announcementOpening = requestId;
  try {
    const {announcements} = await request('/api/announcements');
    if (requestId !== announcementRequest || member?.id !== memberId) return;
    const read = readAnnouncements(memberId);
    const unread = announcements.filter(item => !read.has(item.id));
    setBellUnread(unread.length > 0);
    if (!open || modalRequest !== token) return;
    const history = announcements.filter(item => read.has(item.id));
    const items = entries => entries.map(item =>
      `<article><h3>${esc(item.title)}</h3><p>${esc(item.body)}</p></article>`).join('');
    sheet(`<div class="sheet-body">${closeButton()}<h2 id="sheet-title">Notifications</h2>
      ${unread.length ? items(unread) : '<p>No unread notifications.</p>'}
      <details><summary>View old notifications</summary>
        ${history.length ? items(history) : '<p>No older notifications.</p>'}
      </details></div>`, true);
    const seen = [...new Set([...announcements.map(item => item.id), ...read])].slice(0, 250);
    try { localStorage.setItem(announcementKey(memberId), JSON.stringify(seen)); }
    catch { return; }
    setBellUnread(false);
  } catch (error) {
    if (open && modalRequest === token && member?.id === memberId) toast(error.message);
  } finally {
    if (announcementOpening === requestId) announcementOpening = 0;
  }
}

// The recipient must be the organizer's verified TEC member ID.
const tecContactMemberId = 'm_09f3cdcda8904ac580328fe56806290d';

const accentColors = [
  ['red','TEC Red'], ['blue','Blue'], ['green','Green'],
  ['yellow','Yellow'], ['orange','Orange'], ['purple','Purple']
];
const accentStorageKey = 'tec-accent-color';
let accentColor = 'red';

function applyAccent(color) {
  accentColor = accentColors.some(([id]) => id === color) ? color : 'red';
  document.documentElement.dataset.tecAccent = accentColor;
}

function restoreAccent(memberId) {
  let saved;
  try {
    const key = accentStorageKey + ':' + memberId;
    saved = memberStorage.getItem(key);
    // Move the old device-wide preference to the first account using this update.
    if (!saved) {
      saved = memberStorage.getItem(accentStorageKey);
      if (saved) {
        memberStorage.setItem(key, saved);
        memberStorage.removeItem(accentStorageKey);
      }
    }
  } catch {}
  applyAccent(saved);
}
applyAccent('red');

function selectAccentColor(color) {
  if (!member || !accentColors.some(([id]) => id === color)) return;
  applyAccent(color);
  try { memberStorage.setItem(accentStorageKey + ':' + member.id, color); }
  catch { toast('Theme changed, but this device could not save it.'); }
  for (const button of dialog.querySelectorAll('[data-accent-color]')) {
    button.setAttribute('aria-pressed', String(button.dataset.accentColor === color));
  }
}

function showSettings() {
  const owner = member.id;
  modalRequest++;
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Settings</h2>
    <fieldset class="accent-settings">
      <legend>Theme Color</legend>
      <div class="accent-options">${accentColors.map(([id,label])=>
        `<button type="button" data-accent-color="${id}" aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${id===accentColor}"></button>`
      ).join('')}</div>
    </fieldset>
    <div class="settings-actions">
      <button type="button" data-action="map-icons">Map Icons</button>
      ${roadAudioControl()}
      ${window.TecAndroidPush ? '<button type="button" data-action="push-enable" disabled>Push Notifications</button>' : ''}
      <button type="button" data-action="recover">Reset Password</button>
      <button type="button" data-action="delete-account">Delete Account</button>
      <button type="button" data-action="contact-tec">Contact The Enthusiast Collective</button>
      <form data-form="logout">${errorLine}<button type="submit" class="action secondary full">Sign out</button></form>
      <a class="settings-privacy" href="https://teccarclub.com/privacy.html">Privacy Policy</a>
    </div>
    <p class="form-error" data-settings-status role="status"></p>
    <p class="settings-version">${esc($('#tec-app-version')?.textContent?.trim()||'')}</p></div>`,true);
  const button = dialog.querySelector('[data-action="push-enable"]');
  if (button) void refreshSettingsPush(button,owner);
}

function showDeleteAccount() {
  if (!member) return;
  modalRequest++;
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Delete Account</h2>
    <p>Request permanent deletion of your TEC account and associated data. Your account stays active while TEC processes the request. Allow up to 30 days. TEC will email you when the deletion is complete.</p>
    <form data-form="delete-account">
      ${errorLine}
      <button type="submit" class="action full">Request Account Deletion</button>
      <button type="button" class="action secondary full" data-action="settings">Cancel</button>
    </form></div>`,true);
}

async function refreshSettingsPush(button,owner) {
  const status = dialog.querySelector('[data-settings-status]');
  try {
    const {enabled,allowed} = await pushDevice('state',owner);
    if (!button.isConnected || !dialog.open || member?.id !== owner) return;
    button.dataset.action = enabled ? 'push-disable' : 'push-enable';
    button.textContent = enabled ? 'Turn Off Push Notifications' : 'Enable Push Notifications';
    status.textContent = enabled && !allowed ? 'Android Settings is blocking TEC announcement alerts.' : '';
  } catch (error) {
    if (!button.isConnected || !dialog.open || member?.id !== owner) return;
    button.dataset.action = 'push-retry';
    button.textContent = 'Retry Push Notification Status';
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

const errorLine = '<p role="alert" class="form-error"></p>';
const clubImage = path => /^\/(?:assets\/[a-zA-Z0-9_.%/-]+|api\/media\/[A-Za-z0-9_-]+)$/.test(path || '') && !path.includes('..') ? path : '';
const pathFor = id => '/api/events/' + encodeURIComponent(id);
const selected = (a,b) => a === b ? ' selected' : '';
function asVehicle(row, owner, personal) {
  return {...row, owner, personal, identity:garageIdentity(row), title:[row.year,row.make,row.model].filter(Boolean).join(' '), image:clubImage(row.imageUrl)};
}
function memberGarageRecord(id, garageVehicles) {
  const cover = garageVehicles.find(vehicle => vehicle.primary)
    || garageVehicles.find(vehicle => vehicle.image) || garageVehicles[0];
  return {...cover, id, vehicles:garageVehicles};
}
function asEvent(row) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return null;
  const date = new Date(row.date + 'T12:00:00Z');
  if (Number.isNaN(+date)) return null;
  const format = options => date.toLocaleDateString('en-US',{...options,timeZone:'UTC'});
  return {...row,isoDate:row.date,weekday:format({weekday:'short'}),dayName:format({weekday:'long'}),
    day:row.date.slice(8),month:format({month:'short'}),monthName:format({month:'long'}),year:row.date.slice(0,4),
    dateLabel:format({dateStyle:'full'}),thumbnail:clubImage(row.imageUrl),short:row.type,startLabel:row.time,
    location:row.venue?.name || row.city,address:row.venue?.address || '',stops:row.stops || []};
}
async function request(path, method='GET', body) {
  const options = {method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}};
  if (method !== 'GET') options.headers['x-tec-request']='1';
  if (body instanceof FormData) options.body=body;
  else if (body !== undefined) {
    options.headers['Content-Type']='application/json';
    options.body=JSON.stringify(body);
  }
  const controller = path.startsWith('/api/auth/') || path === '/api/me' ? new AbortController() : null;
  const timer = controller && setTimeout(() => controller.abort(), 20000);
  if (controller) options.signal = controller.signal;
  try {
    const response=await fetch(path,options);
    const data=await response.json().catch(()=>null);
    if (!response.ok || !data) {
      if (response.status===401 && member) resetSession('Please sign in again.');
      throw new Error(data?.error || 'TEC could not complete the request. Please try again.');
    }
    return data;
  } catch (error) {
    if (controller?.signal.aborted) throw new Error('TEC is taking too long to respond. Check your connection and try again.');
    throw error;
  } finally {
    if (controller) clearTimeout(timer);
  }
}
const chatBubble = document.createElement('button');
chatBubble.type = 'button';
chatBubble.className = 'chat-bubble';
chatBubble.setAttribute('aria-label', 'TEC member chat');
chatBubble.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h11a2 2 0 0 1 2 2v8"/><path d="M5 7h11a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-5l-5 3v-3H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><circle cx="7" cy="12.5" r=".8"/><circle cx="10.5" cy="12.5" r=".8"/><circle cx="14" cy="12.5" r=".8"/></svg><span class="chat-unread" hidden></span>';
bell.before(chatBubble);

// The native webviews open user-tapped HTTPS links with the system handler.
// WhatsApp mark from Simple Icons 13.21.0. Only the tile follows the theme.
const whatsappLink = document.createElement('a');
whatsappLink.className = 'whatsapp-link';
whatsappLink.hidden = true;
whatsappLink.rel = 'noreferrer';
whatsappLink.setAttribute('aria-label','Request to join TEC on WhatsApp');
whatsappLink.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#25D366" d="M.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.332 11.89-11.89A11.9 11.9 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945Z"/><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>';
chatBubble.before(whatsappLink);
function setWhatsAppInvite(invite) {
  if (typeof invite === 'string' && /^https:\/\/chat\.whatsapp\.com\/[a-zA-Z0-9_-]{16,64}$/.test(invite)) {
    whatsappLink.href = invite;
  } else {
    whatsappLink.removeAttribute('href');
  }
  whatsappLink.hidden = !whatsappLink.hasAttribute('href');
}

let chatRequest = 0;
chatBubble.addEventListener('click',()=>{
  if(!member)return;
  if (directUnread) openDirectInbox();
  else openGroupChat();
});
function moderationMenu(label, type, target, blockAction = '') {
  return `<details class="moderation-menu">
    <summary aria-label="${esc(label)}">⋯</summary>
    <div class="moderation-actions">
      <button type="button" data-action="report-content" data-report-type="${esc(type)}" data-report-target="${esc(target)}">${type==='member'?'Report Member':'Report'}</button>
      ${blockAction}
    </div>
  </details>`;
}

function showReport(type,target) {
  modalRequest++;
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">${type==='member'?'Report Member':'Report Content'}</h2>
    <p>The TEC organizer will receive your report privately${type==='direct-message'?' along with the selected message':''}.</p>
    <form data-form="report-content" data-report-type="${esc(type)}" data-id="${esc(target)}">
      <label>Reason<select name="reason" required><option value="">Choose a reason</option>
        <option>Harassment or bullying</option><option>Inappropriate content</option>
        <option>Spam or scam</option><option>Other</option>
      </select></label>
      <label>Details (optional)<textarea name="details" maxlength="500" rows="3"></textarea></label>
      ${errorLine}<button type="submit" class="action full">Send Report</button>
    </form></div>`,true);
}

async function toggleGarageBlock(button, peerId) {
  const current = member.id;
  button.disabled = true;
  try {
    const path = directPath(peerId) + '/block';
    const {blocked} = await request(path);
    if (!button.isConnected || member?.id !== current) return;
    await request(path,'PUT',{blocked:!blocked});
    if (member?.id !== current) return;
    if (button.isConnected) {
      button.textContent = blocked ? 'Block Member' : 'Unblock Member';
      button.closest('details').open = false;
    }
    toast(blocked ? 'Member unblocked.' : 'Member blocked.');
  } catch (error) {
    if (member?.id === current) toast(error.message);
  } finally {
    button.disabled = false;
  }
}

function openGroupChat() {
  if (!member) return;
  modalRequest++;
  sheet(`<div class="form-sheet chat-sheet group-chat-panel">${closeButton()}<h2 id="sheet-title">TEC member chat</h2>${chatTabs(false)}
    <div class="chat-thread" role="log" aria-label="Chat messages"></div>
    <p class="chat-status" role="status">Loading messages…</p>
    <form class="chat-composer" data-form="chat-message">
    <textarea aria-label="Message" placeholder="Write a message…" name="message" maxlength="1000" rows="1" required disabled></textarea>
    <button class="action" disabled>Send</button>${errorLine}</form></div>`,true);
  void refreshChat();
}
function chatRead(key) {
  try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
}
function chatUnread(show) {
  groupUnread = show;
  updateChatIndicator();
}
async function refreshChat() {
  if (!member || document.hidden) return;
  const owner=member.id, requestId=++chatRequest;
  try {
    const {messages,paused}=await request('/api/chat');
    if (requestId!==chatRequest || member?.id!==owner) return;
    const panel=dialog.open && dialog.querySelector('.group-chat-panel');
    const key='tec-chat-read:'+owner, lastRead=chatRead(key);
    if(!panel){
      chatUnread(messages.some(message=>message.id>lastRead && message.memberId!==owner));
      return;
    }
    const thread=panel.querySelector('.chat-thread');
    const atBottom=thread.scrollHeight-thread.scrollTop-thread.clientHeight<24;
    const display=[...messages].reverse().map(message=>{
      const own=message.memberId===owner;
      const stamp=new Date(message.createdAt);
      const time=stamp.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
      return `<article class="chat-message ${own?'chat-message-own':'chat-message-other'}">
        ${own?'':`<strong class="chat-sender">${esc(message.name)}</strong>${moderationMenu('Club chat message actions','chat-message',message.id)}`}
        <div class="chat-text"><p>${esc(message.body)}</p>
          <time datetime="${esc(stamp.toISOString())}" title="${esc(stamp.toLocaleString())}">${esc(time)}</time></div>
      </article>`;
    }).join('');
    if(thread.dataset.renderedMessages!==display){
      thread.dataset.renderedMessages=display;
      thread.innerHTML=display;
      if(atBottom)thread.scrollTop=thread.scrollHeight;
    }
    panel.querySelector('.chat-status').textContent=paused?'The organizer paused posting.':messages.length?'':'No messages yet.';
    panel.querySelector('textarea').disabled=paused;
    panel.querySelector('form button').disabled=paused || !!panel.querySelector('form').dataset.saving;
    if(atBottom){
      try { localStorage.setItem(key,String(Math.max(lastRead,messages[0]?.id||0))); } catch {}
      chatUnread(false);
    }else chatUnread(messages.some(message=>message.id>lastRead && message.memberId!==owner));
  }catch(error){
    const status=dialog.open && dialog.querySelector('.group-chat-panel .chat-status');
    if(requestId===chatRequest && member?.id===owner && status)status.textContent=error.message;
  }
}
setInterval(()=>{
  if(!member || document.hidden)return;
  if(!dialog.open || dialog.querySelector('.group-chat-panel'))void refreshChat();
  void refreshDirectUnread();
  void refreshDirectPanel();
},5000);

function resetSession(message='') {
  setWeatherMember(null);
  setWhatsAppInvite('');
  clearCruisePins();
  clearLiveMap(member?.id);
  homeFeatureSlots.clear();
  revision++; modalRequest++; member=null; vehicles=[]; events=[]; photos=[]; memberGarages=[]; garageChoice={make:'',model:''}; rsvps={}; primaryVehicleSave=null;
  previousEvents=[]; galleryEventId=''; eventPhotos=[]; galleryStatus=''; galleryRequest++;
  lastPushSync.clear();
  dataError=''; loading=false; view='home'; filter='all'; publishedPerks=[];savedPerkShops.clear();
  announcementRequest++; setBellUnread(false);
  chatRequest++; directUnreadRequest++; directUnread=0; chatUnread(false);
  dialog.close(); $('#sheet-content').replaceChildren(); $('#app-main').replaceChildren();
  shell.hidden=true; splash.hidden=false;
  showLogin(message);
}
const rememberedEmailKey = 'tec-remembered-email';
function rememberedEmail() {
  try { return localStorage.getItem(rememberedEmailKey) || ''; }
  catch { return ''; }
}
function showLogin(message='') {
  const email = rememberedEmail();
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Member sign in</h2>
    <form data-form="login"><label>Email<input type="email" name="email" autocomplete="username" value="${esc(email)}" required></label>
    <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="remember" ${email?'checked':''} style="width:auto;min-height:0;margin:0">Remember my email on this device</label>
    <p role="alert" class="form-error">${esc(message)}</p><button class="action full">Sign in</button></form>
    <button class="small-link" data-action="recover">Forgot password?</button> <button class="small-link" data-action="registration-code">I have a signup code</button></div>`, true);
}
function showRegistration() {
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Create a TEC account</h2>
    <form data-form="register">
      <label>Display name<input name="displayName" autocomplete="nickname" maxlength="80" required></label>
      <label>Email<input type="email" name="email" autocomplete="email" required></label>
      <p>Use at least 8 characters, including a number.</p>
      <label>Password<input type="password" name="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
      <label>Confirm password<input type="password" name="confirm" autocomplete="new-password" minlength="8" maxlength="128" required></label>
      <label><input type="checkbox" name="localParticipationAgreement" required>
        I confirm that I live in the Palm Beaches, Martin County, St. Lucie County, or the surrounding area, and plan to participate in TEC group activities.
      </label>
      ${errorLine}<button class="action full">Create account</button>
    </form><p><a href="https://teccarclub.com/privacy.html">Privacy Policy</a></p></div>`, true);
}
function showRegistrationCode(email) {
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Confirm your email</h2>
    <p>Enter the six-digit code from your TEC signup email.</p>
    <form data-form="confirm-registration"><label>Email<input type="email" name="email" value="${esc(email)}" required></label>
    <label>Verification code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required></label>
    ${errorLine}<button class="action full">Verify email</button></form></div>`, true);
}
const recoveryKey = 'tec-password-request';
function recoveryEmail() {
  try {
    const saved = JSON.parse(localStorage.getItem(recoveryKey));
    if (saved && saved.until > Date.now()) return saved.email;
  } catch {}
  localStorage.removeItem(recoveryKey);
  return '';
}
function showRecoveryCode() {
  const email = recoveryEmail();
  if (!email) throw new Error('Request a new reset email.');
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Enter verification code</h2>
    <p>Enter the six-digit code sent to ${esc(email)}.</p>
    <form data-form="confirm-code"><label>Verification code
    <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required></label>
    ${errorLine}<button class="action full">Verify code</button></form>
    <button class="small-link" data-action="recover">Request a new code</button></div>`, true);
}
function showRecoveryLink(token = '') {
  const email = recoveryEmail();
  const prompt = email ? `Continue to reset the password for ${esc(email)}.` : 'Continue only if you requested this TEC email.';
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">${email ? 'Reset password' : 'Confirm your email'}</h2>
    <p>${prompt}</p><form data-form="confirm-link">
    ${token ? '' : '<label>Link from your TEC email<input name="link" type="url" autocomplete="off" required></label><p>Open the link on this phone, or press and hold the link in your email, copy it, and paste it here.</p>'}
    ${errorLine}<button class="action full">Continue</button></form></div>`, true);
  dialog.querySelector('form').emailToken = token;
}
function showNewPassword(email) {
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Choose a new password</h2>
    <p>${esc(email)}</p><form data-form="new-password">
    <label>New password<input type="password" name="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
    <label>Confirm password<input type="password" name="confirm" autocomplete="new-password" minlength="8" maxlength="128" required></label>
    <p>Use at least 8 characters, including a number.</p>${errorLine}<button class="action full">Save password</button></form></div>`, true);
  dialog.querySelector('form').recoveryEmail = email;
}
function tokenFromResetLink(value) {
  try {
    const url = new URL(value);
    if (url.origin === 'https://teccarclub.com' && !url.username && !url.password &&
        ['/', '/android/reset'].includes(url.pathname)) {
      return /^#email-confirm\/([A-Za-z0-9_-]{32,256})$/.exec(url.hash)?.[1] || '';
    }
  } catch {}
  return '';
}
window.tecReceiveEmailLink = token => {
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) return;
  revision++; modalRequest++;
  showRecoveryLink(token);
};
function setMember(profile) {
  if (member?.id && member.id !== profile.member.id) {
    clearLiveMap(member.id);
    homeFeatureSlots.clear();
  }
  if (member?.id !== profile.member.id) {
    restoreAccent(profile.member.id);
  }
  member=profile.member;
  const subtitle = typeof profile.perkSubtitle === 'string' ? profile.perkSubtitle.trim() : '';
  perkSubtitle = !subtitle || /^member discounts$/i.test(subtitle) ? defaultPerkSubtitle : subtitle;
  setWhatsAppInvite(profile.whatsappInvite);
  void prepareLiveMap(member.id);
  vehicles=profile.vehicles.map(row=>asVehicle(row,member.name,true));
  $('.avatar').setAttribute('aria-label','Settings');
  splash.hidden=true; shell.hidden=false;
  setWeatherMember(member.id);
}
async function startMember({splashLogin, requireSession = false} = {}) {
  const token=++revision;
  const profile=await request('/api/me');
  if (token!==revision) return;
  if (splashLogin && (!dialog.open || !splashLogin.isConnected || splashLogin.dataset.saving
      || splashLogin.elements.password.value
      || splashLogin.elements.email.value!==splashLogin.elements.email.defaultValue)) return;
  if (!profile.member) {
    if (window.TecAndroidPush) void pushDevice('signedOut','signed-out').catch(() => undefined);
    const message=profile.membershipRemoved?'This membership is no longer active.':'';
    if (requireSession) {
      throw new Error(message || 'TEC could not start your session. Try signing in again.');
    }
    if (splashLogin && !member) {
      splashLogin.querySelector('.form-error').textContent=message;
    } else {
      resetSession(message);
    }
    return;
  }
  dialog.close(); setMember(profile); void refreshChat();
  syncPush(member.id);
  void refreshDirectUnread();
  if (!consumeDirectPush() && pendingAnnouncement) void showPushAnnouncement();
  else void refreshAnnouncements();
  await refresh();
}
function returnToLaunchScreen() {
  if (!splashLaunch || shell.hidden) return false;
  setWeatherMember(null);
  shell.hidden=true;
  splash.hidden=false;
  void applyLandingAppearance();
  return true;
}
async function refresh() {
  const token=++revision;
  loading=true; dataError=''; render();
  try {
    const [profile,listing,garages,gallery]=await Promise.all(['/api/me','/api/events','/api/garage','/api/gallery'].map(path=>request(path)));
    if (token!==revision) return;
    if (profile.member?.id!==member?.id) {resetSession('Please sign in to your account.');return;}
    setMember(profile);
    const now = Date.now();
    const easternDate = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit'});
    const parts = Object.fromEntries(easternDate.formatToParts(now).map(({type,value}) => [type,value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    if(Array.isArray(listing.eventRegions) && listing.eventRegions.length) eventRegions=listing.eventRegions;
    const activeEvents = listing.events.map(asEvent).filter(e => e && e.status !== 'cancelled');
    const hasEnded = e => {
      const end = Date.parse(e.end);
      return Number.isFinite(end) ? end < now : e.isoDate < today;
    };
    events = activeEvents.filter(e => !hasEnded(e)).sort((a,b) => Date.parse(a.start)-Date.parse(b.start));
    previousEvents = activeEvents.filter(hasEnded).sort((a,b) => b.isoDate.localeCompare(a.isoDate));
    rsvps=Object.fromEntries(events.filter(e=>e.myRsvp).map(e=>[e.id,statusLabels[e.myRsvp.status]]));
    memberGarages = garages.members.filter(owner => owner.vehicles.length).map(owner =>
      memberGarageRecord(owner.id,owner.vehicles.map(row => asVehicle(row,owner.name,false))));
    photos=gallery.photos.filter(photo=>clubImage(photo.url));
    if (galleryEventId) {
      if (previousEvents.some(e => e.id === galleryEventId)) void loadGalleryEvent(galleryEventId);
      else {
        galleryEventId = '';
        galleryRequest++;
      }
    }
  } catch(error) {
    if(token===revision) dataError=error.message;
  } finally {
    if(token===revision) {loading=false;render();}
  }
}
function garagePage() {
  return `<section class="page"><div class="private-garage-heading"><h1 class="page-title">MY GARAGE</h1>
    <div class="shop-category-list" role="group" aria-label="Garage tools">
      <button type="button" class="action secondary shop-category-button" data-private-contacts-open>${categoryContent('contact','Shop Contacts','Save and share shop details')}</button>
      <button type="button" class="action secondary shop-category-button" data-private-maintenance-open>${categoryContent('tools','Maintenance Log','Track service and repair costs')}</button>
    </div><h2 class="page-title">My Builds</h2></div>${vehicles.map(v=>`<article class="vehicle-card">${garagePhotoRail(v)}
    <div class="vehicle-copy"><h2>${esc(v.title)}</h2><div class="tec-build">${buildSpecs(v)}</div>
      <div class="private-vehicle-actions"><button class="action secondary" data-vehicle="${esc(v.id)}">View/Edit</button></div>
      ${vehicles.length>1 ? `<label class="primary-vehicle-choice"><input type="checkbox" data-primary-vehicle="${esc(v.id)}"
        aria-label="Make ${esc(v.title)} the primary vehicle" ${v.primary?'checked':''} ${primaryVehicleSave?'disabled':''}> Make Primary Vehicle</label>` : ''}
    </div></article>`).join('')}
    <button class="action full" data-action="add-vehicle">${vehicles.length?'Add vehicle':'Create Garage'}</button>
    </section>`;
}
async function savePrimaryVehicle(input) {
  if (!member || primaryVehicleSave) return;
  const restoreFocus = document.activeElement===input;
  const save = {owner:member.id};
  primaryVehicleSave = save;
  document.querySelectorAll('[data-primary-vehicle]').forEach(choice => {choice.disabled=true;});
  try {
    const {primaryVehicleId} = await request('/api/garage/primary','PUT',{
      vehicleId:input.dataset.primaryVehicle, primary:input.checked
    });
    if (primaryVehicleSave!==save || member?.id!==save.owner) return;
    const markPrimary = vehicle => ({...vehicle,primary:vehicle.id===primaryVehicleId});
    vehicles = vehicles.map(markPrimary);
    memberGarages = memberGarages.map(garage => garage.id===save.owner
      ? memberGarageRecord(garage.id,garage.vehicles.map(markPrimary))
      : garage);
    toast(primaryVehicleId ? 'Primary vehicle updated.' : 'Primary vehicle cleared.');
  } catch(error) {
    if (primaryVehicleSave===save) toast(error.message);
  } finally {
    if (primaryVehicleSave===save) {
      primaryVehicleSave = null;
      const shouldRestoreFocus = restoreFocus && document.activeElement===document.body;
      render();
      if (shouldRestoreFocus) {
        document.querySelector(`[data-primary-vehicle="${CSS.escape(input.dataset.primaryVehicle)}"]`)?.focus({preventScroll:true});
      }
    }
  }
}
// Keep legacy labels readable. The owner's saved vehicle is only changed on Save.
const buildFields=[
 ['engine','engine','Engine & power','Intake, boost, fueling, exhaust, tune…'],
 ['drive','gear','Transmission & drivetrain','Transmission, converter, gears…'],
 ['suspension','brakes','Suspension & brakes','Springs, shocks, brakes…'],
 ['wheels','wheel','Wheels & tires','Wheel sizes, tire setup…'],
 ['mods','spark','What makes it special','Tell the story behind your build…']
];
const garageKey=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const garageMakes=new Map(Object.entries({vw:'Volkswagen',volkswagen:'Volkswagen',chevy:'Chevrolet',chevrolet:'Chevrolet',mercedes:'Mercedes-Benz',mercedesbenz:'Mercedes-Benz',ford:'Ford',dodge:'Dodge',bmw:'BMW',mazda:'Mazda',porsche:'Porsche',toyota:'Toyota',ram:'RAM',gmc:'GMC',cadillac:'Cadillac',honda:'Honda',tesla:'Tesla',infiniti:'Infiniti',mclaren:'McLaren'}));
function garageIdentity(v){
 const raw=String(v.model||'').trim();
 const make=garageMakes.get(garageKey(v.make))||(garageKey(v.make)==='f'&&/^mustang\b/i.test(raw)?'Ford':String(v.make||'').trim());
 if(v.build?.model)return {make,model:v.build.model,trim:v.build.trim||''};
 let model=raw,trim='';
 const families={
   Ford:/^(Mustang Mach-E|Mustang|Bronco Sport|Bronco II|Bronco|Explorer Sport Trac|Explorer|F[ -]?[12345]50|F[ -]?100)(?:\s+(.+))?$/i,
   Dodge:/^(Charger|Challenger|Viper|Durango)(?:\s+(.+))?$/i,
   Chevrolet:/^(Corvette|Camaro)(?:\s+(.+))?$/i,
   Porsche:/^(911)(?:\s+(.+))?$/i
 };
 const match=Object.hasOwn(families,make)&&families[make].exec(raw);
 if(match){
   model=match[1].replace(/^f[ -]?(\d+)$/i,'F-$1').replace(/^[a-z]+$/i,x=>x[0].toUpperCase()+x.slice(1).toLowerCase());
   trim=match[2]||'';
 }
 if(make==='Ford'&&/^(shelby )?gt[ -]?(350r?|500)$/i.test(raw)){model='Mustang';trim=raw;}
 if(make==='Volkswagen'&&/^(golf )?gti$/i.test(raw))model='Golf GTI';
 if(make==='Mazda'&&/^(mx[ -]?5( miata)?|miata)$/i.test(raw))model='MX-5 Miata';
 if(make==='Mazda'&&/^3$/.test(raw))model='Mazda3';
 if(make==='Tesla'&&/^cyberbeast$/i.test(raw)){model='Cybertruck';trim=raw;}
 if(make==='BMW'&&/^G80 M3 /i.test(raw)){model='M3';trim=raw.slice(7)+' (G80)';}
 if(make==='Cadillac'&&/^ct5-v blackwing$/i.test(raw)){model='CT5';trim='-V Blackwing';}
 return {make,model,trim};
}
function vehicleModelName(model,trim){
 return model+(trim?(trim.startsWith('-')?'':' ')+trim:'');
}
let garageChoice={make:'',model:''};
function garageMatches(v,choice=garageChoice){
 return (!choice.make||garageKey(v.identity.make)===garageKey(choice.make))&&
   (!choice.model||garageKey(v.identity.model)===garageKey(choice.model));
}
function garageListOptions(key){
 const options=new Map();
 for(const g of memberGarages)for(const v of g.vehicles){
   if(key==='model'&&!garageMatches(v,{make:garageChoice.make}))continue;
   const label=v.identity[key],id=garageKey(label);
   if(!options.has(id))options.set(id,{label,owners:new Set()});
   options.get(id).owners.add(g.id);
 }
 return [...options.values()].sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));
}
function chooseGarageFilter(key){
 const all='All '+key+'s';
 const options=[{label:'',owners:new Set(memberGarages.filter(g=>key==='make'||g.vehicles.some(v=>garageMatches(v,{make:garageChoice.make}))).map(g=>g.id))},...garageListOptions(key)];
 sheet(`<section class="tec-build pop"><div class="pickhead"><h2 id="sheet-title">${key==='make'?'Choose make':esc(garageChoice.make)+' models'}</h2>${closeButton()}</div>
   <input type="search" autocomplete="off" placeholder="Search ${key}s" aria-label="Search ${key}s">
   <div class="results"></div></section>`,true);
 const input=dialog.querySelector('.tec-build input'),list=dialog.querySelector('.results');
 const show=()=>{list.innerHTML=options.map(({label,owners},i)=>{
   if(!garageKey(label).includes(garageKey(input.value)))return '';
   const active=garageKey(garageChoice[key])===garageKey(label);
   return `<button class="option" type="button" data-choice="${i}" aria-pressed="${active}"><span>${esc(label||all)}</span><small>${owners.size} member${owners.size===1?'':'s'}</small>${active?garageIcon('check'):''}</button>`;
 }).join('')||'<p>No matching garages.</p>';};
 input.oninput=show;show();
 list.onclick=event=>{
   const option=event.target.closest('[data-choice]');if(!option)return;
   const label=options[Number(option.dataset.choice)].label;
   if(key==='make'&&label!==garageChoice.make)garageChoice.model='';
   garageChoice[key]=label;dialog.close();render();$('#app-scroll').scrollTop=0;
 };
}
function buildInitial(name){
 return '<span class="initial">'+esc(name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase())+'</span>';
}
function buildName(v){
 const {make,model,trim}=v.identity;
 return `<span class="coverHead"><span class="kicker">${esc(v.year)} ${esc(make)}</span><strong class="vehicleName${(model.length+trim.length)>19?' extended':''}">${esc(model)}<span class="trim">${esc(trim?(trim.startsWith('-')?'':' ')+trim:'')}</span></strong></span>`;
}
function membersPage(){
 const control=k=>`<button type="button" class="filter ${garageChoice[k]?'chosen':''}" data-catalog-filter="${k}" ${k==='model'&&!garageChoice.make?'disabled':''}><span><span class="mini">${k}</span><strong>${esc(garageChoice[k]||'All '+k+'s')}</strong></span>${garageIcon('chevron')}</button>`;
 let count=0,owners=0;
 const cards=memberGarages.map(g=>{
   const matches=g.vehicles.filter(v=>garageMatches(v));
   if(!matches.length)return '';
   const v=matches.find(c=>c.primary)||matches.find(c=>c.image)||matches[0];
   owners++;count+=matches.length;
   const photos=vehiclePhotoUrls(v),n=g.vehicles.length;
   return `<article class="car">
   <button class="cover" data-member-garage="${esc(g.id)}" data-first-car="${esc(v.id)}" aria-label="View ${esc(g.owner)}’s ${esc(v.title)}">
   ${photos.length?`<img src="${esc(photos[0])}" alt="" loading="lazy">`:'<span class="emptyPhoto">'+icon('garage')+'</span>'}
   ${buildName(v)}${photos.length>1?`<span class="count">${garageIcon('camera')} ${photos.length}</span>`:''}</button>
   <div class="caption"><button class="open-owner" data-member-garage="${esc(g.id)}" data-first-car="${esc(v.id)}">${buildInitial(g.owner)}<strong>${esc(g.owner)}</strong><span class="tail">${n>1?n+' vehicles':'View garage'}${garageIcon('chevron')}</span></button>${directMessageButton(g.id,g.owner)}</div></article>`;
 }).join('');
 return `<section class="page tec-build"><div class="titlebar"><h1>Member garages</h1></div>
 <div class="filters metal">${control('make')}${control('model')}<button class="ico" aria-label="Clear filters" data-catalog-filter="reset">${garageIcon('reset')}</button></div>
 <div role="status" class="counter">${owners} member${owners===1?'':'s'} <span class="dot"></span> ${count} vehicle${count===1?'':'s'}</div>
 <div class="grid">${cards||'<p class="empty-state">No matching garages. Clear the filters to see all members.</p>'}</div></section>`;
}
garagePaths.camera='M3 6h5l2-3h4l2 3h5v14H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z';
garagePaths.reset='M4 11a8 8 0 1 1 2 7M4 5v6h6';
garagePaths.engine='M1 10v6M4 13H1M4 9h3l2-3h7v3h3v3h2V9h2v10h-2v-3h-2v3H9l-3-3H4zM12 6V3M9 3h6';
function buildDial(n,unit,inset=false){
 const reading=Number(n).toLocaleString('en-US');
 const size=reading.length>7?' long':reading.includes(',')?' compact':'';
 let frac=Math.min(1,n/(unit==='WHP'?2000:1500)),ticks='';
 for(let i=0;i<=36;i++){let a=(i*180/36)-90;ticks+='<path d="M80 8V'+(i%6?13:17)+'" transform="rotate('+a+' 80 78)" stroke="'+(i/36<=frac?'var(--hot)':'#707683')+'" stroke-width="'+(i%6?1:1.7)+'"/>'}
 // Size from the formatted reading, including commas and fractional digits.
 const fontSize=reading.length<=3?24:reading.length<=5?20.5:reading.length<=7?17:14;
 const face=inset?`<g class="dial-copy"><text class="dial-value" x="79" y="59" font-size="${fontSize}">${esc(reading)}</text><text class="dial-unit" x="80" y="76">${unit}</text></g>`:'';
 const accessibility=inset?` role="img" aria-label="${esc(reading)} ${unit}"`:'';
 const label=inset?'':'<div class="reading'+size+'"><b>'+reading+'</b><small>'+unit+'</small></div>';
 return '<div class="dial"'+accessibility+'><svg viewBox="0 0 160 84" aria-hidden="true">'+ticks+'<path d="M22 78a58 58 0 0 1 116 0" stroke="#373d48" stroke-width="5"/><path d="M22 78a58 58 0 0 1 116 0" pathLength="100" stroke-dasharray="'+(100*frac)+' 100" stroke-width="5" class="lit"/>'+face+'</svg>'+label+'</div>'
}
function buildSpecs(v){
 const data=v.build||{};
 const gauges=[data.power!=null?buildDial(data.power,'WHP',v.personal):'',data.torque!=null?buildDial(data.torque,'LB-FT',v.personal):''].filter(Boolean);
 let first=!v.personal;
 const rows=buildFields.map(([k,glyph,title])=>{
   const value=k==='mods'?v.mods:data[k];
   if(!value)return '';
   const caption=v.personal?`<span class="build-key">${esc(title)}</span>`:title;
   const markup=`<details ${first?'open':''}><summary>${buildArt(k)}${caption}${garageIcon('chevron')}</summary><p>${esc(value)}</p></details>`;
   first=false;return markup;
 }).join('');
 return (gauges.length?`<div class="stats ${gauges.length===1?'single':''}">${gauges.join('')}</div>`:'')+
   (rows?`<div class="section"><h2>Build details</h2></div><div class="${v.personal?'build-cards':'metal rows'}">${rows}</div>`:'');
}
function showMemberGarage(id,firstId){
 const g=memberGarages.find(item=>item.id===id);if(!g)return;
 const v=g.vehicles.find(item=>item.id===firstId)||g.vehicles.find(item=>item.primary)||g.vehicles[0];
 const mine=g.id===member?.id;
 const tabs=g.vehicles.map(item=>`<button data-member-garage="${esc(g.id)}" data-first-car="${esc(item.id)}" class="${v===item?'selected':''}" aria-pressed="${item===v}">${esc(item.title)}</button>`).join('');
 sheet(`<div class="tec-build member-garage-body" data-garage-id="${esc(id)}" data-car="${esc(v.id)}">
 <div class="pickhead"><h2 id="sheet-title">${esc(g.owner)}’s Garage</h2>${closeButton()}</div>
 ${g.vehicles.length>1?'<div class="tabs">'+tabs+'</div>':''}
 <article class="detail"><div class="car"><div class="cover photo-stage">${vehicleCover(v)}${buildName(v)}</div>
 <div class="caption">${buildInitial(g.owner)}<strong>${esc(g.owner)}</strong><span class="subtle">${esc(v.color)}</span>${directMessageButton(g.id,g.owner)}</div></div>
 ${buildSpecs(v)}${vehiclePhotoGallery(v)}</article>
 ${mine?`<button type="button" class="dark save" data-edit="${esc(v.id)}">${garageIcon('edit')} Edit vehicle</button>`:
 `<div class="build-report"><span data-cover-report>${photoReportMenu(vehiclePhotoUrls(v)[0])}</span>${moderationMenu('Member actions','member',id,`<button type="button" data-action="garage-block" data-peer-id="${esc(id)}">Block or Unblock Member</button>`)}</div>`}
 </div>`,true);
 bindVehicleCover(dialog.querySelector('.member-garage-body'),v);
}

function galleryEventOptions(defaultLabel) {
  return `<option value="">${defaultLabel}</option>` + previousEvents.map(e =>
    `<option value="${esc(e.id)}"${selected(e.id, galleryEventId)}>${esc(e.title)} · ${e.month} ${Number(e.day)}, ${e.year}</option>`
  ).join('');
}
function visibleGalleryPhotos() {
  return galleryEventId ? eventPhotos : photos;
}
function galleryPhotoDetails({caption}) {
  return caption ? `<span class="gallery-caption">${esc(caption)}</span>` : '';
}
function galleryResults() {
  if (galleryEventId && galleryStatus) return galleryStatus;
  const visible = visibleGalleryPhotos();
  if (!visible.length) return `<p class="empty-state">${galleryEventId ? 'No photos for this event yet.' : 'No photos yet.'}</p>`;
  return `<div class="gallery-grid">${visible.map((p,i) =>
    `<article class="gallery-photo"><button class="gallery-button gallery-photo" data-photo="${i}"><img src="${esc(p.url)}" alt="TEC member photo ${i+1}" loading="lazy"></button></article>`
  ).join('')}</div>`;
}
// Pack each photo into the shorter column without changing the viewer or keyboard order.
let gallerySizes;
function layoutGallery() {
  gallerySizes?.disconnect();
  gallerySizes = null;
  const grid = document.querySelector('#gallery-results .gallery-grid');
  if (!grid || !window.ResizeObserver) return;
  const cards = Array.from(grid.children);
  function pack() {
    if (!grid.isConnected) return;
    const gap = parseFloat(getComputedStyle(grid).columnGap);
    const heights = cards.map(card => card.getBoundingClientRect().height);
    const bottom = [0, 0];
    cards.forEach((card, index) => {
      const col = bottom[0] <= bottom[1] ? 0 : 1;
      card.style.left = col ? 'calc(50% + ' + gap/2 + 'px)' : '0';
      card.style.top = bottom[col] + 'px';
      bottom[col] += heights[index] + gap;
    });
    grid.style.height = Math.max(...bottom) + 'px';
  }
  grid.classList.add('packed-photos');
  pack();
  gallerySizes = new ResizeObserver(pack);
  for (const card of cards) gallerySizes.observe(card);
}
async function loadGalleryEvent(eventId) {
  const token = ++galleryRequest;
  galleryEventId = eventId;
  eventPhotos = [];
  galleryStatus = '<p class="empty-state" role="status">Loading event photos…</p>';
  const update = () => {
    const results = $('#gallery-results');
    if (results) { results.innerHTML = galleryResults(); layoutGallery(); }
  };
  update();
  if (!eventId) return;
  try {
    const result = await request('/api/gallery?event=' + encodeURIComponent(eventId));
    if (token !== galleryRequest) return;
    eventPhotos = result.photos.filter(photo => clubImage(photo.url));
    galleryStatus = '';
  } catch {
    if (token !== galleryRequest) return;
    galleryStatus = '<p class="empty-state" role="alert">Event photos could not load. <button class="action secondary" data-action="retry-gallery-event">Retry</button></p>';
  }
  update();
}
function galleryPage() {
  return `<section class="page"><h1 class="page-title">Photo Gallery</h1>
    <div class="upload-row">
      <select id="gallery-event-filter" class="gallery-event-select" aria-label="Filter photos by event">${galleryEventOptions('All Photos')}</select>
      <button class="action secondary" data-action="photo-upload">Add photos</button>
    </div>
    <div id="gallery-results">${galleryResults()}</div>
  </section>`;
}
const defaultPerkSubtitle='Exclusive Member Discounts';
let perkSubtitle=defaultPerkSubtitle;
function categoryContent(art,title,subtitle) {
  return `${garageArt(art)}<span class="shop-category-copy"><span>${esc(title)}</span><small>${esc(subtitle)}</small></span>`;
}
function shopPage() {
  return `<section class="page shop-page"><h1 class="page-title">Shop</h1>
    <div class="shop-category-list">
      <button type="button" class="action secondary shop-category-button" data-nav="perks">${categoryContent('perks','Member Perks',perkSubtitle)}</button>
      <button type="button" class="action secondary shop-category-button" data-nav="garageSale">${categoryContent('sale','Garage Sale','Buy and Sell Vehicles and Parts')}</button>
      <a class="action secondary shop-category-button" href="https://theenthusiastcollective.printify.me/">${categoryContent('shirt','Support TEC','Shop for TEC Merch')}</a>
    </div>
  </section>`;
}
function merchPage(){return shopPage();}
const views={home,events:eventPage,garage:garagePage,members:membersPage,photos:galleryPage,shop:shopPage,perks:perksPage,merch:merchPage,garageSale:garageSalePage,liveMap:liveMapPage};
function homeFeature(slot, className, title, card) {
  const isOpen = slot.firstElementChild?.open;
  return `<details class="home-feature ${className}"${isOpen ? ' open' : ''}>
    <summary><h2 class="events-glance">${title}</h2></summary>
    ${card}
  </details>`;
}

async function refreshHomeFeature(id, path, key, update) {
  const placeholder = document.getElementById(id);
  if (!placeholder) return;
  let state = homeFeatureSlots.get(id);
  if (!state) {
    state = {slot: placeholder, request: 0};
    homeFeatureSlots.set(id, state);
  } else if (placeholder !== state.slot) {
    placeholder.replaceWith(state.slot);
  }

  const requestId = ++state.request;
  try {
    const data = (await request(path))[key];
    if (homeFeatureSlots.get(id) !== state || state.request !== requestId || data === undefined) return;
    const content = JSON.stringify(data);
    if (content !== state.content) {
      update(state.slot, data);
      state.content = content;
    }
  } catch {
    // Keep the last loaded content when the request fails.
  }
}

function loadNewsFlash() {
  return refreshHomeFeature('news-flash','/api/news-flash','newsFlash',(slot, newsFlash) => {
    slot.innerHTML = newsFlash ? homeFeature(slot, 'news-flash', esc(newsFlash.sectionTitle || 'NEWS FLASH'), `
      <article class="event-ticket event-ticket-compact news-flash-card">
        <div class="ticket-body">
          ${newsFlash.headline ? `<h3>${esc(newsFlash.headline)}</h3>` : ''}
          <p class="news-flash-message">${esc(newsFlash.message)}</p>
        </div>
      </article>`) : '';
  });
}

function loadChallenge() {
  return refreshHomeFeature('tec-challenge','/api/challenge','challenge',(slot, challenge) => {
    slot.innerHTML = challenge ? homeFeature(slot, 'tec-challenge', 'TEC Challenge', `
      <article class="event-ticket event-ticket-compact challenge-card">
        <div class="ticket-body">
          <h3 class="challenge-question">${esc(challenge.question)}</h3>
          <div class="ticket-footer">
            <button type="button" class="challenge-reveal-button" data-challenge-revision="${esc(challenge.revision)}" aria-haspopup="dialog">Show Answer</button>
          </div>
        </div>
      </article>`) : '';
  });
}

function spotlightExcerpt(bio) {
  const sentences = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('en', {granularity:'sentence'}).segment(bio), item => item.segment)
    : bio.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [bio];
  const excerpt = sentences.slice(0,2).join('').trim();
  if (excerpt.length > 240) {
    const end = excerpt.lastIndexOf(' ', 240);
    return excerpt.slice(0, end > 0 ? end : 240).trimEnd() + '…';
  }
  return excerpt;
}

function loadSpotlight() {
  return refreshHomeFeature('member-spotlight','/api/spotlight','spotlight',(slot, spotlight) => {
    slot.innerHTML = spotlight ? homeFeature(slot, 'member-spotlight', 'Friends in Fuel - Member Spotlight', `
      <article class="event-ticket event-ticket-compact spotlight-card">
        <div class="ticket-body">
          <h3 class="spotlight-name">${esc(spotlight.name)}</h3>
          <p class="spotlight-bio spotlight-excerpt">${esc(spotlightExcerpt(spotlight.bio))}</p>
          <div class="ticket-footer">
            <button type="button" class="spotlight-read-more" aria-haspopup="dialog">Read More</button>
          </div>
        </div>
      </article>`) : '';
    slot.querySelector('.spotlight-read-more')?.addEventListener('click', () => {
      modalRequest++;
      sheet(`<div class="media-dialog-tools">${closeButton()}</div>
        <div class="sheet-body spotlight-details">
          <p class="eyebrow">Friends in Fuel - Member Spotlight</p>
          <h2 id="sheet-title">${esc(spotlight.name)}</h2>
          <p class="spotlight-bio">${esc(spotlight.bio)}</p>
        </div>`, true);
    });
  });
}

async function revealChallengeAnswer(button) {
  button.disabled = true;
  const token = ++modalRequest;
  try {
    const version = encodeURIComponent(button.dataset.challengeRevision);
    const {answer} = await request('/api/challenge/answer?revision=' + version);
    if (button.isConnected && button.closest('details')?.open && token === modalRequest && !dialog.open) {
      sheet(`<div class="media-dialog-tools">${closeButton()}</div>
        <div class="sheet-body challenge-answer"><h2 id="sheet-title">TEC Challenge Answer</h2>
          <p>${esc(answer)}</p>
        </div>`, true);
    }
  } catch (error) {
    if (button.isConnected && button.closest('details')?.open && token === modalRequest && !dialog.open) {
      toast(error.message);
      void loadChallenge();
    }
  } finally {
    button.disabled = false;
  }
}

function render() {
  if (!member) return;
  nav();
  if(view==='garage')myGarageShortcut.setAttribute('aria-current','page');
  else myGarageShortcut.removeAttribute('aria-current');
  const status=dataError?`<p class="empty-state" role="alert">${esc(dataError)} <button class="action" data-action="refresh">Retry</button></p>`:'';
  $('#app-main').innerHTML=status+(loading&&!events.length&&!vehicles.length?'<p class="empty-state" role="status">Loading your membership…</p>':views[view]());
  fitRegionFilters();
  if (view==='photos' || gallerySizes) layoutGallery();
  syncLiveMap();
  if(view==='home') {
    void loadNewsFlash();
    void loadChallenge();
    void loadSpotlight();
  }
  if(view==='perks')loadPerks();
  if(view==='garageSale')void loadSaleListings();
}
function go(next) {
  if(next!=='liveMap')dismissRoadBanner();
  if(!Object.hasOwn(views,next))return;
  if(view==='home'&&next!=='home')modalRequest++;
  if(next==='liveMap'&&view!=='liveMap')liveMapExpanded=Boolean(window.TecAndroidLiveMap);
  if (next === 'photos' && view !== 'photos') {
    galleryEventId = '';
    eventPhotos = [];
    galleryRequest++;
  }
  view=next;render();$('#app-scroll').scrollTop=0;
  if(next==='liveMap')void prepareLiveMap(member?.id);
}
function vehiclePhotoUrls(vehicle) {
  return [...new Set([vehicle.image, ...(vehicle.photos || []).map(photo => photo.url)].map(clubImage).filter(Boolean))];
}

function garagePhotoRail(vehicle) {
  const images = vehiclePhotoUrls(vehicle);
  if (images.length < 2) return `<div class="vehicle-cover">${vehicleImage(vehicle)}</div>`;

  return `<div class="garage-photo-rail" role="region" tabindex="0" aria-label="${esc(vehicle.title)} photos">
    ${images.map((url,index) => `<button type="button" class="garage-photo-slide" data-vehicle-photo="${esc(url)}"
      aria-label="Open photo ${index+1} of ${images.length}">
      <img src="${esc(url)}" alt="" ${index===0?'':'loading="lazy"'} draggable="false">
    </button>`).join('')}
  </div>`;
}

function vehicleCover(vehicle) {
  const urls = vehiclePhotoUrls(vehicle);
  if (!urls.length) return vehicleImage(vehicle);
  return `<button type="button" class="vehicle-photo-open" data-vehicle-photo="${esc(urls[0])}" aria-label="Enlarge ${esc(vehicle.title)} photo">
    <img src="${esc(urls[0])}" alt="${esc(vehicle.title)}"></button>${photoArrows(urls.length)}`;
}

function vehiclePhotoGallery(vehicle) {
  const extras = vehiclePhotoUrls(vehicle).slice(1);
  if (!extras.length) return '';
  return `<div class="gallery-grid" aria-label="More vehicle photos">${extras.map((url,index) =>
    `<button type="button" class="gallery-button" data-vehicle-photo="${esc(url)}" aria-label="Open additional vehicle photo ${index+1}">
      <img src="${esc(url)}" alt="" loading="lazy">
    </button>`).join('')}</div>`;
}

function bindVehicleCover(card,vehicle) {
  const urls = vehiclePhotoUrls(vehicle);
  const cover = card.querySelector('.photo-stage');
  const report = card.querySelector('[data-cover-report]');
  if (urls.length < 2) return;
  bindPhotoArrows(cover,urls.length,0,index=>{
    cover.querySelector('img').src = urls[index];
    if (report) report.innerHTML = photoReportMenu(urls[index]);
  });
}

function openVehiclePhoto(button) {
  const garage = button.closest('.member-garage-body');
  const group = garage || button.closest('.garage-photo-rail, #sheet-content');
  if (!group) return;
  // The cover can be showing a different slide. Keep the original order for cycling.
  const urls = [...new Set([...group.querySelectorAll('[data-vehicle-photo]')].map(el=>clubImage(el.dataset.vehiclePhoto)).filter(Boolean))];
  const current = button.querySelector('img').getAttribute('src');
  const back = garage ? `<button class="close" type="button" data-member-garage="${esc(garage.dataset.garageId)}" data-first-car="${esc(garage.dataset.car)}">Back</button>` : closeButton();
  openPhotoViewer('Vehicle photo',urls.map(url=>({url})),urls.indexOf(current),back);
}

function vehicleForm(v={}) {
  const savedPhotos = (v.photos || []).filter(photo => clubImage(photo.url));
  const coverOptions = savedPhotos.map((photo,index) =>
    `<option value="${esc(photo.id)}" ${photo.id===v.image_id?'selected':''}>Saved photo ${index+1}${photo.status==='pending'?' (pending approval)':''}</option>`).join('');
  const thumbnails = savedPhotos.map((photo,index) =>
    `<figure style="margin:0"><img src="${esc(photo.url)}" alt="" loading="lazy" style="width:100%;height:auto"><figcaption>Saved photo ${index+1}</figcaption></figure>`).join('');
  const build=v.build||{};
  const selector=(key,label)=>`<label>${label}<span class="sel"><select required name="${key}" disabled><option>Loading…</option></select>${garageIcon('chevron')}</span></label>`;
  const field=(key,label,value,max)=>`<label>${label}<input name="${key}" value="${esc(value)}" maxlength="${max}"></label>`;
  const metric=(key,label,placeholder)=>`<label>${label}<input type="number" min="0" max="9999" step="any" inputmode="decimal" name="${key}" placeholder="${placeholder}" value="${esc(build[key])}"></label>`;
  sheet(`<div class="tec-build vehicle-editor"><div class="pickhead"><h2 id="sheet-title">${v.id?'Edit vehicle':'Add vehicle'}</h2>${closeButton()}</div>
    <form data-form="vehicle" data-id="${esc(v.id)}">
    <section class="metal box"><div class="formTitle">Vehicle</div><div class="fields three">${selector('year','Year')}${selector('make','Make')}${selector('model','Model')}</div>
    <div class="fields two">${field('trim','Trim / edition','',60)}${field('color','Color',v.color,50)}</div>
    <div data-picker-status role="status" class="subtle"></div>
    <details class="extra"><summary>Vehicle not listed?${garageIcon('chevron')}</summary>
    <p>Check the year and make. Contact TEC to request a missing model. Copy your unsaved notes before opening a message.</p>
    ${member.id===tecContactMemberId?'<p>Use Organizer Dashboard → Garage Models to add it.</p>':'<button type="button" class="dark" data-request-model>Message TEC</button>'}</details></section>
    <div class="section"><h2>Performance</h2><span class="subtle">Optional</span></div>
    <div class="metal box"><div class="fields two">${metric('power','Wheel horsepower','WHP')}${metric('torque','Torque (lb-ft)','lb-ft')}</div></div>
    <div class="section"><h2>Build details</h2><span class="subtle">Optional</span></div>
    <div class="metal rows">${buildFields.map(([k,glyph,label,hint])=>`<label class="mod group"><span>${buildArt(k)}${label}</span><textarea rows="3" name="${k}" maxlength="1800" placeholder="${hint}"></textarea></label>`).join('')}</div>
    <div class="section"><h2>Photos</h2></div>
    <div class="metal box"><label>Add vehicle photos<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" multiple></label>
    ${thumbnails?`<div class="gallery-grid">${thumbnails}</div>`:''}
    <label>Cover photo<select name="cover"><option value="">${v.image_id?'Keep current cover':'Use first uploaded photo'}</option>${coverOptions}</select></label></div>
    <details class="extra"><summary>Vehicle data sources${garageIcon('chevron')}</summary><p>Grouped by model year and supplemented by TEC. Coverage varies. Sources include <a href="https://github.com/plowman/open-vehicle-db">Open Vehicle DB</a>, <a href="https://github.com/abhionlyone/us-car-models-data">US Car Models Data by abhionlyone</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>) and <a href="https://github.com/n8barr/automotive-model-year-data">n8barr</a>.</p></details>
    ${errorLine}<button class="dark save" type="submit" disabled>${garageIcon('check')} Save vehicle</button></form></div>`,true);
  const form=dialog.querySelector('[data-form="vehicle"]'),f=form.elements;
  for(const [k] of buildFields)f[k].defaultValue=(k==='mods'?v.mods:build[k])??'';
  const note=form.querySelector('[data-picker-status]');
  const contact=form.querySelector('[data-request-model]');
  if(contact)contact.onclick=()=>{
    const text='Please add this vehicle to the garage list: '+[f.year.value,f.make.value].filter(Boolean).join(' ')+' ';
    openDirectThread(tecContactMemberId,new Map([[tecContactMemberId,{text}]]));
  };
  const owner=member.id;
  async function loadCatalog(){
    note.textContent='Loading vehicle list…';
    let years;
    try{
      years=(await request('/api/garage-models')).years;
      if(!years)throw new Error('The vehicle list is unavailable.');
    }catch(error){
      if(form.isConnected){
        note.textContent=error.message+' ';
        const retry=document.createElement('button');retry.type='button';retry.className='small-link';retry.textContent='Retry';
        retry.onclick=loadCatalog;note.append(retry);
      }
      return;
    }
    if(!form.isConnected||member?.id!==owner||!dialog.open)return;
    const current=new Date().getFullYear()+2;
    const set=(el,label,values,chosen)=>{
      el.replaceChildren(new Option(label,''));
      for(const value of values)el.add(new Option(value,value));
      el.disabled=!values.length;
      el.value=chosen&&values.includes(chosen)?chosen:'';
    };
    set(f.year,'Year',Array.from({length:current-1899},(_,i)=>String(current-i)),String(v.year||''));
    const isOriginalYear=()=>v.id&&Number(f.year.value)===v.year;
    function updateMake(chosen){
      const names=Object.keys(years[f.year.value]||{});
      if(isOriginalYear()&&!names.includes(v.make))names.push(v.make);
      set(f.make,'Make',names.sort((a,b)=>a.localeCompare(b)),chosen);
    }
    function updateModel(chosen){
      const models=[...(years[f.year.value]?.[f.make.value]||[])];
      if(isOriginalYear()&&v.make===f.make.value&&!models.includes(build.model||v.model))models.push(build.model||v.model);
      set(f.model,'Model',models.sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),chosen);
      note.textContent=f.year.value&&f.make.disabled?'No makes listed for that year. Use Vehicle not listed below.':'';
      form.querySelector('[type=submit]').disabled=f.make.disabled||f.model.disabled;
    }
    const norm=v.identity;
    const known=norm&&years[v.year]?.[norm.make]?.includes(norm.model)&&norm.trim.length<=60;
    updateMake(known?norm.make:v.make);
    updateModel(known?norm.model:build.model||v.model);
    f.trim.value=(known?norm.trim:build.trim)||'';
    f.year.onchange=()=>{updateMake();updateModel();f.trim.value='';};
    f.make.onchange=()=>{updateModel();f.trim.value='';};
    f.model.onchange=()=>{f.trim.value='';};
    form.dataset.catalogReady='1';
  }
  void loadCatalog();
}

function vehicleDetails(v){
 if(!v)return;
 sheet(`<div class="tec-build member-detail"><div class="pickhead"><h2 id="sheet-title">My garage</h2>${closeButton()}</div>
 <article class="detail"><div class="car"><div class="cover photo-stage">${vehicleCover(v)}${buildName(v)}</div><div class="caption">${buildInitial(v.owner)}<strong>${esc(v.owner)}</strong><span class="subtle">${esc(v.color)}</span></div></div>
 ${buildSpecs(v)}${vehiclePhotoGallery(v)}</article>
 ${v.personal?`<div class="vehicle-detail-actions"><button class="dark" data-edit="${esc(v.id)}">${garageIcon('edit')} Edit vehicle</button><button class="dark" data-remove-vehicle="${esc(v.id)}">Remove vehicle</button></div>`:''}</div>`,true);
 bindVehicleCover(dialog,v);
}
function confirmVehicleRemoval(vehicle) {
  if (!vehicle) return;
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Remove vehicle?</h2>
    <form data-form="remove-vehicle" data-id="${esc(vehicle.id)}" data-updated-at="${esc(vehicle.updated_at)}">
      <p>Remove <strong>${esc(vehicle.title)}</strong> from your garage? Any RSVP using this vehicle will stay saved without a vehicle selected.</p>
      ${errorLine}<div class="vehicle-detail-actions"><button class="action" type="submit">Remove vehicle</button>
      <button class="action secondary" type="button" data-vehicle="${esc(vehicle.id)}">Cancel</button></div>
    </form></div>`,true);
}
function photoReportMenu(url) {
  const photoId = url?.match(/^\/api\/media\/([A-Za-z0-9_-]+)$/)?.[1];
  return photoId ? moderationMenu('Photo actions','photo',photoId) : '';
}

function photoArrows(count) {
  if (count < 2) return '';
  return `<button type="button" class="photo-arrow" aria-label="Previous photo" data-step="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
    <button type="button" class="photo-arrow" aria-label="Next photo" data-step="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>`;
}

function bindPhotoArrows(stage,count,index,show) {
  if (count < 2) return;
  function move(step) {
    index = (index + step + count) % count;
    show(index);
  }
  for (const arrow of stage.querySelectorAll('.photo-arrow')) {
    arrow.addEventListener('click',()=>move(Number(arrow.dataset.step)));
  }
  stage.addEventListener('keydown',event=>{
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  });
}

function openPhotoViewer(title,items,start,back=closeButton(),canReport=true) {
  if (!items[start] || !clubImage(items[start].url)) return;
  sheet(`<div class="media-dialog-tools"><div data-photo-report></div>${back}</div>
    <div class="lightbox photo-viewer"><h2 id="sheet-title" hidden>${esc(title)}</h2>
      <div class="photo-stage"><img alt="${esc(title)}">${photoArrows(items.length)}</div>
      <div class="gallery-photo-details" aria-live="polite"></div>
    </div>`,true);
  const viewer = dialog.querySelector('.photo-viewer');
  const image = viewer.querySelector('img');
  const report = dialog.querySelector('[data-photo-report]');
  const details = viewer.querySelector('.gallery-photo-details');
  function show(index) {
    const photo = items[index];
    image.src = clubImage(photo.url);
    image.alt = photo.caption || title;
    details.innerHTML = galleryPhotoDetails(photo);
    if (canReport) report.innerHTML = photoReportMenu(photo.url);
  }
  bindPhotoArrows(viewer.querySelector('.photo-stage'),items.length,start,show);
  show(start);
}

function imageView(title,url) {
  if(!url)return;
  sheet(`<div class="media-dialog-tools">${closeButton()}</div><div class="lightbox event-flyer-lightbox"><h2 id="sheet-title">${esc(title)}</h2><img src="${esc(url)}" alt="${esc(title)}"></div>`,true);
}
function rsvpForm(e,mine) {
  const stops=e.stops.filter(s=>s.join);
  if(!stops.length||e.status==='cancelled')return '<p>RSVP is unavailable for this event.</p>';
  return `<form class="member-rsvp" data-form="rsvp" data-id="${esc(e.id)}"><h3>Your plan</h3>
    <label>RSVP<select name="status" required><option value="">Choose a response</option>${Object.entries(statusLabels).map(([k,v])=>`<option value="${k}"${selected(k,mine?.status)}>${v}</option>`).join('')}</select></label>
    <label>Join at<select name="joinStop" required>${stops.map(s=>`<option value="${esc(s.id)}"${selected(s.id,mine?.join_stop)}>${esc(s.name)}</option>`).join('')}</select></label>
    <label>Vehicle<select name="vehicleId"><option value="">No vehicle selected</option>${vehicles.map(v=>`<option value="${esc(v.id)}"${selected(v.id,mine?.vehicle_id)}>${esc(v.title)}</option>`).join('')}</select></label>
    <label>Guests<input type="number" min="0" max="10" name="guests" value="${esc(mine?.guests||0)}" required></label>
    <label style="margin-bottom:4px"><input type="checkbox" name="reminder" aria-describedby="rsvp-reminder-hint" ${mine?.reminder?'checked':''}> Send me a reminder</label>
    <small id="rsvp-reminder-hint" style="display:block;margin:0 0 12px;font-size:12px;line-height:1.45;font-weight:400;color:var(--muted,#c4c9d1);white-space:normal;text-align:left">${esc(e.reminderHint || 'With push notifications on, Going or Interested RSVPs get reminders 24 hours and 1 hour before the event.')}</small>${errorLine}
    <button class="action full">Save RSVP</button></form>`;
}
function eventLineup(attendees, stops) {
  const lineup = (attendees ?? []).filter(({status}) => status === 'going' || status === 'interested');
  const rows = lineup.map(person => {
    const vehicle = [person.year,person.make,person.model].filter(Boolean).join(' ');
    const stop = stops.find(({id}) => id === person.join_stop)?.name;
    const details = [vehicle,stop].filter(Boolean).join(' · ');
    const guests = Number(person.guests);
    return `<li><div><strong>${esc(person.name)}</strong>${details ? `<small>${esc(details)}</small>` : ''}</div>
      <span>${statusLabels[person.status]}${guests > 0 ? ' +' + guests : ''}</span></li>`;
  }).join('');
  return `<section class="event-lineup" aria-labelledby="lineup-title"><h3 id="lineup-title">The lineup</h3>
    ${rows ? `<ul>${rows}</ul>` : '<p>No RSVPs yet.</p>'}</section>`;
}
async function showEvent(id) {
  const token=++modalRequest;
  sheet(`<div class="sheet-body">${closeButton()}<h2 id="sheet-title">Event details</h2><p>Loading event…</p></div>`,true);
  try {
    const detail=await request(pathFor(id));
    if(token!==modalRequest||!dialog.open||!member)return;
    const e=asEvent(detail.event);
    const flyer=e.thumbnail?`<button class="detail-flyer" data-flyer="${esc(id)}"><img src="${esc(e.thumbnail)}" alt="${esc(e.title)}"><span>Tap flyer to enlarge</span></button>`:'';
    sheet(`<div class="media-dialog-tools">${closeButton()}</div>${flyer}<div class="sheet-body"><p class="eyebrow">${esc(e.type)}</p><h2 id="sheet-title">${esc(e.title)}</h2><p>${esc(e.dateLabel)} · ${esc(e.time)}</p><p>${esc(e.description)}</p><div class="event-venue-details"><strong>${esc(e.location)}</strong><p>${esc(e.address)}</p></div>
      ${rsvpForm(e,detail.myRsvp)}${eventLineup(detail.attendees,e.stops)}<h3>The day at a glance</h3><ol class="itinerary">${e.stops.map(s=>`<li><time>${esc(s.time)}<small>${esc(s.period)}</small></time><div><strong>${esc(s.name)}</strong><p>${esc(s.note)}</p></div></li>`).join('')}</ol></div>`,true);
  } catch(error) {
    if(token===modalRequest&&dialog.open&&member)sheet(`<div class="sheet-body">${closeButton()}<h2 id="sheet-title">Event details</h2><p>${esc(error.message)}</p><button class="action" data-event="${esc(id)}">Retry</button></div>`,true);
  }
}
const photoUploadLimit = 5 * 1024 * 1024;

async function preparePhoto(file) {
  if (!file.size) throw new Error('Choose a JPEG, PNG or WebP photo.');
  if (file.size <= photoUploadLimit) return file;

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    let scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
    for (const quality of [.9, .82, .74]) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
      if (blob && blob.size <= photoUploadLimit) {
        const extension = {'image/jpeg':'jpg','image/webp':'webp','image/png':'png'}[blob.type];
        if (extension) return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.' + extension, {type:blob.type});
      }
      scale *= .75;
    }
  } catch {
    throw new Error('This photo could not be resized. Try a JPEG, PNG or WebP copy.');
  } finally {
    URL.revokeObjectURL(url);
  }
  throw new Error('This photo is too large to resize for upload.');
}

async function upload(file,kind,eventId,caption) {
  const photo = await preparePhoto(file);
  const body=new FormData();body.set('file',photo);body.set('kind',kind);
  if (eventId) body.set('eventId',eventId);
  if (caption) body.set('caption',caption);
  return request('/api/uploads','POST',body);
}
function checkNewPassword(value) {
  if(typeof value!=='string'||[...value].length<8||!/[0-9]/.test(value))throw new Error('Use at least 8 characters, including a number.');
  if(value.length>128)throw new Error('Use no more than 128 characters.');
}
function showEventRecommendation() {
  modalRequest++;
  sheet(`<div class="form-sheet recommend-sheet">
    ${closeButton()}
    <h2 id="sheet-title">Recommend Event</h2>
    <p>Send a flyer, event details or both to the TEC organizer for review.</p>
    <form data-form="recommend-event">
      <label class="recommend-upload">
        <input type="file" accept="image/*" aria-label="Upload Event Flyer">
        <img hidden alt="Selected event flyer">
        <span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m3 18 5-5 3 3 5-6 6 7"/></svg><span data-flyer-label>Upload Event Flyer</span></span>
      </label>
      <button type="button" class="small-link" data-remove-flyer hidden>Remove flyer</button>
      <label>Event Details
        <textarea name="details" rows="4" maxlength="2000" placeholder="Event name, date, time, location and any other details"></textarea>
      </label>
      <p class="recommend-note">Your name and email are included so the organizer can reply.</p>
      ${errorLine}
      <button type="submit" class="action full">Send Recommendation</button>
    </form>
  </div>`,true);
  const form = dialog.querySelector('[data-form="recommend-event"]');
  const input = form.querySelector('input'), preview = form.querySelector('img');
  const remove = form.querySelector('[data-remove-flyer]');
  const label = form.querySelector('[data-flyer-label]');
  const error = form.querySelector('.form-error');
  const submit = form.querySelector('[type="submit"]');
  const clear = () => {
    input.value = '';
    preview.removeAttribute('src');
    preview.hidden = remove.hidden = true;
    label.textContent = 'Upload Event Flyer';
    error.textContent = '';
  };
  remove.onclick = clear;
  dialog.addEventListener('close', () => { clear(); form.reset(); }, {once:true});
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return clear();
    error.textContent = '';
    input.disabled = submit.disabled = remove.disabled = true;
    label.textContent = 'Preparing flyer…';
    try {
      const jpeg = await prepareEventFlyer(file);
      if (!dialog.open || !form.isConnected) return;
      preview.src = jpeg;
      preview.hidden = remove.hidden = false;
      label.textContent = 'Replace Flyer';
    } catch {
      clear();
      error.textContent = 'Choose a readable photo or screenshot under 25 MB.';
    } finally {
      input.disabled = submit.disabled = remove.disabled = false;
    }
  };
}

// Re-encode locally to remove location metadata and keep the attachment legible.
async function prepareEventFlyer(file) {
  if (!file.size || file.size > 25 * 1024 * 1024 || file.type === 'image/svg+xml') throw new Error();
  const url = URL.createObjectURL(file);
  try {
    const photo = new Image();
    photo.src = url;
    await photo.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    let scale = Math.min(1, 2400 / Math.max(photo.naturalWidth, photo.naturalHeight));
    for (const quality of [.92, .87, .8]) {
      canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(photo, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length < 2700000) return jpeg;
      scale *= .8;
    }
    throw new Error();
  } finally { URL.revokeObjectURL(url); }
}

async function sendEventRecommendation(form) {
  const owner = member?.id;
  const details = form.elements.details.value.trim();
  const flyer = form.querySelector('img').getAttribute('src')?.split(',')[1] || '';
  if (!details && !flyer) throw new Error('Add a flyer or event details before sending.');
  const submit = form.querySelector('[type="submit"]');
  form.querySelector('.form-error').textContent = '';
  submit.textContent = 'Sending…';
  const fields = form.querySelectorAll('textarea,input,[data-remove-flyer]');
  fields.forEach(field => field.disabled = true);
  try {
    const result = await request('/api/event-recommendations','POST',{details,flyer});
    if (!result?.ok) throw new Error('TEC could not confirm receipt. Please try again.');
    if (member?.id !== owner) return;
    if (form.isConnected && dialog.open) dialog.close();
    toast('Recommendation sent to TEC for review.');
  } finally {
    fields.forEach(field => field.disabled = false);
    submit.textContent = 'Send Recommendation';
  }
}

async function submitForm(form) {
  if(form.dataset.form==='recommend-event')return sendEventRecommendation(form);
  const data=new FormData(form), id=form.dataset.id, kind=form.dataset.form;
  if(kind==='register'){
    const email=String(data.get('email')).trim().toLowerCase(), password=data.get('password');
    checkNewPassword(password);
    if(password!==data.get('confirm'))throw new Error('Your passwords do not match.');
    const result=await request('/api/auth/signup','POST',{
      email,password,displayName:data.get('displayName'),localParticipationAgreement:data.has('localParticipationAgreement')
    });
    form.reset();
    if(result.signedIn){await startMember();return;}
    showRegistrationCode(email);return;
  }
  if(kind==='confirm-registration'){
    await request('/api/auth/recovery-code','POST',{email:data.get('email'),code:data.get('code')});
    form.reset();await startMember();return;
  }
  if(kind==='report-content'){
    const owner = member?.id;
    await request('/api/moderation/reports','POST',{
      type:form.dataset.reportType,target:id,reason:data.get('reason'),details:data.get('details')
    });
    if (form.isConnected && dialog.open && member?.id === owner) {
      sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Report Received</h2>
        <p role="status">The TEC organizer received your report.</p>
        <button type="button" class="action secondary full" data-action="close-sheet">Done</button></div>`,true);
    }
    return;
  }
  if(kind==='delete-account'){
    const owner = member?.id;
    if (!owner) throw new Error('Sign in again to request account deletion.');
    await request('/api/account/deletion-request','POST',{confirm:true});
    if (!form.isConnected || !dialog.open || member?.id !== owner) return;
    sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Request received</h2>
      <p role="status">TEC received your account deletion request. We’ll email you when it’s complete.</p>
      <button type="button" class="action secondary full" data-action="settings">Back to Settings</button>
    </div>`,true);
    return;
  }
  if(kind==='direct-message')return sendDirectMessage(form,String(data.get('message')));
  if(kind==='chat-message'){
    await request('/api/chat','POST',{message:data.get('message')});
    form.reset();await refreshChat();return;
  }
  if(kind==='login'){
    await request('/api/auth/password-signin','POST',{email:data.get('email'),password:data.get('password')});
    try {
      if(data.has('remember')) localStorage.setItem(rememberedEmailKey,String(data.get('email')).trim());
      else localStorage.removeItem(rememberedEmailKey);
      localStorage.removeItem(recoveryKey);
    } catch {}
    form.elements.password.value='';
    if (dialog.open && form.isConnected) await startMember({requireSession:true});
    return;
  }
  if(kind==='recover'){
    await request('/api/auth/email','POST',{email:data.get('email'),recovery:true});
    localStorage.setItem(recoveryKey, JSON.stringify({email:String(data.get('email')).trim().toLowerCase(),until:Date.now()+60*60*1000}));
    if (dialog.open && form.isConnected) showRecoveryCode();
    return;
  }
  if(kind==='confirm-code'){
    const email=recoveryEmail();
    if(!email)throw new Error('Request a new reset email.');
    await request('/api/auth/recovery-code','POST',{email,code:data.get('code')});
    form.reset();showNewPassword(email);return;
  }
  if(kind==='confirm-link'){
    const token=form.emailToken || tokenFromResetLink(data.get('link'));
    if(!token)throw new Error('Paste the complete link from your TEC email.');
    const email=recoveryEmail();
    await request('/api/auth/confirm','POST',email ? {token,recoveryEmail:email} : {token});
    form.emailToken=''; if(form.elements.link)form.elements.link.value='';
    if(email)showNewPassword(email);else await startMember();
    return;
  }
  if(kind==='new-password'){
    const password=data.get('password');
    checkNewPassword(password);
    if(password!==data.get('confirm'))throw new Error('Your passwords do not match.');
    await request('/api/auth/password','POST',{password,recoveryEmail:form.recoveryEmail});
    localStorage.removeItem(recoveryKey);
    form.reset();await startMember();toast('Your new password is saved.');return;
  }
  if(kind==='logout'){
    clearLiveMap(member?.id);
    if (member && window.TecAndroidPush) {
      await Promise.allSettled(['announcements',directPushChannel].map(channel=>changePush(false,member.id,channel)));
    }
    await request('/api/auth/signout','POST',{});resetSession();return;
  }
  if(!member)return;
  if (kind==='map-icon') {
    const owner = member.id;
    const status = form.querySelector('[data-map-icon-status]');
    status.textContent = '';
    form.querySelector('.form-error').textContent = '';
    const {icon} = await request('/api/map-icon','PUT',{icon:data.get('icon') || null});
    if (member?.id!==owner || !form.isConnected) return;
    if (liveState.members) {
      applyLiveState({...liveState,members:liveState.members.map(pin=>pin.id===owner?{...pin,icon}:pin)});
    }
    if (form.elements.icon.value === (icon || '')) status.textContent = 'Map icon saved.';
    return;
  }
  if(kind==='remove-vehicle'){
    await request('/api/vehicles/'+encodeURIComponent(id),'DELETE',{updatedAt:form.dataset.updatedAt});
    try{garageLocal('vin',id,'');}catch{}
    dialog.close();toast('Vehicle removed from your garage.');await refresh();return;
  }
  if(kind==='vehicle'){
    if(!form.dataset.catalogReady||!data.get('year')||!data.get('make')||!data.get('model'))throw new Error('Select a year, make and model.');
    const values=Object.fromEntries(data);
    const build={model:values.model,trim:values.trim.trim(),power:values.power?Number(values.power):null,torque:values.torque?Number(values.torque):null};
    for(const [key] of buildFields)if(key!=='mods')build[key]=values[key];
    const model=vehicleModelName(build.model,build.trim);
    if(model.length>100)throw new Error('Please shorten the model and trim to 100 characters.');
    const vehicle=vehicles.find(v=>v.id===id);
    const files=[...form.elements.photo.files];
    const knownIds=new Set([vehicle?.image_id,...(vehicle?.photos || []).map(photo=>photo.id)].filter(Boolean));
    if(knownIds.size+files.length>12)throw new Error('A vehicle can have up to 12 photos.');
    form.vehicleUploads ||= new Map();
    const addedPhotoIds=[];
    for(const photo of files){
      if(!form.vehicleUploads.has(photo)){
        const saved=await upload(photo,'garage');
        form.vehicleUploads.set(photo,saved.id);
      }
      addedPhotoIds.push(form.vehicleUploads.get(photo));
    }
    const selected=String(data.get('cover') || '');
    const imageId=selected.startsWith('new:')
      ? addedPhotoIds[Number(selected.slice(4))]
      : selected||vehicle?.image_id||addedPhotoIds[0]||null;
    const {year,make,color,mods}=values;
    await request('/api/vehicles'+(id?'/'+encodeURIComponent(id):''),id?'PUT':'POST',{year:Number(year),make,model,color,mods,build,imageId,addedPhotoIds});
    dialog.close();toast('Vehicle saved to your TEC garage.');await refresh();
  }
  if(kind==='rsvp'){
    const {status,joinStop,vehicleId,guests}=Object.fromEntries(data);
    const result=await request(pathFor(id)+'/rsvp','PUT',{status,joinStop,vehicleId:vehicleId||null,guests:Number(guests),reminder:data.has('reminder')});
    rsvps[id]=statusLabels[result.myRsvp.status];dialog.close();render();toast('Your RSVP is saved.');
  }
  if(kind==='photos'){
    const memberId = member.id;
    const {photos: fileInput, eventId: eventInput} = form.elements;
    const files = [...fileInput.files];
    const eventId = eventInput.value;
    const captions = [...form.querySelectorAll('[name="caption"]')];
    const close = form.closest('.form-sheet').querySelector('.close');
    const status = form.querySelector('[data-upload-status]');
    form.sentPhotos ||= new Set();
    form.querySelector('.form-error').textContent = '';
    fileInput.disabled = eventInput.disabled = close.disabled = true;
    captions.forEach(input => { input.disabled = true; });
    try {
      for (const [index, file] of files.entries()) {
        if (!form.isConnected || member?.id !== memberId) return;
        if (form.sentPhotos.has(index)) continue;
        status.textContent = `Uploading photo ${index+1} of ${files.length}… Keep this window open.`;
        await upload(file, 'gallery', eventId, captions[index].value.trim());
        form.sentPhotos.add(index);
      }
    } catch (error) {
      const uploaded = form.sentPhotos.size;
      status.textContent = uploaded
        ? `${uploaded} of ${files.length} uploaded. Tap Upload photos to retry the remaining photos.`
        : 'Upload paused. Tap Upload photos to try again.';
      throw error;
    } finally {
      // Keep successful uploads and their file selections intact on retry.
      fileInput.disabled = eventInput.disabled = form.sentPhotos.size > 0;
      close.disabled = false;
      captions.forEach((input, index) => { input.disabled = form.sentPhotos.has(index); });
    }
    if (member?.id !== memberId) return;
    if (form.isConnected && dialog.open) {
      const submission = files.length === 1 ? 'Photo uploaded' : 'Photos uploaded';
      sheet(`<div class="form-sheet"><h2 id="sheet-title">${submission}</h2>
        <p>Tap Done to close this window and return to the gallery.</p>
        <button type="button" class="action full" data-action="close-sheet">Done</button></div>`, true);
      dialog.querySelector('[data-action="close-sheet"]').focus({preventScroll:true});
    }
    void refresh();
  }
}
const authProgressLabels = {
  login:'Signing in…', recover:'Sending verification code…',
  'confirm-code':'Verifying code…', 'new-password':'Saving password…'
};
document.addEventListener('submit',async event=>{
  event.preventDefault();const form=event.target;
  if(!form.dataset.form||form.dataset.saving)return;
  form.dataset.saving='1';const submit=['vehicle','recommend-event'].includes(form.dataset.form)?form.querySelector('[type=submit]'):form.querySelector('button');submit.disabled=true;
  const progress = authProgressLabels[form.dataset.form];
  const originalLabel = submit.textContent;
  if (progress) {
    form.querySelector('input:focus')?.blur();
    form.querySelector('.form-error').textContent='';
    submit.textContent=progress;
  }
  try{await submitForm(form);}
  catch(error){form.querySelector('.form-error').textContent=error.message;}
  finally{
    delete form.dataset.saving;
    submit.disabled=['chat-message','direct-message'].includes(form.dataset.form) && form.elements.message.disabled;
    if (progress) submit.textContent=originalLabel;
  }
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('button,a');
  if(!button){
    const ticket=event.target.closest('.event-ticket');
    const link=ticket?.querySelector('[data-event]');
    if(member && link)await showEvent(link.dataset.event);
    return;
  }
  if(button.id==='register-tec'){event.preventDefault();showRegistration();return;}
  if(button.id==='signin-tec'){
    event.preventDefault();
    showLogin();
    if (splashLaunch) void startMember({splashLogin:dialog.querySelector('[data-form="login"]')}).catch(()=>{});
    return;
  }
  const d=button.dataset;
  if (d.accentColor && dialog.contains(button)) { selectAccentColor(d.accentColor); return; }
  if(d.action==='close-sheet'){modalRequest++;dialog.close();return;}
  if(d.action==='registration-code'){showRegistrationCode('');return;}
  if(d.action==='have-code' && recoveryEmail()){showRecoveryCode();return;}
  if(d.action==='have-link'){showRecoveryLink();return;}
  if(d.action==='recover'){
    modalRequest++;
    sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Reset Password</h2>
      <form data-form="recover"><label>TEC account email
        <input type="email" name="email" autocomplete="email" value="${esc(member?.email || '')}" required>
      </label>${errorLine}<button class="action full">Send verification code</button></form>
      ${recoveryEmail() ? '<button class="small-link" data-action="have-code">I have a verification code</button>' : ''}
      ${member ? '<button type="button" class="small-link" data-action="settings">Back to Settings</button>' : ''}
    </div>`,true);
    return;
  }
  if(!member)return;
  if(d.catalogFilter){
    if(d.catalogFilter==='reset'){garageChoice={make:'',model:''};render();$('#app-scroll').scrollTop=0;}
    else chooseGarageFilter(d.catalogFilter);
    return;
  }
  if(handleDirectChatClick(button))return;
  if(d.nav)go(d.nav);
  else if(d.filter){filter=d.filter;render();$('#app-scroll').scrollTop=0;}
  else if(d.action==='recommend-event')showEventRecommendation();
  else if(d.event)await showEvent(d.event);
  else if(d.flyer){const e=events.find(e=>e.id===d.flyer);if(e)imageView(e.title,e.thumbnail);}
  else if(d.vehicle)vehicleDetails(vehicles.find(v=>v.id===d.vehicle));
  else if(d.removeVehicle)confirmVehicleRemoval(vehicles.find(v=>v.id===d.removeVehicle));
  else if(d.memberGarage) showMemberGarage(d.memberGarage,d.firstCar);
  else if(d.edit)vehicleForm(vehicles.find(v=>v.id===d.edit));
  else if(d.vehiclePhoto)openVehiclePhoto(button);
  else if(d.photo!==undefined)openPhotoViewer('Club photo',visibleGalleryPhotos(),Number(d.photo));
  else if(d.challengeRevision)await revealChallengeAnswer(button);
  else if(d.action==='retry-perks')await loadPerks();
  else if(d.action==='refresh')await refresh();
  else if(d.action==='add-vehicle'&&view==='garage')vehicleForm();
  else if(d.action==='retry-gallery-event')await loadGalleryEvent(galleryEventId);
  else if(d.action==='photo-upload')sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Add photos</h2>
    <form data-form="photos">
      <label>Previous event (optional)<select class="gallery-event-select" name="eventId">${galleryEventOptions('No event')}</select></label>
      <label>Gallery photos<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required></label>
      <div data-photo-captions></div>
      <p data-upload-status role="status" aria-live="polite"></p>
      ${errorLine}<button class="action full">Upload photos</button>
    </form></div>`, true);
  else if(d.action==='settings'||d.action==='about')showSettings();
  else if(d.action==='delete-account')showDeleteAccount();
  else if(d.action==='report-content')showReport(d.reportType,d.reportTarget);
  else if(d.action==='garage-block')await toggleGarageBlock(button,d.peerId);
  else if(d.action==='map-icons')await showMapIconSettings();
  else if(d.action==='contact-tec'){
    if(member.id===tecContactMemberId)openDirectInbox();
    else openDirectThread(tecContactMemberId);
  }
  else if(d.action==='push-retry'){
    button.disabled = true;
    await refreshSettingsPush(button,member.id);
  }
  else if (d.action==='push-enable' || d.action==='push-disable') {
    const memberId = member.id;
    const enable = d.action==='push-enable';
    button.disabled = true;
    try {
      await changePush(enable,memberId);
      if (button.isConnected && dialog.open && member?.id===memberId) {
        await refreshSettingsPush(button,memberId);
        if (button.isConnected && dialog.open && member?.id===memberId) {
          toast(enable ? 'TEC announcement alerts are on.' : 'TEC announcement alerts are off.');
        }
      }
    } catch (error) {
      if (button.isConnected && dialog.open && member?.id===memberId) {
        dialog.querySelector('[data-settings-status]').textContent = error.message;
      }
    }
    finally { button.disabled = false; }
  }
  else if(d.action==='updates')await refreshAnnouncements({open:true});
});
const galleryUploadInProgress = () => Boolean(dialog.querySelector('[data-form="photos"][data-saving]'));
dialog.addEventListener('cancel',event=>{if(galleryUploadInProgress())event.preventDefault();});
dialog.addEventListener('click',event=>{if(event.target===dialog && !galleryUploadInProgress())dialog.close();});
window.addEventListener('pageshow',event=>{
  if (event.persisted && (!splashLaunch || !shell.hidden)) startMember().catch(error=>resetSession(error.message));
});
document.addEventListener('change',event=>{
  const input=event.target;
  if(input.matches('input[data-primary-vehicle]')){
    void savePrimaryVehicle(input);
    return;
  }
  if(input.id==='gallery-event-filter'){
    void loadGalleryEvent(input.value);
    return;
  }
  if(input.matches('form[data-form="photos"] input[name="photos"]')){
    input.form.querySelector('[data-photo-captions]').innerHTML = [...input.files].map((file,index) =>
      `<label>Caption for photo ${index+1} (optional)<small class="gallery-upload-filename">${esc(file.name)}</small>
        <textarea name="caption" rows="2" maxlength="240"></textarea></label>`
    ).join('');
    input.form.querySelector('[data-upload-status]').textContent = '';
    input.form.querySelector('.form-error').textContent = '';
    return;
  }
  if(!input.matches('form[data-form="vehicle"] input[name="photo"]'))return;
  const cover=input.form.elements.cover;
  if(cover.value.startsWith('new:'))cover.value='';
  cover.querySelectorAll('option[data-new-photo]').forEach(option=>option.remove());
  [...input.files].forEach((file,index)=>{
    const option=new Option('New photo '+(index+1)+' · '+file.name,'new:'+index);
    option.dataset.newPhoto='';
    cover.add(option);
  });
});

document.addEventListener('visibilitychange',()=>{
  if (document.hidden || !member) return;
  syncPush(member.id);
  void refreshDirectUnread();
  void refreshDirectPanel();
  if (dialog.open) return;
  void refreshAnnouncements();
  void refreshChat();
  void refresh();
});
setInterval(()=>{
  if (!document.hidden && !dialog.open) void refreshAnnouncements();
},60000);
if (!splashLaunch) {
  startMember().then(()=>{
    if (!member && launchOptions.has('register')) showRegistration();
  }).catch(error=>resetSession(error.message));
}


'use strict';
let privateLastVehicleId='';
const privateMoney=cents=>cents==null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const privateDate=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const privatePanel=()=>dialog.querySelector('[data-private-panel]');
const privateActive=(panel,owner)=>!!panel&&panel.isConnected&&dialog.open&&member?.id===owner;
const privateSheet=(title,contents)=>{
  if(!member)return null;
  modalRequest++;
  sheet(`<div class="form-sheet private-garage-panel" data-private-panel>${closeButton()}<h2 id="sheet-title">${esc(title)}</h2>${contents}</div>`,true);
  const panel=privatePanel();panel.owner=member.id;return panel;
};
const privateContactPath='/api/shop-contacts';
// Optional private fields stay separate from the vehicle and shop API payloads.
function garageLocal(kind,id,value,owner=member.id){
  const key='tec-garage-'+kind+':'+owner;
  const data=new Map(JSON.parse(memberStorage.getItem(key)||'[]'));
  if(value===undefined)return data.get(id)||'';
  if(value)data.set(id,value);else data.delete(id);
  if(data.size)memberStorage.setItem(key,JSON.stringify([...data]));else memberStorage.removeItem(key);
}
function privateValue(kind,id){
  try{return garageLocal(kind,id);}catch{return '';}
}
async function garageCopy(panel,text,what){
  if(!text)return;
  let copied=false;
  try{await navigator.clipboard.writeText(text);copied=true;}catch{
    if(panel&&!privateActive(panel,panel.owner))return;
    const field=document.createElement('textarea');
    field.value=text;field.readOnly=true;field.className='g-copy-field';
    (panel||document.body).append(field);field.focus({preventScroll:true});field.select();field.setSelectionRange(0,text.length);
    try{copied=document.execCommand('copy');}catch{}
    if(!copied){field.className='';field.scrollIntoView({block:'center'});}
    else field.remove();
  }
  if(!panel||privateActive(panel,panel.owner))toast(copied?what+' copied.':'Select the text and tap Copy.');
}
let savedPerkShops=new Map();
function updateSavedPerks(contacts){
  savedPerkShops=new Map(contacts.filter(c=>c.sourcePerk).map(c=>[c.sourcePerk,c.id]));
  for(const p of publishedPerks){
    const same=contacts.find(c=>c.shopName.trim().toLowerCase()===p.business.trim().toLowerCase()&&
      ['email','phone','address'].some(k=>c[k]&&p[k]&&c[k].toLowerCase()===p[k].toLowerCase()));
    if(same&&!savedPerkShops.has(p.id))savedPerkShops.set(p.id,same.id);
  }
  for(const b of document.querySelectorAll('[data-add-perk]'))b.innerHTML=perkShopLabel(b.dataset.addPerk);
}
function perkShopLabel(id){
  return savedPerkShops.has(id)?garageIcon('check')+' View in Shop Contacts':garageIcon('addperson')+' Add to Shop Contacts';
}
async function refreshPerkShops(list){
  const owner=member?.id;
  if(!owner)return;
  try{
    const {contacts}=await request(privateContactPath);
    if(list.isConnected&&owner===member?.id)updateSavedPerks(contacts);
  }catch{} // Offer browsing stays available, and the server also handles duplicates on save.
}
async function savePerkShop(button){
  const id=button.dataset.addPerk,owner=member?.id;
  if(!owner||button.disabled||!publishedPerks.some(p=>p.id===id))return;
  if(savedPerkShops.has(id)){void openPrivateContacts(savedPerkShops.get(id));return;}
  button.disabled=true;
  try{
    const {contact,existing}=await request(privateContactPath,'POST',{sourcePerk:id});
    if(member?.id!==owner)return;
    savedPerkShops.set(id,contact.id);
    if(button.isConnected){
      button.innerHTML=perkShopLabel(id);
      toast(existing?'Already in Shop Contacts.':'Saved to Shop Contacts.');
    }
  }catch(e){if(button.isConnected)toast(e.message);}
  finally{button.disabled=false;}
}
function contactText(c){
  return [c.shopName,c.specialty,c.contactName,c.phone,c.email,c.address].filter(Boolean).join('\n');
}
function privateContactCard(c) {
  const id=esc(c.id),label=c.specialty||c.contactName||c.phone||c.address;
  const number=(c.phone||'').split(/(?:ext\.?|x)\s*\d/i)[0].replace(/[^0-9+]/g,'');
  const link=window.TecIOS?'https://maps.apple.com/?daddr=':'https://www.google.com/maps/dir/?api=1&destination=';
  const info=[['person','contactName','Name'],['phone','phone','Phone'],['mail','email','Email'],['pin','address','Address']].map(([glyph,key,title])=>
    c[key]?`<div class="g-info">${garageIcon(glyph)}<span>${esc(c[key])}</span><button data-copy-part="${key}" data-contact-id="${id}" aria-label="Copy ${title}">${garageIcon('copy')}</button></div>`:'').join('');
  return `<article class="g-entry">
    <div class="g-head"><button data-expand-shop aria-expanded="false">
      <span class="g-symbol">${garageGlyph(c.specialty||c.shopName)}</span>
      <span class="g-label"><strong>${esc(c.shopName)}</strong>${label?`<span class="g-meta">${esc(label)}</span>`:''}</span></button>
      <button data-private-share-contact="${id}" aria-label="Share ${esc(c.shopName)}">${garageIcon('send')}</button>
      <button data-expand-shop aria-expanded="false" aria-label="Details for ${esc(c.shopName)}">${garageIcon('chevron')}</button></div>
    <div class="g-more" hidden>${info}<div class="g-tools">
    ${/^\+?[0-9]{3,15}$/.test(number)?`<a class="action secondary g-action" href="tel:${number}">${garageIcon('phone')} Call</a>`:''}
    ${c.email?`<a class="action secondary g-action" href="mailto:${esc(encodeURIComponent(c.email).replace('%40','@'))}">${garageIcon('mail')} Email</a>`:''}
    ${c.address?`<a class="action secondary g-action" href="${link+encodeURIComponent(c.address)}">${garageIcon('nav')} Directions</a>`:''}
    <button class="action secondary g-action" data-private-edit-contact="${id}">${garageIcon('edit')} Edit</button></div></div></article>`;
}
async function openPrivateContacts(focusId){
  const panel=privateSheet('Shop Contacts',`${garageSearch('shop-search','Search shops, contacts or specialties')}
    <div class="g-bar"><b>Saved shops <span class="g-count"></span></b>
    <button class="action secondary g-action" data-private-add-contact>${garageIcon('plus')} Add Shop</button></div>
    <div class="g-list" data-private-contacts><p class="empty-state">Loading shop contacts…</p></div>`);
  if(!panel)return;
  try{
    const {contacts}=await request(privateContactPath);
    if(!privateActive(panel,panel.owner))return;
    updateSavedPerks(contacts);
    panel.contacts=contacts.map(c=>({...c,specialty:c.specialty||privateValue('shop',c.id)||''}));
    const search=panel.querySelector('#shop-search'),list=panel.querySelector('[data-private-contacts]');
    const items=panel.contacts.map(c=>({data:c,search:contactText(c)}));
    search.oninput=()=>garageFilter(search,list,items,privateContactCard,'No shop contacts yet.');
    search.oninput();
    if(focusId){
      const target=[...list.querySelectorAll('[data-private-edit-contact]')].find(b=>b.dataset.privateEditContact===focusId);
      const row=target?.closest('.g-entry');
      if(row){row.querySelector('[data-expand-shop]').click();row.scrollIntoView({block:'nearest'});}
    }
  }catch(error){if(privateActive(panel,panel.owner))panel.querySelector('[data-private-contacts]').innerHTML=`<p role="alert">${esc(error.message)}</p><button class="action secondary full" type="button" data-private-contacts-open>Retry</button>`;}
}
function shareShop(contact){
  const panel=privateSheet('Share Contact',`<p class="private-share-preview">${esc(contactText(contact))}</p>
    <button class="action secondary full g-action" data-message-shop>${garageIcon('bubble')} Share in Message</button>
    <button class="action secondary full g-action" data-copy-shop>${garageIcon('copy')} Copy Contact</button>
    <button class="action secondary full g-action" data-private-contacts-open>Back to Shop Contacts</button>`);
  if(panel)panel.contact=contact;
}
function openPrivateContactForm(contact=null){
  const panel=privateSheet(contact?'Edit Shop Contact':'Add Shop Contact',`<form data-private-form="contact">
    <label>Shop Name<input name="shopName" maxlength="120" required value="${esc(contact?.shopName||'')}"></label>
    <label>Shop subtitle / specialty<input name="specialty" maxlength="80" value="${esc(contact?.specialty||'')}"></label>
    <label>Contact Name<input name="contactName" maxlength="100" value="${esc(contact?.contactName||'')}"></label>
    <label>Phone Number<input name="phone" type="tel" maxlength="40" value="${esc(contact?.phone||'')}"></label>
    <label>Email address<input name="email" type="email" maxlength="254" autocapitalize="none" value="${esc(contact?.email||'')}"></label>
    <label>Address<textarea name="address" maxlength="240" rows="2">${esc(contact?.address||'')}</textarea></label>
    ${errorLine}<button type="submit" class="action secondary full">${contact?'Save Changes':'Add Shop Contact'}</button>
    ${contact?`<button type="button" class="action secondary full" data-private-delete-contact="${esc(contact.id)}">Delete Contact</button>`:''}
    <button type="button" class="action secondary full" data-private-contacts-open>Back to Shop Contacts</button></form>`);
  if(panel)panel.contact=contact;
}
async function openPrivateShare(contact){
  const text=contactText(contact);
  const panel=privateSheet('Share in Message',`<label>Choose Recipient<select data-private-share-recipient disabled><option value="">Loading members…</option></select></label><p class="private-share-preview">${esc(text)}</p><p class="form-error" role="status"></p>`);
  if(!panel)return;
  panel.shareText=text;
  try{
    const {recipients}=await request('/api/direct-messages?recipients=1');
    if(!privateActive(panel,panel.owner))return;
    const select=panel.querySelector('[data-private-share-recipient]');
    select.innerHTML=`<option value="" selected disabled>${recipients.length?'Select a member':'No members available'}</option>`+recipients.map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
    select.value='';select.disabled=!recipients.length;
    panel.recipients=recipients;
  }catch(error){if(privateActive(panel,panel.owner))panel.querySelector('.form-error').textContent=error.message;}
}
// Static HTML handed only to the native print renderer. No network or external fonts.
function serviceReport(vehicle,records){
  const sum=key=>records.reduce((total,r)=>total+(r[key]||0),0);
  const parts=sum('materialsCents'),labor=sum('laborCents');
  const label=date=>date.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  const vin=privateValue('vin',vehicle.id);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>TEC Maintenance Log</title><style>
  *{box-sizing:border-box}body{font:10pt Arial,Helvetica,sans-serif;color:#161b23;background:white;margin:0;padding:0;overflow-wrap:anywhere}
  @page{size:letter;margin:.48in}header{border-bottom:2pt solid #ab1824;padding-bottom:8pt}header i{font-weight:bold;font-size:21pt;color:#a31d26;letter-spacing:-1pt}
  small,header,footer,h2{font-size:8pt;font-weight:bold;text-transform:uppercase;letter-spacing:.65pt}
  header span,footer span,.vehicle span{float:right;color:#535c69}header span{margin-top:8pt}
  .vehicle{font-size:13pt}.vehicle span{font-size:10pt}code{font:10pt monospace}
  h1{font-size:21pt;margin:14pt 0 6pt}h2{border-bottom:1.5pt solid;padding:0 0 7pt;margin:12pt 0 0}
  .summary{width:100%;margin:15pt 0;border-collapse:collapse;table-layout:fixed}
  td{background:#f1f3f6;padding:9pt 7pt;border-left:1pt solid white;overflow-wrap:anywhere}
  small{display:block;color:#535c69;margin-bottom:4pt}.summary b{font-size:12pt}.summary td:last-child b{color:#9a1926}
  article{display:table;table-layout:fixed;width:100%;break-inside:avoid;page-break-inside:avoid;border-bottom:1px solid #d9dfe5}
  article div{display:table-cell;vertical-align:top;padding:10pt 0;overflow-wrap:anywhere}article div:first-child{width:21%}article div:last-child{width:26%;text-align:right}
  article b{font-size:10.5pt}article span{display:block;line-height:1.42;font-size:9pt;color:#4d5764;margin-top:3pt}
  p{white-space:pre-wrap;line-height:1.35;margin:4pt 0 0;font-size:9.5pt}footer{color:#555f6d;margin-top:12pt}
  </style></head><body>
  <header><span>${label(new Date())}</span><i>TEC</i> &nbsp; The Enthusiast Collective</header>
  <h1>Maintenance Log</h1><div class="vehicle"><span>VIN &nbsp; <code>${esc(vin||'Not entered')}</code></span><b>${esc(vehicle.title)}</b></div>
  <table class="summary"><tr>${[['Services',records.length],['Materials',privateMoney(parts)],['Labor',privateMoney(labor)],['Total recorded',privateMoney(parts+labor)]].map(([k,v])=>`<td><small>${k}</small><b>${v}</b></td>`).join('')}</tr></table>
  <h2>Service history</h2>${records.map(r=>`<article>
    <div><b>${label(new Date(r.date+'T12:00:00'))}</b><span>${Number(r.mileage).toLocaleString('en-US')} mi</span></div>
    <div><b>${esc(r.service)}</b><span>Performed by ${esc(r.performedBy||'—')}</span>
      ${[r.description,r.notes].filter(Boolean).map(t=>'<p>'+esc(t)+'</p>').join('')}</div>
    <div><b>${privateMoney(r.materialsCents==null&&r.laborCents==null?null:(r.materialsCents||0)+(r.laborCents||0))}</b>
      <span>Materials &nbsp;${privateMoney(r.materialsCents)}<br>Labor &nbsp;${privateMoney(r.laborCents)}</span></div>
  </article>`).join('')||'<p>No maintenance records yet.</p>'}
  <footer><span>TECCARCLUB.COM</span>TEC &nbsp; / &nbsp; My Garage</footer></body></html>`;
}
async function printServiceLog(panel,button){
  const vehicle=vehicles.find(v=>v.id===panel.vehicleId);
  if(!vehicle||!panel.records||button.disabled)return;
  button.disabled=true;
  try{
    const html=serviceReport(vehicle,panel.records);
    if(window.TecIOS?.printGarage){
      const response=await window.TecIOS.printGarage(html);
      if(!response.opened)throw new Error();
    }else if(window.TecAndroidPrint){
      window.TecAndroidPrint.postMessage(html);
    }else throw new Error();
  }catch{toast('Could not open the PDF. Please try again.');}
  finally{button.disabled=false;}
}
function privateMaintenanceCard(record){
  const {materialsCents,laborCents}=record;
  const cost=materialsCents==null&&laborCents==null?null:(materialsCents??0)+(laborCents??0);
  const date=/^\d{4}-\d{2}-\d{2}$/.test(record.date)?new Date(record.date+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):record.date;
  return `<details class="g-entry g-record">
    <summary><span class="g-symbol">${garageGlyph(record.service,'wrench')}</span><span class="g-label">
      <strong>${esc(record.service)}</strong><span class="g-meta">${esc(date)} · ${Number(record.mileage).toLocaleString('en-US')} mi</span></span>
      <b class="g-total">${privateMoney(cost)}</b>${garageIcon('chevron')}</summary>
    <div class="g-more"><div class="g-costs"><div><small>Materials</small>${privateMoney(materialsCents)}</div><div><small>Labor</small>${privateMoney(laborCents)}</div></div>
      ${record.description?`<p>${esc(record.description)}</p>`:''}
      ${record.notes?`<p><small>Notes</small>${esc(record.notes)}</p>`:''}
      <div class="g-by">${garageIcon('person')}<span>Work performed by <b>${esc(record.performedBy||'—')}</b></span>
      <button class="action secondary g-action g-edit" data-edit-service="${esc(record.id)}">${garageIcon('edit')} Edit</button>
      <button data-private-delete-record="${esc(record.id)}" aria-label="Delete maintenance record">${garageIcon('trash')}</button></div>
    </div></details>`;
}
function vinLine(vehicleId){
  const vin=privateValue('vin',vehicleId);
  return `<div class="g-vin"><small>VIN</small>
    ${vin?`<code>${esc(vin)}</code><button aria-label="Copy VIN" data-copy-vin>${garageIcon('copy')}</button>`:''}
    <button data-edit-vin aria-label="${vin?'Edit':'Add'} VIN">${vin?garageIcon('edit'):'+ Add VIN'}</button></div>`;
}
function editGarageVin(id){
  const vehicle=vehicles.find(v=>v.id===id);
  if(!vehicle)return;
  const vin=privateValue('vin',id);
  const panel=privateSheet(vin?'Edit VIN':'Add VIN',`<form data-private-form="vin">
    <label>${esc(vehicle.title)}<input name="vin" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(vin)}" required></label>
    <p class="g-meta">Saved on this device only. Hidden from your public garage.</p>
    ${errorLine}<button class="action secondary full" type="submit">Save VIN</button>
    ${vin?'<button class="action secondary full" type="button" data-clear-vin>Remove VIN</button>':''}
    <button class="action secondary full" type="button" data-private-maintenance="${esc(id)}">Cancel</button></form>`);
  if(panel)panel.vehicleId=id;
}
async function openPrivateMaintenance(vehicleId){
  if(!member)return;
  const vehicle=vehicles.find(v=>v.id===vehicleId)||vehicles.find(v=>v.id===privateLastVehicleId)||vehicles[0];
  if(!vehicle){privateSheet('Maintenance Log','<p class="empty-state">Add a vehicle to My Garage before recording maintenance.</p>');return;}
  vehicleId=vehicle.id;privateLastVehicleId=vehicleId;
  const panel=privateSheet('Maintenance Log',`<div class="g-vehicle"><label class="private-vehicle-picker"><select data-private-vehicle-picker aria-label="Choose vehicle">${vehicles.map(v=>`<option value="${esc(v.id)}"${v.id===vehicleId?' selected':''}>${esc(v.title)}</option>`).join('')}</select></label>${vinLine(vehicleId)}
    <button class="action secondary g-action g-print" type="button" data-print-log disabled>${garageIcon('printer')} Print PDF</button></div>
    <div class="g-bar"><b>Service history <span class="g-count"></span></b>
      <button type="button" class="action secondary g-action" data-private-add-record disabled>${garageIcon('plus')} Add Record</button></div>
      <div class="g-list" data-private-maintenance-content><p class="empty-state">Loading records…</p></div>`);
  if(!panel)return;
  panel.querySelector('#sheet-title').classList.add('maintenance-log-heading');
  panel.vehicleId=vehicleId;
  try{
    const [{records},{contacts},options]=await Promise.all([request('/api/vehicles/'+encodeURIComponent(vehicleId)+'/maintenance'),request(privateContactPath),request('/api/dropdown-options')]);
    if(!privateActive(panel,panel.owner))return;
    panel.querySelector('.g-count').textContent=records.length;
    panel.contacts=contacts;panel.serviceOptions=options.maintenance;panel.records=records;
    panel.querySelector('[data-print-log]').disabled=false;
    panel.querySelector('[data-private-add-record]').disabled=!panel.serviceOptions.length;
    panel.querySelector('[data-private-maintenance-content]').innerHTML=records.length?records.map(privateMaintenanceCard).join(''):'<p class="empty-state">No maintenance records yet.</p>';
  }catch(error){if(privateActive(panel,panel.owner))panel.querySelector('[data-private-maintenance-content]').innerHTML=`<p role="alert">${esc(error.message)}</p><button type="button" class="action secondary full" data-private-maintenance="${esc(vehicleId)}">Retry</button>`;}
}
function openPrivateMaintenanceForm(vehicleId,contacts,services,record=null){
  const choices=[...services];
  if(record&&!choices.includes(record.service))choices.unshift(record.service);
  const isOther=record?.service==='Other';
  const moneyValue=v=>v==null?'':(v/100).toFixed(2);
  const panel=privateSheet(record?'Edit Service':'Add Record',`<form class="g-edit-form" data-private-form="maintenance">
    <strong>${esc(vehicles.find(v=>v.id===vehicleId)?.title)}</strong>
    <label>Service<select name="service" required><option value="" disabled>Choose Service</option>${choices.map(service=>`<option value="${esc(service)}">${esc(service)}</option>`).join('')}</select></label>
    <label data-private-other ${isOther?'':'hidden'}>Describe service<input name="description" maxlength="120" value="${esc(record?.description)}" ${isOther?'required':''}></label>
    <div class="private-cost-fields"><label>Date<input name="date" type="date" value="${esc(record?.date||privateDate())}" required></label>
    <label>Mileage<input name="mileage" inputmode="numeric" pattern="[0-9]{1,7}" maxlength="7" value="${esc(record?.mileage)}" required></label></div>
    <div class="private-cost-fields"><label>Materials ($)<input name="materials" inputmode="decimal" placeholder="0.00" maxlength="10" value="${moneyValue(record?.materialsCents)}"></label>
    <label>Labor ($)<input name="labor" inputmode="decimal" placeholder="0.00" maxlength="10" value="${moneyValue(record?.laborCents)}"></label></div>
    <label>Performed by<select name="shopId">${record&&record.performedBy!=='Self'?`<option value="original">${esc(record.performedBy||'Not recorded')}</option>`:''}
    <option value="self">Self</option>${contacts.filter(c=>!record||c.shopName!==record.performedBy).map(c=>`<option value="${esc(c.id)}">${esc(c.shopName)}</option>`).join('')}</select></label>
    <label>Notes<textarea name="notes" rows="3" maxlength="500"></textarea></label>
    <div class="g-service-cost">Service total <b aria-live="polite"></b></div>${errorLine}
    <div class="g-tools"><button type="button" class="action secondary g-action" data-private-maintenance="${esc(vehicleId)}">Cancel</button>
    <button type="submit" class="action secondary g-action">${garageIcon('check')}${record?'Save Changes':'Add Record'}</button></div></form>`);
  if(!panel)return;
  panel.vehicleId=vehicleId;panel.serviceOptions=choices;panel.record=record;
  const form=panel.querySelector('form'),fields=form.elements;
  fields.service.value=record?.service||'';
  fields.notes.value=record?.notes||'';
  const updateTotal=()=>{
    let total=null;
    try{
      const parts=privateCents(fields.materials.value),labor=privateCents(fields.labor.value);
      if(parts!==null||labor!==null)total=(parts||0)+(labor||0);
    }catch{}
    panel.querySelector('.g-service-cost b').textContent=privateMoney(total);
  };
  form.addEventListener('input',updateTotal);updateTotal();
}
function privateCents(value){
  const raw=value.trim();
  if(!raw)return null;
  if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(raw))throw new Error('Enter valid costs with up to two decimal places.');
  return Math.round(Number(raw)*100);
}
document.addEventListener('change',event=>{
  const panel=privatePanel(),select=event.target;
  if(!privateActive(panel,panel?.owner))return;
  if(select.matches('[data-private-vehicle-picker]')){void openPrivateMaintenance(select.value);return;}
   if(select.matches('[name="service"]')){const other=panel.querySelector('[data-private-other]');if(other){other.hidden=select.value!=='Other';other.querySelector('input').required=select.value==='Other';}return;}
   if(select.matches('[data-private-share-recipient]')){
    if(!panel.recipients?.some(recipient=>recipient.id===select.value))return;
    const peer=select.value;
    openDirectThread(peer,new Map([[peer,{text:panel.shareText}]]));
  }
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('button');
  if(!button||!member)return;
  const d=button.dataset;
  if(d.addPerk){void savePerkShop(button);return;}
  if(d.perkCopy){
    const perk=publishedPerks.find(p=>p.id===d.perkCopy);
    if(perk&&['phone','contactName','email','address'].includes(d.part))void garageCopy(null,perk[d.part],'Contact detail');
    return;
  }
  if(Object.hasOwn(d,'privateContactsOpen')){void openPrivateContacts();return;}
  if(Object.hasOwn(d,'privateMaintenanceOpen')||d.privateMaintenance){void openPrivateMaintenance(d.privateMaintenance);return;}
  const panel=privatePanel();
  if(!privateActive(panel,panel?.owner))return;
  if(button.hasAttribute('data-print-log')){void printServiceLog(panel,button);return;}
  if(d.editService){
    const record=panel.records?.find(r=>r.id===d.editService);
    if(record)openPrivateMaintenanceForm(panel.vehicleId,panel.contacts,panel.serviceOptions,record);
    return;
  }
  if(button.hasAttribute('data-expand-shop')){
    const row=button.closest('.g-entry'),body=row.querySelector('.g-more');
    body.hidden=!body.hidden;row.toggleAttribute('open',!body.hidden);
    for(const control of row.querySelectorAll('[data-expand-shop]'))control.setAttribute('aria-expanded',String(!body.hidden));
    return;
  }
  if(d.copyPart){
    const c=panel.contacts?.find(item=>item.id===d.contactId);
    if(c&&['contactName','phone','email','address'].includes(d.copyPart))void garageCopy(panel,c[d.copyPart],'Contact detail');
    return;
  }
  if(button.hasAttribute('data-message-shop')){void openPrivateShare(panel.contact);return;}
  if(button.hasAttribute('data-copy-shop')){void garageCopy(panel,contactText(panel.contact),'Contact');return;}
  if(button.hasAttribute('data-edit-vin')){editGarageVin(panel.vehicleId);return;}
  if(button.hasAttribute('data-copy-vin')){void garageCopy(panel,privateValue('vin',panel.vehicleId),'VIN');return;}
  if(button.hasAttribute('data-clear-vin')){
    if(!confirm('Remove the VIN from this device?'))return;
    try{garageLocal('vin',panel.vehicleId,'');void openPrivateMaintenance(panel.vehicleId);}
    catch{toast('Unable to remove the VIN.');}return;
  }
  if(Object.hasOwn(d,'privateAddRecord')){openPrivateMaintenanceForm(panel.vehicleId,panel.contacts||[],panel.serviceOptions||[]);return;}
   if(Object.hasOwn(d,'privateAddContact')){openPrivateContactForm();return;}
  if(d.privateEditContact||d.privateShareContact){
    const contact=panel.contacts?.find(c=>c.id===(d.privateEditContact||d.privateShareContact));
    if(contact){if(d.privateEditContact)openPrivateContactForm(contact);else shareShop(contact);}
    return;
  }
  if(d.privateDeleteContact||d.privateDeleteRecord){
    if(!window.confirm(d.privateDeleteContact?'Delete this shop contact?':'Delete this maintenance record?'))return;
    button.disabled=true;
    try{
      const path=d.privateDeleteContact?privateContactPath+'/'+encodeURIComponent(d.privateDeleteContact):'/api/vehicles/'+encodeURIComponent(panel.vehicleId)+'/maintenance/'+encodeURIComponent(d.privateDeleteRecord);
      await request(path,'DELETE',{});
      if(d.privateDeleteContact){try{garageLocal('shop',d.privateDeleteContact,'',panel.owner);}catch{}}
      if(privateActive(panel,panel.owner)){if(d.privateDeleteContact)void openPrivateContacts();else void openPrivateMaintenance(panel.vehicleId);}
    }catch(error){if(privateActive(panel,panel.owner))toast(error.message);}
    finally{button.disabled=false;}
  }
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  const kind=form.dataset.privateForm;
  if(!kind)return;
  event.preventDefault();
  const panel=privatePanel();
  if(!privateActive(panel,panel?.owner)||!panel.contains(form)||form.dataset.saving)return;
  const fields=form.elements,button=form.querySelector('[type=submit]'),error=form.querySelector('.form-error');
  form.dataset.saving='1';button.disabled=true;error.textContent='';
  try{
    if(kind==='vin'){
      const vin=fields.vin.value.toUpperCase().replace(/[\s-]/g,'');
      const vehicle=vehicles.find(v=>v.id===panel.vehicleId);
      if(!vehicle)throw new Error('Vehicle unavailable.');
      if(!(Number(vehicle.year)<1981?/^[A-Z0-9]{4,17}$/:/^[A-HJ-NPR-Z0-9]{17}$/).test(vin))
        throw new Error(Number(vehicle.year)<1981?'Enter 4 to 17 letters and numbers.':'Enter a 17-character VIN without I, O or Q.');
      garageLocal('vin',panel.vehicleId,vin);
      void openPrivateMaintenance(panel.vehicleId);
    }else if(kind==='contact'){
      const contact=panel.contact,data={shopName:fields.shopName.value,contactName:fields.contactName.value,phone:fields.phone.value,email:fields.email.value,specialty:fields.specialty.value,address:fields.address.value};
      const result=await request(privateContactPath+(contact?'/'+encodeURIComponent(contact.id):''),contact?'PUT':'POST',data);
      if(!privateActive(panel,panel.owner))return;
      if(contact)try{garageLocal('shop',contact.id,'',panel.owner);}catch{}
      void openPrivateContacts(result?.contact?.id);toast('Shop contact saved.');
    }else if(kind==='maintenance'){
      const rawMileage=fields.mileage.value;
      if(!/^\d{1,7}$/.test(rawMileage)||!panel.serviceOptions?.includes(fields.service.value))throw new Error('Choose a service and enter mileage of up to seven digits.');
      const data={date:fields.date.value,mileage:Number(rawMileage),service:fields.service.value,description:fields.description.value,notes:fields.notes.value,materialsCents:privateCents(fields.materials.value),laborCents:privateCents(fields.labor.value),shopId:fields.shopId.value};
      const path='/api/vehicles/'+encodeURIComponent(panel.vehicleId)+'/maintenance';
      await request(panel.record?path+'/'+encodeURIComponent(panel.record.id):path,panel.record?'PUT':'POST',data);
      if(privateActive(panel,panel.owner)){toast('Maintenance record saved.');void openPrivateMaintenance(panel.vehicleId);}
    }
  }catch(err){if(privateActive(panel,panel.owner))error.textContent=err.message;}
  finally{delete form.dataset.saving;button.disabled=false;}
});
