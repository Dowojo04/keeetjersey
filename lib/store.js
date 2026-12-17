// Where Keeetjersey keeps its data.
//
// - With SUPABASE_URL and SUPABASE_SERVICE_KEY set, everything is stored in Supabase (Postgres),
//   in one table called "records" (see README for the SQL that creates it).
// - Without them, everything is stored in data/db.json as before.
//
// The server keeps a copy of the data in memory and calls save() after every change.
// For Supabase, save() works out which records changed since the last save and sends only those.
// This suits one always-on server (local, Render, Railway, a VPS). It is not built for
// serverless hosts that run many copies at once.
'use strict';

const fs = require('fs');

const TABLE = 'records';
const key = (c, id) => c + '\u0000' + id;

function supabaseStore({ url, serviceKey }) {
  const base = url.replace(/\/+$/, '') + '/rest/v1/' + TABLE;
  const headers = { apikey: serviceKey, 'Content-Type': 'application/json' };
  // Legacy service_role keys are JWTs and also go in Authorization. New sb_secret_ keys only go in apikey.
  if (!serviceKey.startsWith('sb_')) headers.Authorization = 'Bearer ' + serviceKey;

  async function call(method, query = '', body, extra = {}) {
    const r = await fetch(base + query, { method, headers: { ...headers, ...extra }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      let msg = text;
      try { msg = JSON.parse(text).message || text; } catch { /* keep text */ }
      if (/relation .* does not exist|Could not find the table/i.test(msg)) msg = `The "${TABLE}" table does not exist yet. Run the SQL from the README in Supabase's SQL Editor.`;
      throw new Error(`Supabase ${method} failed (${r.status}): ${msg}`.slice(0, 400));
    }
    return method === 'GET' ? r.json() : null;
  }

  let synced = new Map(); // key -> JSON string last saved to Supabase
  let chain = Promise.resolve();
  let retryTimer = null;
  let current = null;

  function flatten(db) {
    const out = new Map();
    // remember every list's name, so empty lists (e.g. no registrations yet) come back as []
    const lists = Object.keys(db).filter((c) => Array.isArray(db[c])).sort();
    out.set(key('meta', '_lists'), { collection: 'meta', id: '_lists', data: { names: lists } });
    for (const [c, v] of Object.entries(db)) {
      if (Array.isArray(v)) {
        for (const item of v) if (item && item.id) out.set(key(c, String(item.id)), { collection: c, id: String(item.id), data: item });
      } else if (v && typeof v === 'object') {
        out.set(key('meta', c), { collection: 'meta', id: c, data: v });
      }
    }
    return out;
  }

  async function flush() {
    const now = flatten(current);
    const upserts = [];
    const strings = new Map();
    for (const [k, rec] of now) {
      const s = JSON.stringify(rec.data);
      strings.set(k, s);
      if (synced.get(k) !== s) upserts.push(rec);
    }
    const deletes = {};
    for (const k of synced.keys()) {
      if (!now.has(k)) {
        const [c, id] = k.split('\u0000');
        (deletes[c] = deletes[c] || []).push(id);
      }
    }
    for (let i = 0; i < upserts.length; i += 500) {
      await call('POST', '?on_conflict=collection,id', upserts.slice(i, i + 500).map((r) => ({ ...r, updated_at: new Date().toISOString() })),
        { Prefer: 'resolution=merge-duplicates,return=minimal' });
    }
    for (const [c, ids] of Object.entries(deletes)) {
      for (let i = 0; i < ids.length; i += 200) {
        const list = ids.slice(i, i + 200).map((id) => '"' + id.replace(/"/g, '') + '"').join(',');
        await call('DELETE', `?collection=eq.${encodeURIComponent(c)}&id=in.(${encodeURIComponent(list)})`, null, { Prefer: 'return=minimal' });
      }
    }
    synced = strings;
  }

  function save(db) {
    current = db;
    chain = chain.then(flush).catch((e) => {
      console.error('Could not save to Supabase, will retry in 10 seconds:', e.message);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => save(current), 10000);
    });
    return chain;
  }

  async function load() {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const page = await call('GET', `?select=collection,id,data&order=collection.asc,id.asc&limit=1000&offset=${offset}`);
      rows.push(...page);
      if (page.length < 1000) break;
    }
    if (!rows.length) return null; // empty database
    const db = {};
    let lists = [];
    for (const r of rows) {
      if (r.collection === 'meta' && r.id === '_lists') lists = r.data.names || [];
      else if (r.collection === 'meta') db[r.id] = r.data;
      else (db[r.collection] = db[r.collection] || []).push(r.data);
    }
    for (const c of lists) if (!db[c]) db[c] = [];
    // keep the same order as before (oldest first)
    for (const v of Object.values(db)) {
      if (Array.isArray(v)) v.sort((a, b) => String(a.createdAt || a.at || '').localeCompare(String(b.createdAt || b.at || '')));
    }
    synced = new Map([...flatten(db)].map(([k, rec]) => [k, JSON.stringify(rec.data)]));
    return db;
  }

  return { name: 'Supabase', load, save, flushNow: () => chain };
}

function fileStore(file) {
  return {
    name: 'local file ' + file,
    async load() { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null; },
    save(db) {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
      fs.renameSync(tmp, file);
      return Promise.resolve();
    },
    flushNow: () => Promise.resolve(),
  };
}

module.exports = { supabaseStore, fileStore };
