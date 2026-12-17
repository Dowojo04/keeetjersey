// Store dashboard: orders, products, delivery fees and settings.
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG');
  const when = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const STATUS = { pending: 'New', confirmed: 'Confirmed', processing: 'Being prepared', shipped: 'Sent / ready', delivered: 'Delivered', cancelled: 'Cancelled' };
  const PAY = { paystack: 'Paystack', transfer: 'Bank transfer', pod: 'Pay on delivery' };
  const panel = (n) => $(`[data-panel="${n}"]`);

  // ------------------------------------------------------------ basics
  async function api(method, path, body) {
    const r = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'kj-admin' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && !path.endsWith('/login')) { show('login'); throw new Error(j.error || 'Please sign in.'); }
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }
  let toastTimer;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast' + (bad ? ' bad' : ''); }, 2600);
  }
  function ask(title, text, yes = 'OK', danger = true) {
    const d = $('#askDlg');
    $('#askTitle').textContent = title;
    $('#askText').textContent = text;
    $('#askYes').textContent = yes;
    $('#askYes').className = 'btn ' + (danger ? 'danger' : 'primary');
    d.returnValue = '';
    d.showModal();
    return new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true }));
  }
  const waLink = (num, text) => {
    let d = String(num || '').replace(/\D/g, '');
    if (d.startsWith('0')) d = '234' + d.slice(1);
    return `https://wa.me/${d}${text ? '?text=' + encodeURIComponent(text) : ''}`;
  };
  async function busy(btn, fn) {
    btn.disabled = true;
    try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  }
  for (const d of ['#orderDlg', '#productDlg']) {
    $(d).addEventListener('click', (e) => { if (e.target === $(d) || e.target.closest('[data-close]')) $(d).close(); });
  }

  // ------------------------------------------------------------ sign in
  function show(which) {
    $('#login').hidden = which !== 'login';
    $('#mustChange').hidden = which !== 'must';
    $('#app').hidden = which !== 'app';
  }
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginErr').textContent = '';
    try {
      const j = await api('POST', '/api/admin/login', { password: e.target.password.value });
      e.target.reset();
      if (j.mustChange) show('must'); else start();
    } catch (ex) { $('#loginErr').textContent = ex.message; }
  });
  $('#firstPwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('POST', '/api/admin/password', { current: f.current.value, password: f.password.value });
      f.reset();
      toast('Password saved');
      start();
    } catch (ex) { $('.err', f).textContent = ex.message; }
  });
  $('#logout').addEventListener('click', async () => {
    await api('POST', '/api/admin/logout').catch(() => {});
    show('login');
  });

  async function boot() {
    try {
      const me = await api('GET', '/api/admin/me');
      if (me.mustChange) show('must'); else start();
    } catch { show('login'); }
  }
  function start() {
    show('app');
    openTab(location.hash.slice(1) || 'overview');
  }

  // ------------------------------------------------------------ tabs
  const TABS = { overview: renderOverview, orders: renderOrders, products: renderProducts, delivery: renderDelivery, settings: renderSettings, account: renderAccount };
  function openTab(name) {
    if (!TABS[name]) name = 'overview';
    $$('#tabs button').forEach((b) => { if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    history.replaceState(null, '', '#' + name);
    TABS[name]().catch((e) => { panel(name).innerHTML = `<p class="err">${esc(e.message)}</p>`; });
  }
  window.addEventListener('hashchange', () => { if (!$('#app').hidden) openTab(location.hash.slice(1)); });
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) openTab(b.dataset.tab);
  });

  function badge(status) { return `<span class="badge b-${status}">${esc(STATUS[status] || status)}</span>`; }
  function payBadge(o) {
    if (o.payment.status === 'paid') return '<span class="badge b-paid">Paid</span>';
    if (o.payment.status === 'refunded') return '<span class="badge b-refunded">Refunded</span>';
    if (o.payment.method === 'pod') return '<span class="badge b-pod">Pay on delivery</span>';
    return '<span class="badge b-unpaid">Not paid</span>';
  }
  function orderRows(list) {
    if (!list.length) return '<p class="muted" style="padding:1rem">No orders here yet.</p>';
    return `<table><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Items</th><th class="num">Total</th><th>Payment</th><th>Status</th></tr></thead><tbody>
      ${list.map((o) => `<tr class="click" data-order="${esc(o.id)}">
        <td><b>${esc(o.ref)}</b>${o.attention ? ' <span class="badge b-unpaid">Check</span>' : ''}</td>
        <td class="small">${when(o.createdAt)}</td>
        <td>${esc(o.customer.name)}<br><span class="small muted">${esc(o.delivery.method === 'pickup' ? 'Pickup' : o.delivery.state)}</span></td>
        <td class="small">${o.items.reduce((a, i) => a + i.qty, 0)} item${o.items.reduce((a, i) => a + i.qty, 0) > 1 ? 's' : ''}${o.items.some((i) => i.print) ? ' · <b>print</b>' : ''}</td>
        <td class="num"><b>${naira(o.total)}</b></td>
        <td><span class="small muted">${PAY[o.payment.method]}</span><br>${payBadge(o)}</td>
        <td>${badge(o.status)}</td>
      </tr>`).join('')}</tbody></table>`;
  }
  document.addEventListener('click', (e) => {
    const r = e.target.closest('[data-order]');
    if (r) openOrder(r.dataset.order);
  });

  // ------------------------------------------------------------ overview
  async function renderOverview() {
    const o = await api('GET', '/api/admin/overview');
    $('#brand').textContent = (await api('GET', '/api/admin/me')).storeName;
    updateNewCount(o.counts.pending);
    const alerts = [];
    const pr = o.paymentsReady;
    if (!pr.paystack && !pr.transfer && !pr.pod) alerts.push('<div class="alert red"><b>Customers can\'t order yet:</b> no way to pay is switched on. Go to <a href="#settings" data-go="settings">Settings</a> and add your bank details or Paystack key.</div>');
    else if (!pr.paystack && !pr.transfer) alerts.push('<div class="alert">Only pay on delivery is on. Add your <a href="#settings" data-go="settings">bank details or Paystack key</a> so customers can pay before delivery.</div>');
    if (!o.emailReady) alerts.push('<div class="alert blue">Order emails are off. Set up email in <a href="#settings" data-go="settings">Settings</a> so customers get confirmations and you hear about new orders.</div>');
    if (o.attention) alerts.push(`<div class="alert red"><b>${o.attention} order${o.attention > 1 ? 's need' : ' needs'} checking</b>: paid after it had expired and the stock had run out. <a href="#orders" data-go="orders">Open orders</a>.</div>`);
    panel('overview').innerHTML = `
      <div class="head"><h1>Overview</h1><a class="btn" href="/" target="_blank" rel="noopener">View store ↗</a></div>
      ${alerts.join('')}
      <div class="stats">
        <button class="stat" data-go="orders" data-filter="pending"><b>${o.counts.pending}</b><span>New orders</span></button>
        <button class="stat" data-go="orders" data-filter="tosend"><b>${o.counts.confirmed + o.counts.processing}</b><span>To prepare and send</span></button>
        <button class="stat" data-go="orders" data-filter="unpaid"><b>${o.awaitingPayment}</b><span>Waiting for bank transfer</span></button>
        <div class="stat"><b>${naira(o.revenueMonth)}</b><span>Paid this month · ${o.ordersMonth} order${o.ordersMonth === 1 ? '' : 's'} placed</span></div>
        <div class="stat"><b>${naira(o.revenueAll)}</b><span>Paid all time</span></div>
      </div>
      <div class="card"><div class="head" style="margin-bottom:.6rem"><h2 style="margin:0">Latest orders</h2><button class="btn sm" data-go="orders">All orders</button></div>
        <div class="tbl-wrap">${orderRows(o.recent)}</div></div>
      <div class="card"><h2>Running low</h2>
        ${o.lowStock.length ? `<table><thead><tr><th>Jersey</th><th>Size</th><th class="num">Left</th></tr></thead><tbody>${o.lowStock.map((l) => `<tr class="click" data-edit-product="${esc(l.id)}"><td>${esc(l.name)}</td><td>${esc(l.size)}</td><td class="num"><b style="color:${l.stock ? 'var(--amber)' : 'var(--red)'}">${l.stock}</b></td></tr>`).join('')}</tbody></table>` : '<p class="muted">All sizes are well stocked.</p>'}
      </div>`;
  }
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (g) {
      e.preventDefault();
      if (g.dataset.filter) orderFilter = g.dataset.filter;
      openTab(g.dataset.go);
    }
    const ep = e.target.closest('[data-edit-product]');
    if (ep) editProduct(ep.dataset.editProduct);
  });
  function updateNewCount(n) {
    $('#newCount').textContent = n;
    $('#newCount').hidden = !n;
  }

  // ------------------------------------------------------------ orders
  let orders = [];
  let orderFilter = 'all';
  let orderSearch = '';
  const FILTERS = [
    ['all', 'All'], ['pending', 'New'], ['unpaid', 'Awaiting transfer'], ['tosend', 'To send'], ['shipped', 'Sent / ready'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'],
  ];
  function matchFilter(o) {
    if (orderFilter === 'all') return true;
    if (orderFilter === 'unpaid') return o.payment.method === 'transfer' && o.payment.status === 'unpaid' && o.status !== 'cancelled';
    if (orderFilter === 'tosend') return o.status === 'confirmed' || o.status === 'processing';
    return o.status === orderFilter;
  }
  async function renderOrders() {
    orders = (await api('GET', '/api/admin/orders')).orders;
    updateNewCount(orders.filter((o) => o.status === 'pending').length);
    panel('orders').innerHTML = `
      <div class="head"><h1>Orders</h1><a class="btn" href="/api/admin/orders.csv">Download as spreadsheet (CSV)</a></div>
      <div class="filters" id="oFilters"></div>
      <div class="tbl-wrap" id="oTable"></div>`;
    const s = document.createElement('input');
    s.className = 'in';
    s.type = 'search';
    s.placeholder = 'Search order no., name, phone';
    s.value = orderSearch;
    s.addEventListener('input', () => { orderSearch = s.value; drawOrders(); });
    $('#oFilters').innerHTML = FILTERS.map(([k, l]) => `<button class="chip" data-f="${k}" aria-pressed="${k === orderFilter}">${l}</button>`).join('');
    $('#oFilters').append(s);
    $('#oFilters').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      orderFilter = b.dataset.f;
      $$('#oFilters .chip').forEach((c) => c.setAttribute('aria-pressed', c === b));
      drawOrders();
    });
    drawOrders();
  }
  function drawOrders() {
    const q = orderSearch.trim().toLowerCase();
    const qd = q.replace(/\D/g, '');
    const list = orders.filter(matchFilter).filter((o) => !q || o.ref.toLowerCase().includes(q) || o.customer.name.toLowerCase().includes(q) || o.customer.email.includes(q) || (qd.length > 3 && o.customer.phone.replace(/\D/g, '').includes(qd)));
    $('#oTable').innerHTML = orderRows(list);
  }

  async function openOrder(id) {
    let o = orders.find((x) => x.id === id);
    if (!o) { orders = (await api('GET', '/api/admin/orders')).orders; o = orders.find((x) => x.id === id); }
    if (!o) return;
    drawOrder(o);
    if (!$('#orderDlg').open) $('#orderDlg').showModal();
  }
  function drawOrder(o) {
    const d = $('#orderDlg');
    const pickup = o.delivery.method === 'pickup';
    const statusOpts = Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${k === 'shipped' ? (pickup ? 'Ready for pickup' : 'Sent out for delivery') : k === 'delivered' && pickup ? 'Collected' : l}</option>`).join('');
    d.innerHTML = `<div class="dlg-in">
      <div class="dlg-head">
        <div><h2 style="margin:0">Order ${esc(o.ref)}</h2><p class="muted small" style="margin:.2rem 0 0">Placed ${when(o.createdAt)} · ${badge(o.status)} ${payBadge(o)}</p></div>
        <button class="x" data-close aria-label="Close">×</button>
      </div>
      ${o.attention ? '<div class="alert red">This order was paid after it expired, and the stock had already gone. Refund the customer or restock, then update the order.</div>' : ''}
      <div class="od">
        <div>
          <div class="card items-list">
            <h3>Items</h3>
            ${o.items.map((i) => `<div class="it"><div><b>${i.qty} × ${esc(i.team ? i.team + ' ' : '')}${esc(i.name)}</b><br><span class="small">Size <b>${esc(i.size)}</b> · ${naira(i.unitPrice)} each</span>
              ${i.print ? `<br><span class="print-tag">PRINT: ${esc([i.print.name, i.print.number].filter(Boolean).join(' · '))}</span> <span class="small muted">+${naira(i.printFee)}</span>` : ''}</div><b>${naira(i.lineTotal)}</b></div>`).join('')}
            <div class="sum"><span>Items</span><span>${naira(o.subtotal)}</span></div>
            <div class="sum"><span>Delivery</span><span>${naira(o.deliveryFee)}</span></div>
            <div class="sum total"><span>Total</span><span>${naira(o.total)}</span></div>
          </div>
          <div class="card">
            <h3>Update this order</h3>
            <div class="grid2">
              <label>Order status<select class="in" id="uStatus">${statusOpts}</select></label>
              <label>Payment<select class="in" id="uPay">
                <option value="unpaid" ${o.payment.status === 'unpaid' ? 'selected' : ''}>Not paid</option>
                <option value="paid" ${o.payment.status === 'paid' ? 'selected' : ''}>Paid</option>
                <option value="refunded" ${o.payment.status === 'refunded' ? 'selected' : ''}>Refunded</option></select></label>
            </div>
            <label>Delivery / rider details <span class="hint">Shown to the customer, e.g. "GIG Logistics, waybill 12345" or "Rider: Tunde 0803…"</span><input class="in" id="uTracking" value="${esc(o.tracking || '')}"></label>
            <label>Message to the customer (optional)<textarea class="in" id="uMsg" rows="2"></textarea></label>
            <label class="check"><input type="checkbox" id="uNotify" checked> Email the customer about this update</label>
            <p class="small muted" id="uHint"></p>
            <div class="row-end"><button class="btn primary" id="uSave">Save update</button></div>
          </div>
          <div class="card">
            <h3>Private notes</h3>
            <textarea class="in" id="uNotes" rows="3" placeholder="Only you can see these">${esc(o.adminNotes || '')}</textarea>
            <div class="row-end"><button class="btn sm" id="uNotesSave">Save notes</button></div>
          </div>
        </div>
        <div>
          <div class="card kv">
            <h3>Customer</h3>
            <p><b>${esc(o.customer.name)}</b></p>
            <p><a href="tel:${esc(o.customer.phone.replace(/\s/g, ''))}">${esc(o.customer.phone)}</a> · <a href="${esc(waLink(o.customer.phone, `Hello ${o.customer.name.split(' ')[0]}, this is about your order ${o.ref}.`))}" target="_blank" rel="noopener">WhatsApp</a></p>
            <p><a href="mailto:${esc(o.customer.email)}">${esc(o.customer.email)}</a></p>
            ${o.note ? `<p class="alert" style="margin:.6rem 0 0">“${esc(o.note)}”</p>` : ''}
          </div>
          <div class="card kv">
            <h3>${pickup ? 'Pickup' : 'Delivery'}</h3>
            ${pickup ? '<p>The customer will collect this order.</p>' : `<p>${esc(o.delivery.address)}</p><p>${esc(o.delivery.city)}, ${esc(o.delivery.state)}</p>`}
          </div>
          <div class="card kv">
            <h3>Payment</h3>
            <p>${PAY[o.payment.method]} · ${payBadge(o)}</p>
            ${o.payment.paidAt ? `<p class="small muted">Paid ${when(o.payment.paidAt)}</p>` : ''}
            ${o.payment.reference ? `<p class="small muted">Paystack ref: ${esc(o.payment.reference)}</p>` : ''}
            ${o.payment.method === 'transfer' && o.payment.status === 'unpaid' ? '<p class="small">Check your bank app for a transfer with this order number, then set Payment to <b>Paid</b>.</p>' : ''}
            ${o.payment.method === 'paystack' && o.payment.status === 'unpaid' ? '<button class="btn sm" id="uVerify">Check with Paystack</button>' : ''}
            ${o.link ? `<p class="small" style="margin-top:.6rem"><a href="${esc(o.link)}" target="_blank" rel="noopener">Customer's order page ↗</a></p>` : ''}
          </div>
          <div class="card">
            <h3>History</h3>
            <ul class="hist">${[...(o.history || [])].reverse().map((h) => `<li><b>${esc(STATUS[h.status] || h.status)}</b> <span class="muted small">${when(h.at)}${h.by ? ' · ' + esc(h.by) : ''}</span>${h.note ? `<br>${esc(h.note)}` : ''}</li>`).join('')}</ul>
          </div>
          ${o.status === 'cancelled' ? '<button class="btn sm danger" id="uDelete">Delete this order</button>' : ''}
        </div>
      </div></div>`;

    const hint = () => {
      const s = $('#uStatus').value;
      const msgs = [];
      if (s === 'cancelled' && o.status !== 'cancelled') msgs.push('Cancelling puts the jerseys back in stock.');
      if (o.status === 'cancelled' && s !== 'cancelled') msgs.push('Reopening takes the jerseys out of stock again.');
      if (s === 'delivered' && o.payment.method === 'pod' && $('#uPay').value !== 'paid') msgs.push('Did you collect the money? Set Payment to Paid.');
      $('#uHint').textContent = msgs.join(' ');
    };
    $('#uStatus').addEventListener('change', hint);
    $('#uPay').addEventListener('change', hint);
    $('#uSave').addEventListener('click', (e) => busy(e.target, async () => {
      const body = { tracking: $('#uTracking').value, message: $('#uMsg').value, notify: $('#uNotify').checked };
      if ($('#uStatus').value !== o.status) body.status = $('#uStatus').value;
      if ($('#uPay').value !== o.payment.status) body.paymentStatus = $('#uPay').value;
      if (body.status === 'cancelled' && !(await ask('Cancel this order?', `Order ${o.ref} will be cancelled and its jerseys put back in stock.`, 'Cancel order'))) return;
      const j = await api('PATCH', `/api/admin/orders/${o.id}`, body);
      replaceOrder(j.order);
      toast('Order updated' + (body.notify ? ' and customer emailed' : ''));
    }));
    $('#uNotesSave').addEventListener('click', (e) => busy(e.target, async () => {
      const j = await api('PATCH', `/api/admin/orders/${o.id}`, { adminNotes: $('#uNotes').value });
      replaceOrder(j.order);
      toast('Notes saved');
    }));
    const v = $('#uVerify');
    if (v) v.addEventListener('click', () => busy(v, async () => {
      const j = await api('POST', `/api/admin/orders/${o.id}?action=verify`);
      replaceOrder(j.order);
      toast(j.paid ? 'Payment confirmed by Paystack' : 'Paystack has no successful payment for this order yet', !j.paid);
    }));
    const del = $('#uDelete');
    if (del) del.addEventListener('click', async () => {
      if (!(await ask('Delete this order?', `Order ${o.ref} will be removed for good. This can't be undone.`, 'Delete'))) return;
      busy(del, async () => {
        await api('DELETE', `/api/admin/orders/${o.id}`);
        $('#orderDlg').close();
        orders = orders.filter((x) => x.id !== o.id);
        refreshCurrent();
        toast('Order deleted');
      });
    });
  }
  function replaceOrder(o) {
    const i = orders.findIndex((x) => x.id === o.id);
    if (i >= 0) orders[i] = o; else orders.unshift(o);
    drawOrder(o);
    refreshCurrent();
  }
  function refreshCurrent() {
    const cur = ($('#tabs [aria-current]') || {}).dataset;
    if (!cur) return;
    if (cur.tab === 'orders') drawOrders();
    if (cur.tab === 'overview') renderOverview().catch(() => {});
  }

  // ------------------------------------------------------------ products
  let products = [];
  let categories = [];
  const stockSum = (p) => p.sizes.reduce((a, s) => a + s.stock, 0);
  const pArt = (p) => (p.images && p.images.length ? `<img src="${esc(p.images[0])}" alt="">` : window.jerseySVG({ colors: p.colors, style: p.style }));

  async function renderProducts() {
    const j = await api('GET', '/api/admin/products');
    products = j.products;
    categories = j.categories;
    panel('products').innerHTML = `
      <div class="head"><h1>Products</h1><button class="btn primary" id="addProduct">+ Add jersey</button></div>
      <div class="tbl-wrap">${products.length ? `<table><thead><tr><th></th><th>Jersey</th><th>Category</th><th class="num">Price</th><th>Stock by size</th><th>On store</th></tr></thead><tbody>
        ${products.map((p) => `<tr class="click" data-edit-product="${esc(p.id)}">
          <td><div class="thumb">${pArt(p)}</div></td>
          <td><b>${esc(p.name)}</b><br><span class="small muted">${esc(p.team)}${p.featured ? ' · ★ featured' : ''}${p.printing ? ' · printing' : ''}</span></td>
          <td>${esc(p.category)}</td>
          <td class="num">${p.salePrice && p.salePrice < p.price ? `<b>${naira(p.salePrice)}</b><br><s class="small muted">${naira(p.price)}</s>` : naira(p.price)}</td>
          <td class="small">${p.sizes.map((s) => `<span style="white-space:nowrap;${s.stock ? '' : 'color:var(--red)'}">${esc(s.size)}: <b>${s.stock}</b></span>`).join(' · ')}<br><span class="muted">${stockSum(p)} in total</span></td>
          <td>${p.active ? '<span class="badge b-delivered">Showing</span>' : '<span class="badge">Hidden</span>'}</td>
        </tr>`).join('')}</tbody></table>` : '<p class="muted" style="padding:1rem">No products yet. Add your first jersey.</p>'}</div>`;
    $('#addProduct').addEventListener('click', () => editProduct(null));
  }

  async function editProduct(id) {
    if (!products.length || (id && !products.find((p) => p.id === id))) {
      const j = await api('GET', '/api/admin/products');
      products = j.products;
      categories = j.categories;
    }
    const src = id ? products.find((p) => p.id === id) : null;
    const p = src ? JSON.parse(JSON.stringify(src)) : {
      name: '', team: '', category: categories[0] || '', season: '', description: '', price: '', salePrice: '', images: [],
      colors: ['#d7263d', '#ffffff'], style: 'plain', printing: true, featured: false, active: true,
      sizes: ['S', 'M', 'L', 'XL', 'XXL'].map((size) => ({ size, stock: 0 })),
    };
    const d = $('#productDlg');
    const styles = { plain: 'Plain', stripes: 'Stripes', hoops: 'Hoops', sash: 'Sash', halves: 'Halves' };
    d.innerHTML = `<form class="dlg-in" id="peForm">
      <div class="dlg-head"><h2 style="margin:0">${src ? 'Edit jersey' : 'Add a jersey'}</h2><button type="button" class="x" data-close aria-label="Close">×</button></div>
      <div class="pe">
        <div>
          <div class="grid2">
            <label>Jersey name<input class="in" name="name" required placeholder="Home Jersey 25/26" value="${esc(p.name)}"></label>
            <label>Team<input class="in" name="team" placeholder="e.g. Green Eagles" value="${esc(p.team)}"></label>
          </div>
          <div class="grid3">
            <label>Category<select class="in" name="category">${[...new Set([...categories, p.category].filter(Boolean))].map((c) => `<option ${c === p.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
            <label>Price (₦)<input class="in" name="price" type="number" min="0" required value="${esc(p.price)}"></label>
            <label>Sale price (₦)<input class="in" name="salePrice" type="number" min="0" placeholder="optional" value="${esc(p.salePrice || '')}"></label>
          </div>
          <label>Season / year<input class="in" name="season" placeholder="optional, e.g. 2025/26" value="${esc(p.season)}"></label>
          <label>Description<textarea class="in" name="description" rows="3">${esc(p.description)}</textarea></label>
          <div class="sizes-ed">
            <p style="font-weight:600;margin:.2rem 0 .4rem">Sizes and how many you have</p>
            <div id="sizeRows"></div>
            <div class="row"><button type="button" class="btn sm" id="addSize">+ Add size</button>
              <button type="button" class="btn sm" data-preset="adult">Adult sizes S–XXL</button>
              <button type="button" class="btn sm" data-preset="kids">Kids sizes</button></div>
          </div>
          <div style="margin-top:1rem">
            <label class="check"><input type="checkbox" name="printing" ${p.printing ? 'checked' : ''}> Customers can add a name and number</label>
            <label class="check"><input type="checkbox" name="featured" ${p.featured ? 'checked' : ''}> Feature on the home page</label>
            <label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Show on the store</label>
          </div>
        </div>
        <div>
          <p style="font-weight:600;margin:0 0 .3rem">Photos <span class="hint" style="display:inline">(up to 5; first one is the main photo)</span></p>
          <div class="imgs" id="imgs"></div>
          <label class="btn sm" style="display:inline-flex;margin:0">Upload photos<input type="file" accept="image/*" multiple id="imgIn" hidden></label>
          <p class="hint">No photo? The store draws the jersey from the colours below.</p>
          <div class="colors" style="margin-top:.8rem">
            <label>Main colour<input type="color" name="c0" value="${esc(p.colors[0])}"></label>
            <label>Second colour<input type="color" name="c1" value="${esc(p.colors[1])}"></label>
            <label>Pattern<select class="in" name="style">${Object.entries(styles).map(([k, l]) => `<option value="${k}" ${k === p.style ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          </div>
          <div class="preview" id="pePreview"></div>
        </div>
      </div>
      <p class="err" id="peErr"></p>
      <div class="row-end">
        ${src ? '<button type="button" class="btn danger" id="peDelete" style="margin-right:auto">Delete</button>' : ''}
        <button type="button" class="btn" data-close>Cancel</button>
        <button class="btn primary" type="submit" id="peSave">Save jersey</button>
      </div>
    </form>`;
    const f = $('#peForm');

    const drawSizes = () => {
      $('#sizeRows').innerHTML = (p.sizes.length ? '<div class="srow small muted"><span>Size</span><span>How many you have</span><span></span></div>' : '') + p.sizes.map((s, i) => `<div class="srow">
        <input class="in" data-si="${i}" data-k="size" value="${esc(s.size)}" placeholder="Size" aria-label="Size">
        <input class="in" data-si="${i}" data-k="stock" type="number" min="0" value="${s.stock}" aria-label="How many in stock">
        <button type="button" class="btn sm" data-rm-size="${i}" aria-label="Remove size">×</button></div>`).join('') || '<p class="muted small">No sizes yet.</p>';
    };
    const drawImgs = () => {
      $('#imgs').innerHTML = p.images.map((src2, i) => `<div class="im"><img src="${esc(src2)}" alt=""><button type="button" data-rm-img="${i}" aria-label="Remove photo">×</button></div>`).join('');
    };
    const drawPreview = () => {
      p.colors = [f.c0.value, f.c1.value];
      p.style = f.style.value;
      $('#pePreview').innerHTML = (p.images[0] ? `<img src="${esc(p.images[0])}" alt="">` : window.jerseySVG({ colors: p.colors, style: p.style }))
        + (f.printing.checked ? window.jerseySVG({ colors: p.colors, style: p.style, back: true, name: 'NAME', number: '10' }) : '');
    };
    drawSizes();
    drawImgs();
    drawPreview();

    $('#sizeRows').addEventListener('input', (e) => {
      const i = e.target.dataset.si;
      if (i === undefined) return;
      p.sizes[i][e.target.dataset.k] = e.target.dataset.k === 'stock' ? Math.max(0, Number(e.target.value) || 0) : e.target.value;
    });
    f.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rm-size]');
      if (rm) { p.sizes.splice(Number(rm.dataset.rmSize), 1); drawSizes(); }
      const ri = e.target.closest('[data-rm-img]');
      if (ri) { p.images.splice(Number(ri.dataset.rmImg), 1); drawImgs(); drawPreview(); }
      const pre = e.target.closest('[data-preset]');
      if (pre) {
        const list = pre.dataset.preset === 'kids' ? ['4-5Y', '6-7Y', '8-9Y', '10-11Y', '12-13Y'] : ['S', 'M', 'L', 'XL', 'XXL'];
        for (const size of list) if (!p.sizes.some((s) => s.size === size)) p.sizes.push({ size, stock: 0 });
        drawSizes();
      }
    });
    $('#addSize').addEventListener('click', () => { p.sizes.push({ size: '', stock: 0 }); drawSizes(); $$('#sizeRows [data-k="size"]').pop().focus(); });
    f.addEventListener('change', (e) => { if (['c0', 'c1', 'style', 'printing'].includes(e.target.name)) drawPreview(); });
    f.c0.addEventListener('input', drawPreview);
    f.c1.addEventListener('input', drawPreview);
    $('#imgIn').addEventListener('change', async (e) => {
      for (const file of [...e.target.files]) {
        if (p.images.length >= 5) { toast('Up to 5 photos per jersey', true); break; }
        try { p.images.push(await shrink(file)); } catch { toast(`Could not read ${file.name}`, true); }
      }
      e.target.value = '';
      drawImgs();
      drawPreview();
    });

    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#peErr').textContent = '';
      const body = {
        name: f.name.value, team: f.team.value, category: f.category.value, season: f.season.value, description: f.description.value,
        price: Number(f.price.value), salePrice: Number(f.salePrice.value) || 0, images: p.images, colors: [f.c0.value, f.c1.value], style: f.style.value,
        sizes: p.sizes.filter((s) => String(s.size).trim()), printing: f.printing.checked, featured: f.featured.checked, active: f.active.checked,
      };
      if (body.salePrice && body.salePrice >= body.price) { $('#peErr').textContent = 'The sale price must be lower than the normal price.'; return; }
      await busy($('#peSave'), async () => {
        try {
          await api(src ? 'PUT' : 'POST', src ? `/api/admin/products/${src.id}` : '/api/admin/products', body);
        } catch (ex) { $('#peErr').textContent = ex.message; throw ex; }
        d.close();
        toast('Jersey saved');
        products = [];
        if (!panel('products').hidden) renderProducts(); else if (!panel('overview').hidden) renderOverview();
      });
    });
    const del = $('#peDelete');
    if (del) del.addEventListener('click', async () => {
      if (!(await ask('Delete this jersey?', `"${src.team ? src.team + ' ' : ''}${src.name}" will be removed from the store. Past orders keep their details. To hide it for now instead, untick "Show on the store".`, 'Delete'))) return;
      busy(del, async () => {
        await api('DELETE', `/api/admin/products/${src.id}`);
        d.close();
        toast('Jersey deleted');
        renderProducts();
      });
    });
    if (!d.open) d.showModal();
  }

  // Resize photos in the browser so they upload quickly and load fast on phones.
  function shrink(file, max = 1000) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  // ------------------------------------------------------------ delivery
  async function renderDelivery() {
    const s = await api('GET', '/api/admin/settings');
    const d = s.delivery;
    panel('delivery').innerHTML = `
      <div class="head"><h1>Delivery</h1></div>
      <form id="dlForm">
        <div class="card">
          <h2>Pickup</h2>
          <label class="check"><input type="checkbox" name="pickup" ${d.pickup.enabled ? 'checked' : ''}> Customers can pick up their order (free)</label>
          <label>Pickup address<input class="in" name="pickupAddress" value="${esc(d.pickup.address)}" placeholder="e.g. Shop 12, Ikeja City Mall, Lagos"></label>
          <label>How long delivery usually takes<input class="in" name="days" value="${esc(d.days)}" placeholder="e.g. 2–5 working days"></label>
        </div>
        <div class="card">
          <div class="head" style="margin-bottom:.6rem"><h2 style="margin:0">Delivery fees by state</h2>
            <div class="row"><input class="in" id="bulkFee" type="number" min="0" placeholder="Fee in ₦" style="width:130px;margin:0"><button type="button" class="btn sm" id="bulkApply">Set for all states</button></div></div>
          <p class="muted small">Untick "Deliver" for states you don't deliver to. Tick "Pay on delivery" where you accept payment when the order arrives (leave all unticked to allow it everywhere).</p>
          <div class="tbl-wrap states-tbl"><table><thead><tr><th>State</th><th>Deliver</th><th>Fee (₦)</th><th>Pay on delivery</th></tr></thead><tbody>
            ${d.states.map((x) => `<tr><td>${esc(x.state)}</td><td><input type="checkbox" data-st="${esc(x.state)}" data-k="enabled" ${x.enabled ? 'checked' : ''} aria-label="Deliver to ${esc(x.state)}"></td>
              <td><input type="number" min="0" data-st="${esc(x.state)}" data-k="fee" value="${x.fee}" aria-label="Fee for ${esc(x.state)}"></td>
              <td><input type="checkbox" data-st="${esc(x.state)}" data-k="pod" ${d.podStates.includes(x.state) ? 'checked' : ''} aria-label="Pay on delivery in ${esc(x.state)}"></td></tr>`).join('')}
          </tbody></table></div>
        </div>
        <div class="sticky-save"><button class="btn primary" id="dlSave">Save delivery settings</button></div>
      </form>`;
    $('#bulkApply').addEventListener('click', () => {
      const v = $('#bulkFee').value;
      if (v === '') return;
      $$('[data-k="fee"]').forEach((i) => { i.value = v; });
    });
    $('#dlForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      const states = d.states.map((x) => ({
        state: x.state,
        enabled: $(`[data-st="${CSS.escape(x.state)}"][data-k="enabled"]`).checked,
        fee: Number($(`[data-st="${CSS.escape(x.state)}"][data-k="fee"]`).value) || 0,
      }));
      const podStates = d.states.filter((x) => $(`[data-st="${CSS.escape(x.state)}"][data-k="pod"]`).checked).map((x) => x.state);
      busy($('#dlSave'), async () => {
        await api('PUT', '/api/admin/settings', { delivery: { pickup: { enabled: f.pickup.checked, address: f.pickupAddress.value }, days: f.days.value, states, podStates } });
        toast('Delivery settings saved');
      });
    });
  }

  // ------------------------------------------------------------ settings
  async function renderSettings() {
    const s = await api('GET', '/api/admin/settings');
    const webhook = location.origin + s.webhookUrl;
    panel('settings').innerHTML = `
      <div class="head"><h1>Settings</h1></div>
      <form id="stForm" autocomplete="off">
        <div class="card"><h2>Store details</h2>
          <div class="grid2">
            <label>Store name<input class="in" name="storeName" value="${esc(s.storeName)}"></label>
            <label>Instagram<input class="in" name="instagram" value="${esc(s.instagram)}" placeholder="@yourstore"></label>
          </div>
          <label>Tagline<input class="in" name="tagline" value="${esc(s.tagline)}"></label>
          <div class="grid3">
            <label>WhatsApp number<input class="in" name="whatsapp" value="${esc(s.whatsapp)}" placeholder="0803 000 0000"></label>
            <label>Phone<input class="in" name="phone" value="${esc(s.phone)}"></label>
            <label>Email shown to customers<input class="in" name="email" type="email" value="${esc(s.email)}"></label>
          </div>
          <label>Address (optional)<input class="in" name="address" value="${esc(s.address)}"></label>
        </div>

        <div class="card"><h2>Payments</h2>
          <label class="check"><input type="checkbox" name="pay_paystack" ${s.payments.paystack ? 'checked' : ''}> Pay online with Paystack (card, bank transfer, USSD)</label>
          <div style="margin:0 0 1rem 1.6rem">
            ${s.paystackFromEnv ? '<p class="secret-state ok">Paystack key is set on the server (PAYSTACK_SECRET_KEY).</p>' : `
            <label>Paystack secret key<input class="in" name="paystackKey" type="password" placeholder="${s.paystackKeySet ? 'Saved. Type a new key to replace it' : 'sk_live_… or sk_test_…'}" autocomplete="new-password">
              <span class="hint">Find it in your Paystack dashboard › Settings › API Keys &amp; Webhooks. Use the test key first to try it out.</span></label>
            <p class="secret-state">${s.paystackKeySet ? `<span class="ok">Key saved (${s.paystackMode} mode)</span> · <button type="button" class="link" id="clearPs">Remove key</button>` : '<span class="muted">No key yet: online payment is hidden from customers.</span>'}</p>`}
            ${s.paystackKeySet ? '<button type="button" class="btn sm" id="testPs">Test Paystack connection</button>' : ''}
            <p class="hint">In Paystack, set the <b>Webhook URL</b> to <code>${esc(webhook)}</code> so payments are confirmed even if a customer closes the page.</p>
          </div>
          <label class="check"><input type="checkbox" name="pay_transfer" ${s.payments.transfer ? 'checked' : ''}> Bank transfer (you confirm each payment)</label>
          <div class="grid3" style="margin-left:1.6rem">
            <label>Bank<input class="in" name="bankName" value="${esc(s.bank.bankName)}"></label>
            <label>Account number<input class="in" name="accountNumber" value="${esc(s.bank.accountNumber)}" inputmode="numeric"></label>
            <label>Account name<input class="in" name="accountName" value="${esc(s.bank.accountName)}"></label>
          </div>
          <label class="check"><input type="checkbox" name="pay_pod" ${s.payments.pod ? 'checked' : ''}> Pay on delivery or at pickup <span class="hint" style="display:inline">(choose the states under Delivery)</span></label>
        </div>

        <div class="card"><h2>Jerseys</h2>
          <div class="grid3">
            <label>Name &amp; number printing fee (₦)<input class="in" name="printFee" type="number" min="0" value="${s.printing.fee}"></label>
            <label>Longest name allowed (letters)<input class="in" name="maxName" type="number" min="3" max="20" value="${s.printing.maxName}"></label>
            <label>Warn me when a size has this many or fewer<input class="in" name="lowStock" type="number" min="0" value="${s.lowStock}"></label>
          </div>
          <label>Categories <span class="hint">Separate with commas. They become the filter buttons on the store.</span><input class="in" name="categories" value="${esc(s.categories.join(', '))}"></label>
        </div>

        <div class="card"><h2>Order emails</h2>
          <p class="muted small">Used to email customers their order confirmation and updates, and to tell you about new orders. Works with Gmail (using an <i>app password</i>), Zoho, Outlook or your web host's email.</p>
          <div class="grid3">
            <label>Email server (SMTP)<input class="in" name="host" value="${esc(s.email.host)}" placeholder="smtp.gmail.com"></label>
            <label>Port<input class="in" name="port" type="number" value="${s.email.port}"></label>
            <label>Username<input class="in" name="user" value="${esc(s.email.user)}" autocomplete="off"></label>
          </div>
          <div class="grid3">
            <label>Password<input class="in" name="pass" type="password" placeholder="${s.smtpPassSet ? 'Saved. Type to replace' : ''}" autocomplete="new-password"></label>
            <label>Send from (email)<input class="in" name="fromEmail" value="${esc(s.email.fromEmail)}"></label>
            <label>Send from (name)<input class="in" name="fromName" value="${esc(s.email.fromName)}"></label>
          </div>
          <label>Send new-order alerts to<input class="in" name="notifyTo" value="${esc(s.email.notifyTo)}" placeholder="your email"></label>
          <button type="button" class="btn sm" id="testMail">Send a test email</button>
        </div>
        <div class="sticky-save"><button class="btn primary" id="stSave">Save settings</button></div>
      </form>`;
    const f = $('#stForm');
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const body = {
        storeName: f.storeName.value, tagline: f.tagline.value, whatsapp: f.whatsapp.value, phone: f.phone.value, email: f.email.value, address: f.address.value, instagram: f.instagram.value,
        payments: { paystack: f.pay_paystack.checked, transfer: f.pay_transfer.checked, pod: f.pay_pod.checked },
        bank: { bankName: f.bankName.value, accountNumber: f.accountNumber.value, accountName: f.accountName.value },
        printing: { fee: Number(f.printFee.value) || 0, maxName: Number(f.maxName.value) || 12 },
        lowStock: Number(f.lowStock.value) || 0,
        categories: f.categories.value.split(',').map((c) => c.trim()).filter(Boolean),
        email: { host: f.host.value, port: Number(f.port.value) || 587, user: f.user.value, pass: f.pass.value, fromEmail: f.fromEmail.value, fromName: f.fromName.value, notifyTo: f.notifyTo.value },
      };
      if (f.paystackKey && f.paystackKey.value) body.paystackKey = f.paystackKey.value;
      busy($('#stSave'), async () => {
        await api('PUT', '/api/admin/settings', body);
        toast('Settings saved');
        $('#brand').textContent = body.storeName;
        renderSettings();
      });
    });
    const clear = $('#clearPs');
    if (clear) clear.addEventListener('click', async () => {
      if (!(await ask('Remove the Paystack key?', 'Customers will no longer be able to pay online until you add a key again.', 'Remove'))) return;
      await api('PUT', '/api/admin/settings', { clearPaystackKey: true });
      toast('Paystack key removed');
      renderSettings();
    });
    const tp = $('#testPs');
    if (tp) tp.addEventListener('click', () => busy(tp, async () => {
      const j = await api('POST', '/api/admin/test-paystack');
      toast(`Paystack is connected (${j.mode} mode)`);
    }));
    $('#testMail').addEventListener('click', (e) => busy(e.target, async () => {
      const j = await api('POST', '/api/admin/test-email');
      toast('Test email sent to ' + j.to);
    }));
  }

  // ------------------------------------------------------------ account
  async function renderAccount() {
    panel('account').innerHTML = `
      <div class="head"><h1>My account</h1></div>
      <form class="card" id="pwForm" style="max-width:460px">
        <h2>Change password</h2>
        <label>Current password<input class="in" type="password" name="current" autocomplete="current-password" required></label>
        <label>New password <span class="hint">At least 12 characters. Changing it signs out your other devices.</span><input class="in" type="password" name="password" autocomplete="new-password" minlength="12" required></label>
        <button class="btn primary" id="pwSave">Change password</button>
        <p class="err"></p>
      </form>`;
    $('#pwForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      $('.err', f).textContent = '';
      busy($('#pwSave'), async () => {
        try { await api('POST', '/api/admin/password', { current: f.current.value, password: f.password.value }); } catch (ex) { $('.err', f).textContent = ex.message; throw ex; }
        f.reset();
        toast('Password changed');
      });
    });
  }

  boot();
})();
