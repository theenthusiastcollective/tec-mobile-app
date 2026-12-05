'use strict';

const directPushChannel = 'direct-messages';
let directUnread = 0;
let groupUnread = false;
let directUnreadRequest = 0;
let pendingDirectMessage;

function updateChatIndicator() {
  const unread = groupUnread || directUnread > 0;
  chatBubble.querySelector('.chat-unread').hidden = !unread;
  chatBubble.setAttribute('aria-label',unread ? 'TEC member chat, unread messages' : 'TEC member chat');
  dialog.querySelectorAll('.dm-tab-unread').forEach(badge => {
    badge.textContent = directUnread > 99 ? '99+' : String(directUnread);
    badge.hidden = !directUnread;
  });
}

function directMessageButton(peerId, name) {
  if (peerId === member?.id) return '';
  return `<button type="button" class="member-message-button" data-direct-peer="${esc(peerId)}"
      aria-label="Message ${esc(name)}" title="Message ${esc(name)}">${chatBubble.querySelector('svg').outerHTML}</button>`;
}

function chatTabs(direct) {
  return `<nav class="chat-tabs" aria-label="Chat">
    <button type="button" class="action secondary" data-action="group-chat" aria-pressed="${!direct}">Club Chat</button>
    <button type="button" class="action secondary" data-action="direct-inbox" aria-pressed="${direct}">Direct Messages
    <span class="dm-tab-unread" aria-label="${directUnread} unread" ${directUnread ? '' : 'hidden'}>${directUnread > 99 ? '99+' : directUnread}</span></button>
  </nav>`;
}

function activeDirectPanel() {
  return dialog.open ? dialog.querySelector('.direct-chat-panel') : null;
}

function directRecipientPicker() {
  return `<label class="dm-recipient-picker">
    Choose Recipient
    <select data-dm-recipient disabled><option value="">Loading members…</option></select>
    <span class="dm-recipient-status" role="status"></span>
  </label>`;
}

async function loadDirectRecipients(panel) {
  const {owner,peerId} = panel.directState;
  const select = panel.querySelector('[data-dm-recipient]');
  const placeholder = select.options[0];
  const status = panel.querySelector('.dm-recipient-status');
  try {
    const {recipients} = await request('/api/direct-messages?recipients=1');
    if (panel !== activeDirectPanel() || owner !== member?.id) return;
    placeholder.textContent = recipients.length ? 'Select a member' : 'No members available';
    placeholder.disabled = true;
    for (const {id,name} of recipients) select.add(new Option(name,id));
    select.value = recipients.some(recipient => recipient.id === peerId) ? peerId : '';
    select.disabled = !recipients.length;
  } catch {
    if (panel !== activeDirectPanel() || owner !== member?.id) return;
    placeholder.textContent = 'Members unavailable';
    status.textContent = 'Reopen Direct Messages to try again.';
  }
}

async function refreshDirectUnread() {
  if (!member || document.hidden) return;
  const owner = member.id, requestId = ++directUnreadRequest;
  try {
    const {unread} = await request('/api/direct-messages?unread=1');
    if (member?.id !== owner || requestId !== directUnreadRequest) return;
    directUnread = unread;
    updateChatIndicator();
  } catch { /* A later refresh will update the unread indicator. */ }
}

function openDirectInbox() {
  modalRequest++;
  sheet(`<div class="form-sheet chat-sheet direct-chat-panel">${closeButton()}
    <h2 id="sheet-title">TEC member chat</h2>${chatTabs(true)}
    ${directRecipientPicker()}
    ${pushSupported ? '<div class="dm-push-controls"></div>' : ''}
    <p class="chat-status" role="status">Loading conversations…</p>
    <ul class="dm-inbox"></ul>
  </div>`,true);
  const panel = activeDirectPanel();
  panel.directState = {owner:member.id};
  void loadDirectRecipients(panel);
  void refreshDirectPushControl(panel);
  void refreshDirectPanel();
}

