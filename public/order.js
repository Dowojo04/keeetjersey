// Order tracking page. Customers arrive here after checkout, after paying on Paystack,
// from their email, or by typing their order number and email/phone.
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG');
  const when = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const params = new URLSearchParams(location.search);
  let store = {};
  let token = '';

  async function api(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
    return j;
  }

  fetch('/api/store').then((r) => r.json()).then((s) => {
    store = s;
    document.querySelectorAll('[data-store-name]').forEach((el) => { el.textContent = s.storeName; });
    document.title = `Track your order | ${s.storeName}`;
    const bits = [s.whatsapp && `WhatsApp ${s.whatsapp}`, s.phone && s.phone !== s.whatsapp && `call ${s.phone}`, s.email && `email ${s.email}`].filter(Boolean);
    if (bits.length) $('#contactLine').textContent = `Contact us (${bits.join(', ')}) with your order number.`;
  }).catch(() => {});

  // orders placed on this device
  try {
    const mine = JSON.parse(localStorage.getItem('kj_orders') || '[]');
    if (mine.length) {
      $('#recent').innerHTML = `<p class="small muted" style="margin-top:1.2rem">Orders from this device:</p>` +
        mine.map((o) => `<a class="chip" style="display:inline-block;margin:0 .3rem .3rem 0;text-decoration:none" href="/order.html?ref=${encodeURIComponent(o.ref)}&t=${encodeURIComponent(o.t)}">${esc(o.ref)}</a>`).join('');
    }
  } catch { /* ignore */ }

  $('#findForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    $('#findErr').textContent = '';
    try {
      const j = await api('/api/orders/find', { ref: f.ref.value.trim().toUpperCase(), contact: f.contact.value.trim() });
      show(j.order, j.token);
    } catch (ex) {
      $('#findErr').textContent = ex.message;
    }
  });

  const STEPS = ['pending', 'confirmed', 'processing', 'shipped', 'delivered'];

  function show(o, t) {
    token = t;
    history.replaceState(null, '', `/order.html?ref=${encodeURIComponent(o.ref)}&t=${encodeURIComponent(t)}`);
    $('#finder').hidden = true;
    $('#view').hidden = false;
    $('#oRef').textContent = o.ref;
    $('#oDate').textContent = 'Placed ' + when(o.createdAt);
    const pill = $('#oStatus');
    pill.textContent = o.statusLabel;
    pill.className = 'status-pill ' + o.status;

    const pickup = o.delivery.method === 'pickup';
    const names = { pending: 'Received', confirmed: 'Confirmed', processing: 'Preparing', shipped: pickup ? 'Ready' : 'On its way', delivered: pickup ? 'Collected' : 'Delivered' };
    const at = STEPS.indexOf(o.status);
    $('#oTimeline').innerHTML = o.status === 'cancelled' ? '' : STEPS.map((s, i) => `<li class="${i <= at ? 'on' : ''}">${names[s]}</li>`).join('');

    let action = '';
    if (o.canPayOnline) {
      action = `<div class="note">This order is waiting for payment. <button class="btn btn-primary" id="payNow" type="button" style="margin-left:.5rem;padding:.5rem 1rem">Pay ${naira(o.total)} now</button></div>`;
    } else if (o.bank) {
      action = `<div class="note">Please transfer <b>${naira(o.total)}</b> to <b>${esc(o.bank.bankName)}</b>, account <b>${esc(o.bank.accountNumber)}</b> (${esc(o.bank.accountName)}). Use <b>${esc(o.ref)}</b> as the description.</div>`;
    }
    if (o.tracking) action += `<p class="note">Delivery details: ${esc(o.tracking)}</p>`;
    $('#oAction').innerHTML = action;
    const pay = $('#payNow');
    if (pay) {
      pay.addEventListener('click', async () => {
        pay.disabled = true;
        pay.textContent = 'Opening payment…';
        try {
          const j = await api('/api/orders/pay', { ref: o.ref, t: token });
          location.href = j.payUrl;
        } catch (ex) {
          pay.disabled = false;
          pay.textContent = 'Try again';
          $('#payMsg').innerHTML = `<p class="err">${esc(ex.message)}</p>`;
        }
      });
    }

    $('#oItems').innerHTML = o.items.map((i) => `<div class="co-line"><span>${i.qty} × ${esc(i.team ? i.team + ' ' : '')}${esc(i.name)} · size ${esc(i.size)}${i.print ? `<br><small>Printed: ${esc([i.print.name, i.print.number].filter(Boolean).join(' '))}</small>` : ''}</span><b>${naira(i.lineTotal)}</b></div>`).join('');
    $('#oSub').textContent = naira(o.subtotal);
    $('#oFee').textContent = o.deliveryFee ? naira(o.deliveryFee) : 'Free';
    $('#oTotal').textContent = naira(o.total);
    $('#oDelivery').innerHTML = pickup
      ? `Pickup${o.pickupAddress ? ` from <b>${esc(o.pickupAddress)}</b>` : ''}`
      : `Delivery to ${esc(o.delivery.city)}, ${esc(o.delivery.state)}`;
    const ps = { paid: 'Paid', unpaid: o.payment.method === 'pod' ? 'To pay on delivery' : 'Not paid yet', refunded: 'Refunded' }[o.payment.status];
    $('#oPayment').textContent = `${o.payment.label}: ${ps}`;
    $('#oHist').innerHTML = [...o.history].reverse().map((h) => `<li><b>${esc(h.label || h.status)}</b> <span class="muted small">${when(h.at)}</span>${h.note ? `<br>${esc(h.note)}` : ''}</li>`).join('');
  }

  // arriving with a link (after checkout, from Paystack, or from an email)
  const ref = params.get('ref');
  const t = params.get('t');
  if (ref && t) {
    const fromPaystack = params.has('reference') || params.has('trxref');
    if (fromPaystack) $('#finder').hidden = true;
    api('/api/orders/find', { ref, t }).then((j) => {
      show(j.order, j.token);
      if (fromPaystack) {
        $('#payMsg').innerHTML = j.order.payment.status === 'paid'
          ? '<p class="note" style="background:#e3f5ec;border-color:#9fd8b8">Payment received. Thank you! Your order is confirmed.</p>'
          : '<p class="note">We have not received your payment yet. If you were charged, refresh this page in a minute. Otherwise press "Pay now" to try again.</p>';
      }
    }).catch((ex) => {
      $('#finder').hidden = false;
      $('#findErr').textContent = ex.message;
      $('#findForm').elements.ref.value = ref;
    });
  }
})();
