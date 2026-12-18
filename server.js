// Keeetjersey: online jersey store with orders, stock per size, Paystack, bank transfer,
// custom name & number printing, and an admin dashboard.
// No dependencies: run with `node server.js` (Node 18+).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { supabaseStore, fileStore } = require('./lib/store');
const { sendMail } = require('./lib/mailer');
const D = require('./lib/defaults');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const SERVERLESS = !!process.env.VERCEL;
const SESSION_HOURS = 12;
const ONLINE_PAY_MINUTES = 60; // Paystack orders not paid within this time are cancelled and their stock released

const store = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY
  ? supabaseStore({ url: process.env.SUPABASE_URL, serviceKey: process.env.SUPABASE_SERVICE_KEY })
  : fileStore(path.join(DATA_DIR, 'db.json'));

// ------------------------------------------------------------------ helpers
const now = () => new Date().toISOString();
const newId = () => crypto.randomBytes(6).toString('hex');
const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v).slice(0, max) : '');
const int = (v, min = 0, max = 1e9) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};
const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG');
const phoneDigits = (p) => String(p || '').replace(/\D/g, '');
const samePhone = (a, b) => {
  const x = phoneDigits(a).slice(-10);
  return x.length >= 7 && x === phoneDigits(b).slice(-10);
};

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(String(pw), salt, 64);
  const real = Buffer.from(hash, 'hex');
  return real.length === test.length && crypto.timingSafeEqual(real, test);
}

// --------------------------------------------------------------------- data
let db;
let lastLoad = 0;

async function initDb() {
  if (!SERVERLESS && store.name.startsWith('local')) fs.mkdirSync(DATA_DIR, { recursive: true });
  db = (await store.load()) || {};
  if (!Array.isArray(db.products)) db.products = D.seedProducts();
  if (!Array.isArray(db.orders)) db.orders = [];
  db.settings = D.mergeSettings(db.settings);
  db.secrets = db.secrets || {};
  db.loginGuard = db.loginGuard || {};
  db.admin = db.admin || {};
  if (!db.secrets.session) db.secrets.session = crypto.randomBytes(32).toString('hex');

  // ADMIN_PASSWORD sets the admin password once for each new value, so a later change under My account sticks.
  const envPw = process.env.ADMIN_PASSWORD;
  if (envPw && !verifyPassword(envPw, db.secrets.adminEnvHash)) {
    db.admin.passwordHash = hashPassword(envPw);
    db.admin.mustChange = false;
    db.admin.sessionVersion = (db.admin.sessionVersion || 0) + 1;
    db.secrets.adminEnvHash = hashPassword(envPw);
    console.log('  Admin password set from ADMIN_PASSWORD.');
  }
  if (!db.admin.passwordHash) {
    const pw = crypto.randomBytes(9).toString('base64url');
    db.admin.passwordHash = hashPassword(pw);
    db.admin.mustChange = true;
    if (!SERVERLESS) {
      const file = path.join(DATA_DIR, 'first-admin-password.txt');
      fs.writeFileSync(file, `Sign in at /admin with this password, then change it under "My account".\n\n${pw}\n`);
      console.log(`\n  First run: the admin password is saved in ${file}\n`);
    } else {
      console.log('  No admin password yet: set the ADMIN_PASSWORD environment variable and redeploy.');
    }
  }
  migrateCategories();
  await store.save(db);
  lastLoad = Date.now();
}

// One-time move from the first category list to the one the owner chose.
function migrateCategories() {
  const OLD = ['Club', 'National team', 'Retro', 'Training', 'Kids'];
  const s = db.settings;
  if (JSON.stringify(s.categories) !== JSON.stringify(OLD)) return;
  s.categories = ['Standard jersey', 'Exclusive jersey', 'Retro', 'National', 'Kids'];
  const MAP = { Club: 'Standard jersey', 'National team': 'National', Training: 'Standard jersey' };
  for (const p of db.products) {
    if (p.team === 'Lagos Lions FC' && p.name === 'Away Jersey 25/26' && p.category === 'Club') p.category = 'Exclusive jersey';
    else if (MAP[p.category]) p.category = MAP[p.category];
  }
  console.log('  Categories updated to the new list.');
}

async function reloadDb() {
  try {
    const fresh = await store.load();
    if (fresh) {
      fresh.settings = D.mergeSettings(fresh.settings);
      fresh.loginGuard = fresh.loginGuard || {};
      db = fresh;
    }
    lastLoad = Date.now();
  } catch (e) {
    console.error('Could not reload data, using the copy in memory:', e.message);
  }
}

const save = () => store.save(db).catch((e) => console.error('Save failed:', e.message));

// ------------------------------------------------------------------ products
const priceOf = (p) => (p.salePrice > 0 && p.salePrice < p.price ? p.salePrice : p.price);

function publicProduct(p) {
  return {
    id: p.id, name: p.name, team: p.team, category: p.category, season: p.season, description: p.description,
    price: p.price, salePrice: p.salePrice > 0 && p.salePrice < p.price ? p.salePrice : 0,
    images: p.images || [], colors: p.colors || ['#222222', '#ffffff'], style: p.style || 'plain',
    printing: !!p.printing, featured: !!p.featured, createdAt: p.createdAt,
    sizes: (p.sizes || []).map((s) => ({ size: s.size, stock: s.stock })),
  };
}