function openDirectThread(peerId,drafts=new Map()) {
  if (!member || typeof peerId !== 'string' || peerId === member.id || !/^[\w-]{1,90}$/.test(peerId)) return;
  modalRequest++;
  sheet(`<div class="form-sheet chat-sheet direct-chat-panel">${closeButton()}
    <h2 id="sheet-title">Direct Messages</h2>${chatTabs(true)}
    ${directRecipientPicker()}
    <div class="dm-thread-tools">
      <button type="button" class="action secondary" data-action="direct-inbox">Back to inbox</button>
      ${moderationMenu('Conversation actions','member',peerId,'<button type="button" data-action="direct-block" disabled>Block</button>')}
    </div>
    <h3 class="dm-peer"></h3>
    <button type="button" class="action secondary dm-older" data-action="direct-older" hidden>Load earlier messages</button>
    <div class="chat-thread" role="log" aria-label="Private messages"></div>
    <p class="chat-status" role="status">Loading messages…</p>
    <form class="chat-composer" data-form="direct-message">
      <textarea aria-label="Private message" placeholder="Write a private message…" name="message" maxlength="1000" rows="1" required disabled></textarea>
      <button class="action" type="submit" disabled>Send</button>${errorLine}
    </form>
  </div>`,true);
  const panel = activeDirectPanel();
  panel.directState = {owner:member.id,peerId,drafts,messages:new Map(),readThrough:0,loaded:false};
  const form = panel.querySelector('form');
  const draft = drafts.get(peerId);
  if (draft) {
    form.elements.message.value = draft.text;
    form.pendingMessage = draft.pendingMessage;
    drafts.delete(peerId);
  }
  void loadDirectRecipients(panel);
  void refreshDirectPanel();
}

document.addEventListener('change',event => {
  const select = event.target;
  const panel = activeDirectPanel();
  const state = panel?.directState;
  if (!state || state.owner !== member?.id || select !== panel.querySelector('[data-dm-recipient]')) return;
  if (!select.value || select.value === state.peerId) return;
  const form = panel.querySelector('form');
  if (form?.dataset.saving) {
    select.value = state.peerId;
    return;
  }
  const text = form?.elements.message.value;
  if (text) state.drafts.set(state.peerId,{text,pendingMessage:form.pendingMessage});
  openDirectThread(select.value,state.drafts);
});

const directPath = peerId => '/api/direct-messages/' + encodeURIComponent(peerId);

async function refreshDirectPanel({older=false}={}) {
  const panel = activeDirectPanel();
  const state = panel?.directState;
  if (!state || state.busy || state.owner !== member?.id || document.hidden) return;
  state.busy = true;
  const status = panel.querySelector('.chat-status');
  try {
    if (!state.peerId) {
      const {conversations} = await request('/api/direct-messages');
      if (panel !== activeDirectPanel() || state.owner !== member?.id) return;
      const list = panel.querySelector('.dm-inbox');
      const html = conversations.map(item => `<li><button type="button" class="dm-conversation" data-direct-peer="${esc(item.id)}">
        <span class="dm-conversation-copy"><strong>${esc(item.name)}</strong><small>${esc(item.body)}</small></span>
        ${item.unread ? `<span class="dm-count" aria-label="${item.unread} unread">${item.unread > 99 ? '99+' : item.unread}</span>` : ''}
      </button></li>`).join('');
      if (list.innerHTML !== html) list.innerHTML = html;
      status.textContent = conversations.length ? '' : 'No private messages yet.';
      return;
    }
    const before = older ? Math.min(...state.messages.keys()) : 0;
    if (older && !Number.isFinite(before)) return;
    const result = await request(directPath(state.peerId) + (before ? '?before=' + before : ''));
    if (panel !== activeDirectPanel() || state.owner !== member?.id) return;
    const thread = panel.querySelector('.chat-thread');
    const wasAtBottom = !state.loaded || thread.scrollHeight-thread.scrollTop-thread.clientHeight<24;
    const previousHeight = thread.scrollHeight;
    const hasGap = !older && state.loaded && result.messages.length
      && !result.messages.some(message => state.messages.has(message.id));
    if (hasGap) state.messages.clear();
    if (!state.loaded || older || hasGap) state.hasOlder = result.hasOlder;
    for (const message of result.messages) state.messages.set(message.id,message);
    state.loaded = true;
    state.blocked = result.blocked;
    panel.querySelector('.dm-peer').textContent = result.peer.name;
    const block = panel.querySelector('[data-action="direct-block"]');
    block.textContent = result.blocked ? 'Unblock' : 'Block';
    block.disabled = false;
    panel.querySelector('.dm-older').hidden = !state.hasOlder;
    const messages = [...state.messages.values()].sort((a,b) => a.id-b.id);
    const html = messages.map(message => {
      const own = message.senderId === state.owner;
      const stamp = new Date(message.createdAt);
      const time = stamp.toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
      return `<article class="chat-message ${own?'chat-message-own':'chat-message-other'}">
        ${own?'':moderationMenu('Private message actions','direct-message',message.id)}
        <div class="chat-text"><p>${esc(message.body)}</p><time datetime="${esc(stamp.toISOString())}">${esc(time)}</time></div>
      </article>`;
    }).join('');
    if (thread.dataset.renderedMessages !== html) {
      thread.dataset.renderedMessages = html;
      thread.innerHTML = html;
      if (older) thread.scrollTop += thread.scrollHeight-previousHeight;
      else if (wasAtBottom) thread.scrollTop = thread.scrollHeight;
    }
    const form = panel.querySelector('form');
    form.elements.message.disabled = !result.canSend;
    form.querySelector('button').disabled = !result.canSend || !!form.dataset.saving;
    status.textContent = result.blocked ? 'You blocked this member.'
      : !result.canSend ? 'Messaging is unavailable for this conversation.' : messages.length ? '' : 'No messages yet.';
    const atBottom = thread.scrollHeight-thread.scrollTop-thread.clientHeight<24;
    const through = messages.at(-1)?.id;
    if (!older && atBottom && through > state.readThrough) {
      await request(directPath(state.peerId)+'/read','PUT',{through});
      state.readThrough = through;
      void refreshDirectUnread();
    }
  } catch(error) {
    if (panel === activeDirectPanel() && state.owner === member?.id) status.textContent = error.message;
  } finally {
    state.busy = false;
  }
}

