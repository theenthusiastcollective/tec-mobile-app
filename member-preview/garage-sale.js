'use strict';

let saleScope = 'available';
let saleFilter = 'All Ads';
let saleCategories=[],saleFilters=[];
const saleOptions=(options,selected)=>options.map(label=>`<option value="${esc(label)}"${selected===label?' selected':''}>${esc(label)}</option>`).join('');
let saleListings = [];
let saleCursor = null;
const saleMaxPhotos = 10;
const salePrice = cents => cents === 0 ? 'Free' : new Intl.NumberFormat('en-US',{
  style:'currency',currency:'USD',minimumFractionDigits:cents % 100 ? 2 : 0
}).format(cents/100);

function garageSalePage() {
  return `<section class="page garage-sale-page">
    <div class="sale-page-heading"><h1 class="page-title">Garage Sale</h1><button class="action secondary" type="button" data-sale-action="add">Add Listing</button></div>
    <div class="segmented" role="group" aria-label="Listings">
      <button type="button" data-sale-action="browse" aria-pressed="${saleScope==='available'}">Browse</button>
      <button type="button" data-sale-action="mine" aria-pressed="${saleScope==='mine'}">My Listings</button>
    </div>
    <label class="sale-filter">Filter Ads<select data-sale-filter>${saleOptions(['All Ads',...saleFilters],saleFilter)}</select></label>
    <div data-sale-list><p class="empty-state" role="status">Loading listings…</p></div>
  </section>`;
}

function saleCard(listing) {
  const photos=listing.photos.map(clubImage).filter(Boolean).slice(0,saleMaxPhotos);
  return `<article class="vehicle-card sale-card">
    ${photos.length?`<div class="sale-thumbnail-row" role="region" tabindex="0" aria-label="Listing photos, scroll to see more">${photos.map((src,index)=>`<button type="button" class="sale-thumbnail" data-sale-photo="${esc(src)}" data-sale-id="${esc(listing.id)}" aria-label="Open ${esc(listing.title)} photo ${index+1}"><img src="${esc(src)}" alt="" loading="lazy"></button>`).join('')}</div>`:''}
    <div class="vehicle-copy"><div class="sale-heading"><h2>${esc(listing.title)}</h2><strong>${salePrice(listing.priceCents)}</strong></div>
      <div class="vehicle-footer"><span>${listing.status==='sold'?'Sold':esc(listing.sellerName)}</span>
      <div class="sale-card-actions">${listing.mine&&saleScope==='mine'?`<button type="button" class="action secondary" data-sale-edit="${esc(listing.id)}">Edit</button>`:'' }<button type="button" class="action secondary" data-sale-listing="${esc(listing.id)}" aria-label="View ${esc(listing.title)}">View</button></div></div>
    </div></article>`;
}

async function loadSaleListings(append=false) {
  const list=$('[data-sale-list]');
  if (!list || list.saleLoading) return;
  const filter=$('[data-sale-filter]');if(filter)filter.value=saleFilter;
  const owner=member.id;
  if (!append) {saleListings=[];saleCursor=null;}
  list.saleLoading=true;
  try {
    if(!append){const config=await request('/api/dropdown-options');if(!list.isConnected||member?.id!==owner)return;saleCategories=config.garageSale;saleFilters=config.saleFilters;if(!saleFilters.includes(saleFilter))saleFilter='All Ads';if(filter)filter.innerHTML=saleOptions(['All Ads',...saleFilters],saleFilter);}
    const params=new URLSearchParams(saleScope==='mine'?{mine:'1'}:{});
    if(saleFilter!=='All Ads')params.set('category',saleFilter);
    if(append&&saleCursor)params.set('before',saleCursor);
    const next=await request('/api/garage-sale?'+params);
    if (!list.isConnected||member?.id!==owner) return;
    saleListings=append?[...saleListings,...next.listings]:next.listings;
    saleCursor=next.nextBefore;
    list.innerHTML=saleListings.length?saleListings.map(saleCard).join('')+
      (saleCursor?'<button type="button" class="action secondary full" data-sale-action="more">Load More</button>':''):
      `<p class="empty-state">${saleFilter!=='All Ads'?'No listings in this category.':saleScope==='mine'?'You haven’t posted any listings yet.':'No listings yet.'}</p>`;
  } catch(error) {
    if (list.isConnected) list.insertAdjacentHTML('beforeend',`<p role="alert">${esc(error.message)}
      <button type="button" class="action secondary" data-sale-action="${append?'more':'retry'}">Retry</button></p>`);
  } finally {
    list.saleLoading=false;
  }
}