function cleanProduct(b, old = {}) {
  const sizes = (Array.isArray(b.sizes) ? b.sizes : []).slice(0, 20)
    .map((s) => ({ size: str(s.size, 12), stock: int(s.stock, 0, 100000) }))
    .filter((s, i, a) => s.size && a.findIndex((x) => x.size.toLowerCase() === s.size.toLowerCase()) === i);
  const images = (Array.isArray(b.images) ? b.images : []).slice(0, 5)
    .filter((u) => typeof u === 'string' && (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u) || /^\/images\/[\w./-]+$/.test(u)) && u.length < 700000);
  const colors = (Array.isArray(b.colors) ? b.colors : []).slice(0, 2).map((c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#222222'));
  while (colors.length < 2) colors.push(colors.length ? '#ffffff' : '#222222');
  return {
    ...old,
    id: old.id || newId(),
    name: str(b.name, 120),
    team: str(b.team, 120),
    category: str(b.category, 60),
    season: str(b.season, 40),
    description: str(b.description, 2000),
    price: int(b.price, 0, 10000000),
    salePrice: int(b.salePrice, 0, 10000000),
    images,
    colors,
    style: ['plain', 'stripes', 'hoops', 'sash', 'halves'].includes(b.style) ? b.style : 'plain',
    sizes,
    printing: !!b.printing,
    featured: !!b.featured,
    active: b.active !== false,
    createdAt: old.createdAt || now(),
    updatedAt: now(),
  };
}

// Stock is taken when an order is placed and given back if the order is cancelled.
function stockFor(productId, size) {
  const p = db.products.find((x) => x.id === productId);
  return p && (p.sizes || []).find((s) => s.size === size);
}
function canReserve(items) {
  const need = new Map();
  for (const it of items) need.set(it.productId + '|' + it.size, (need.get(it.productId + '|' + it.size) || 0) + it.qty);
  for (const [k, n] of need) {
    const [pid, size] = k.split('|');
    const s = stockFor(pid, size);
    if (!s || s.stock < n) {
      const name = (items.find((i) => i.productId === pid) || {}).name || 'an item';
      return `Sorry, only ${s ? s.stock : 0} left of ${name} in size ${size}.`;
    }
  }
  return null;
}
function reserve(order) {
  for (const it of order.items) { const s = stockFor(it.productId, it.size); if (s) s.stock -= it.qty; }
  order.stockReserved = true;
}
function release(order) {
  if (!order.stockReserved) return;
  for (const it of order.items) { const s = stockFor(it.productId, it.size); if (s) s.stock += it.qty; }
  order.stockReserved = false;
}

// -------------------------------------------------------------------- orders
const STATUS = {
  pending: 'Order received',
  confirmed: 'Confirmed',
  processing: 'Being prepared',
  shipped: 'On its way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
const PAY_LABEL = { paystack: 'Paid online (Paystack)', transfer: 'Bank transfer', pod: 'Pay on delivery' };
function statusLabel(o) {
  if (o.delivery.method === 'pickup' && o.status === 'shipped') return 'Ready for pickup';
  if (o.delivery.method === 'pickup' && o.status === 'delivered') return 'Collected';
  return STATUS[o.status] || o.status;
}

function paystackKey() {
  return process.env.PAYSTACK_SECRET_KEY || db.secrets.paystackKey || '';
}
function paymentOptions() {
  const p = db.settings.payments;
  const b = db.settings.bank;
  return {
    paystack: !!(p.paystack && paystackKey()),
    transfer: !!(p.transfer && b.accountNumber && b.bankName),
    pod: false, // the store does not take payment on delivery
  };
}

function genRef() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let r = 'KJ-';
    for (const b of crypto.randomBytes(6)) r += abc[b % abc.length];
    if (!db.orders.some((o) => o.ref === r)) return r;
  }
}

function addHistory(o, status, note, by) {
  o.history = o.history || [];
  o.history.push({ at: now(), status, note: note || '', by: by || '' });
}

// Paystack orders that were never paid release their stock after ONLINE_PAY_MINUTES.
function expireUnpaid() {
  let changed = false;
  const cutoff = Date.now() - ONLINE_PAY_MINUTES * 60000;
  for (const o of db.orders) {
    if (o.payment.method === 'paystack' && o.payment.status === 'unpaid' && o.status === 'pending' && Date.parse(o.createdAt) < cutoff) {
      release(o);
      o.status = 'cancelled';
      addHistory(o, 'cancelled', `Online payment was not completed within ${ONLINE_PAY_MINUTES} minutes.`, 'system');
      changed = true;
    }
  }
  if (changed) save();
}

function publicOrder(o) {
  const s = db.settings;
  return {
    ref: o.ref, createdAt: o.createdAt, status: o.status, statusLabel: statusLabel(o),
    customer: { name: o.customer.name },
    delivery: { method: o.delivery.method, state: o.delivery.state, city: o.delivery.city },
    items: o.items.map((i) => ({ name: i.name, team: i.team, size: i.size, qty: i.qty, unitPrice: i.unitPrice, print: i.print, printFee: i.printFee, lineTotal: i.lineTotal })),
    subtotal: o.subtotal, deliveryFee: o.deliveryFee, total: o.total,
    payment: { method: o.payment.method, label: PAY_LABEL[o.payment.method], status: o.payment.status },
    bank: o.payment.method === 'transfer' && o.payment.status === 'unpaid' && o.status !== 'cancelled' ? s.bank : null,
    pickupAddress: o.delivery.method === 'pickup' ? s.delivery.pickup.address : '',
    canPayOnline: o.payment.method === 'paystack' && o.payment.status === 'unpaid' && o.status === 'pending' && !!paystackKey(),
    history: (o.history || []).filter((h) => h.by !== 'note').map((h) => ({ at: h.at, status: h.status, label: STATUS[h.status] || '', note: h.public ? h.note : '' })),
    tracking: o.tracking || '',
  };
}

function siteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')).split(',')[0];
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
const orderLink = (req, o) => `${siteUrl(req)}/order.html?ref=${o.ref}&t=${o.token}`;

