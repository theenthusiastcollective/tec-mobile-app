'use strict';

const galleryCommentLabel=count=>count===1?'1 comment':count+' comments';

function galleryCommentControls(photo) {
  return `<div class="gallery-comment-footer">
    ${photo.status==='approved'?`<div class="gallery-comment-links">
      <button type="button" data-photo-comments="${esc(photo.id)}">${galleryCommentLabel(photo.comment_count??0)}</button>
      <span aria-hidden="true">|</span><button type="button" data-photo-comments="${esc(photo.id)}" data-compose-comment>Add comment</button>
    </div>`:''}
    ${photo.name?`<small class="gallery-comment-credit">Uploaded by ${esc(photo.name)}</small>`:''}
  </div>`;
}

function openGalleryComments(photo,compose) {
  sheet(`<div class="media-dialog-tools">${photoReportMenu(photo.url)}${closeButton()}</div>
    <div class="lightbox event-flyer-lightbox"><h2 id="sheet-title">${esc(photo.caption||'Club photo')}</h2>
      <img src="${esc(clubImage(photo.url))}" alt="${esc(photo.caption||'Club photo')}">
    </div>
    <div class="sheet-body gallery-thread">
      <h3>Comments</h3>
      <form class="chat-composer" data-gallery-comment-form>
        <textarea aria-label="Comment" placeholder="Add a comment" name="comment" maxlength="500" rows="2" required></textarea>
        <button class="action" type="submit">Post</button>
      </form>
      <p role="status" data-comment-status>Loading comments…</p>
      <div data-comment-list></div>
      <button class="action secondary" type="button" data-comment-more hidden>Load older comments</button>
    </div>`,true);
  const root=$('.gallery-thread');
  const form=root.querySelector('form'), field=form.elements.comment, submit=form.querySelector('button');
  const status=root.querySelector('[data-comment-status]'), list=root.querySelector('[data-comment-list]');
  const more=root.querySelector('[data-comment-more]');
  const endpoint='/api/gallery/'+encodeURIComponent(photo.id)+'/comments';
  const owner=member.id;
  let before=null, busy=false, draft=null, loaded=false;

  function show(data,append=false) {
    for (const result of [photos,eventPhotos]) {
      const record=result.find(item=>item.id===photo.id);
      if (record) record.comment_count=data.count;
    }
    for (const control of document.querySelectorAll('[data-photo-comments]:not([data-compose-comment])')) {
      if (control.dataset.photoComments===photo.id) control.textContent=galleryCommentLabel(data.count);
    }
    if (!dialog.open||!root.isConnected) return;
    before=data.nextBefore;
    loaded=true;
    const markup=data.comments.map(row=>`<article class="chat-message"><strong>${esc(row.name)}</strong>
      <p>${esc(row.body)}</p>
      ${row.canRemove?`<button class="small-link" type="button" data-remove-gallery-comment="${row.id}">Remove</button>`:''}</article>`).join('');
    if (append) list.insertAdjacentHTML('beforeend',markup);
    else list.innerHTML=markup;
    status.textContent=data.count?'':'No comments yet.';
    more.hidden=!before;
    more.textContent='Load older comments';
  }
  async function run(task) {
    if (busy) return;
    busy=submit.disabled=more.disabled=true;
    try {
      const {data,append}=await task();
      if (member?.id===owner) show(data,append);
    } catch(error) {
      status.textContent=error.message;
      if (!loaded) {more.textContent='Retry';more.hidden=false;}
    } finally {
      busy=submit.disabled=more.disabled=false;
    }
  }
  const load=()=>run(async()=>({data:await request(endpoint+(before?'?before='+before:'')),append:!!before}));
  more.onclick=load;
  form.onsubmit=event=>{
    event.preventDefault();
    const comment=field.value.trim();
    if (!comment) return;
    void run(async()=>{
      if (draft?.comment!==comment) {
        const requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
        draft={comment,requestId};
      }
      const data=await request(endpoint,'POST',draft);
      if (field.value.trim()===comment) field.value='';
      draft=null;
      return {data};
    });
  };
  list.onclick=event=>{
    const control=event.target.closest('[data-remove-gallery-comment]');
    if (control&&!busy&&window.confirm('Remove this comment?')) {
      void run(async()=>({data:await request(endpoint+'/'+control.dataset.removeGalleryComment,'DELETE')}));
    }
  };
  if (compose) field.focus();
  void load();
}
