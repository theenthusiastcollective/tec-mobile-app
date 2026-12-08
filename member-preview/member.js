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
const myGarageShortcut = document.createElement('button');
myGarageShortcut.type = 'button';
const liveMapSession = document.createElement('div');
liveMapSession.id='live-map-session';
liveMapSession.hidden=true;
liveMapSession.innerHTML=`<div class="live-session-status">
  <span class="live-session-label"></span><strong class="live-session-countdown" hidden></strong>
  <button type="button" class="action" data-live-map="skip" hidden>Go Live Now</button></div>
  <button type="button" class="action secondary" data-live-map="stop">Stop Sharing</button>`;
$('.app-footer').prepend(liveMapSession);
myGarageShortcut.className = 'my-garage-shortcut';
myGarageShortcut.dataset.nav = 'garage';
myGarageShortcut.setAttribute('aria-label','My Garage');
myGarageShortcut.innerHTML = icon('garage');
shell.querySelector('.app-header').prepend(myGarageShortcut);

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

function showSettings() {
  const owner = member.id;
  modalRequest++;
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Settings</h2>
    <div class="settings-actions">
      <button type="button" data-action="map-icons">Map Icons</button>
      ${window.TecAndroidPush ? '<button type="button" data-action="push-enable" disabled>Push Notifications</button>' : ''}
      <button type="button" data-action="recover">Reset Password</button>
      <button type="button" data-action="delete-account">Delete Account</button>
      <button type="button" data-action="contact-tec">Contact The Enthusiast Collective</button>
    </div>
    <p class="form-error" data-settings-status role="status"></p></div>`,true);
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
  return {...row, owner, personal, title:[row.year,row.make,row.model].filter(Boolean).join(' '), image:clubImage(row.imageUrl)};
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
  maintenanceVehicle = '';
  garageTab = 'vehicles';
  clearLiveMap(member?.id);
  homeFeatureSlots.clear();
  revision++; modalRequest++; member=null; vehicles=[]; events=[]; photos=[]; memberGarages=[]; rsvps={}; primaryVehicleSave=null;
  previousEvents=[]; galleryEventId=''; eventPhotos=[]; galleryStatus=''; galleryRequest++;
  lastPushSync.clear();
  dataError=''; loading=false; view='home'; filter='all'; publishedPerks=[];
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
      <label>Password<input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>
      <label>Confirm password<input type="password" name="confirm" autocomplete="new-password" minlength="12" maxlength="128" required></label>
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
    <label>New password<input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>
    <label>Confirm password<input type="password" name="confirm" autocomplete="new-password" minlength="12" maxlength="128" required></label>
    <p>Use at least 12 characters.</p>${errorLine}<button class="action full">Save password</button></form></div>`, true);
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
  member=profile.member;
  void prepareLiveMap(member.id);
  vehicles=profile.vehicles.map(row=>asVehicle(row,member.name,true));
  $('.account-mark').textContent=firstName().slice(0,1).toUpperCase();
  $('.avatar').setAttribute('aria-label','Member account');
  splash.hidden=true; shell.hidden=false;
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
  shell.hidden=true;
  splash.hidden=false;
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
let maintenanceVehicle = '';
let garageTab = 'vehicles';
const garageTabs = {vehicles:'My Vehicles',maintenance:'Maintenance'};
const maintenanceServices = [
  'Oil Change', 'Spark Plugs', 'Fuel Injector Cleaning', 'Fuel Injector Replacement',
  'Cooling System Flush', 'Transmission Service', 'Differential Service', 'Parts Install', 'Other'
];
const maintenancePath = vehicle => '/api/vehicles/' + encodeURIComponent(vehicle) + '/maintenance';
const maintenanceTrash = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';

function maintenanceCard(vehicle) {
  return `<section class="maintenance-card" data-maintenance-card="${esc(vehicle.id)}">
    <div class="maintenance-toolbar"><button type="button" class="action secondary garage-add" data-maintenance-add="${esc(vehicle.id)}">Add Record</button></div>
    <div data-maintenance-records aria-live="polite"><p>Loading maintenance records…</p></div>
  </section>`;
}
function openMaintenanceForm(vehicle) {
  sheet(`<div class="form-sheet maintenance-card">${closeButton()}<h2 id="sheet-title">Add Maintenance Record</h2>
    <form data-form="maintenance-save" data-id="${esc(vehicle.id)}">
      <div class="maintenance-fields">
        <label>Date<input name="date" type="date" required></label>
        <label>Mileage<input name="mileage" type="text" inputmode="numeric" maxlength="7" pattern="[0-9]{1,7}" required></label>
      </div>
      <label>Type of service<select name="service" required><option value="">Select service</option>
        ${maintenanceServices.map(service=>`<option>${esc(service)}</option>`).join('')}
      </select></label>
      <label hidden>Brief description<textarea name="description" rows="2" maxlength="120"></textarea></label>
      <label>Notes (optional)<textarea name="notes" rows="3" maxlength="500"></textarea></label>
      ${errorLine}<button class="action secondary">Save Record</button>
      <button type="button" class="action secondary" data-action="close-sheet">Cancel</button>
    </form>
  </div>`,true);
}

