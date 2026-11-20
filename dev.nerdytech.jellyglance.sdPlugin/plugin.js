'use strict';
/*
 * JellyGlance plugin for OpenDeck / Stream Deck (OpenAction + Stream Deck SDK v2 protocol).
 *
 * Polls JellyGlance widget routes (GET, header x-api-token) and shows them on keys. The widget
 * response shapes are not documented, so nothing here assumes one: every response is flattened
 * into fields (numbers, booleans, short strings, lists) that a press cycles through, and the
 * settings panel lets you pin any field. Zero dependencies.
 */

const http = require('http');
const https = require('https');
const { URL } = require('url');
const { openSocket } = require('./ws.js');
const render_ = require('./render.js');
const CAT = require('./catalogue.js');

const PREFIX = 'dev.nerdytech.jellyglance.';
const BYUUID = new Map(CAT.map((c) => [PREFIX + c.id, c]));
const HIST_LEN = render_.HIST_LEN;

// ---------------------------------------------------------------- launch args
const argv = {};
for (let i = 2; i < process.argv.length; i += 2) argv[process.argv[i].replace(/^-+/, '')] = process.argv[i + 1];
const PORT = Number(argv.port);
const PLUGIN_UUID = argv.pluginUUID;
const REGISTER_EVENT = argv.registerEvent || 'registerPlugin';

// ---------------------------------------------------------------------- consts
const COLORS = { warn: '#e08a00', alert: '#d93636', err: '#3b3f47', na: '#555b66', flash: '#7a1212' };
const FLASH_MS = 8000;
const PAGE_RETURN_MS = 10000;
const HOLD_STOP_MS = 1200;
const HOLD_OPEN_MS = 600;
const MAX_PAGES = 48;
const MAX_FIELDS = 80;

// ----------------------------------------------------------------------- state
let ws = null;
let globalLoaded = false;
let globalSettings = { baseUrl: '', apiKey: '', interval: 30, insecure: false, hostText: false };
const contexts = new Map(); // context -> { action, cat, settings, page, last, prevState, ... }
const routes = new Map(); // route -> { at, ok, error, data, flat, hist }
let piTarget = null;
let timer = null;
let inflight = null;
let flashPhase = false;
let flashTimer = null;

function send(obj) { if (ws) ws.send(JSON.stringify(obj)); }
function log(msg) { console.log(msg); send({ event: 'logMessage', payload: { message: String(msg) } }); }
function coded(code, message) { const e = new Error(message || code); e.code = code; return e; }

