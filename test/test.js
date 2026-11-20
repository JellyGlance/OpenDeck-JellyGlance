'use strict';
/*
 * Integration test: a mock JellyGlance (x-api-token auth, deliberately different JSON shapes per
 * route, since the real shapes are undocumented) and a mock Stream Deck host talking to the plugin.
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const assert = require('assert');

const KEY = 'testkey';
const state = { jfOk: true, pending: 4, stopStatus: 200, hits: {}, stops: [] };

// ---- mock JellyGlance (synthetic shapes) ----
const fixtures = {
  '/api/widgets/nowplaying': () => ({
    count: 2,
    sessions: [
      { sessionId: 's1', userName: 'alice', device: 'TV', nowPlayingItem: { name: 'Dune: Part Two' }, progress: 0.42 },
      { sessionId: 's2', userName: 'bob', device: 'Phone', title: 'Severance', progress: 12 },
    ],
  }),
  '/api/widgets/sessions': () => ({ sessionsRecent: 40, sessionsToday: 12, last24h: 18 }),
  '/api/widgets/catalog': () => ({ movies: 1200, shows: 80, episodes: 5400, addedThisWeek: 12 }),
  '/api/widgets/health': () => ({ digestOk: true, jellyfin: { ok: state.jfOk, version: '10.10.3' }, updatedAt: new Date(Date.now() - 300000).toISOString() }),
  '/api/widgets/stalled': () => [{ name: 'Movie A' }, { name: 'Movie B' }, { name: 'Movie C' }],
  '/api/widgets/storage': () => ({ storage: '12.3 TB', upcoming: '1.2 TB' }),
  '/api/widgets/requests': () => ({ pending: state.pending, approved: 20 }),
  '/api/widgets/custom-test': () => ({ a: { b: { c: 77 } }, name: 'Zed' }),
};
const jg = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    state.hits[url] = (state.hits[url] || 0) + 1;
    if (req.headers['x-api-token'] !== KEY) { res.writeHead(401); return res.end('nope'); }
    if (req.method === 'POST' && url === '/api/widgets/sessions/stop') {
      state.stops.push({ body: JSON.parse(body || '{}'), ct: req.headers['content-type'] });
      res.writeHead(state.stopStatus, { 'Content-Type': 'application/json' });
      return res.end('{}');
    }
    if (url === '/api/widgets/not-json') { res.writeHead(200); return res.end('hello'); }
    const f = fixtures[url];
    if (req.method !== 'GET' || !f) { res.writeHead(404); return res.end('nope'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(f()));
  });
});

// ---- mock Stream Deck host (raw websocket server) ----
function sdFrame(op, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | op, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}
const received = [];
let sock = null;
const waiters = [];
const lastImg = {};
function onClientMessage(obj) {
  received.push(obj);
  if (obj.event === 'setImage') lastImg[obj.context] = obj;
  for (const w of [...waiters]) if (w.pred(obj)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(obj); }
}
function waitFor(pred, ms = 5000) {
  const hit = received.find(pred);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    waiters.push({ pred, resolve });
    setTimeout(() => reject(new Error('timeout waiting')), ms);
  });
}
const toPlugin = (o) => sock.write(sdFrame(1, Buffer.from(JSON.stringify(o))));
const host = http.createServer();
host.on('upgrade', (req, s) => {
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  sock = s;
  let buf = Buffer.alloc(0);
  s.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      assert(buf[1] & 0x80, 'client frames must be masked');
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + 4 + len) return;
      const m = buf.slice(off, off + 4);
      const p = Buffer.from(buf.slice(off + 4, off + 4 + len).map((b, i) => b ^ m[i % 4]));
      buf = buf.slice(off + 4 + len);
      onClientMessage(JSON.parse(p.toString()));
    }
  });
});

// ---- helpers ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastOf = (ev, ctx) => [...received].reverse().find((m) => m.event === ev && m.context === ctx);
const t = (c) => lastOf('setTitle', c).payload.title;
const imgOf = (c) => lastImg[c].payload.image;
const count = (ev, c) => received.filter((m) => m.event === ev && m.context === c).length;
function decodePng(dataUri) {
  const buf = Buffer.from(dataUri.split(',')[1], 'base64');
  let off = 8, w;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.slice(off + 8, off + 8 + len);
    if (type === 'IHDR') w = data.readUInt32BE(0);
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return { w, px: (x, y) => { const o = y * (1 + w * 3) + 1 + x * 3; return [raw[o], raw[o + 1], raw[o + 2]]; } };
}
const near = (a, b, tol = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mixc = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const cardAt = (hex, y) => { const b = hexRgb(hex); return mixc(mixc(b, [255, 255, 255], 0.2), mixc(b, [0, 0, 0], 0.45), Math.min(1, Math.max(0, (y - 5) / 134))); };
const lightPx = (pg, y0, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = 10; x < 134; x++) { const q = pg.px(x, y); if (q[0] >= 200 && q[1] >= 200 && q[2] >= 200) n++; } return n; };

(async () => {
  await new Promise((r) => jg.listen(0, '127.0.0.1', r));
  await new Promise((r) => host.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + jg.address().port;
  const P = 'dev.nerdytech.jellyglance.';

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'dev.nerdytech.jellyglance.sdPlugin', 'plugin.js'),
    '-port', String(host.address().port), '-pluginUUID', 'TESTUUID', '-registerEvent', 'registerPlugin', '-info', '{"x":1}'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => process.stdout.write('[plugin] ' + d));
  child.stderr.on('data', (d) => process.stdout.write('[plugin ERR] ' + d));

  assert.strictEqual((await waitFor((m) => m.event === 'registerPlugin')).uuid, 'TESTUUID');
  await waitFor((m) => m.event === 'getGlobalSettings' && m.context === 'TESTUUID');
  console.log('PASS register + global settings requested');

  const keys = {
    k1: ['nowplaying', {}],
    k2: ['sessions', {}],
    k3: ['catalog', {}],
    k4: ['health', {}],
    k5: ['stalled', {}],
    k6: ['storage', {}],
    k7: ['custom', { route: 'api/widgets/custom-test', field: 'a.b.c', unit: 'pts' }],
    k8: ['stop', {}],
    k9: ['requests', { warnAt: 3, alertAt: 10 }],
    k10: ['sessions', { field: 'last24h', label: 'Day' }],
    k11: ['requests', { alertAt: 5 }],
    k12: ['custom', { route: '/api/widgets/not-json' }],
    k13: ['custom', { route: '/api/widgets/missing' }],
    k14: ['custom', {}],
    k15: ['homepage', {}],
  };
  for (const [c, [id, settings]] of Object.entries(keys)) toPlugin({ event: 'willAppear', action: P + id, context: c, payload: { settings } });
  await waitFor((m) => m.event === 'setImage' && m.context === 'k15');
  assert.strictEqual(t('k1'), '');
  console.log('PASS keys render before settings arrive (drawn-text mode is the default)');

  toPlugin({ event: 'didReceiveGlobalSettings', payload: { settings: { baseUrl: base + '/', apiKey: KEY, interval: 10, hostText: true } } });
  await sleep(1500);

  // ---- every shape resolves to a sensible first page
  assert.strictEqual(t('k1'), 'Now Playing\n2\ncount');
  assert.strictEqual(t('k2'), 'Playback\n12\nsessions Today');
  assert.strictEqual(t('k3'), 'Catalog\n1,200\nmovies');
  assert.strictEqual(t('k4'), 'Health\nOK\njellyfin ok');
  assert.strictEqual(t('k5'), 'Stalled\n3\nstalled');
  assert.strictEqual(t('k6'), 'Storage\n12.3 TB\nstorage');
  assert.strictEqual(t('k7'), 'Custom\n77 pts\nb c');
  assert.strictEqual(t('k8'), 'Stop Stream\nDune: Part Two\nHOLD TO STOP');
  assert.strictEqual(t('k9'), 'Requests\n4\npending');
  assert.strictEqual(t('k10'), 'Day\n18\nlast24h');
  assert.strictEqual(t('k12'), 'Custom\nNO JSON');
  assert.strictEqual(t('k13'), 'Custom\nMISSING');
  assert.strictEqual(t('k14'), 'Custom\nSet a route');
  console.log('PASS first pages for object, nested, boolean, string, root-array and custom-route shapes; NO JSON / MISSING / unset route');

  // ---- colours: amber at warnAt, base colour otherwise, amber for stalled (warnPositive)
  assert(near(decodePng(imgOf('k9')).px(70, 40), cardAt('#e08a00', 40)), 'k9 amber: ' + decodePng(imgOf('k9')).px(70, 40));
  assert(near(decodePng(imgOf('k11')).px(70, 40), cardAt('#b8479a', 40)), 'k11 requests colour');
  assert(near(decodePng(imgOf('k5')).px(70, 40), cardAt('#e08a00', 40)), 'k5 stalled amber');
  assert(near(decodePng(imgOf('k2')).px(70, 40), cardAt('#6a4bd6', 40)), 'k2 playback colour');
  console.log('PASS threshold, warn-when-positive and category colours');

  const press = async (c, ms = 80) => { toPlugin({ event: 'keyDown', context: c }); await sleep(ms); toPlugin({ event: 'keyUp', context: c }); await sleep(150); };

  // ---- cycling through fields and list items
  await press('k2'); assert.strictEqual(t('k2'), 'Playback\n40\nsessions Recent');
  await press('k2'); assert.strictEqual(t('k2'), 'Playback\n18\nlast24h');
  await press('k2'); assert.strictEqual(t('k2'), 'Playback\n12\nsessions Today');
  await press('k1'); assert.strictEqual(t('k1'), 'Now Playing\n2\nsessions');
  await press('k1'); assert.strictEqual(t('k1'), 'Now Playing\nDune: Part Two\nalice - TV');
  await press('k1'); assert.strictEqual(t('k1'), 'Now Playing\nSeverance\nbob - Phone');
  await press('k1'); assert.strictEqual(t('k1'), 'Now Playing\n2\ncount');
  console.log('PASS cycling: numeric fields, list count, list items (nested title, progress/device subtitle)');

  // ---- pinned field still cycles through the rest
  await press('k10'); assert.strictEqual(t('k10'), 'Day\n40\nsessions Recent');
  await press('k10'); await press('k10');
  assert.strictEqual(t('k10'), 'Day\n18\nlast24h');
  console.log('PASS pinned field is page one and the rest follow');

  // ---- long press opens JellyGlance without cycling
  toPlugin({ event: 'keyDown', context: 'k3' });
  const open = await waitFor((m) => m.event === 'openUrl', 2000);
  toPlugin({ event: 'keyUp', context: 'k3' });
  await sleep(150);
  assert.strictEqual(open.payload.url, base + '/');
  assert.strictEqual(t('k3'), 'Catalog\n1,200\nmovies');
  console.log('PASS long press opens', open.payload.url);

  // ---- one request per route per poll, even with several keys on it
  state.hits = {};
  toPlugin({ event: 'sendToPlugin', action: P + 'sessions', context: 'k2', payload: { cmd: 'test' } });
  await sleep(1000);
  assert.strictEqual(state.hits['/api/widgets/sessions'], 1);
  assert.strictEqual(state.hits['/api/widgets/requests'], 1);
  console.log('PASS routes are polled once per cycle and shared between keys');

  // ---- Property Inspector gets the discovered fields
  received.length = 0;
  toPlugin({ event: 'propertyInspectorDidAppear', action: P + 'sessions', context: 'k2' });
  const st = await waitFor((m) => m.event === 'sendToPropertyInspector' && m.payload.cmd === 'status' && m.payload.ok);
  assert.deepStrictEqual(st.payload.fields.map((f) => f.path).sort(), ['last24h', 'sessionsRecent', 'sessionsToday']);
  toPlugin({ event: 'propertyInspectorDidAppear', action: P + 'nowplaying', context: 'k1' });
  const st2 = await waitFor((m) => m.event === 'sendToPropertyInspector' && m.context === 'k1' && m.payload.ok);
  assert(st2.payload.fields.some((f) => f.path === 'sessions[]' && f.kind === 'list'));
  assert(st2.payload.fields.some((f) => f.path === 'count' && f.kind === 'num' && f.sample === '2'));
  console.log('PASS settings panel receives discovered fields:', st.payload.message);

  // ---- boolean health flips red and flashes; requests alert flashes on the crossing
  received.length = 0;
  state.jfOk = false;
  state.pending = 5;
  toPlugin({ event: 'sendToPlugin', action: P + 'health', context: 'k4', payload: { cmd: 'test' } });
  await waitFor((m) => m.event === 'showAlert' && m.context === 'k4', 3000);
  await sleep(700);
  assert.strictEqual(t('k4'), 'Health\nFAIL\njellyfin ok');
  assert(count('showAlert', 'k11') >= 1, 'k11 flashes when it crosses alertAt');
  assert(count('showAlert', 'k9') === 0, 'k9 (alertAt 10) must not flash');
  assert(count('showAlert', 'k5') === 0, 'amber warnings must not flash');
  const imgs = new Set(received.filter((m) => m.event === 'setImage' && m.context === 'k4').map((m) => m.payload.image));
  assert(imgs.size >= 2, 'flash alternates images');
  console.log('PASS red state flashes (health flag false, alertAt crossed); amber and below-threshold do not');
  state.jfOk = true;
  state.pending = 4;

  // ---- Stop Stream: short press picks a stream, hold stops the selected one
  await press('k8');
  assert.strictEqual(t('k8'), 'Stop Stream\nSeverance\nHOLD TO STOP');
  assert.strictEqual(state.stops.length, 0, 'a short press must not stop anything');
  received.length = 0;
  toPlugin({ event: 'keyDown', context: 'k8' });
  await sleep(1500);
  toPlugin({ event: 'keyUp', context: 'k8' });
  await waitFor((m) => m.event === 'showOk' && m.context === 'k8', 3000);
  assert.deepStrictEqual(state.stops.map((s) => s.body), [{ sessionId: 's2' }]);
  assert.strictEqual(state.stops[0].ct, 'application/json');
  state.stopStatus = 403;
  received.length = 0;
  toPlugin({ event: 'keyDown', context: 'k8' });
  await sleep(1500);
  toPlugin({ event: 'keyUp', context: 'k8' });
  await waitFor((m) => m.event === 'showAlert' && m.context === 'k8', 3000);
  console.log('PASS Stop Stream: short press selects, hold posts {sessionId}, 403 alerts');
  state.stopStatus = 200;

  // ---- drawn-text mode: icon, text, page counter and trend strip are in the image
  const hostPng = decodePng(imgOf('k2'));
  assert.strictEqual(lightPx(hostPng, 58, 76), 0, 'host-text mode draws no text');
  received.length = 0;
  toPlugin({ event: 'didReceiveGlobalSettings', payload: { settings: { baseUrl: base, apiKey: KEY, interval: 10, hostText: false } } });
  await sleep(1400);
  assert.strictEqual(t('k2'), '');
  const png = decodePng(imgOf('k2'));
  assert(lightPx(png, 58, 76) > 20, 'name drawn');
  assert(lightPx(png, 79, 100) > 20, 'value drawn');
  assert(lightPx(png, 8, 18) > 4, 'page counter drawn');
  const trend = png.px(124, 125);
  assert(trend.every((v) => v >= 215), 'trend strip bar drawn: ' + trend);
  assert(png.px(72, 24).some((v, i) => Math.abs(v - hostPng.px(72, 24)[i]) > 5), 'icon badge drawn');
  console.log('PASS drawn-text mode: icon, name, value, page counter and trend strip');

  if (process.env.SAVE_IMG_DIR) {
    const dump = (name, c) => fs.writeFileSync(path.join(process.env.SAVE_IMG_DIR, name + '.png'), Buffer.from(imgOf(c).split(',')[1], 'base64'));
    for (const [n, c] of [['nowplaying', 'k1'], ['sessions', 'k2'], ['catalog', 'k3'], ['health', 'k4'], ['stalled', 'k5'], ['storage', 'k6'], ['custom', 'k7'], ['stop', 'k8'], ['requests_warn', 'k9'], ['requests', 'k11'], ['nojson', 'k12'], ['missing', 'k13'], ['setroute', 'k14']]) dump(n, c);
    await press('k1'); await press('k1'); await sleep(100); dump('nowplaying_item', 'k1');
  }

  // ---- errors
  received.length = 0;
  toPlugin({ event: 'didReceiveGlobalSettings', payload: { settings: { baseUrl: base, apiKey: 'wrong', interval: 10, hostText: true } } });
  await sleep(900);
  assert.strictEqual(t('k2'), 'Playback\nAUTH');
  assert.strictEqual(t('k13'), 'Custom\nAUTH');
  received.length = 0;
  toPlugin({ event: 'didReceiveGlobalSettings', payload: { settings: { baseUrl: 'http://127.0.0.1:1', apiKey: KEY, interval: 10, hostText: true } } });
  await sleep(900);
  assert.strictEqual(t('k2'), 'Playback\nOFFLINE');
  received.length = 0;
  toPlugin({ event: 'didReceiveGlobalSettings', payload: { settings: { baseUrl: base, apiKey: KEY, interval: 10, hostText: true } } });
  await sleep(1200);
  assert.strictEqual(t('k2'), 'Playback\n12\nsessions Today');
  console.log('PASS bad key shows AUTH, unreachable shows OFFLINE, recovery restores values');

  // ---- polling stops when no keys are visible
  for (const c of Object.keys(keys)) toPlugin({ event: 'willDisappear', context: c });
  await sleep(300);
  state.hits = {};
  await sleep(1500);
  assert.strictEqual(Object.keys(state.hits).length, 0);
  console.log('PASS polling stops when no keys are visible');

  child.kill(); jg.close(); host.close();
  console.log('ALL TESTS PASSED');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