function openSalePhoto(button, listingId) {
  // Keep the viewer within the tapped listing, even if results refresh behind it.
  const thumbnails = [...button.parentElement.querySelectorAll('[data-sale-photo]')];
  const photos = thumbnails.map(item=>clubImage(item.dataset.salePhoto));
  let index = thumbnails.indexOf(button);
  if (!photos[index] || photos.some(src=>!src)) return;
  const back = dialog.contains(button)
    ? `<button class="close" type="button" data-sale-listing="${esc(listingId)}">Back</button>` : closeButton();
  const controls = photos.length > 1 ? `
    <div class="sale-photo-controls">
      <button type="button" aria-label="Previous photo" data-step="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <span role="status"></span>
      <button type="button" aria-label="Next photo" data-step="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
    </div>` : '';
  sheet(`<div class="media-dialog-tools">${back}</div>
    <div class="lightbox sale-photo-viewer"><h2 id="sheet-title" hidden>Listing Photo</h2>
      <img alt="Listing photo">${controls}</div>`,true);
  const viewer = dialog.querySelector('.sale-photo-viewer');
  const image = viewer.querySelector('img');
  const counter = viewer.querySelector('[role="status"]');
  function show(step) {
    index = (index + step + photos.length) % photos.length;
    image.src = photos[index];
    image.alt = 'Listing photo '+(index+1)+' of '+photos.length;
    if (counter) counter.textContent = (index+1)+' / '+photos.length;
  }
  for (const arrow of viewer.querySelectorAll('[data-step]')) {
    arrow.addEventListener('click',()=>show(Number(arrow.dataset.step)));
  }
  show(0);
}