async function paystack(method, p, body) {
  const r = await fetch('https://api.paystack.co' + p, {
    method,
    headers: { Authorization: 'Bearer ' + paystackKey(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.status) throw new Error(j.message || 'Paystack error ' + r.status);
  return j.data;
}

async function startPaystack(req, o) {
  o.payment.attempts = (o.payment.attempts || 0) + 1;
  const reference = `${o.ref}-${o.payment.attempts}`;
  const data = await paystack('POST', '/transaction/initialize', {
    email: o.customer.email,
    amount: o.total * 100,
    currency: 'NGN',
    reference,
    callback_url: orderLink(req, o),
    metadata: { order_ref: o.ref, cancel_action: orderLink(req, o) },
  });
  o.payment.reference = reference;
  o.payment.references = [...(o.payment.references || []), reference];
  return data.authorization_url;
}

// Called after Paystack confirms a payment (from the customer's return or from the webhook).
function applyPaystackPayment(o, tx) {
  if (o.payment.status === 'paid') return false;
  if (tx.status !== 'success' || tx.currency !== 'NGN' || Number(tx.amount) < o.total * 100) return false;
  o.payment.status = 'paid';
  o.payment.paidAt = tx.paid_at || now();
  o.payment.reference = tx.reference;
  if (o.status === 'cancelled') {
    // paid after the order had expired: take the stock again if it's still there
    const problem = canReserve(o.items);
    if (!problem) {
      reserve(o);
      o.status = 'confirmed';
      addHistory(o, 'confirmed', 'Payment received (after the order had expired). Stock taken again.', 'Paystack');
    } else {
      addHistory(o, 'cancelled', 'Payment received after the order expired, but the stock has gone. Refund or contact the customer.', 'Paystack');
      o.attention = true;
    }
  } else {
    if (o.status === 'pending') o.status = 'confirmed';
    addHistory(o, o.status, `Payment of ${naira(o.total)} received online.`, 'Paystack');
  }
  mailCustomer(o, `Payment received for order ${o.ref}`,
    `Hi ${o.customer.name},\n\nWe have received your payment of ${naira(o.total)} for order ${o.ref}. We'll let you know when it's on its way.\n\n${orderSummary(o)}`);
  mailTeam(`Paid online: order ${o.ref} (${naira(o.total)})`, `${o.customer.name} paid ${naira(o.total)} by Paystack for order ${o.ref}.\n\n${orderSummary(o)}`);
  return true;
}

async function verifyPaystack(o) {
  const refs = [...(o.payment.references || [])].reverse();
  for (const r of refs) {
    try {
      const tx = await paystack('GET', '/transaction/verify/' + encodeURIComponent(r));
      if (applyPaystackPayment(o, tx)) return true;
    } catch (e) { /* not paid with this reference */ }
  }
  return false;
}

// -------------------------------------------------------------------- email
const mailQueue = [];
let mailBusy = false;
function mailReady() {
  const e = db.settings.email;
  return !!(e.host && e.fromEmail);
}
function queueMail(msg) {
  if (!mailReady() || !msg.to) return;
  mailQueue.push(msg);
  pumpMail();
}
async function pumpMail() {
  if (mailBusy) return;
  mailBusy = true;
  while (mailQueue.length) {
    const m = mailQueue.shift();
    try {
      await sendMail({ ...db.settings.email, pass: db.secrets.smtpPass || '' }, m);
    } catch (e) {
      console.error('Email not sent:', e.message);
    }
  }
  mailBusy = false;
}
const signOff = () => {
  const s = db.settings;
  const lines = [`Thank you,\n${s.storeName}`];
  if (s.whatsapp || s.phone) lines.push(`WhatsApp / phone: ${s.whatsapp || s.phone}`);
  return lines.join('\n');
};
function mailCustomer(o, subject, text) {
  queueMail({ to: o.customer.email, subject, text: `${text}\n\nTrack your order: ${o.link || ''}\n\n${signOff()}`, replyTo: db.settings.email.notifyTo || db.settings.email.fromEmail });
}
function mailTeam(subject, text) {
  const to = db.settings.email.notifyTo || db.settings.email.fromEmail;
  if (to) queueMail({ to, subject, text });
}
function orderSummary(o) {
  const lines = o.items.map((i) => {
    const pr = i.print ? ` + print "${i.print.name}${i.print.name && i.print.number ? ' ' : ''}${i.print.number}"` : '';
    return `- ${i.qty} x ${i.team ? i.team + ' ' : ''}${i.name} (size ${i.size})${pr}: ${naira(i.lineTotal)}`;
  });
  const where = o.delivery.method === 'pickup'
    ? `Pickup${db.settings.delivery.pickup.address ? ' at ' + db.settings.delivery.pickup.address : ''}`
    : `Delivery to ${o.delivery.address}, ${o.delivery.city}, ${o.delivery.state}`;
  return [
    `Order ${o.ref}`,
    ...lines,
    `Items: ${naira(o.subtotal)}`,
    `Delivery: ${naira(o.deliveryFee)}`,
    `Total: ${naira(o.total)}`,
    '',
    where,
    `Payment: ${PAY_LABEL[o.payment.method]}${o.payment.status === 'paid' ? ' (paid)' : ''}`,
  ].join('\n');
}

// ----------------------------------------------------------------- sessions
function clientIp(req) {
  return String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .split(',')[0].trim().replace(/^::ffff:/, '');
}
const LOGIN_TRIES = 5;
const LOGIN_LOCK = 15 * 60 * 1000;
function loginLocked(ip) {
  const g = db.loginGuard[ip];
  return !!(g && g.until > Date.now());
}
function loginFailed(ip) {
  const t = Date.now();
  for (const [k, v] of Object.entries(db.loginGuard)) if (v.until < t && t - v.first > LOGIN_LOCK * 2) delete db.loginGuard[k];
  const g = db.loginGuard[ip] && t - db.loginGuard[ip].first < LOGIN_LOCK * 2 ? db.loginGuard[ip] : { count: 0, first: t, until: 0 };
  g.count += 1;
  if (g.count >= LOGIN_TRIES) { g.until = t + LOGIN_LOCK; g.count = 0; g.first = t; }
  db.loginGuard[ip] = g;
}

const postLimits = new Map();
function rateLimited(req, max = 10, windowMs = 10 * 60 * 1000) {
  const ip = clientIp(req);
  const t = Date.now();
  const list = (postLimits.get(ip) || []).filter((x) => t - x < windowMs);
  list.push(t);
  postLimits.set(ip, list);
  return list.length > max;
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
const sign = (data) => crypto.createHmac('sha256', process.env.SESSION_SECRET || db.secrets.session).update(data).digest('base64url');
function sessionCookie(req) {
  const data = Buffer.from(JSON.stringify({ v: db.admin.sessionVersion || 0, e: Date.now() + SESSION_HOURS * 3600000 })).toString('base64url');
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `kj_session=${data}.${sign(data)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure}`;
}
function signedIn(req) {
  const [data, sig] = String(parseCookies(req).kj_session || '').split('.');
  if (!data || !sig) return false;
  const good = sign(data);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return false;
  try {
    const s = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    return s.e > Date.now() && s.v === (db.admin.sessionVersion || 0);
  } catch { return false; }
}

// -------------------------------------------------------------------- http
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};
function send(res, status, data, headers = {}) {
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': typeof data === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...headers,
  });
  res.end(body);
}
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readBody(req, max = 64 * 1024) {
  const raw = await readRaw(req, max);
  try { return raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch { throw new Error('bad json'); }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p === '/') p = '/index.html';
  if (p === '/admin' || p === '/admin/') p = '/admin/index.html';
  if (p === '/order' || p === '/track') p = '/order.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, 'Not found');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': /\.(html|js|css)$/.test(file) ? 'no-cache' : 'public, max-age=86400',
      ...SECURITY_HEADERS,
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ----------------------------------------------------------------- public api
function storeInfo() {
  expireUnpaid();
  const s = db.settings;
  return {
    storeName: s.storeName, tagline: s.tagline, phone: s.phone, whatsapp: s.whatsapp, email: s.email, address: s.address,
    instagram: s.instagram, categories: s.categories, lowStock: s.lowStock, preorder: s.preorder,
    printing: s.printing, payments: paymentOptions(), bank: s.bank,
    delivery: {
      pickup: s.delivery.pickup, days: s.delivery.days, podStates: s.delivery.podStates,
      states: s.delivery.states.filter((x) => x.enabled).map((x) => ({ state: x.state, fee: x.fee })),
    },
    products: db.products.filter((p) => p.active).map(publicProduct),
  };
}

async function createOrder(req, res) {
  if (rateLimited(req, 12)) return send(res, 429, { error: 'Too many orders from this connection. Please wait a few minutes.' });
  const b = await readBody(req);
  const s = db.settings;
  expireUnpaid();

  const customer = { name: str(b.name, 100), email: str(b.email, 150).toLowerCase(), phone: str(b.phone, 30) };
  if (!customer.name) return send(res, 400, { error: 'Please enter your name.' });
  if (!EMAIL_RE.test(customer.email)) return send(res, 400, { error: 'Please enter a valid email address.' });
  if (phoneDigits(customer.phone).length < 10) return send(res, 400, { error: 'Please enter a valid phone number.' });

  // delivery
  let delivery;
  let deliveryFee = 0;
  if (b.deliveryMethod === 'pickup') {
    if (!s.delivery.pickup.enabled) return send(res, 400, { error: 'Pickup is not available at the moment.' });
    delivery = { method: 'pickup', state: '', city: '', address: '' };
  } else {
    const st = s.delivery.states.find((x) => x.enabled && x.state === b.state);
    if (!st) return send(res, 400, { error: 'Please choose the state for delivery.' });
    delivery = { method: 'delivery', state: st.state, city: str(b.city, 80), address: str(b.address, 300) };
    if (!delivery.city || !delivery.address) return send(res, 400, { error: 'Please enter your delivery address and city.' });
    deliveryFee = st.fee;
  }

  // payment
  const opts = paymentOptions();
  const method = b.payment;
  if (!opts[method]) return send(res, 400, { error: 'Please choose a way to pay.' });
  if (method === 'pod') {
    if (delivery.method === 'pickup') { /* pay when collecting is fine */ } else if (s.delivery.podStates.length && !s.delivery.podStates.includes(delivery.state)) {
      return send(res, 400, { error: `Pay on delivery is only available in ${s.delivery.podStates.join(', ')}.` });
    }
  }

  // items: prices always come from the store, never from the browser
  const raw = Array.isArray(b.items) ? b.items.slice(0, 30) : [];
  if (!raw.length) return send(res, 400, { error: 'Your cart is empty.' });
  const items = [];
  for (const r of raw) {
    const p = db.products.find((x) => x.id === r.productId && x.active);
    if (!p) return send(res, 409, { error: 'One of the jerseys in your cart is no longer available. Please remove it and try again.' });
    const size = (p.sizes || []).find((x) => x.size === r.size);
    if (!size) return send(res, 400, { error: `Please choose a size for ${p.name}.` });
    const qty = int(r.qty, 1, 20);
    let print = null;
    const pName = str(r.printName, s.printing.maxName).toUpperCase().replace(/[^A-Z .'-]/g, '');
    const pNum = str(r.printNumber, 2).replace(/\D/g, '');
    if (p.printing && (pName || pNum)) print = { name: pName, number: pNum };
    const unitPrice = priceOf(p);
    const printFee = print ? s.printing.fee : 0;
    items.push({ productId: p.id, name: p.name, team: p.team, size: size.size, qty, unitPrice, print, printFee, lineTotal: (unitPrice + printFee) * qty });
  }
  const problem = canReserve(items);
  if (problem) return send(res, 409, { error: problem });

  const subtotal = items.reduce((a, i) => a + i.lineTotal, 0);
  const o = {
    id: newId(), ref: genRef(), token: crypto.randomBytes(12).toString('base64url'), createdAt: now(),
    customer, delivery, items, subtotal, deliveryFee, total: subtotal + deliveryFee,
    note: str(b.note, 500),
    payment: { method, status: 'unpaid' },
    status: 'pending', history: [], adminNotes: '',
  };
  o.link = orderLink(req, o);
  reserve(o);
  addHistory(o, 'pending', 'Order placed.', 'customer');
  db.orders.push(o);

  let payUrl = null;
  let payError = '';
  if (method === 'paystack') {
    try { payUrl = await startPaystack(req, o); } catch (e) {
      payError = 'We could not open the payment page just now. Your order is saved: open it and press "Pay now" to try again.';
      console.error('Paystack initialize failed:', e.message);
    }
  }
  await save();

  const howToPay = method === 'transfer'
    ? `\n\nPlease pay ${naira(o.total)} to:\n${s.bank.bankName}\n${s.bank.accountName}\n${s.bank.accountNumber}\nUse ${o.ref} as the payment description. We'll confirm your order once the money arrives.`
    : method === 'pod' ? `\n\nYou'll pay ${naira(o.total)} when your order arrives.` : '';
  if (method !== 'paystack') {
    mailCustomer(o, `We've got your order ${o.ref}`, `Hi ${customer.name},\n\nThanks for your order!${howToPay}\n\n${orderSummary(o)}`);
  }
  mailTeam(`New order ${o.ref}: ${naira(o.total)} (${PAY_LABEL[method]})`,
    `New order from ${customer.name} (${customer.phone}, ${customer.email}).\n\n${orderSummary(o)}${o.note ? `\n\nNote from customer: ${o.note}` : ''}\n\nOpen the dashboard: ${siteUrl(req)}/admin`);

  return send(res, 200, { ok: true, ref: o.ref, token: o.token, payUrl, payError, order: publicOrder(o) });
}

function findOrderForCustomer(q) {
  const ref = str(q.ref, 20).toUpperCase();
  const o = db.orders.find((x) => x.ref === ref);
  if (!o) return null;
  const t = str(q.t, 40);
  if (t && t.length === o.token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(o.token))) return o;
  const c = str(q.contact, 150).toLowerCase();
  if (c && (c === o.customer.email || samePhone(c, o.customer.phone))) return o;
  return null;
}

// ------------------------------------------------------------------ admin api
function adminOrder(o) { return { ...o, statusLabel: statusLabel(o), token: undefined }; }

function overview() {
  expireUnpaid();
  const month = now().slice(0, 7);
  const live = db.orders.filter((o) => o.status !== 'cancelled');
  const paid = live.filter((o) => o.payment.status === 'paid' || o.status === 'delivered');
  const low = [];
  for (const p of db.products.filter((x) => x.active)) {
    for (const s of p.sizes || []) if (s.stock <= db.settings.lowStock) low.push({ id: p.id, name: `${p.team ? p.team + ' ' : ''}${p.name}`, size: s.size, stock: s.stock });
  }
  return {
    counts: Object.fromEntries(Object.keys(STATUS).map((k) => [k, db.orders.filter((o) => o.status === k).length])),
    awaitingPayment: live.filter((o) => o.payment.status === 'unpaid' && o.payment.method === 'transfer').length,
    attention: db.orders.filter((o) => o.attention).length,
    revenueMonth: paid.filter((o) => o.createdAt.startsWith(month)).reduce((a, o) => a + o.total, 0),
    revenueAll: paid.reduce((a, o) => a + o.total, 0),
    ordersMonth: live.filter((o) => o.createdAt.startsWith(month)).length,
    lowStock: low.sort((a, b) => a.stock - b.stock).slice(0, 30),
    recent: db.orders.slice(-8).reverse().map(adminOrder),
    paymentsReady: paymentOptions(),
    emailReady: mailReady(),
    hasProducts: db.products.length,
  };
}

function adminSettings() {
  const s = db.settings;
  return {
    ...s,
    paystackKeySet: !!paystackKey(),
    paystackFromEnv: !!process.env.PAYSTACK_SECRET_KEY,
    paystackMode: /^sk_live_/.test(paystackKey()) ? 'live' : paystackKey() ? 'test' : '',
    smtpPassSet: !!db.secrets.smtpPass,
    states: D.STATES,
    webhookUrl: '/api/paystack/webhook',
  };
}

function updateSettings(b) {
  const s = db.settings;
  for (const k of ['storeName', 'tagline', 'phone', 'whatsapp', 'email', 'address', 'instagram']) if (b[k] !== undefined) s[k] = str(b[k], k === 'tagline' ? 200 : 150);
  if (!s.storeName) s.storeName = 'Keeetjersey';
  if (Array.isArray(b.categories)) s.categories = b.categories.map((c) => str(c, 40)).filter(Boolean).slice(0, 20);
  if (b.lowStock !== undefined) s.lowStock = int(b.lowStock, 0, 1000);
  if (b.preorder) s.preorder = { closes: /^\d{4}-\d{2}-\d{2}$/.test(String(b.preorder.closes || '')) ? b.preorder.closes : '' };
  if (b.printing) s.printing = { fee: int(b.printing.fee, 0, 1000000), maxName: int(b.printing.maxName, 3, 20) };
  if (b.payments) s.payments = { paystack: !!b.payments.paystack, transfer: !!b.payments.transfer, pod: false };
  if (b.bank) s.bank = { bankName: str(b.bank.bankName, 80), accountName: str(b.bank.accountName, 120), accountNumber: str(b.bank.accountNumber, 20).replace(/\s/g, '') };
  if (b.delivery) {
    const d = b.delivery;
    if (d.pickup) s.delivery.pickup = { enabled: !!d.pickup.enabled, address: str(d.pickup.address, 300) };
    if (d.days !== undefined) s.delivery.days = str(d.days, 60);
    if (Array.isArray(d.podStates)) s.delivery.podStates = d.podStates.filter((x) => D.STATES.includes(x));
    if (Array.isArray(d.states)) {
      s.delivery.states = D.STATES.map((state) => {
        const x = d.states.find((y) => y && y.state === state) || s.delivery.states.find((y) => y.state === state) || {};
        return { state, fee: int(x.fee, 0, 1000000), enabled: x.enabled !== false };
      });
    }
  }
  if (b.email) {
    const e = b.email;
    s.email = { host: str(e.host, 120), port: int(e.port, 1, 65535) || 587, user: str(e.user, 150), fromEmail: str(e.fromEmail, 150), fromName: str(e.fromName, 80), notifyTo: str(e.notifyTo, 150) };
    if (typeof e.pass === 'string' && e.pass) db.secrets.smtpPass = e.pass.slice(0, 300);
    if (e.clearPass) delete db.secrets.smtpPass;
  }
  if (typeof b.paystackKey === 'string' && b.paystackKey.trim()) {
    const k = b.paystackKey.trim();
    if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(k)) throw Object.assign(new Error('That does not look like a Paystack secret key (it starts with sk_test_ or sk_live_).'), { status: 400 });
    db.secrets.paystackKey = k;
  }
  if (b.clearPaystackKey) delete db.secrets.paystackKey;
}

function updateOrder(o, b, req) {
  const notes = [];
  if (b.adminNotes !== undefined) o.adminNotes = str(b.adminNotes, 3000);
  if (b.tracking !== undefined) o.tracking = str(b.tracking, 300);
  if (b.paymentStatus && ['unpaid', 'paid', 'refunded'].includes(b.paymentStatus) && b.paymentStatus !== o.payment.status) {
    o.payment.status = b.paymentStatus;
    if (b.paymentStatus === 'paid') o.payment.paidAt = now();
    notes.push(`Payment marked ${b.paymentStatus}.`);
    if (b.paymentStatus === 'paid' && o.status === 'pending' && !b.status) b.status = 'confirmed';
  }
  if (b.status && STATUS[b.status] && b.status !== o.status) {
    if (b.status === 'cancelled') release(o);
    else if (o.status === 'cancelled') {
      const problem = canReserve(o.items);
      if (problem) throw Object.assign(new Error('Cannot reopen this order: ' + problem.replace('Sorry, only', 'only')), { status: 409 });
      reserve(o);
    }
    o.status = b.status;
  }
  if (b.status || notes.length || b.message) {
    const msg = str(b.message, 1000);
    addHistory(o, o.status, [notes.join(' '), msg].filter(Boolean).join(' '), 'admin');
    if (msg) o.history[o.history.length - 1].public = true;
  }
  o.attention = b.attention === undefined ? o.attention && o.status === 'cancelled' && o.payment.status === 'paid' : !!b.attention;
  if (b.notify) {
    const msg = str(b.message, 1000);
    const lines = {
      confirmed: 'Your order has been confirmed and will be prepared shortly.',
      processing: 'Your order is being prepared.',
      shipped: o.delivery.method === 'pickup' ? `Your order is ready for pickup${db.settings.delivery.pickup.address ? ' at ' + db.settings.delivery.pickup.address : ''}.` : 'Your order is on its way to you.',
      delivered: o.delivery.method === 'pickup' ? 'Your order has been collected. Enjoy your jersey!' : 'Your order has been delivered. Enjoy your jersey!',
      cancelled: 'Your order has been cancelled. If you have already paid, we will be in touch about your refund.',
      pending: 'We have updated your order.',
    };
    o.link = o.link || orderLink(req, o);
    mailCustomer(o, `Order ${o.ref}: ${statusLabel(o)}`,
      `Hi ${o.customer.name},\n\n${lines[o.status]}${o.tracking ? `\n\nTracking / rider: ${o.tracking}` : ''}${msg ? `\n\n${msg}` : ''}\n\n${orderSummary(o)}`);
  }
}

function csv(rows) {
  const esc = (v) => {
    let s = v === undefined || v === null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
function ordersCsv() {
  const rows = [['Ref', 'Date', 'Status', 'Customer', 'Phone', 'Email', 'Delivery', 'State', 'City', 'Address', 'Items', 'Subtotal', 'Delivery fee', 'Total', 'Payment method', 'Payment status', 'Customer note']];
  for (const o of [...db.orders].reverse()) {
    rows.push([o.ref, o.createdAt.slice(0, 16).replace('T', ' '), statusLabel(o), o.customer.name, o.customer.phone, o.customer.email,
      o.delivery.method, o.delivery.state, o.delivery.city, o.delivery.address,
      o.items.map((i) => `${i.qty}x ${i.team} ${i.name} (${i.size})${i.print ? ` [${i.print.name} ${i.print.number}]` : ''}`).join('; '),
      o.subtotal, o.deliveryFee, o.total, PAY_LABEL[o.payment.method], o.payment.status, o.note]);
  }
  return csv(rows);
}

// -------------------------------------------------------------------- routes
async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  // On Vercel every /api/... request is rewritten to /api/index?__path=...; put the original path back.
  const fwd = url.searchParams.get('__path');
  const p = url.pathname === '/api/index' && fwd !== null ? '/api/' + fwd.replace(/^\/+/, '') : url.pathname;
  url.searchParams.delete('__path');
  const m = req.method;

  if (!p.startsWith('/api/')) {
    if (m !== 'GET' && m !== 'HEAD') return send(res, 405, 'Method not allowed');
    return serveStatic(req, res, p);
  }

  // ---- public
  if (p === '/api/store' && m === 'GET') return send(res, 200, storeInfo());
  if (p === '/api/orders' && m === 'POST') return createOrder(req, res);
  if (p === '/api/orders/find' && m === 'POST') {
    if (rateLimited(req, 30)) return send(res, 429, { error: 'Too many tries. Please wait a few minutes.' });
    const b = await readBody(req);
    expireUnpaid();
    const o = findOrderForCustomer(b);
    if (!o) return send(res, 404, { error: 'We could not find an order with that reference and email or phone number.' });
    if (o.payment.method === 'paystack' && o.payment.status === 'unpaid' && (o.payment.references || []).length && paystackKey()) {
      if (await verifyPaystack(o)) await save();
    }
    return send(res, 200, { order: publicOrder(o), token: o.token });
  }
  if (p === '/api/orders/pay' && m === 'POST') {
    const b = await readBody(req);
    const o = findOrderForCustomer(b);
    if (!o) return send(res, 404, { error: 'Order not found.' });
    if (o.payment.method !== 'paystack' || o.payment.status !== 'unpaid' || o.status !== 'pending') return send(res, 400, { error: 'This order cannot be paid online now.' });
    try {
      const payUrl = await startPaystack(req, o);
      await save();
      return send(res, 200, { payUrl });
    } catch (e) {
      console.error('Paystack initialize failed:', e.message);
      return send(res, 502, { error: 'The payment page could not be opened. Please try again in a moment.' });
    }
  }
  if (p === '/api/paystack/webhook' && m === 'POST') {
    const raw = await readRaw(req, 256 * 1024);
    const key = paystackKey();
    const sig = String(req.headers['x-paystack-signature'] || '');
    const good = key ? crypto.createHmac('sha512', key).update(raw).digest('hex') : '';
    if (!key || sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return send(res, 401, 'bad signature');
    let ev;
    try { ev = JSON.parse(raw.toString('utf8')); } catch { return send(res, 400, 'bad json'); }
    if (ev.event === 'charge.success' && ev.data) {
      const ref = String(ev.data.reference || '');
      const o = db.orders.find((x) => (x.payment.references || []).includes(ref));
      // double-check with Paystack rather than trusting the message body alone
      if (o) {
        try {
          const tx = await paystack('GET', '/transaction/verify/' + encodeURIComponent(ref));
          if (applyPaystackPayment(o, tx)) await save();
        } catch (e) { console.error('Webhook verify failed:', e.message); }
      }
    }
    return send(res, 200, 'ok');
  }

  // ---- admin sign-in
  if (p === '/api/admin/login' && m === 'POST') {
    const ip = clientIp(req);
    if (loginLocked(ip)) return send(res, 429, { error: 'Too many wrong passwords. Please wait 15 minutes and try again.' });
    const b = await readBody(req);
    if (!verifyPassword(str(b.password, 200), db.admin.passwordHash)) {
      loginFailed(ip);
      await save();
      return send(res, 401, { error: 'That password is not right.' });
    }
    delete db.loginGuard[ip];
    await save();
    return send(res, 200, { ok: true, mustChange: !!db.admin.mustChange }, { 'Set-Cookie': sessionCookie(req) });
  }
  if (p === '/api/admin/logout' && m === 'POST') {
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'kj_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  }

  if (!p.startsWith('/api/admin/')) return send(res, 404, { error: 'Not found', path: p });
  if (!signedIn(req)) return send(res, 401, { error: 'Please sign in.' });
  // only accept changes sent by the dashboard itself
  if (m !== 'GET' && req.headers['x-requested-with'] !== 'kj-admin') return send(res, 403, { error: 'Forbidden' });

  if (p === '/api/admin/me' && m === 'GET') return send(res, 200, { mustChange: !!db.admin.mustChange, storeName: db.settings.storeName });
  if (p === '/api/admin/password' && m === 'POST') {
    const b = await readBody(req);
    if (!verifyPassword(str(b.current, 200), db.admin.passwordHash)) return send(res, 400, { error: 'Your current password is not right.' });
    const pw = typeof b.password === 'string' ? b.password : '';
    if (pw.length < 12) return send(res, 400, { error: 'Use at least 12 characters for the new password.' });
    db.admin.passwordHash = hashPassword(pw);
    db.admin.mustChange = false;
    db.admin.sessionVersion = (db.admin.sessionVersion || 0) + 1; // signs out other devices
    if (!SERVERLESS) fs.rmSync(path.join(DATA_DIR, 'first-admin-password.txt'), { force: true });
    await save();
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req) });
  }
  if (p === '/api/admin/overview' && m === 'GET') return send(res, 200, overview());

  if (p === '/api/admin/orders' && m === 'GET') { expireUnpaid(); return send(res, 200, { orders: [...db.orders].reverse().map(adminOrder) }); }
  if (p === '/api/admin/orders.csv' && m === 'GET') {
    return send(res, 200, ordersCsv(), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="orders-${now().slice(0, 10)}.csv"` });
  }
  let mm = p.match(/^\/api\/admin\/orders\/([a-f0-9]+)$/);
  if (mm) {
    const o = db.orders.find((x) => x.id === mm[1]);
    if (!o) return send(res, 404, { error: 'Order not found.' });
    if (m === 'PATCH') {
      const b = await readBody(req);
      try { updateOrder(o, b, req); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      await save();
      return send(res, 200, { order: adminOrder(o) });
    }
    if (m === 'POST' && url.searchParams.get('action') === 'verify') {
      if (o.payment.method !== 'paystack') return send(res, 400, { error: 'Not a Paystack order.' });
      const ok = await verifyPaystack(o);
      if (ok) await save();
      return send(res, 200, { paid: o.payment.status === 'paid', order: adminOrder(o) });
    }
    if (m === 'DELETE') {
      if (o.status !== 'cancelled') return send(res, 400, { error: 'Cancel the order before deleting it.' });
      release(o);
      db.orders = db.orders.filter((x) => x !== o);
      await save();
      return send(res, 200, { ok: true });
    }
  }

  if (p === '/api/admin/products' && m === 'GET') return send(res, 200, { products: [...db.products].reverse(), categories: db.settings.categories });
  if (p === '/api/admin/products' && m === 'POST') {
    const b = await readBody(req, 4 * 1024 * 1024);
    const prod = cleanProduct(b);
    if (!prod.name || !prod.price) return send(res, 400, { error: 'A product needs a name and a price.' });
    if (!prod.sizes.length) return send(res, 400, { error: 'Add at least one size.' });
    db.products.push(prod);
    await save();
    return send(res, 200, { product: prod });
  }
  mm = p.match(/^\/api\/admin\/products\/([a-f0-9]+)$/);
  if (mm) {
    const i = db.products.findIndex((x) => x.id === mm[1]);
    if (i < 0) return send(res, 404, { error: 'Product not found.' });
    if (m === 'PUT') {
      const b = await readBody(req, 4 * 1024 * 1024);
      const prod = cleanProduct(b, db.products[i]);
      if (!prod.name || !prod.price) return send(res, 400, { error: 'A product needs a name and a price.' });
      if (!prod.sizes.length) return send(res, 400, { error: 'Add at least one size.' });
      db.products[i] = prod;
      await save();
      return send(res, 200, { product: prod });
    }
    if (m === 'DELETE') {
      db.products.splice(i, 1);
      await save();
      return send(res, 200, { ok: true });
    }
  }

  if (p === '/api/admin/settings' && m === 'GET') return send(res, 200, adminSettings());
  if (p === '/api/admin/settings' && m === 'PUT') {
    const b = await readBody(req);
    try { updateSettings(b); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    await save();
    return send(res, 200, adminSettings());
  }
  if (p === '/api/admin/test-email' && m === 'POST') {
    if (!mailReady()) return send(res, 400, { error: 'Fill in the email server and "from" address first, and save.' });
    const to = db.settings.email.notifyTo || db.settings.email.fromEmail;
    try {
      await sendMail({ ...db.settings.email, pass: db.secrets.smtpPass || '' }, { to, subject: `Test email from ${db.settings.storeName}`, text: 'If you can read this, order emails will work.' });
      return send(res, 200, { ok: true, to });
    } catch (e) {
      return send(res, 400, { error: 'Sending failed: ' + e.message });
    }
  }
  if (p === '/api/admin/test-paystack' && m === 'POST') {
    if (!paystackKey()) return send(res, 400, { error: 'Add your Paystack secret key first.' });
    try {
      await paystack('GET', '/transaction?perPage=1');
      return send(res, 200, { ok: true, mode: /^sk_live_/.test(paystackKey()) ? 'live' : 'test' });
    } catch (e) {
      return send(res, 400, { error: 'Paystack said: ' + e.message });
    }
  }

  return send(res, 404, { error: 'Not found' });
}

// ------------------------------------------------------------------- startup
let ready = initDb();
ready.catch(() => {});
let lastInitTry = Date.now();

async function settle() {
  while (mailBusy || mailQueue.length) await new Promise((r) => setTimeout(r, 25));
  await store.flushNow();
}

let inflight = 0;
async function handler(req, res) {
  try {
    await ready;
  } catch (e) {
    console.error('Could not load data:', e.message);
    if (Date.now() - lastInitTry > 5000) { lastInitTry = Date.now(); ready = initDb(); ready.catch(() => {}); }
    return send(res, 500, { error: 'The store could not load its data. Check the database settings.' });
  }
  if (SERVERLESS) {
    const q = new URL(req.url || '/', 'http://x');
    const p = q.searchParams.get('__path') !== null ? '/api/' + q.searchParams.get('__path') : q.pathname;
    const needsFresh = req.method !== 'GET' || p.startsWith('/api/admin/') || Date.now() - lastLoad > 3000;
    inflight++;
    if (store.name === 'Supabase' && inflight === 1 && needsFresh) await reloadDb();
    const end = res.end.bind(res);
    let ending = false;
    res.end = (...args) => {
      if (ending) return res;
      ending = true;
      settle().catch((e) => console.error('Could not finish saving:', e.message)).finally(() => { inflight--; end(...args); });
      return res;
    };
  }
  try {
    await route(req, res);
  } catch (err) {
    if (!res.headersSent) {
      const msg = err.message === 'bad json' ? 'Invalid request' : err.message === 'too large' ? 'That is too large. Try smaller photos.' : 'Something went wrong';
      send(res, 400, { error: msg });
    }
    if (!['bad json', 'too large'].includes(err.message)) console.error(err);
  }
}

module.exports = handler;

if (require.main === module) {
  ready.then(() => {
    http.createServer(handler).listen(PORT, () => {
      console.log(`${db.settings.storeName} running at http://localhost:${PORT}  (data: ${store.name})`);
      console.log(`Admin dashboard:  http://localhost:${PORT}/admin`);
    });
  }).catch((e) => {
    console.error('Could not load data:', e.message);
    process.exit(1);
  });
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, async () => {
      try { await store.flushNow(); } finally { process.exit(0); }
    });
  }
}
