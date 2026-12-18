// Storefront: product list, product details, cart and checkout.
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG');
  const CART_KEY = 'kj_cart_v1';

  let S = null; // store data from the server
  let cart = [];
  let cat = 'All';
  let current = null; // product open in the dialog
  let pick = { size: '', view: 0 };

  // ------------------------------------------------------------ helpers
  const priceOf = (p) => (p.salePrice ? p.salePrice : p.price);
  const totalStock = (p) => p.sizes.reduce((a, s) => a + s.stock, 0);
  const byId = (id) => S.products.find((p) => p.id === id);
  const fullName = (p) => (p.team ? p.team + ' ' : '') + p.name;
  function art(p, opts = {}) {
    if (!opts.back && !opts.svg && p.images && p.images.length) return `<img src="${esc(p.images[opts.img || 0])}" alt="${esc(fullName(p))}" loading="lazy">`;
    return window.jerseySVG({ colors: p.colors, style: p.style, back: !!opts.back, name: opts.name || '', number: opts.number || '' });
  }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }
  const waLink = (num, text) => {
    let d = String(num || '').replace(/\D/g, '');
    if (d.startsWith('0')) d = '234' + d.slice(1);
    return d ? `https://wa.me/${d}${text ? '?text=' + encodeURIComponent(text) : ''}` : '';
  };

  // ------------------------------------------------------------ store info
  async function load() {
    try {
      const r = await fetch('/api/store');
      if (!r.ok) throw new Error();
      S = await r.json();
    } catch {
      $('#grid').innerHTML = '<p class="err">The shop could not load. Please refresh the page.</p>';
      return;
    }
    document.title = `${S.storeName} | Football jerseys, delivered`;
    $$('[data-store-name]').forEach((el) => { el.textContent = S.storeName; });
    if (S.tagline) { $('#tagline').textContent = S.tagline; $('#footTagline').textContent = S.tagline; }
    $('#year').textContent = new Date().getFullYear();
    $('#perkPrint').textContent = `Add a name and number for ${naira(S.printing.fee)}`;
    $('#perkDelivery').textContent = '1½ to 2 weeks (10 to 14 days) after pre-orders close' + (S.delivery.pickup.enabled ? ', or pick up from us' : '');
    renderPreorder();
    const pays = [S.payments.paystack && 'card or transfer online', S.payments.transfer && 'bank transfer'].filter(Boolean);
    $('#perkPay').textContent = pays.length ? pays.join(', ').replace(/^./, (c) => c.toUpperCase()) : 'Pay online or by bank transfer before we send it';
    renderContact();
    loadCart();
    renderChips();
    renderGrid();
    renderHero();
    renderRail();
    renderCats();
  }

  // ------------------------------------------------------------ pre-order dates
  const DAY = 86400000;
  function closeDate() {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((S.preorder && S.preorder.closes) || '');
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return d >= today ? d : null; // a date that has passed is not shown
  }
  const fmt = (d, long) => d.toLocaleDateString('en-GB', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' });
  function preorderText(withWindow) {
    const d = closeDate();
    if (!d) return 'Delivery is 1½ to 2 weeks (10 to 14 days) after pre-orders close.';
    let t = `Pre-orders close on ${fmt(d, true)}. Delivery is 1½ to 2 weeks (10 to 14 days) after that`;
    if (withWindow) t += `, so expect it between ${fmt(new Date(+d + 10 * DAY))} and ${fmt(new Date(+d + 14 * DAY))}`;
    return t + '.';
  }
  function renderPreorder() {
    $('#heroNote').textContent = preorderText(false);
    $('#pPreNote').textContent = preorderText(true);
    const d = closeDate();
    $$('[data-pre-tick]').forEach((el) => { el.hidden = !d; if (d) el.textContent = `Pre-orders close ${fmt(d)}`; });
  }

  function renderContact() {
    const out = [];
    if (S.whatsapp) out.push(`<p>WhatsApp: <a href="${esc(waLink(S.whatsapp))}" target="_blank" rel="noopener">${esc(S.whatsapp)}</a></p>`);
    if (S.phone) out.push(`<p>Call: <a href="tel:${esc(S.phone.replace(/\s/g, ''))}">${esc(S.phone)}</a></p>`);
    if (typeof S.email === 'string' && S.email) out.push(`<p>Email: <a href="mailto:${esc(S.email)}">${esc(S.email)}</a></p>`);
    if (S.instagram) out.push(`<p>Instagram: <a href="https://instagram.com/${esc(S.instagram.replace(/^@/, ''))}" target="_blank" rel="noopener">${esc(S.instagram)}</a></p>`);
    if (S.address) out.push(`<p class="muted">${esc(S.address)}</p>`);
    $('#contactList').innerHTML = out.join('') || '<p class="muted">Contact details coming soon.</p>';
  }

  // ------------------------------------------------------------ hero slider
  let slide = 0;
  let slideTimer;
  let heroList = [];
  function renderHero() {
    const box = $('#heroSlides');
    if (!box) return;
    heroList = [...S.products.filter((p) => p.featured), ...S.products.filter((p) => !p.featured)].slice(0, 5);
    if (!heroList.length) { $('.hero-stage').hidden = true; return; }
    box.innerHTML = heroList.map((p, i) => `<button class="slide${i === 0 ? ' on' : ''}" type="button" data-id="${esc(p.id)}" aria-label="View ${esc(fullName(p))}" ${i ? 'tabindex="-1"' : ''}>${art(p)}</button>`).join('');
    showSlide(0);
    autoSlide();
  }
  function showSlide(i) {
    if (!heroList.length) return;
    slide = (i + heroList.length) % heroList.length;
    $$('#heroSlides .slide').forEach((el, k) => { el.classList.toggle('on', k === slide); el.tabIndex = k === slide ? 0 : -1; });
    const p = heroList[slide];
    $('#heroInfo').innerHTML = `<span class="card-team">${esc(p.team || p.category)}</span><b>${esc(p.name)}</b><span class="price">${naira(priceOf(p))}${p.salePrice ? `<s>${naira(p.price)}</s>` : ''}</span>`;
  }
  function autoSlide() {
    clearInterval(slideTimer);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || heroList.length < 2) return;
    slideTimer = setInterval(() => showSlide(slide + 1), 5000);
  }
  if ($('#heroSlides')) {
    $('#heroPrev').addEventListener('click', () => { showSlide(slide - 1); autoSlide(); });
    $('#heroNext').addEventListener('click', () => { showSlide(slide + 1); autoSlide(); });
    $('#heroSlides').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) openProduct(b.dataset.id); });
    $('.hero-stage').addEventListener('mouseenter', () => clearInterval(slideTimer));
    $('.hero-stage').addEventListener('mouseleave', autoSlide);
  }

  // ------------------------------------------------------------ cards, new-in rail, categories
  function cardHTML(p, newIn) {
    const left = totalStock(p);
    const badge = !left ? '<span class="badge out">Sold out</span>' : p.salePrice ? '<span class="badge sale">Sale</span>' : newIn ? '<span class="badge">New in</span>' : p.featured ? '<span class="badge">Popular</span>' : '';
    const hint = !left ? '' : left <= S.lowStock ? `<span class="hint low">Only ${left} left</span>` : p.printing ? '<span class="hint">Name &amp; number available</span>' : '';
    return `<button class="card" type="button" data-id="${esc(p.id)}">
        <div class="card-img">${art(p)}${badge}</div>
        <div class="card-body">
          <span class="card-team">${esc(p.team || p.category)}</span>
          <span class="card-name">${esc(p.name)}</span>
          <p class="price">${naira(priceOf(p))}${p.salePrice ? `<s>${naira(p.price)}</s>` : ''}</p>
          ${hint}
          <span class="card-add">${left ? 'Add to bag' : 'See details'}</span>
        </div>
      </button>`;
  }
  function renderRail() {
    const rail = $('#newRail');
    if (!rail) return;
    const list = [...S.products].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 6);
    rail.innerHTML = list.map((p) => cardHTML(p, true)).join('');
  }
  function usedCats() { return S.categories.filter((c) => S.products.some((p) => p.category === c)); }
  function renderCats() {
    const box = $('#catTiles');
    const cats = usedCats();
    if (box) {
      box.innerHTML = cats.map((c) => {
        const items = S.products.filter((p) => p.category === c);
        const pic = items.find((p) => p.featured) || items[0];
        return `<button class="cat" type="button" data-cat="${esc(c)}"><span class="cat-img">${art(pic)}</span><span class="cat-name">${esc(c)}</span><span class="cat-count">${items.length} ${items.length === 1 ? 'jersey' : 'jerseys'}</span></button>`;
      }).join('');
    }
    const fc = $('#footCats');
    if (fc) fc.innerHTML = '<li><a href="#shop" data-cat="All">All jerseys</a></li>' + cats.map((c) => `<li><a href="#shop" data-cat="${esc(c)}">${esc(c)}</a></li>`).join('');
  }
  function goCat(c) {
    cat = c;
    renderChips();
    renderGrid();
    $('#shop').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  ['#catTiles', '#footCats'].forEach((sel) => {
    const el = $(sel);
    if (el) el.addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) { e.preventDefault(); goCat(b.dataset.cat); } });
  });
  const railEl = $('#newRail');
  if (railEl) railEl.addEventListener('click', (e) => { const c = e.target.closest('.card'); if (c) openProduct(c.dataset.id); });
  const searchBtn = $('#openSearch');
  if (searchBtn) searchBtn.addEventListener('click', () => { $('#shop').scrollIntoView(); $('#search').focus({ preventScroll: true }); });

  // ------------------------------------------------------------ product grid
  function renderChips() {
    const cats = ['All', ...usedCats()];
    $('#chips').innerHTML = cats.map((c) => `<button class="chip" role="tab" type="button" aria-selected="${c === cat}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
  }
  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    cat = b.dataset.cat;
    renderChips();
    renderGrid();
  });
  $('#search').addEventListener('input', () => renderGrid());
  $('#sort').addEventListener('change', () => renderGrid());

  function renderGrid() {
    const q = $('#search').value.trim().toLowerCase();
    let list = S.products.filter((p) => (cat === 'All' || p.category === cat) && (!q || `${p.team} ${p.name} ${p.category} ${p.season}`.toLowerCase().includes(q)));
    const sort = $('#sort').value;
    list.sort((a, b) => {
      if (sort === 'low') return priceOf(a) - priceOf(b);
      if (sort === 'high') return priceOf(b) - priceOf(a);
      if (sort === 'new') return String(b.createdAt).localeCompare(String(a.createdAt));
      return (b.featured - a.featured) || (!totalStock(a) - !totalStock(b)) || String(b.createdAt).localeCompare(String(a.createdAt));
    });
    if (!list.length) {
      $('#grid').innerHTML = `<p class="muted">${S.products.length ? 'No jerseys match that search.' : 'New jerseys are on the way. Check back soon!'}</p>`;
      return;
    }
    $('#grid').innerHTML = list.map((p) => cardHTML(p, false)).join('');
  }
  $('#grid').addEventListener('click', (e) => {
    const c = e.target.closest('.card');
    if (c) openProduct(c.dataset.id);
  });

  // ------------------------------------------------------------ product dialog
  const pDlg = $('#productDlg');
  function views(p) {
    const v = (p.images || []).map((_, i) => ({ img: i }));
    if (!v.length) v.push({ svg: true });
    if (p.printing) v.push({ back: true });
    return v;
  }
  function openProduct(id) {
    const p = byId(id);
    if (!p) return;
    current = p;
    const avail = p.sizes.filter((s) => s.stock > 0);
    pick = { size: avail.length === 1 ? avail[0].size : '', view: 0 };
    $('#pTeam').textContent = [p.team, p.season].filter(Boolean).join(' · ') || p.category;
    $('#pName').textContent = p.name;
    $('#pPrice').innerHTML = `${naira(priceOf(p))}${p.salePrice ? `<s>${naira(p.price)}</s>` : ''}`;
    $('#pDesc').textContent = p.description || '';
    $('#pSizes').innerHTML = p.sizes.map((s) => `<button type="button" data-size="${esc(s.size)}" aria-pressed="${s.size === pick.size}" ${s.stock ? '' : 'disabled'}>${esc(s.size)}</button>`).join('');
    $('#pPrintWrap').hidden = !p.printing;
    $('#pPrint').checked = false;
    $('#pPrintFields').hidden = true;
    $('#pPrintNote').hidden = true;
    $('#pPrintName').value = '';
    $('#pPrintNumber').value = '';
    $('#pPrintName').maxLength = S.printing.maxName;
    $('#pPrintFee').textContent = `(+${naira(S.printing.fee)})`;
    $('#pQty').value = 1;
    $('#pErr').textContent = '';
    $('#pAdd').disabled = !totalStock(p);
    $('#pAdd').textContent = totalStock(p) ? 'Add to bag' : 'Sold out';
    updateStockNote();
    renderMedia();
    pDlg.showModal();
  }
  function renderMedia() {
    const p = current;
    const v = views(p);
    const cur = v[pick.view] || v[0];
    const printing = $('#pPrint').checked;
    $('#pMain').innerHTML = art(p, { ...cur, name: printing ? $('#pPrintName').value.toUpperCase() : '', number: printing ? $('#pPrintNumber').value : '' });
    $('#pThumbs').innerHTML = v.length > 1 ? v.map((x, i) => `<button type="button" data-view="${i}" aria-pressed="${i === pick.view}" aria-label="${x.back ? 'Back view' : 'Picture ' + (i + 1)}">${art(p, x)}</button>`).join('') : '';
  }
  function updateStockNote() {
    const s = current.sizes.find((x) => x.size === pick.size);
    $('#pStock').textContent = !pick.size ? 'Choose your size.' : s.stock <= S.lowStock ? `Hurry, only ${s.stock} left in ${s.size}.` : 'In stock.';
  }
  $('#pThumbs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    pick.view = Number(b.dataset.view);
    renderMedia();
  });
  $('#pSizes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-size]');
    if (!b || b.disabled) return;
    pick.size = b.dataset.size;
    $$('#pSizes button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    $('#pErr').textContent = '';
    updateStockNote();
  });
  function showBack() {
    const v = views(current);
    const i = v.findIndex((x) => x.back);
    if (i >= 0) pick.view = i;
    renderMedia();
  }
  $('#pPrint').addEventListener('change', (e) => {
    $('#pPrintFields').hidden = !e.target.checked;
    $('#pPrintNote').hidden = !e.target.checked;
    if (e.target.checked) { showBack(); $('#pPrintName').focus(); } else renderMedia();
  });
  $('#pPrintName').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z .'-]/g, ''); showBack(); });
  $('#pPrintNumber').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 2); showBack(); });
  const setQty = (n) => { $('#pQty').value = Math.min(20, Math.max(1, n || 1)); };
  $('#pMinus').addEventListener('click', () => setQty(Number($('#pQty').value) - 1));
  $('#pPlus').addEventListener('click', () => setQty(Number($('#pQty').value) + 1));

  $('#pForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = current;
    if (!pick.size) { $('#pErr').textContent = 'Please choose a size.'; return; }
    const qty = Math.min(20, Math.max(1, Number($('#pQty').value) || 1));
    let printName = '';
    let printNumber = '';
    if (p.printing && $('#pPrint').checked) {
      printName = $('#pPrintName').value.trim().toUpperCase();
      printNumber = $('#pPrintNumber').value.trim();
      if (!printName && !printNumber) { $('#pErr').textContent = 'Type the name and/or number to print, or untick printing.'; return; }
    }
    const stock = p.sizes.find((s) => s.size === pick.size).stock;
    const inCart = cart.filter((l) => l.productId === p.id && l.size === pick.size).reduce((a, l) => a + l.qty, 0);
    if (inCart + qty > stock) { $('#pErr').textContent = `Only ${stock} available in size ${pick.size}${inCart ? ` (you already have ${inCart} in your cart)` : ''}.`; return; }
    const key = [p.id, pick.size, printName, printNumber].join('|');
    const line = cart.find((l) => l.key === key);
    if (line) line.qty = Math.min(20, line.qty + qty);
    else cart.push({ key, productId: p.id, size: pick.size, qty, printName, printNumber });
    saveCart();
    pDlg.close();
    toast('Added to your bag');
    openCart();
  });

  // ------------------------------------------------------------ cart
  function loadCart() {
    try { cart = JSON.parse(localStorage.getItem(CART_KEY) || '[]'); } catch { cart = []; }
    // drop anything that's no longer sold
    cart = cart.filter((l) => {
      const p = byId(l.productId);
      return p && p.sizes.some((s) => s.size === l.size) && (p.printing || (!l.printName && !l.printNumber));
    });
    saveCart();
  }
  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    const n = cart.reduce((a, l) => a + l.qty, 0);
    $('#cartCount').textContent = n;
    $('#cartCount').hidden = !n;
    renderCart();
  }
  const lineUnit = (l) => priceOf(byId(l.productId)) + (l.printName || l.printNumber ? S.printing.fee : 0);
  const subtotal = () => cart.reduce((a, l) => a + lineUnit(l) * l.qty, 0);

  function renderCart() {
    if (!S) return;
    if (!cart.length) {
      $('#cartItems').innerHTML = '<div class="empty"><p>Your bag is empty.</p></div>';
    } else {
      $('#cartItems').innerHTML = cart.map((l, i) => {
        const p = byId(l.productId);
        const pr = l.printName || l.printNumber ? `<p>Print: ${esc([l.printName, l.printNumber].filter(Boolean).join(' '))} (+${naira(S.printing.fee)})</p>` : '';
        return `<div class="line">
          <div class="line-img">${art(p)}</div>
          <div>
            <h4>${esc(fullName(p))}</h4>
            <p>Size ${esc(l.size)}</p>${pr}
            <div class="mini"><button type="button" data-dec="${i}" aria-label="Less">−</button><b>${l.qty}</b><button type="button" data-inc="${i}" aria-label="More">+</button>
            <button type="button" class="rm" data-rm="${i}">Remove</button></div>
          </div>
          <b>${naira(lineUnit(l) * l.qty)}</b>
        </div>`;
      }).join('');
    }
    $('#cartSubtotal').textContent = naira(subtotal());
    $('#toCheckout').disabled = !cart.length;
  }
  $('#cartItems').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.rm !== undefined) cart.splice(Number(b.dataset.rm), 1);
    if (b.dataset.dec !== undefined) { const l = cart[b.dataset.dec]; l.qty -= 1; if (l.qty < 1) cart.splice(Number(b.dataset.dec), 1); }
    if (b.dataset.inc !== undefined) {
      const l = cart[b.dataset.inc];
      const stock = byId(l.productId).sizes.find((s) => s.size === l.size).stock;
      const inCart = cart.filter((x) => x.productId === l.productId && x.size === l.size).reduce((a, x) => a + x.qty, 0);
      if (inCart >= stock) toast(`Only ${stock} available in size ${l.size}`);
      else l.qty = Math.min(20, l.qty + 1);
    }
    saveCart();
  });

  function openCart() {
    $('#cart').classList.add('open');
    $('#cart').setAttribute('aria-hidden', 'false');
    $('#cartBack').hidden = false;
    $('#closeCart').focus();
  }
  function closeCart() {
    $('#cart').classList.remove('open');
    $('#cart').setAttribute('aria-hidden', 'true');
    $('#cartBack').hidden = true;
  }
  $('#openCart').addEventListener('click', openCart);
  $('#closeCart').addEventListener('click', closeCart);
  $('#cartBack').addEventListener('click', closeCart);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#cart').classList.contains('open')) closeCart(); });

  // ------------------------------------------------------------ checkout
  const coDlg = $('#checkoutDlg');
  const form = $('#coForm');
  $('#toCheckout').addEventListener('click', () => {
    if (!cart.length) return;
    closeCart();
    openCheckout();
  });

  function openCheckout() {
    form.hidden = false;
    $('#coDone').hidden = true;
    $('#coErr').textContent = '';
    const sel = $('#coState');
    if (sel.options.length <= 1) {
      sel.insertAdjacentHTML('beforeend', S.delivery.states.map((s) => `<option value="${esc(s.state)}">${esc(s.state)} (${naira(s.fee)})</option>`).join(''));
    }
    $('#pickupOpt').hidden = !S.delivery.pickup.enabled;
    $('#coDays').textContent = preorderText(true);
    $('#coPickup').innerHTML = `Pick up${S.delivery.pickup.address ? ` from <b>${esc(S.delivery.pickup.address)}</b>` : ' from our store'}. We'll message you when your order is ready.`;
    // restore details from the last order on this device
    try {
      const saved = JSON.parse(localStorage.getItem('kj_details') || '{}');
      for (const k of ['name', 'phone', 'email', 'state', 'city', 'address']) if (saved[k] && !form.elements[k].value) form.elements[k].value = saved[k];
    } catch { /* ignore */ }
    renderPayOpts();
    updateCheckout();
    coDlg.showModal();
  }

  function renderPayOpts() {
    const o = S.payments;
    const opts = [];
    if (o.paystack) opts.push(['paystack', 'Pay now online', 'Card, bank transfer or USSD through Paystack. Your order is confirmed straight away.']);
    if (o.transfer) opts.push(['transfer', 'Bank transfer', 'Send the money to our account. We confirm your order when it arrives.']);
    const prev = (form.elements.payment && form.elements.payment.value) || '';
    $('#payOpts').innerHTML = opts.length
      ? opts.map(([v, t, d], i) => `<label data-pay="${v}"><input type="radio" name="payment" value="${v}" ${(prev ? prev === v : i === 0) ? 'checked' : ''}><span>${t}<small>${esc(d)}</small></span></label>`).join('')
      : '<p class="err">Ordering online is not open yet. Please contact us to order.</p>';
  }

  function updateCheckout() {
    const method = form.elements.deliveryMethod.value;
    const pickup = method === 'pickup';
    $('#coDelivery').hidden = pickup;
    $('#coPickup').hidden = !pickup;
    const st = S.delivery.states.find((s) => s.state === form.elements.state.value);
    const fee = pickup ? 0 : st ? st.fee : null;
    // pay on delivery only where it's offered
    const podLabel = $('[data-pay="pod"]');
    if (podLabel) {
      const ok = pickup || !S.delivery.podStates.length || (st && S.delivery.podStates.includes(st.state));
      const input = podLabel.querySelector('input');
      input.disabled = !ok;
      podLabel.classList.toggle('off', !ok);
      if (!ok && input.checked) { input.checked = false; const first = $('#payOpts input:not(:disabled)'); if (first) first.checked = true; }
    }
    const pay = form.elements.payment ? form.elements.payment.value : '';
    const b = S.bank;
    $('#bankBox').hidden = pay !== 'transfer';
    $('#bankBox').innerHTML = `After you place your order, transfer the total to:<br><b>${esc(b.bankName)}</b> · <b>${esc(b.accountNumber)}</b> · ${esc(b.accountName)}<br>Use your order number as the description.`;
    $('#coItems').innerHTML = cart.map((l) => {
      const p = byId(l.productId);
      return `<div class="co-line"><span>${l.qty} × ${esc(fullName(p))} (${esc(l.size)})${l.printName || l.printNumber ? ` · ${esc([l.printName, l.printNumber].filter(Boolean).join(' '))}` : ''}</span><b>${naira(lineUnit(l) * l.qty)}</b></div>`;
    }).join('');
    const sub = subtotal();
    $('#coSubtotal').textContent = naira(sub);
    $('#coFee').textContent = fee === null ? 'Choose state' : fee ? naira(fee) : 'Free';
    $('#coTotal').textContent = naira(sub + (fee || 0));
    $('#coSubmit').textContent = pay === 'paystack' ? `Pay ${naira(sub + (fee || 0))}` : 'Place order';
  }
  form.addEventListener('change', updateCheckout);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#coErr');
    err.textContent = '';
    const f = form.elements;
    const pickup = f.deliveryMethod.value === 'pickup';
    const need = ['name', 'phone', 'email', ...(pickup ? [] : ['state', 'city', 'address'])];
    for (const k of need) {
      if (!f[k].value.trim()) { err.textContent = 'Please fill in all your details.'; f[k].focus(); return; }
    }
    if (!f.payment || !f.payment.value) { err.textContent = 'Please choose how you want to pay.'; return; }
    const body = {
      name: f.name.value, phone: f.phone.value, email: f.email.value,
      deliveryMethod: f.deliveryMethod.value, state: f.state.value, city: f.city.value, address: f.address.value,
      payment: f.payment.value, note: f.note.value,
      items: cart.map((l) => ({ productId: l.productId, size: l.size, qty: l.qty, printName: l.printName, printNumber: l.printNumber })),
    };
    const btn = $('#coSubmit');
    btn.disabled = true;
    btn.textContent = 'Placing your order…';
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      localStorage.setItem('kj_details', JSON.stringify({ name: body.name, phone: body.phone, email: body.email, state: body.state, city: body.city, address: body.address }));
      cart = [];
      saveCart();
      refreshStock();
      if (j.payUrl) {
        btn.textContent = 'Opening payment…';
        location.href = j.payUrl;
        return;
      }
      showDone(j);
    } catch (ex) {
      err.textContent = ex.message;
      if (/no longer available|only \d+ left/i.test(ex.message)) refreshStock();
    } finally {
      btn.disabled = false;
      updateCheckout();
    }
  });

  function showDone(j) {
    const o = j.order;
    const link = `/order.html?ref=${encodeURIComponent(o.ref)}&t=${encodeURIComponent(j.token)}`;
    let how = '';
    if (o.payment.method === 'transfer' && o.bank) {
      how = `<div class="note">Please transfer <b>${naira(o.total)}</b> to:<br><b>${esc(o.bank.bankName)}</b><br>Account number: <b>${esc(o.bank.accountNumber)}</b><br>Account name: ${esc(o.bank.accountName)}<br>Use <b>${esc(o.ref)}</b> as the description. We'll confirm your order as soon as the money arrives.</div>`;
    } else if (o.payment.method === 'pod') {
      how = `<p>You'll pay <b>${naira(o.total)}</b> ${o.delivery.method === 'pickup' ? 'when you pick it up' : 'when it arrives'}. We'll call or message you to confirm.</p>`;
    } else if (j.payError) {
      how = `<div class="note">${esc(j.payError)}</div>`;
    }
    const wa = S.whatsapp ? waLink(S.whatsapp, `Hello, I just placed order ${o.ref}.`) : '';
    $('#coDone').innerHTML = `
      <div class="tick">✓</div>
      <h2>Thank you, ${esc(o.customer.name.split(' ')[0])}!</h2>
      <p>Your order number is</p>
      <div class="ref">${esc(o.ref)}</div>
      ${how}
      <p class="small muted">Keep this number: use it with your email or phone number to track your order. We'll message you when it ships.</p>
      <div class="btns">
        <a class="btn btn-dark" href="${esc(link)}">View my order</a>
        ${wa ? `<a class="btn btn-ghost" href="${esc(wa)}" target="_blank" rel="noopener">Message us on WhatsApp</a>` : ''}
        <button class="btn btn-ghost" type="button" data-close>Keep shopping</button>
      </div>`;
    form.hidden = true;
    $('#coDone').hidden = false;
    // remember recent orders on this device for the tracking page
    try {
      const mine = JSON.parse(localStorage.getItem('kj_orders') || '[]').filter((x) => x.ref !== o.ref);
      mine.unshift({ ref: o.ref, t: j.token, at: o.createdAt });
      localStorage.setItem('kj_orders', JSON.stringify(mine.slice(0, 10)));
    } catch { /* ignore */ }
  }

  async function refreshStock() {
    try {
      const r = await fetch('/api/store');
      if (r.ok) { S = await r.json(); renderGrid(); renderRail(); renderCart(); }
    } catch { /* ignore */ }
  }

  // close buttons and backdrop clicks for dialogs
  for (const d of [pDlg, coDlg]) {
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-close]')) d.close();
    });
  }

  load();
})();