function baseUrl() { return String(globalSettings.baseUrl || '').trim().replace(/\/+$/, ''); }
function intervalMs() { return Math.min(3600, Math.max(10, Number(globalSettings.interval) || 30)) * 1000; }
function normRoute(r) {
  r = String(r || '').trim();
  if (!r) return '';
  return r.startsWith('/') ? r : '/' + r;
}
function routeOf(ctx) { return normRoute(ctx.settings.route) || ctx.cat.route || ''; }
function short(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// ------------------------------------------------------------------------ http
function httpReq(method, urlStr, headers, body, insecure, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(coded('EBADURL', 'Invalid URL')); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(coded('EBADURL', 'Invalid URL'));
    const lib = u.protocol === 'https:' ? https : http;
    const h = Object.assign({}, headers);
    if (body) h['Content-Length'] = Buffer.byteLength(body);
    const req = lib.request(u, { method, headers: h, rejectUnauthorized: !insecure, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(coded('ETIMEDOUT', 'Timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function authHeaders() {
  const headers = { 'User-Agent': 'opendeck-jellyglance/0.1', Accept: 'application/json' };
  const key = String(globalSettings.apiKey || '').trim();
  if (key) headers['x-api-token'] = key;
  return headers;
}

async function fetchRoute(route) {
  const base = baseUrl();
  if (!base) throw coded('ENOTCONF', 'not configured');
  const res = await httpReq('GET', base + route, authHeaders(), null, !!globalSettings.insecure, 8000);
  if (res.status === 401 || res.status === 403) throw coded('EAUTH', 'auth');
  if (res.status === 404) throw coded('EMISSING', '404');
  if (res.status === 503) throw coded('EUNAVAIL', '503');
  if (res.status < 200 || res.status >= 300) throw coded('EHTTP', 'HTTP ' + res.status);
  try { return JSON.parse(res.body); } catch (e) { throw coded('EJSON', 'not json'); }
}

function classifyError(e) {
  const code = e && e.code;
  if (code === 'EAUTH') return { short: 'AUTH', long: 'Authentication failed: check the API key.', caption: 'CHECK API KEY' };
  if (code === 'EMISSING') return { short: 'MISSING', long: 'Route not found: check the URL and your JellyGlance version.', caption: 'CHECK URL/VERSION' };
  if (code === 'EUNAVAIL') return { short: 'UNAVAIL', long: 'JellyGlance could not load that widget (503).', caption: 'WIDGET FAILED' };
  if (code === 'EJSON') return { short: 'NO JSON', long: 'The response was not JSON: check the URL points at JellyGlance.', caption: 'CHECK URL' };
  if (code === 'EBADURL') return { short: 'URL', long: 'Invalid base URL (include http:// or https://).', caption: 'CHECK URL' };
  if (code === 'ENOTCONF') return { short: 'SETUP', long: 'Not configured yet: enter the JellyGlance URL.', caption: 'OPEN KEY SETTINGS' };
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(String(code))) return { short: 'TLS', long: 'TLS certificate error: enable "Allow self-signed certificate" if this is expected.', caption: 'CERT ERROR' };
  if (code === 'ETIMEDOUT') return { short: 'TIMEOUT', long: 'Timed out reaching JellyGlance.', caption: 'NO RESPONSE' };
  if (['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET'].includes(code)) return { short: 'OFFLINE', long: "Can't reach JellyGlance (" + code + ')', caption: 'UNREACHABLE' };
  return { short: 'ERROR', long: (e && e.message) || 'Unknown error', caption: 'SEE LOG' };
}

// ------------------------------------------------------ response -> fields model
function lastKey(path) { return path.split('.').pop() || ''; }

function flatten(data) {
  const leaves = [], lists = [];
  const full = () => leaves.length + lists.length >= MAX_FIELDS;
  function walk(v, path, depth) {
    if (full()) return;
    if (Array.isArray(v)) { lists.push({ path, key: lastKey(path), items: v }); return; }
    if (v && typeof v === 'object') {
      if (depth >= 3) return;
      for (const [k, val] of Object.entries(v)) walk(val, path ? path + '.' + k : k, depth + 1);
      return;
    }
    if (v === null || v === undefined) return;
    const t = typeof v;
    if (t === 'number' && Number.isFinite(v)) leaves.push({ path, key: lastKey(path), type: 'num', value: v });
    else if (t === 'boolean') leaves.push({ path, key: lastKey(path), type: 'bool', value: v });
    else if (t === 'string' && v.length > 0 && v.length <= 24) leaves.push({ path, key: lastKey(path), type: 'str', value: v });
  }
  walk(data, '', 0);
  return { leaves, lists };
}

function getPath(obj, path) {
  let v = obj;
  for (const part of String(path).split('.')) {
    if (v === null || v === undefined || typeof v !== 'object') return undefined;
    v = v[part];
  }
  return v;
}
function getCI(obj, k) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (k in obj) return obj[k];
  const lk = k.toLowerCase();
  for (const kk of Object.keys(obj)) if (kk.toLowerCase() === lk) return obj[kk];
  return undefined;
}

const META_KEY = /^(updatedat|generatedat|timestamp|createdat|jellyglance|ts)$/i;
const BAD_KEY = /(error|fail|stalled|missing|unmatched|issue|offline|down)/i;
const HARD_BAD_KEY = /(error|fail|offline|down)/i;
const GOOD_BOOL = /(ok|healthy|online|reachable|connected|success)$|^(up|enabled)$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function leafPage(l) {
  return { id: 'f:' + l.path, kind: 'field', path: l.path, key: l.path.split('.').slice(-2).join(' '), rawKey: l.key, type: l.type, value: l.value, num: l.type === 'num' ? l.value : undefined, bool: l.type === 'bool' ? l.value : undefined };
}
function listPage(L, cat) {
  const generic = !L.key || /^(items|rows|data|list|results|entries)$/i.test(L.key);
  return { id: 'l:' + L.path, kind: 'list', path: L.path, key: generic ? (cat.noun || 'items') : L.key, rawKey: L.key, type: 'num', value: L.items.length, num: L.items.length, isList: true };
}

function pickMain(flat, cat) {
  const pats = (cat.main || []).map((p) => new RegExp(p, 'i'));
  for (const re of pats) {
    const l = flat.leaves.find((x) => re.test(x.key) && !META_KEY.test(x.key) && (x.type === 'num' || x.type === 'bool'));
    if (l) return leafPage(l);
    const s = flat.leaves.find((x) => re.test(x.key) && !META_KEY.test(x.key));
    if (s) return leafPage(s);
    const li = flat.lists.find((x) => re.test(x.key));
    if (li) return listPage(li, cat);
  }
  const n = flat.leaves.find((x) => x.type === 'num' && !META_KEY.test(x.key));
  if (n) return leafPage(n);
  if (flat.lists.length) return listPage(flat.lists[0], cat);
  const any = flat.leaves.find((x) => !META_KEY.test(x.key));
  return any ? leafPage(any) : null;
}

function findPinned(flat, field, cat) {
  if (!field) return null;
  if (field.endsWith('[]')) {
    const p = field.slice(0, -2);
    const L = flat.lists.find((x) => x.path === p);
    return L ? listPage(L, cat) : null;
  }
  const l = flat.leaves.find((x) => x.path === field);
  return l ? leafPage(l) : null;
}

const TITLE_KEYS = ['title', 'name', 'itemName', 'item', 'series', 'seriesName', 'label', 'displayName', 'path', 'id'];
const USER_KEYS = ['userName', 'user', 'username'];
const DEVICE_KEYS = ['deviceName', 'device', 'client'];
const PROGRESS_KEYS = ['progress', 'percent', 'percentage', 'playedPercentage'];

function pickStr(obj, keys) {
  for (const k of keys) {
    const v = getCI(obj, k);
    if (typeof v === 'string' && v) return v;
    if (typeof v === 'number') return String(v);
  }
  return '';
}
function itemText(item, keys, override) {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string' || typeof item === 'number') return String(item);
  if (typeof item !== 'object') return '';
  if (override) { const v = getPath(item, override); return v === undefined || v === null || typeof v === 'object' ? '' : String(v); }
  const direct = pickStr(item, keys);
  if (direct) return direct;
  for (const val of Object.values(item)) {
    if (val && typeof val === 'object' && !Array.isArray(val)) { const t = pickStr(val, keys); if (t) return t; }
  }
  return '';
}
function itemSub(item) {
  if (!item || typeof item !== 'object') return '';
  const user = itemText(item, USER_KEYS);
  const device = itemText(item, DEVICE_KEYS);
  let prog = '';
  for (const k of PROGRESS_KEYS) {
    const v = getCI(item, k);
    if (typeof v === 'number' && Number.isFinite(v)) { prog = Math.round(v <= 1 ? v * 100 : v) + '%'; break; }
  }
  return [user, device || prog].filter(Boolean).join(' - ');
}
function sessionIdOf(item) {
  if (!item || typeof item !== 'object') return '';
  for (const k of ['sessionId', 'SessionId', 'id', 'Id']) if (item[k] !== undefined && item[k] !== null && item[k] !== '') return String(item[k]);
  return '';
}

function buildPages(entry, s, cat) {
  const flat = entry.flat;
  const pages = [];
  const used = new Set();
  const add = (p) => { if (p && !used.has(p.id) && pages.length < MAX_PAGES) { used.add(p.id); pages.push(p); } };
  const itemPages = (L) => L.items.slice(0, 8).forEach((item, idx) => add({ id: 'i:' + L.path + ':' + idx, kind: 'item', item, idx, key: L.key, listKey: L.key }));

  if (cat.itemsOnly) {
    if (flat.lists.length) itemPages(flat.lists[0]);
    return pages;
  }
  const pinned = findPinned(flat, s.field, cat);
  const main = pinned || pickMain(flat, cat);
  if (main) { main.isMain = true; add(main); }
  const metas = [];
  for (const l of flat.leaves) { if (META_KEY.test(l.key)) metas.push(l); else add(leafPage(l)); }
  for (const L of flat.lists) add(listPage(L, cat));
  for (const L of flat.lists.slice(0, 2)) itemPages(L);
  for (const l of metas) add(leafPage(l));
  return pages;
}

// ----------------------------------------------------------------- formatting
function trim1(x) { return String(Math.round(x * 10) / 10); }
function fmtBytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let v = Math.abs(n);
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (n < 0 ? '-' : '') + (i > 1 ? v.toFixed(1) : String(Math.round(v))) + ' ' + u[i];
}
function fmtNum(n, key, unit) {
  let s;
  if (/bytes?$/i.test(key) && Math.abs(n) >= 1024) s = fmtBytes(n);
  else if (Number.isInteger(n)) {
    const a = Math.abs(n);
    if (a >= 1e6) s = trim1(n / 1e6) + 'M';
    else if (a >= 1e4) s = trim1(n / 1e3) + 'K';
    else s = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  } else s = Math.abs(n) >= 100 ? String(Math.round(n)) : trim1(n);
  if (/(percent|pct)/i.test(key) && !unit) s += '%';
  if (unit) s += (unit.startsWith('%') ? '' : ' ') + unit;
  return s;
}
function fmtStr(v) {
  if (ISO.test(v)) {
    const t = Date.parse(v);
    if (Number.isFinite(t)) {
      const diff = Math.round((t - Date.now()) / 1000);
      const a = Math.abs(diff);
      const span = a < 60 ? 'NOW' : a < 3600 ? Math.round(a / 60) + 'M' : a < 86400 ? Math.round(a / 3600) + 'H' : Math.round(a / 86400) + 'D';
      return span === 'NOW' ? span : diff < 0 ? span + ' AGO' : 'IN ' + span;
    }
  }
  return v;
}
function humanize(key) {
  return String(key || '').replace(/\[\]/g, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').trim();
}

// ------------------------------------------------------------- state and specs
function numOrNull(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function pageState(p, s, cat) {
  if (p.kind === 'item') return 'ok';
  if (typeof p.num === 'number') {
    const a = numOrNull(s.alertAt), w = numOrNull(s.warnAt);
    const below = s.compare === 'lte';
    const hit = (t) => (below ? p.num <= t : p.num >= t);
    if (a !== null && hit(a)) return 'alert';
    if (w !== null && hit(w)) return 'warn';
    if (a === null && w === null) {
      if (BAD_KEY.test(p.rawKey || '') && p.num > 0) return HARD_BAD_KEY.test(p.rawKey) ? 'alert' : 'warn';
      if (cat.warnPositive && p.isMain && p.num > 0) return 'warn';
    }
    return 'ok';
  }
  if (typeof p.bool === 'boolean') {
    if (GOOD_BOOL.test(p.rawKey || '')) return p.bool ? 'ok' : 'alert';
    if (BAD_KEY.test(p.rawKey || '')) return p.bool ? 'alert' : 'ok';
    return 'ok';
  }
  if (typeof p.value === 'string') {
    if (/^(error|failed|down|offline|critical)$/i.test(p.value)) return 'alert';
    if (/^(warn|warning|degraded|pending|stalled)$/i.test(p.value)) return 'warn';
  }
  return 'ok';
}

function setupSpec(cat) {
  return { color: COLORS.err, icon: 'na', name: 'JELLYGLANCE', value: 'SET UP', caption: 'OPEN KEY SETTINGS', title: 'Set up\nin key\nsettings', cat };
}

function describe(ctx) {
  const s = ctx.settings, cat = ctx.cat;
  const label = String(s.label || '').trim() || cat.name;
  const nm = short(label, 16);
  if (!baseUrl()) return setupSpec(cat);
  const route = routeOf(ctx);
  if (!route) return { color: COLORS.na, icon: cat.icon, name: label, value: 'ROUTE?', caption: 'SET IT IN SETTINGS', title: nm + '\nSet a route' };
  const entry = routes.get(route);
  if (!entry || !entry.at) return { color: COLORS.na, icon: cat.icon, name: label, value: '...', caption: 'LOADING', title: nm + '\n…' };
  if (!entry.ok) return { color: COLORS.err, icon: 'err', name: label, value: entry.error.short, caption: entry.error.caption, title: nm + '\n' + entry.error.short, state: undefined };

  const pages = buildPages(entry, s, cat);
  if (pages.length === 0) {
    if (cat.hold) return { color: COLORS.na, icon: cat.icon, name: label, value: 'NONE', caption: 'NO STREAMS', title: nm + '\nNONE', state: 'ok' };
    return { color: COLORS.na, icon: cat.icon, name: label, value: 'EMPTY', caption: 'NO DATA', title: nm + '\nEMPTY' };
  }
  const idx = (ctx.page || 0) % pages.length;
  const p = pages[idx];
  const pageTag = pages.length > 1 ? idx + 1 + '/' + pages.length : '';
  const unit = String(s.unit || '').trim();
  let value, caption, state;

  if (p.kind === 'item') {
    value = itemText(p.item, TITLE_KEYS, String(s.itemTitle || '').trim()) || '#' + (p.idx + 1);
    caption = cat.hold ? 'HOLD TO STOP' : itemSub(p.item) || humanize(p.listKey || cat.noun || 'item');
    state = 'ok';
  } else {
    if (typeof p.num === 'number') value = fmtNum(p.num, p.rawKey || '', unit);
    else if (typeof p.bool === 'boolean') value = GOOD_BOOL.test(p.rawKey || '') ? (p.bool ? 'OK' : 'FAIL') : p.bool ? 'YES' : 'NO';
    else value = fmtStr(String(p.value)) + (unit ? ' ' + unit : '');
    caption = humanize(p.key);
    state = pageState(p, s, cat);
  }
  value = String(value);
  const color = state === 'alert' ? COLORS.alert : state === 'warn' ? COLORS.warn : cat.color;
  let spark;
  if (s.trend !== false && typeof p.num === 'number') {
    const h = entry.hist.get(p.path + (p.isList ? '[]' : ''));
    if (h && h.length > 1) spark = h;
  }
  return { color, icon: cat.icon, name: label, value, caption, page: pageTag, state, spark, title: nm + '\n' + value + (caption ? '\n' + caption : '') };
}

// ------------------------------------------------------------------- rendering
function startFlash(context, ctx) {
  ctx.flashUntil = Date.now() + FLASH_MS;
  send({ event: 'showAlert', context });
  if (flashTimer) return;
  flashTimer = setInterval(() => {
    flashPhase = !flashPhase;
    const now = Date.now();
    let any = false;
    for (const x of contexts.values()) if (x.flashUntil && now < x.flashUntil) any = true;
    renderAll();
    if (!any) {
      clearInterval(flashTimer);
      flashTimer = null;
      flashPhase = false;
      renderAll();
    }
  }, 500);
}

function render(context) {
  const ctx = contexts.get(context);
  if (!ctx) return;
  const d = describe(ctx);
  if (d.state !== undefined) {
    if (ctx.prevState !== undefined && d.state === 'alert' && ctx.prevState !== 'alert' && ctx.settings.flash !== false) startFlash(context, ctx);
    ctx.prevState = d.state;
  }
  let color = d.color;
  if (ctx.flashUntil && Date.now() < ctx.flashUntil) { if (flashPhase) color = COLORS.flash; }
  else ctx.flashUntil = 0;
  const hostText = !!globalSettings.hostText;
  const sig = [color, hostText ? 'h' : 'i', d.icon, d.name, d.value, d.caption, d.page, d.title, d.spark ? d.spark.join(',') : ''].join('|');
  if (ctx.last === sig) return;
  ctx.last = sig;
  const spec = { color, icon: d.icon, name: d.name, value: d.value, caption: d.caption, page: d.page, spark: d.spark, minimal: hostText };
  send({ event: 'setImage', context, payload: { image: render_.keyPngDataUri(spec), target: 0 } });
  send({ event: 'setTitle', context, payload: { title: hostText ? d.title : '', target: 0 } });
}
function renderAll() { for (const c of contexts.keys()) render(c); }

// --------------------------------------------------------------------- polling
function pushHist(entry, path, v) {
  let arr = entry.hist.get(path);
  if (!arr) {
    if (entry.hist.size >= MAX_FIELDS) return;
    arr = [];
    entry.hist.set(path, arr);
  }
  arr.push(v);
  if (arr.length > HIST_LEN) arr.shift();
}

function activeRoutes() {
  const set = new Set();
  for (const ctx of contexts.values()) { const r = routeOf(ctx); if (r) set.add(r); }
  return set;
}

function pollNow() {
  if (inflight) return inflight;
  clearTimeout(timer);
  inflight = (async () => {
    try {
      const wanted = [...activeRoutes()];
      for (const r of [...routes.keys()]) if (!wanted.includes(r)) routes.delete(r);
      await Promise.all(wanted.map(async (route) => {
        const old = routes.get(route);
        const hist = old ? old.hist : new Map();
        try {
          const data = await fetchRoute(route);
          const flat = flatten(data);
          const entry = { at: Date.now(), ok: true, error: null, data, flat, hist };
          for (const l of flat.leaves) if (l.type === 'num') pushHist(entry, l.path, l.value);
          for (const L of flat.lists) pushHist(entry, L.path + '[]', L.items.length);
          routes.set(route, entry);
        } catch (e) {
          const c = classifyError(e);
          if (c.short !== 'SETUP') log('JellyGlance poll failed for ' + route + ': ' + c.long);
          routes.set(route, { at: Date.now(), ok: false, error: c, data: null, flat: { leaves: [], lists: [] }, hist });
        }
      }));
    } finally {
      inflight = null;
      renderAll();
      pushStatusToPI();
      if (contexts.size > 0) timer = setTimeout(pollNow, intervalMs());
    }
  })();
  return inflight;
}

// ------------------------------------------------------------ Property Inspector
function listFields(entry) {
  const out = [];
  for (const l of entry.flat.leaves) {
    if (!l.path) continue;
    out.push({ path: l.path, kind: l.type, sample: l.type === 'str' ? fmtStr(l.value) : String(l.value) });
  }
  for (const L of entry.flat.lists) out.push({ path: (L.path || '') + '[]', kind: 'list', sample: L.items.length + ' item(s)' });
  return out;
}

function pushStatusToPI() {
  if (!piTarget) return;
  const ctx = contexts.get(piTarget.context);
  const route = ctx ? routeOf(ctx) : '';
  const entry = route ? routes.get(route) : null;
  const polled = !!(entry && entry.at);
  const ok = !!(entry && entry.ok);
  const fields = ok ? listFields(entry) : [];
  const message = ok
    ? 'Connected. ' + fields.length + ' field(s) found in ' + route + '.'
    : entry && entry.error ? entry.error.long : !route ? 'Choose or enter a route first.' : 'Not checked yet.';
  send({ event: 'sendToPropertyInspector', action: piTarget.action, context: piTarget.context, payload: { cmd: 'status', ok, polled, message, route, fields } });
}

// ---------------------------------------------------------------------- actions
function openDash() {
  if (baseUrl()) send({ event: 'openUrl', payload: { url: baseUrl() + '/' } });
}

function nextPage(context) {
  const ctx = contexts.get(context);
  if (!ctx) return;
  ctx.page = (ctx.page || 0) + 1;
  clearTimeout(ctx.pageTimer);
  ctx.pageTimer = setTimeout(() => { ctx.page = 0; render(context); }, PAGE_RETURN_MS);
  render(context);
}

async function stopSession(context) {
  const ctx = contexts.get(context);
  if (!ctx) return;
  const entry = routes.get(routeOf(ctx));
  if (!entry || !entry.ok) { send({ event: 'showAlert', context }); return; }
  const pages = buildPages(entry, ctx.settings, ctx.cat);
  const p = pages.length ? pages[(ctx.page || 0) % pages.length] : null;
  const id = p && p.kind === 'item' ? sessionIdOf(p.item) : '';
  if (!id) { log('Stop stream: no stream selected or no session id found.'); send({ event: 'showAlert', context }); return; }
  try {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders());
    const res = await httpReq('POST', baseUrl() + '/api/widgets/sessions/stop', headers, JSON.stringify({ sessionId: id }), !!globalSettings.insecure, 8000);
    if (res.status >= 200 && res.status < 300) { send({ event: 'showOk', context }); pollNow(); }
    else { log('Stop stream failed: HTTP ' + res.status + (res.status === 403 ? ' (the API key needs widgets-write or full access)' : '')); send({ event: 'showAlert', context }); }
  } catch (e) {
    log('Stop stream failed: ' + classifyError(e).long);
    send({ event: 'showAlert', context });
  }
}

// -------------------------------------------------------------- event handling
function applyGlobal(s) {
  globalSettings = Object.assign({ baseUrl: '', apiKey: '', interval: 30, insecure: false, hostText: false }, s || {});
  globalLoaded = true;
  if (contexts.size > 0) pollNow();
}

function clearCtxTimers(ctx) {
  clearTimeout(ctx.pageTimer);
  clearTimeout(ctx.pressTimer);
}

function handle(msg) {
  switch (msg.event) {
    case 'didReceiveGlobalSettings':
      applyGlobal(msg.payload && msg.payload.settings);
      break;
    case 'willAppear': {
      const cat = BYUUID.get(msg.action);
      if (!cat) break;
      contexts.set(msg.context, { action: msg.action, cat, settings: (msg.payload && msg.payload.settings) || {}, page: 0, last: null });
      render(msg.context);
      if (globalLoaded) {
        const r = routeOf(contexts.get(msg.context));
        const e = r ? routes.get(r) : null;
        if (!e || Date.now() - e.at > 5000) pollNow();
        else if (!timer) timer = setTimeout(pollNow, intervalMs());
      }
      break;
    }
    case 'willDisappear': {
      const ctx = contexts.get(msg.context);
      if (ctx) clearCtxTimers(ctx);
      contexts.delete(msg.context);
      if (contexts.size === 0) { clearTimeout(timer); timer = null; }
      break;
    }
    case 'didReceiveSettings': {
      const ctx = contexts.get(msg.context);
      if (!ctx) break;
      const before = routeOf(ctx);
      ctx.settings = (msg.payload && msg.payload.settings) || {};
      ctx.page = 0;
      render(msg.context);
      const after = routeOf(ctx);
      if (after && after !== before && globalLoaded) pollNow();
      break;
    }
    case 'keyDown': {
      const ctx = contexts.get(msg.context);
      if (!ctx) break;
      const mode = ctx.cat.hold ? 'hold' : ctx.settings.onPress || 'cycle';
      if (mode === 'open') { openDash(); break; }
      if (mode === 'refresh') { pollNow().then(() => send({ event: 'showOk', context: msg.context })); break; }
      ctx.pressing = true;
      clearTimeout(ctx.pressTimer);
      ctx.pressTimer = setTimeout(() => {
        ctx.pressTimer = null;
        if (mode === 'hold') stopSession(msg.context); else openDash();
      }, mode === 'hold' ? HOLD_STOP_MS : HOLD_OPEN_MS);
      break;
    }
    case 'keyUp': {
      const ctx = contexts.get(msg.context);
      if (!ctx || !ctx.pressing) break;
      ctx.pressing = false;
      if (ctx.pressTimer) {
        clearTimeout(ctx.pressTimer);
        ctx.pressTimer = null;
        nextPage(msg.context);
      }
      break;
    }
    case 'propertyInspectorDidAppear':
      piTarget = { action: msg.action, context: msg.context };
      pushStatusToPI();
      break;
    case 'propertyInspectorDidDisappear':
      if (piTarget && piTarget.context === msg.context) piTarget = null;
      break;
    case 'sendToPlugin': {
      piTarget = { action: msg.action, context: msg.context };
      const cmd = msg.payload && msg.payload.cmd;
      if (cmd === 'reload') send({ event: 'getGlobalSettings', context: PLUGIN_UUID });
      else if (cmd === 'test') pollNow();
      else pushStatusToPI();
      break;
    }
    default:
      break;
  }
}

// ----------------------------------------------------------------------- start
if (!PORT || !PLUGIN_UUID) {
  console.error('Usage: node plugin.js -port <port> -pluginUUID <uuid> -registerEvent <event> -info <json>');
  process.exit(1);
}

ws = openSocket(PORT, {
  onopen() {
    send({ event: REGISTER_EVENT, uuid: PLUGIN_UUID });
    send({ event: 'getGlobalSettings', context: PLUGIN_UUID });
    log('JellyGlance plugin started');
  },
  onmessage(text) {
    let msg;
    try { msg = JSON.parse(text); } catch (e) { return; }
    try { handle(msg); } catch (e) { console.error('handler error:', e); }
  },
  onclose() { process.exit(0); },
});