async function loadMaintenance() {
  const card = document.querySelector('[data-maintenance-card]');
  if (!card || !member || view!=='garage') return;
  const destination = card.querySelector('[data-maintenance-records]');
  const vehicle = card.dataset.maintenanceCard;
  try {
    const {records} = await request(maintenancePath(vehicle));
    if (!card.isConnected) return;
    destination.innerHTML = records.length ? `<ul class="maintenance-list">${records.map(record=>`
      <li><div><strong>${esc(record.service)}</strong>
      <small>${esc(record.date)} · ${esc(Number(record.mileage).toLocaleString())} mi</small>
      ${record.description ? `<p>${esc(record.description)}</p>` : ''}
      ${record.notes ? `<p class="maintenance-notes">${esc(record.notes)}</p>` : ''}</div>
      <button type="button" class="action secondary maintenance-trash" aria-label="Delete maintenance record"
        data-maintenance-delete="${esc(record.id)}">${maintenanceTrash}</button></li>`).join('')}</ul>`
      : '<p>No maintenance records yet.</p>';
  } catch (error) {
    if (card.isConnected) destination.textContent = error.message;
  }
}

function garagePage() {
  const selectedVehicle = vehicles.length===1 ? vehicles[0] : vehicles.find(v=>v.id===maintenanceVehicle);
  return `<section class="page"><header class="garage-heading"><h1 class="page-title">MY GARAGE</h1>
    <button class="action secondary garage-add" data-action="add-vehicle">Add Vehicle</button></header>
    <div class="shop-tabs" role="tablist" aria-label="My Garage sections">
      ${Object.entries(garageTabs).map(([id,label])=>`<button type="button" role="tab" id="garage-tab-${id}"
        data-garage-tab="${id}" aria-selected="${garageTab===id}" aria-controls="garage-panel-${id}" tabindex="${garageTab===id?0:-1}">${label}</button>`).join('')}
    </div>
    <section id="garage-panel-${garageTab}" role="tabpanel" aria-labelledby="garage-tab-${garageTab}" tabindex="0">
      ${garageTab==='vehicles' ? `${vehicles.map(v=>`<article class="vehicle-card">${garagePhotoRail(v)}
    <div class="vehicle-copy"><h2>${esc(v.title)}</h2><p>${esc(v.mods)}</p>
      <button class="action secondary" data-vehicle="${esc(v.id)}">View/Edit</button>
      ${vehicles.length>1 ? `<label class="primary-vehicle-choice"><input type="checkbox" data-primary-vehicle="${esc(v.id)}"
        aria-label="Make ${esc(v.title)} the primary vehicle" ${v.primary?'checked':''} ${primaryVehicleSave?'disabled':''}> Make Primary Vehicle</label>` : ''}
    </div></article>`).join('')}` :
        `${vehicles.length>1 ? `<label class="garage-vehicle-choice">Choose Vehicle<select data-maintenance-vehicle>
      <option value="">Select a vehicle</option>${vehicles.map(v=>`<option value="${esc(v.id)}" ${v.id===maintenanceVehicle?'selected':''}>${esc(v.title)}</option>`).join('')}
    </select></label>` : ''}${selectedVehicle ? maintenanceCard(selectedVehicle) : `<p class="empty-state">${vehicles.length ? 'Choose a vehicle to view its maintenance records.' : 'Add a vehicle to keep maintenance records.'}</p>`}`}
    </section></section>`;
}
function selectGarageTab(next) {
  if (view!=='garage' || !Object.hasOwn(garageTabs,next)) return;
  garageTab=next;
  render();
  document.querySelector(`[data-garage-tab="${next}"]`)?.focus({preventScroll:true});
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
function membersPage() {
  const rows = memberGarages.map(garage => `<li class="member-list-row"><button type="button" class="member-list-profile" data-member-garage="${esc(garage.id)}">
    ${garage.image ? `<img class="member-list-thumbnail" src="${esc(garage.image)}" alt="" loading="lazy">` : '<span class="member-list-thumbnail build-placeholder">No Pictures Yet</span>'}
    <span class="member-list-copy"><strong>${esc(garage.owner)}</strong><small>${esc(garage.title)}</small></span>
  </button>${directMessageButton(garage.id,garage.owner)}</li>`).join('');
  return `<section class="page"><h1 class="page-title">Members</h1>${rows ? `<ul class="member-list">${rows}</ul>` : '<p class="empty-state">No member garages yet.</p>'}</section>`;
}
function galleryEventOptions(defaultLabel) {
  return `<option value="">${defaultLabel}</option>` + previousEvents.map(e =>
    `<option value="${esc(e.id)}"${selected(e.id, galleryEventId)}>${esc(e.title)} · ${e.month} ${Number(e.day)}, ${e.year}</option>`
  ).join('');
}
function visibleGalleryPhotos() {
  return galleryEventId ? eventPhotos : photos;
}
function galleryPhotoDetails({caption, name}) {
  return `${caption ? `<span class="gallery-caption">${esc(caption)}</span>` : ''}
    ${name ? `<span class="gallery-credit">Uploaded by ${esc(name)}</span>` : ''}`;
}
function galleryResults() {
  if (galleryEventId && galleryStatus) return galleryStatus;
  const visible = visibleGalleryPhotos();
  if (!visible.length) return `<p class="empty-state">${galleryEventId ? 'No photos for this event yet.' : 'No photos yet.'}</p>`;
  return `<div class="gallery-grid">${visible.map((p,i) =>
    `<button class="gallery-button" data-photo="${i}"><img src="${esc(p.url)}" alt="TEC member photo ${i+1}" loading="lazy"></button>`
  ).join('')}</div>`;
}
async function loadGalleryEvent(eventId) {
  const token = ++galleryRequest;
  galleryEventId = eventId;
  eventPhotos = [];
  galleryStatus = '<p class="empty-state" role="status">Loading event photos…</p>';
  const update = () => {
    const results = $('#gallery-results');
    if (results) results.innerHTML = galleryResults();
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
  return `<section class="page"><h1 class="page-title">Member &amp; Event Gallery</h1>
    <div class="upload-row">
      <select id="gallery-event-filter" class="gallery-event-select" aria-label="Filter photos by event">${galleryEventOptions('All Photos')}</select>
      <button class="action secondary" data-action="photo-upload">Add photos</button>
    </div>
    <div id="gallery-results">${galleryResults()}</div>
  </section>`;
}
const shopTabs = {shop:'TEC Merch', perks:'Member Perks'};
function shopPage() {
  return `<section class="page shop-page"><h1 class="page-title">Shop</h1>
    <div class="shop-tabs" role="tablist" aria-label="Shop categories">
      ${Object.entries(shopTabs).map(([id,label])=>
        `<button type="button" role="tab" id="shop-tab-${id}" data-shop-page="${id}"
          aria-selected="${view===id}" aria-controls="shop-panel-${id}" tabindex="${view===id?0:-1}">${label}</button>`).join('')}
    </div>
    <section class="shop-panel" id="shop-panel-shop" role="tabpanel" aria-labelledby="shop-tab-shop" tabindex="0" ${view==='shop'?'':'hidden'}>
      <a class="shop-merch-card" href="https://theenthusiastcollective.printify.me/" aria-label="Shop TEC merch on Printify">
        <img src="assets/tec-merch-shirts.webp" width="1536" height="1152" alt="Black TEC logo and Break the Warranty T-shirts">
        <span class="shop-merch-button">Shop</span>
      </a>
    </section>
    <section class="shop-panel" id="shop-panel-perks" role="tabpanel" aria-labelledby="shop-tab-perks" tabindex="0" ${view==='perks'?'':'hidden'}>
      ${view==='perks'?perksContent():''}
    </section>
  </section>`;
}
function selectShopTab(next) {
  if (view!==next) go(next);
  $(`#shop-tab-${next}`)?.focus({preventScroll:true});
}
const views={home,events:eventPage,garage:garagePage,members:membersPage,photos:galleryPage,shop:shopPage,perks:shopPage,liveMap:liveMapPage};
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
    slot.innerHTML = newsFlash ? homeFeature(slot, 'news-flash', 'NEWS FLASH', `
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
  if (view === 'garage') myGarageShortcut.setAttribute('aria-current','page');
  else myGarageShortcut.removeAttribute('aria-current');
  const status=dataError?`<p class="empty-state" role="alert">${esc(dataError)} <button class="action" data-action="refresh">Retry</button></p>`:'';
  $('#app-main').innerHTML=status+(loading&&!events.length&&!vehicles.length?'<p class="empty-state" role="status">Loading your membership…</p>':views[view]());
  syncLiveMap();
  if(view==='home') {
    void loadNewsFlash();
    void loadChallenge();
    void loadSpotlight();
  }
  if(view==='garage')void loadMaintenance();
  if(view==='perks')loadPerks();
}
function go(next) {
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
function garagePhotoRail(vehicle) {
  const images = [...new Set([vehicle.image, ...(vehicle.photos || []).map(photo => photo.url)].map(clubImage).filter(Boolean))];
  if (images.length < 2) return `<div class="vehicle-cover">${vehicleImage(vehicle)}</div>`;

  return `<div class="garage-photo-rail" role="region" tabindex="0" aria-label="${esc(vehicle.title)} photos">
    ${images.map((url,index) => `<button type="button" class="garage-photo-slide" data-vehicle-photo="${esc(url)}"
      aria-label="Open photo ${index+1} of ${images.length}">
      <img src="${esc(url)}" alt="" ${index===0?'':'loading="lazy"'} draggable="false">
    </button>`).join('')}
  </div>`;
}

function vehiclePhotoGallery(vehicle) {
  const extraPhotos = (vehicle.photos || []).filter(photo => clubImage(photo.url) && photo.url !== vehicle.image);
  if (!extraPhotos.length) return '';
  return `<div class="gallery-grid" aria-label="More vehicle photos">${extraPhotos.map((photo,index) =>
    `<button type="button" class="gallery-button" data-vehicle-photo="${esc(photo.url)}" aria-label="Open additional vehicle photo ${index+1}">
      <img src="${esc(photo.url)}" alt="" loading="lazy">
    </button>`).join('')}</div>`;
}

function vehicleForm(v={}) {
  const savedPhotos = (v.photos || []).filter(photo => clubImage(photo.url));
  const coverOptions = savedPhotos.map((photo,index) =>
    `<option value="${esc(photo.id)}" ${photo.id===v.image_id?'selected':''}>Saved photo ${index+1}${photo.status==='pending'?' (pending approval)':''}</option>`).join('');
  const thumbnails = savedPhotos.map((photo,index) =>
    `<figure style="margin:0"><img src="${esc(photo.url)}" alt="" loading="lazy" style="width:100%;height:auto"><figcaption>Saved photo ${index+1}</figcaption></figure>`).join('');
  const field=(name,title,max)=>`<label>${title}<input name="${name}" maxlength="${max}" value="${esc(v[name])}" ${name==='color'?'':'required'}></label>`;
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">${v.id?'Edit vehicle':'Add vehicle'}</h2><form data-form="vehicle" data-id="${esc(v.id)}">
    <label>Year<input type="number" name="year" min="1900" max="${new Date().getFullYear()+2}" value="${esc(v.year)}" required></label>
    ${field('make','Make',60)}${field('model','Model',100)}${field('color','Color',50)}
    <label>What Makes It Special<textarea name="mods" maxlength="1800">${esc(v.mods)}</textarea></label>
    <label>Add vehicle photos<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" multiple></label>
    ${thumbnails?`<div class="gallery-grid">${thumbnails}</div>`:''}
    <label>Cover photo<select name="cover"><option value="">${v.image_id?'Keep current cover':'Use first uploaded photo'}</option>${coverOptions}</select></label>${errorLine}
    <button class="action full">Save vehicle</button></form></div>`);
}
function showMemberGarage(id) {
  const garage = memberGarages.find(entry => entry.id === id);
  if (!garage) return;
  const cards = garage.vehicles.map(vehicle => `
    <article class="vehicle-card">
      <div class="vehicle-cover">${vehicleImage(vehicle)}</div>
      <div class="vehicle-copy">
        ${garage.id!==member?.id?photoReportMenu(vehicle.image):''}
        <h3>${esc(vehicle.title)}</h3>
        ${vehicle.color ? `<p>${esc(vehicle.color)}</p>` : ''}
        ${vehicle.mods ? `<p>${esc(vehicle.mods)}</p>` : ''}
        ${vehiclePhotoGallery(vehicle)}
      </div>
    </article>`).join('');
  sheet(`<div class="media-dialog-tools">${closeButton()}</div>
    <div class="sheet-body member-garage-body">
      <div class="member-garage-title"><h2 id="sheet-title">${esc(garage.owner)}’s Garage</h2>${directMessageButton(garage.id,garage.owner)}${garage.id!==member?.id?moderationMenu('Member actions','member',garage.id,`<button type="button" data-action="garage-block" data-peer-id="${esc(garage.id)}">Block or Unblock Member</button>`):''}</div>${cards}
    </div>`, true);
}
function vehicleDetails(v) {
  if(!v)return;
  sheet(`<div class="sheet-cover">${vehicleImage(v)}${closeButton()}</div><div class="sheet-body"><p class="eyebrow">${esc(v.owner)}’s Garage</p><h2 id="sheet-title">${esc(v.title)}</h2><p>${esc(v.color)}</p><p>${esc(v.mods)}</p>${vehiclePhotoGallery(v)}${v.personal?`<div class="vehicle-detail-actions"><button class="action secondary vehicle-edit-action" data-edit="${esc(v.id)}">Edit vehicle</button><button class="action secondary vehicle-edit-action" data-remove-vehicle="${esc(v.id)}">Remove vehicle</button></div>`:''}</div>`,true);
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

function imageView(title,url,canReport=false,photo) {
  if(!url)return;
  const details = photo ? `<div class="gallery-photo-details">${galleryPhotoDetails(photo)}</div>` : "";
  sheet(`<div class="media-dialog-tools">${canReport?photoReportMenu(url):''}${closeButton()}</div><div class="lightbox event-flyer-lightbox"><h2 id="sheet-title">${esc(title)}</h2><img src="${esc(url)}" alt="${esc(title)}">${details}</div>`,true);
}
function rsvpForm(e,mine) {
  const stops=e.stops.filter(s=>s.join);
  if(!stops.length||e.status==='cancelled')return '<p>RSVP is unavailable for this event.</p>';
  return `<form class="member-rsvp" data-form="rsvp" data-id="${esc(e.id)}"><h3>Your plan</h3>
    <label>RSVP<select name="status" required><option value="">Choose a response</option>${Object.entries(statusLabels).map(([k,v])=>`<option value="${k}"${selected(k,mine?.status)}>${v}</option>`).join('')}</select></label>
    <label>Join at<select name="joinStop" required>${stops.map(s=>`<option value="${esc(s.id)}"${selected(s.id,mine?.join_stop)}>${esc(s.name)}</option>`).join('')}</select></label>
    <label>Vehicle<select name="vehicleId"><option value="">No vehicle selected</option>${vehicles.map(v=>`<option value="${esc(v.id)}"${selected(v.id,mine?.vehicle_id)}>${esc(v.title)}</option>`).join('')}</select></label>
    <label>Guests<input type="number" min="0" max="10" name="guests" value="${esc(mine?.guests||0)}" required></label>
    <label><input type="checkbox" name="reminder" ${mine?.reminder?'checked':''}> Send me a reminder</label>${errorLine}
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
async function submitForm(form) {
  if (form.dataset.form==='maintenance-save') {
    const {date,mileage,service,description,notes} = form.elements;
    await request(maintenancePath(form.dataset.id),'POST',{
      date:date.value,mileage:Number(mileage.value),service:service.value,description:description.value,notes:notes.value
    });
    if (!form.isConnected) return;
    dialog.close();
    toast('Maintenance record saved.');
    await loadMaintenance();
    return;
  }
  if (form.dataset.form==='maintenance-delete') {
    await request(maintenancePath(form.dataset.vehicle)+'/'+encodeURIComponent(form.dataset.id),'DELETE');
    if (!form.isConnected) return;
    dialog.close();
    toast('Maintenance record deleted.');
    await loadMaintenance();
    return;
  }

  const data=new FormData(form), id=form.dataset.id, kind=form.dataset.form;
  if(kind==='register'){
    const email=String(data.get('email')).trim().toLowerCase(), password=data.get('password');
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
    if([...password].length<12 || password.length>128)throw new Error('Use 12 to 128 characters.');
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
    dialog.close();toast('Vehicle removed from your garage.');await refresh();return;
  }
  if(kind==='vehicle'){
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
    const {year,make,model,color,mods}=Object.fromEntries(data);
    await request('/api/vehicles'+(id?'/'+encodeURIComponent(id):''),id?'PUT':'POST',{year:Number(year),make,model,color,mods,imageId,addedPhotoIds});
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
  form.dataset.saving='1';const submit=form.querySelector('button');submit.disabled=true;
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
document.addEventListener('keydown',event=>{
  const garageButton=event.target.closest('[data-garage-tab]');
  if(garageButton) {
    const adjacent=garageButton.dataset.garageTab==='vehicles' ? 'maintenance' : 'vehicles';
    const next={ArrowLeft:adjacent,ArrowRight:adjacent,Home:'vehicles',End:'maintenance'}[event.key];
    if(next) {
      event.preventDefault();
      selectGarageTab(next);
    }
    return;
  }
  const tab = event.target.closest('[data-shop-page]');
  if (!tab) return;
  const adjacent = tab.dataset.shopPage==='shop' ? 'perks' : 'shop';
  const destination = {ArrowLeft:adjacent,ArrowRight:adjacent,Home:'shop',End:'perks'}[event.key];
  if (!destination) return;
  event.preventDefault();
  selectShopTab(destination);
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
  if(handleDirectChatClick(button))return;
  if(d.shopPage)selectShopTab(d.shopPage);
  else if(d.nav)go(d.nav);
  else if(d.filter){filter=d.filter;render();}
  else if(d.event)await showEvent(d.event);
  else if(d.flyer){const e=events.find(e=>e.id===d.flyer);if(e)imageView(e.title,e.thumbnail);}
  else if(d.vehicle)vehicleDetails(vehicles.find(v=>v.id===d.vehicle));
  else if(d.removeVehicle)confirmVehicleRemoval(vehicles.find(v=>v.id===d.removeVehicle));
  else if(d.garageTab) selectGarageTab(d.garageTab);
  else if(d.maintenanceAdd) {
    const vehicle=vehicles.find(v=>v.id===d.maintenanceAdd);
    if(vehicle)openMaintenanceForm(vehicle);
  }
  else if(d.maintenanceDelete) {
    const vehicle=button.closest('[data-maintenance-card]').dataset.maintenanceCard;
    sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Delete maintenance record?</h2>
      <p>This action cannot be undone.</p>
      <form data-form="maintenance-delete" data-vehicle="${esc(vehicle)}" data-id="${esc(d.maintenanceDelete)}">
        ${errorLine}<button class="action">Delete</button>
        <button type="button" class="action secondary" data-action="close-sheet">Cancel</button>
      </form></div>`,true);
  }
  else if(d.memberGarage) showMemberGarage(d.memberGarage);
  else if(d.edit)vehicleForm(vehicles.find(v=>v.id===d.edit));
  else if(d.vehiclePhoto)imageView('Vehicle photo',clubImage(d.vehiclePhoto),true);
  else if(d.photo!==undefined){const p=visibleGalleryPhotos()[Number(d.photo)];if(p)imageView('Club photo',p.url,true,p);}
  else if(d.challengeRevision)await revealChallengeAnswer(button);
  else if(d.perk)showPerk(d.perk);
  else if(d.action==='retry-perks')await loadPerks();
  else if(d.action==='refresh')await refresh();
  else if(d.action==='add-vehicle')vehicleForm();
  else if(d.action==='retry-gallery-event')await loadGalleryEvent(galleryEventId);
  else if(d.action==='photo-upload')sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">Add photos</h2>
    <form data-form="photos">
      <label>Previous event (optional)<select class="gallery-event-select" name="eventId">${galleryEventOptions('No event')}</select></label>
      <label>Gallery photos<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required></label>
      <div data-photo-captions></div>
      <p data-upload-status role="status" aria-live="polite"></p>
      ${errorLine}<button class="action full">Upload photos</button>
    </form></div>`, true);
  else if(d.action==='about')sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">${esc(member.name)}</h2><button class="action secondary full" data-action="settings">Settings</button>
    <form data-form="logout">${errorLine}<button class="action secondary full">Sign out</button></form><p><a href="https://teccarclub.com/privacy.html">Privacy Policy</a></p></div>`);
  else if(d.action==='settings')showSettings();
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
  if(input.matches('[data-maintenance-vehicle]')) {
    maintenanceVehicle=input.value;
    render();
    document.querySelector('[data-maintenance-vehicle]')?.focus({preventScroll:true});
    return;
  }
  if(input.matches('[data-form="maintenance-save"] select[name="service"]')) {
    const description=input.form.elements.description;
    description.required=input.value==='Other';
    description.closest('label').hidden=!description.required;
    if(!description.required)description.value='';
    return;
  }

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