function saleListingDetails(listing) {
  const photos=listing.photos.map(clubImage).filter(Boolean);
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">${esc(listing.title)}</h2>
    ${photos.length?`<div class="garage-photo-rail" role="region" aria-label="Listing photos" tabindex="0">${photos.map((src,index)=>`
      <button type="button" class="garage-photo-slide" data-sale-photo="${esc(src)}" data-sale-id="${esc(listing.id)}" aria-label="Open photo ${index+1}"><img src="${esc(src)}" alt=""></button>`).join('')}</div>`:''}
    <p><strong>${salePrice(listing.priceCents)}</strong> · ${esc(listing.sellerName)}${listing.status==='sold'?' · Sold':''}</p>
    <p class="sale-description">${esc(listing.description)}</p>
    <div class="vehicle-detail-actions">
      ${!listing.mine&&listing.status==='available'?`<button type="button" class="action secondary" data-sale-message="${esc(listing.sellerId)}">Message Seller</button>`:''}
      ${listing.mine?`<button type="button" class="action secondary" data-sale-edit="${esc(listing.id)}">Edit Listing</button>`:''}
      ${listing.mine&&listing.status==='available'?`<button type="button" class="action secondary" data-sale-status="sold" data-sale-id="${esc(listing.id)}">Mark Sold</button>`:''}
      ${listing.canRemove?`<button type="button" class="action secondary" data-sale-status="removed" data-sale-id="${esc(listing.id)}">Remove Listing</button>`:''}
    </div></div>`,true);
}

async function saleListingForm(listing=null) {
  if(listing&&!listing.mine)return;
  const owner=member?.id;
  try{const config=await request('/api/dropdown-options');if(member?.id!==owner||view!=='garageSale')return;saleCategories=config.garageSale;}catch(error){toast(error.message);return;}
  const allowed=[...new Set([...saleCategories,...(listing?.category?[listing.category]:[])])];
  sheet(`<div class="form-sheet">${closeButton()}<h2 id="sheet-title">${listing?'Edit Listing':'Add Listing'}</h2>
    <form data-sale-form>
      <label>Category<select name="category" required><option value="" disabled${!listing?.category?' selected':''}>Choose Category</option>${saleOptions(allowed,listing?.category)}</select></label>
      <label>Title<input name="title" maxlength="80" value="${esc(listing?.title||'')}" required></label>
      <label>Price ($)<input name="price" inputmode="decimal" maxlength="10" value="${listing?(listing.priceCents/100).toFixed(2):''}" required></label>
      <label>Description<textarea name="description" maxlength="1200" rows="4" required>${esc(listing?.description||'')}</textarea></label>
      <div class="sale-photo-picker"><label>Photos (up to ${saleMaxPhotos})<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden></label>
      <button type="button" class="action secondary" data-sale-action="choose-photos">Add Photos</button>
      <div class="sale-thumbnail-row sale-upload-thumbnails" data-sale-thumbnails></div>
      <p data-sale-photo-count role="status">0 of ${saleMaxPhotos} photos selected</p></div>
      <p data-sale-progress role="status"></p>${errorLine}
      <button class="action secondary full" type="submit">${listing?'Save Changes':'Post Listing'}</button>
    </form></div>`,true);
  const form=$('[data-sale-form]');
  form.elements.category.value=listing?.category||'';
  form.saleEditing=listing?.id||null;
  form.saleAllowedCategories=allowed;
  form.salePhotos=listing?listing.photos.map((src,index)=>({src:clubImage(src),id:listing.photoIds?.[index]||src.split('/').at(-1)})):[];
  form.salePhotoUrls=[];
  const cleanup=()=>{form.salePhotoUrls.forEach(url=>URL.revokeObjectURL(url));form.salePhotoUrls=[];};
  const observer=new MutationObserver(()=>{if(!form.isConnected){cleanup();observer.disconnect();dialog.removeEventListener('close',onClose);}});
  const onClose=()=>{cleanup();observer.disconnect();};
  dialog.addEventListener('close',onClose,{once:true});
  observer.observe(dialog,{childList:true,subtree:true});
  renderSalePhotoPicker(form);
}

function renderSalePhotoPicker(form) {
  form.salePhotoUrls.forEach(url=>URL.revokeObjectURL(url));
  form.salePhotoUrls=[];
  const sources=form.salePhotos.map(entry=>{if(entry.src)return entry.src;const url=URL.createObjectURL(entry.file);form.salePhotoUrls.push(url);return url;});
  form.querySelector('[data-sale-thumbnails]').innerHTML=sources.map((src,index)=>`<div class="sale-upload-thumbnail"><img src="${esc(src)}" alt="Selected photo ${index+1}"><button type="button" class="action secondary" data-remove-sale-photo="${index}" aria-label="Remove photo ${index+1}">×</button></div>`).join('');
  form.querySelector('[data-sale-photo-count]').textContent=`${form.salePhotos.length} of ${saleMaxPhotos} photos selected`;
  form.querySelector('[data-sale-action="choose-photos"]').disabled=form.saleSaving||form.salePhotos.length>=saleMaxPhotos;
}

document.addEventListener('click',async event=>{
  const button=event.target.closest('button');
  if (!member||!button) return;
  const {saleAction,saleListing,saleMessage,saleStatus,saleId,salePhoto,saleEdit}=button.dataset;
  if (saleAction==='add') saleListingForm();
  else if(saleEdit) {const listing=saleListings.find(item=>item.id===saleEdit&&item.mine);if(listing)saleListingForm(listing);}
  else if(saleAction==='choose-photos') { const form=button.closest('[data-sale-form]'); if(form&&!form.saleSaving)form.elements.photos.click(); }
  else if(button.hasAttribute('data-remove-sale-photo')) { const form=button.closest('[data-sale-form]'); if(form&&!form.saleSaving){form.salePhotos.splice(Number(button.dataset.removeSalePhoto),1);renderSalePhotoPicker(form);} }
  else if (saleAction==='mine'||saleAction==='browse') {
    saleScope=saleAction==='mine'?'mine':'available';
    render();
  } else if (saleAction==='more'||saleAction==='retry') {
    await loadSaleListings(saleAction==='more');
  } else if (saleListing) {
    const listing=saleListings.find(item=>item.id===saleListing);
    if (listing) saleListingDetails(listing);
  } else if (saleMessage) {
    openDirectThread(saleMessage);
  } else if (salePhoto) {
    openSalePhoto(button, saleId);
  } else if (saleStatus && !button.disabled) {
    if (!window.confirm(saleStatus==='sold'?'Mark this listing sold?':'Remove this listing?')) return;
    button.disabled=true;
    try {
      await request('/api/garage-sale/'+encodeURIComponent(saleId),'PATCH',{status:saleStatus});
      if (button.isConnected) dialog.close();
      if (view==='garageSale') render();
      toast(saleStatus==='sold'?'Listing marked sold.':'Listing removed.');
    } catch(error) {
      toast(error.message);
    } finally {
      button.disabled=false;
    }
  }
});

document.addEventListener('change',event=>{
  if(event.target.matches('[data-sale-filter]')){const choice=event.target.value;if(choice==='All Ads'||saleFilters.includes(choice)){saleFilter=choice;render();}return;}
  if (!event.target.matches('[data-sale-form] input[name="photos"]')) return;
  const form=event.target.form;
  if(form.saleSaving)return;
  const incoming=[...event.target.files];
  event.target.value='';
  const remaining=saleMaxPhotos-form.salePhotos.length;
  if(incoming.length>remaining){form.querySelector('.form-error').textContent=`Choose up to ${saleMaxPhotos} photos total.`;return;}
  form.salePhotos.push(...incoming.map(file=>({file})));
  form.querySelector('.form-error').textContent='';
  renderSalePhotoPicker(form);
});

document.addEventListener('submit',async event=>{
  const form=event.target.closest('[data-sale-form]');
  if (!form||!member) return;
  event.preventDefault();
  if (form.saleSaving) return;
  const submit=form.querySelector('[type="submit"]');
  const status=form.querySelector('[data-sale-progress]');
  const errorLine=form.querySelector('.form-error');
  const fields=form.elements;
  const title=fields.title.value.trim(),description=fields.description.value.trim();
  const price=fields.price.value.trim(),category=fields.category.value;
  const photos=[...form.salePhotos];
  errorLine.textContent='';
  if (!form.saleAllowedCategories.includes(category)||!title||!description||!/^\d{1,6}(?:\.\d{1,2})?$/.test(price)||photos.length>saleMaxPhotos) {
    errorLine.textContent='Choose a category and enter a title, description, and valid price. Choose up to 10 photos.';
    return;
  }
  form.saleSaving=true;
  submit.disabled=true;
  fields.photos.disabled=true;
  form.querySelector('[data-sale-action="choose-photos"]').disabled=true;
  form.querySelectorAll('[data-remove-sale-photo]').forEach(button=>button.disabled=true);
  const owner=member.id;
  form.saleId ||= form.saleEditing || Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  try {
    for (let index=0;index<photos.length;index++) {
      if (member?.id!==owner||!form.isConnected) return;
      if(photos[index].id)continue;
      status.textContent=`Uploading photo ${index+1} of ${photos.length}…`;
      photos[index].id=(await upload(photos[index].file,'sale')).id;
    }
    if (member?.id!==owner||!form.isConnected) return;
    status.textContent=form.saleEditing?'Saving changes…':'Posting listing…';
    await request('/api/garage-sale/'+form.saleId,form.saleEditing?'PATCH':'PUT',{...(form.saleEditing?{action:'edit'}:{}),title,description,category,priceCents:Math.round(Number(price)*100),photoIds:photos.map(photo=>photo.id)});
    if (member?.id!==owner) return;
    if (form.isConnected) dialog.close();
    saleScope='mine';
    saleFilter='All Ads';
    if (view==='garageSale') render();
    toast(form.saleEditing?'Listing updated.':'Listing posted.');
  } catch(error) {
    errorLine.textContent=error.message;
  } finally {
    status.textContent='';
    form.saleSaving=false;
    submit.disabled=false;
    fields.photos.disabled=false;
    if(form.isConnected&&dialog.open)renderSalePhotoPicker(form);
  }
});