async function refreshDirectPushControl(panel) {
  const controls = panel?.querySelector('.dm-push-controls');
  if (!controls || !member) return;
  try {
    const state = await pushDevice('state',member.id,directPushChannel);
    if (panel !== activeDirectPanel()) return;
    const label = state.enabled ? 'Turn off private message alerts' : 'Enable private message alerts';
    controls.innerHTML = `<button type="button" class="action secondary" data-action="direct-push" aria-pressed="${state.enabled}">${label}</button>
      ${state.enabled && !state.allowed ? '<p>' + notificationSettings + ' is blocking private message alerts.</p>' : ''}`;
  } catch (error) {
    if (panel === activeDirectPanel()) controls.textContent = error.message;
  }
}

async function sendDirectMessage(form, message) {
  const panel = activeDirectPanel();
  const state = panel?.directState;
  if (!state?.peerId || !form.isConnected || state.owner !== member?.id) return;
  if (form.pendingMessage?.text !== message) form.pendingMessage = {text:message,id:window.TecIOS ? window.TecIOS.uuid() : crypto.randomUUID()};
  await request(directPath(state.peerId),'POST',{message,clientId:form.pendingMessage.id});
  if (form.elements.message.value === message) form.reset();
  delete form.pendingMessage;
  panel.querySelector('.chat-thread').scrollTop = panel.querySelector('.chat-thread').scrollHeight;
  await refreshDirectPanel();
}

function handleDirectChatClick(button) {
  const {directPeer,action} = button.dataset;
  if (directPeer) openDirectThread(directPeer);
  else if (action === 'direct-inbox') openDirectInbox();
  else if (action === 'group-chat') openGroupChat();
  else if (action === 'direct-older') void refreshDirectPanel({older:true});
  else if (action === 'direct-block' || action === 'direct-push') {
    const panel = activeDirectPanel();
    if (!panel || button.disabled) return true;
    button.disabled = true;
    const state = panel.directState;
    const change = action === 'direct-block'
      ? request(directPath(state.peerId)+'/block','PUT',{blocked:!state.blocked}).then(()=>refreshDirectPanel())
      : changePush(button.getAttribute('aria-pressed') !== 'true',state.owner,directPushChannel).then(()=>refreshDirectPushControl(panel));
    void change.catch(error => toast(error.message)).finally(()=>{button.disabled=false;});
  } else return false;
  return true;
}

function consumeDirectPush() {
  if (!pendingDirectMessage || !member) return false;
  const message = pendingDirectMessage;
  pendingDirectMessage = null;
  if (message.owner !== member.id) return false;
  openDirectThread(message.peerId);
  return true;
}

window.tecOpenDirectMessage = (peerId,owner) => {
  if (!/^[\w-]{1,90}$/.test(peerId) || typeof owner !== 'string') return;
  pendingDirectMessage = {peerId,owner};
  consumeDirectPush();
};
