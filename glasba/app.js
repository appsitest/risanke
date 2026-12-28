import qrcode from './vendor/qrcode.mjs';
import { FilePlayer, YouTubePlayer, SpotifyPlayer } from './players.js';
import { Relay, roomKeys } from './relay.js';

const $ = (id) => document.getElementById(id);
const now = () => performance.now();
const PREFIX = 'glasba-skupaj-';
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // brez znakov, ki se zamenjujejo
const START_DELAY = 700; // ms, da ukaz pride do vseh pred začetkom

// Telefoni se povežejo po dveh poteh hkrati: neposredno (PeerJS) in prek posrednikov (MQTT).
// Ukazi gredo po obeh, datoteke samo neposredno. ?posrednik= in ?mqtt= uporabita lastna strežnika.
const query = new URLSearchParams(location.search);
const broker = query.get('posrednik');
const RELAYS = query.get('mqtt')?.split(',') || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
const peerOptions = () => {
  if (!broker) return {};
  const [host, port] = broker.split(':');
  return { host, port: +(port || 443), secure: location.protocol === 'https:' };
};

const players = { file: new FilePlayer(), yt: new YouTubePlayer($('yt')), sp: new SpotifyPlayer($('sp')) };
const NAMES = { file: 'Datoteka', yt: 'YouTube', sp: 'Spotify' };

// Skupno stanje; pošilja ga vodilni telefon. at = čas (ms) na uri vodilnega, ko je položaj pos.
let state = { s: Math.random().toString(36).slice(2), v: 0, queue: [], id: null, playing: false, pos: 0, from: 0, at: 0 };
let role = null, code = '', peer = null, muted = false, loadedId = null, ready = false;
let offsetMs = +(localStorage.getItem('glasba-zamik') || 0);

const current = () => state.queue.find((t) => t.id === state.id);
const player = () => players[current()?.kind];

/* ---------- ura ---------- */

let clockDelta = 0, pings = []; // ura vodilnega = krajevna ura + clockDelta
const hostNow = () => now() + clockDelta;
function pong(t0, th) {
  const t1 = now();
  pings.push({ rtt: t1 - t0, d: th - (t0 + t1) / 2 });
  if (pings.length > 10) pings.shift();
  // Najhitrejši odgovor ima najmanjšo napako.
  clockDelta = pings.reduce((a, b) => (b.rtt < a.rtt ? b : a)).d;
}
const rawPos = (t = now()) => (state.playing ? Math.max(state.from, state.pos + (t + clockDelta - state.at) / 1000) : state.pos);

/* ---------- skupna zanka ---------- */

let anchored = true;
function tick() {
  const tr = current(), p = player();
  if (tr && loadedId !== tr.id) loadCurrent();
  if (p && ready) {
    p.tick({
      playing: state.playing,
      from: state.from,
      // Brez omejitve navzdol: pred začetkom je položaj manjši od from.
      posAt: (t) => state.pos + (t + clockDelta - state.at + offsetMs) / 1000,
      // Prvi izmerjeni zamik po zagonu ali preskoku pri vodilnem: vsi sledijo njemu (oglasi, nalaganje).
      lead: role === 'host' && !anchored ? (d) => {
        anchored = true;
        if (Math.abs(d) < 0.08) return false;
        state.pos = Math.max(0, rawPos() + d); state.from = Math.min(state.from, state.pos); state.at = now();
        push();
        return true;
      } : null,
    });
    if (role === 'host' && state.playing && p.duration && rawPos() >= p.duration) next();
  }
  renderLive();
}

async function loadCurrent() {
  const tr = current();
  for (const k in players) if (k !== tr.kind) players[k].stop();
  loadedId = tr.id; ready = false;
  let error = '';
  render();
  try { await players[tr.kind].load(tr, getFile); } catch (e) {
    console.warn(e);
    error = tr.kind === 'file' && e.name !== 'Error' ? 'Te datoteke telefon ne zna odpreti.' : e.message + '.';
  }
  if (loadedId !== tr.id) return;
  ready = !error;
  if (error) notice(error);
  if (role === 'host') { hostReady = true; startIfReady(); } else send({ t: 'ready', id: tr.id });
  render();
  // Naslednjo datoteko prenesemo vnaprej.
  const nx = state.queue[state.queue.indexOf(tr) + 1];
  if (role === 'guest' && nx?.kind === 'file') getFile(nx).catch(() => {});
}

/* ---------- vodilni ---------- */

const guests = new Map(); // oznaka telefona → {seen, readyId}
const conns = new Set(); // neposredne povezave
const files = new Map(); // id → File (vodilni) ali Promise<ArrayBuffer> (ostali)
let hostReady = false, starting = null;

const broadcast = (m) => {
  for (const c of conns) if (c.open) c.send(m);
  for (const x of relays) x.send('/g', m);
};
function push() {
  state.v++;
  broadcast({ t: 'state', state });
  try {
    sessionStorage.setItem('glasba-soba', JSON.stringify({ code, queue: state.queue.filter((t) => t.kind !== 'file') }));
  } catch { /* zasebno brskanje */ }
  render();
}

function select(id) {
  hostReady = false; notice('');
  clearTimeout(starting);
  starting = setTimeout(() => { starting = null; go(); }, 10000); // počasnih ne čakamo v nedogled
  if (id === loadedId) loadedId = null;
  Object.assign(state, { id, playing: false, pos: 0, from: 0, at: now() });
  push(); tick();
}
function startIfReady() {
  if (!starting || !hostReady) return;
  for (const g of guests.values()) if (now() - g.seen < 5000 && g.readyId !== state.id) return;
  clearTimeout(starting); starting = null; go();
}
function go() {
  const pos = state.pos;
  Object.assign(state, { playing: true, pos, from: pos, at: now() + START_DELAY });
  anchored = current()?.kind === 'file';
  push();
}
function pause() {
  clearTimeout(starting); starting = null;
  state.pos = rawPos(); state.playing = false; push(); tick();
}
function seek(pos) {
  state.pos = pos; if (state.playing) go(); else push();
}
function next(step = 1) {
  const i = state.queue.findIndex((t) => t.id === state.id) + step;
  if (i >= 0 && i < state.queue.length) select(state.queue[i].id);
  else if (step > 0) { state.playing = false; state.pos = 0; push(); tick(); } else seek(0);
}
function add(track) {
  track.id = Math.random().toString(36).slice(2, 10);
  state.queue.push(track);
  if (!state.id) select(track.id); else push();
  return track;
}
function removeTrack(id) {
  const i = state.queue.findIndex((t) => t.id === id);
  const wasCurrent = id === state.id;
  state.queue.splice(i, 1); files.delete(id);
  if (!wasCurrent) return push();
  const n = state.queue[i];
  if (n) return select(n.id);
  clearTimeout(starting); starting = null;
  for (const k in players) players[k].stop();
  loadedId = null; Object.assign(state, { id: null, playing: false, pos: 0 }); push();
}

export function parseLink(text) {
  const raw = text.trim().match(/(https?:\/\/\S+|spotify:\S+|(?:www\.|m\.|music\.)?youtu\S+|open\.spotify\S+)/)?.[0];
  if (!raw) return { error: 'To ni povezava. Kopiraj jo iz YouTuba ali Spotifyja.' };
  const uri = raw.match(/^spotify:(track|episode):([A-Za-z0-9]{22})$/);
  if (uri) return { kind: 'sp', ref: raw };
  let u;
  try { u = new URL(/^https?:/.test(raw) ? raw : 'https://' + raw); } catch { return { error: 'Povezava ni veljavna.' }; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0]
      : u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
    return /^[\w-]{11}$/.test(id || '') ? { kind: 'yt', ref: id } : { error: 'Potrebujem povezavo do posameznega videa, ne do seznama ali kanala.' };
  }
  if (host === 'open.spotify.com') {
    const m = u.pathname.match(/\/(track|episode)\/([A-Za-z0-9]{22})/);
    return m ? { kind: 'sp', ref: `spotify:${m[1]}:${m[2]}` } : { error: 'Potrebujem povezavo do posamezne skladbe, ne do albuma ali seznama.' };
  }
  if (host === 'spotify.link') return { error: 'Kratke povezave Spotify ne delujejo. Odpri jo v brskalniku in kopiraj naslov, ki se začne z open.spotify.com.' };
  return { error: 'Podprta sta YouTube in Spotify. Glasbo od drugod dodaj kot datoteko.' };
}
const pageUrl = (t) => (t.kind === 'yt' ? 'https://www.youtube.com/watch?v=' + t.ref
  : 'https://open.spotify.com/' + t.ref.split(':').slice(1).join('/'));

async function addLink(text) {
  const r = parseLink(text);
  if (r.error) return r.error;
  const track = add({ ...r, title: NAMES[r.kind] + ' ' + r.ref.split(':').pop() });
  const api = (r.kind === 'yt' ? 'https://www.youtube.com/oembed?format=json&url=' : 'https://open.spotify.com/oembed?url=');
  fetch(api + encodeURIComponent(pageUrl(track))).then((x) => x.json()).then((j) => {
    if (j.title) { track.title = j.title; push(); }
  }).catch(() => {});
}

function onGuest(conn) {
  if (conn.label === 'files') {
    conn.on('data', async (m) => {
      const f = m?.t === 'need' && files.get(m.id);
      if (f) conn.send({ id: m.id, data: await f.arrayBuffer() });
    });
    return;
  }
  conn.on('open', () => { conns.add(conn); conn.send({ t: 'state', state }); });
  conn.on('data', (m) => fromGuest(m, (x) => conn.send(x)));
  conn.on('close', () => conns.delete(conn));
}
function fromGuest(m, reply) {
  if (typeof m?.g !== 'string') return;
  let g = guests.get(m.g);
  if (!g) { guests.set(m.g, (g = { readyId: null })); render(); }
  g.seen = now();
  if (m.t === 'ping') reply({ t: 'pong', t0: m.t0, th: now(), s: state.s, v: state.v });
  if (m.t === 'hello') reply({ t: 'state', state });
  if (m.t === 'ready') { g.readyId = m.id; startIfReady(); }
}

function openRoom() {
  peer = new Peer(PREFIX + code, peerOptions());
  peer.on('open', hostStatus);
  peer.on('connection', onGuest);
  peer.on('disconnected', () => setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000));
  peer.on('error', (e) => {
    if (e.type === 'peer-unavailable' || e.type === 'webrtc') return;
    if (peer.destroyed || e.type === 'unavailable-id') { peer.destroy(); setTimeout(openRoom, 5000); }
  });
}
function hostStatus() {
  const ok = peer?.open || relays.some((x) => x.open);
  status(ok ? '' : now() - enteredAt < 10000 ? 'Povezujem sobo …' : 'Do interneta ali posrednikov ne pridem. Poskusi z drugim omrežjem.');
}
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => ABC[x % ABC.length]).join('');

/* ---------- ostali telefoni ---------- */

let relays = [], enteredAt = 0;
let conn = null, lastPong = 0, heardHost = false, fileConn = null, retry = null;
const waiting = new Map();
const me = Math.random().toString(36).slice(2, 12);

async function openRelays() {
  const keys = await roomKeys(code);
  relays = RELAYS.map((url) => (role === 'host'
    ? new Relay(url, keys, ['/h'], (m, x) => fromGuest(m, (r) => x.send('/g/' + m.g, r)), hostStatus)
    : new Relay(url, keys, ['/g', '/g/' + me], fromHost, hello)));
}
function send(m) {
  m.g = me;
  if (conn?.open) conn.send(m);
  for (const x of relays) x.send('/h', m);
}
function hello() {
  send({ t: 'hello' });
  for (let i = 0; i < 6; i++) setTimeout(ping, i * 150);
}
function fromHost(m) {
  if (m?.t === 'pong') {
    lastPong = now(); pong(m.t0, m.th);
    if (m.s !== state.s || m.v > state.v) send({ t: 'hello' }); // zamudili smo spremembo
  }
  if (m?.t === 'state') {
    if (m.state.s === state.s && m.state.v <= state.v) return; // ista novica po drugi poti
    if (m.state.id !== state.id) notice('');
    state = m.state; heardHost = true; lastPong = now(); status('');
    if (!state.id) { for (const k in players) players[k].stop(); loadedId = null; }
    if (loadedId === state.id && ready) send({ t: 'ready', id: state.id });
    tick(); render();
  }
}
function guestStatus() {
  if (now() - lastPong < 10000 && heardHost) return status('');
  if (!heardHost) send({ t: 'hello' });
  const online = peer?.open || relays.some((x) => x.open);
  if (now() - enteredAt < 8000) return;
  status(!online ? 'Do interneta ali posrednikov ne pridem. Poskusi z drugim omrežjem.'
    : heardHost ? 'Vodilni telefon se ne odziva. Naj ima stran odprto.'
    : `V sobi ${code} se nihče ne oglasi. Preveri kodo in ali ima vodilni telefon stran odprto.`);
}

// Neposredna povezava: natančnejša in nujna za datoteke, ni pa pogoj za sodelovanje.
function connect() {
  peer?.destroy();
  fileConn = null;
  const p = (peer = new Peer(peerOptions()));
  p.on('open', dial);
  p.on('disconnected', () => setTimeout(() => { if (!p.destroyed && p.disconnected) p.reconnect(); }, 2000));
  p.on('error', () => { if (p.destroyed && peer === p) { clearTimeout(retry); retry = setTimeout(connect, 5000); } });
}
function dial() {
  clearTimeout(retry);
  if (conn?.open && conn.provider === peer) return;
  conn?.close();
  if (peer.open) {
    const c = (conn = peer.connect(PREFIX + code, { reliable: true, label: 'control' }));
    c.on('open', () => { clearTimeout(retry); hello(); });
    c.on('data', fromHost);
    c.on('close', () => { if (conn === c) { clearTimeout(retry); retry = setTimeout(dial, 5000); } });
  }
  retry = setTimeout(dial, 25000);
}
const ping = () => send({ t: 'ping', t0: now() });

const NO_DIRECT = 'Omrežje ne dovoli prenosa datotek med telefoni. Povežite se na isti Wi-Fi ali predvajajte YouTube';
function getFile(track) {
  if (role === 'host') {
    const f = files.get(track.id);
    return f ? f.arrayBuffer() : Promise.reject(new Error('Datoteke ni več'));
  }
  if (!files.has(track.id)) {
    for (const id of files.keys()) if (id !== state.id) files.delete(id); // varčujemo s pomnilnikom
    const p = new Promise((ok, no) => {
      waiting.set(track.id, ok);
      if (!peer?.open) return no(new Error(NO_DIRECT));
      if (!fileConn) {
        const c = (fileConn = peer.connect(PREFIX + code, { reliable: true, label: 'files' }));
        c.on('data', (m) => { waiting.get(m.id)?.(m.data); waiting.delete(m.id); });
        const drop = () => { if (fileConn === c) fileConn = null; no(new Error('Prenos je prekinjen')); };
        c.on('close', drop); c.on('error', drop);
      }
      const c = fileConn;
      setTimeout(() => { if (!c.open) { c.close(); if (fileConn === c) fileConn = null; no(new Error(NO_DIRECT)); } }, 15000);
      const ask = () => c.send({ t: 'need', id: track.id });
      if (c.open) ask(); else c.on('open', ask);
      setTimeout(() => no(new Error('Prenos traja predolgo')), 120000);
    });
    // Po neuspehu omogočimo nov poskus.
    p.catch(() => { files.delete(track.id); if (loadedId === track.id) setTimeout(() => { if (loadedId === track.id && !ready) loadedId = null; }, 3000); });
    files.set(track.id, p);
  }
  return files.get(track.id);
}

/* ---------- prikaz ---------- */

const status = (t) => { $('status').textContent = t; $('status').hidden = !t; };
const notice = (t) => { $('notice').textContent = t; $('notice').hidden = !t; };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function render() {
  const tr = current();
  $('title').textContent = tr ? tr.title : role === 'host' ? 'Dodaj prvo skladbo' : 'Čakam na glasbo';
  $('source').textContent = tr ? NAMES[tr.kind] : '';
  $('yt').hidden = tr?.kind !== 'yt';
  $('sp').hidden = tr?.kind !== 'sp';
  $('mute').hidden = tr?.kind === 'sp';
  $('spnote').hidden = tr?.kind !== 'sp';
  $('ytopen').hidden = tr?.kind !== 'yt';
  if (tr?.kind === 'sp') $('spfind').href = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(tr.title);
  if (role !== 'host') return;
  $('count').textContent = 'Povezani telefoni: ' + guests.size;
  $('play').textContent = state.playing || starting ? 'Premor' : 'Predvajaj';
  for (const b of ['play', 'prev', 'next', 'bar']) $(b).disabled = !tr;
  $('queue').replaceChildren(...state.queue.map((t) => {
    const li = document.createElement('li');
    const go = document.createElement('button'), x = document.createElement('button'), s = document.createElement('small');
    go.className = 'pick'; go.append(t.title, s); s.textContent = NAMES[t.kind];
    if (t.id === state.id) go.setAttribute('aria-current', 'true');
    go.onclick = () => select(t.id);
    x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', 'Odstrani ' + t.title);
    x.onclick = () => removeTrack(t.id);
    li.append(go, x);
    return li;
  }));
}

let dragging = false;
function renderLive() {
  const p = player(), dur = p?.duration || 0, pos = current() ? Math.min(rawPos(), dur || Infinity) : 0;
  if (!dragging) { $('bar').max = dur || 1; $('bar').value = dur ? pos : 0; $('time').textContent = mmss(pos); }
  $('dur').textContent = dur ? mmss(dur) : '–:––';
  const blocked = !!p && ready && state.playing && p.blocked;
  $('tap').hidden = !(blocked && current().kind === 'file');
  $('tapvideo').hidden = !(blocked && current().kind !== 'file');
  const d = p?.drift;
  $('sync').textContent = !current() ? '' : !ready || starting ? 'Nalagam …' : !state.playing ? 'Premor'
    : d == null ? 'Usklajujem …' : Math.abs(d) < 0.08 ? 'Usklajeno' : current().kind === 'sp' && Math.abs(d) < 0.8 ? 'Približno usklajeno' : `Usklajujem (${Math.round(d * 1000)} ms)`;
}

function showCode() {
  $('code').textContent = code;
  const url = new URL(location.href);
  url.hash = code;
  const q = qrcode(0, 'M');
  q.addData(url.href); q.make();
  $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
  $('share').onclick = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Glasba skupaj', url: url.href });
      else { await navigator.clipboard.writeText(url.href); $('share').textContent = 'Kopirano'; }
    } catch { /* preklicano */ }
  };
}

let wake = null;
async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* ni podprto */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !role) return;
  keepAwake();
  for (const x of relays) x.check(1000);
  if (role === 'guest') { pings = []; hello(); }
  players.file.unlock();
});

function enter(r) {
  role = r; enteredAt = now();
  players.file.unlock(); // smo v dotiku uporabnika
  keepAwake();
  document.body.dataset.role = r;
  $('start').hidden = true; $('room').hidden = false;
  $('offset').value = offsetMs; showOffset();
  setInterval(tick, 200);
  setInterval(() => {
    if (role === 'guest') {
      ping();
      guestStatus();
    } else {
      hostStatus();
      for (const [id, g] of guests) if (now() - g.seen > 30000) { guests.delete(id); render(); }
    }
  }, 2000);
  render();
}
function showOffset() { $('offval').textContent = `${offsetMs > 0 ? '+' : ''}${offsetMs} ms`; }

$('host').onclick = () => {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('glasba-soba')); } catch { /* ni shranjeno */ }
  code = saved?.code || newCode();
  enter('host'); showCode(); hostStatus(); openRoom(); openRelays();
  if (saved?.queue?.length) { state.queue = saved.queue; state.id = saved.queue[0].id; push(); }
};
$('join').onsubmit = (e) => {
  e.preventDefault();
  code = $('codein').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) { $('joinerr').textContent = 'Koda ima 6 znakov.'; $('codein').focus(); return; }
  history.replaceState(null, '', '#' + code);
  enter('guest'); $('roomcode').textContent = code; status('Povezujem …'); connect(); openRelays();
};
$('add').onsubmit = async (e) => {
  e.preventDefault();
  const err = await addLink($('link').value);
  $('adderr').textContent = err || '';
  if (!err) $('link').value = '';
};
$('paste').onclick = async () => {
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { /* brskalnik ne dovoli */ }
  if (!text) { $('adderr').textContent = 'Odložišča ne morem prebrati. Povezavo prilepi v polje spodaj.'; $('link').focus(); return; }
  $('adderr').textContent = (await addLink(text)) || '';
};
// Odpre pravi YouTube na mestu, kjer je skladba zdaj.
$('ytopen').onclick = () => {
  const tr = current();
  if (tr?.kind === 'yt') $('ytopen').href = `https://www.youtube.com/watch?v=${tr.ref}&t=${Math.floor(rawPos())}s`;
};
$('file').onchange = () => {
  for (const f of $('file').files) {
    const t = { kind: 'file', title: f.name.replace(/\.[^.]+$/, ''), ref: '' };
    t.id = Math.random().toString(36).slice(2, 10);
    files.set(t.id, f);
    state.queue.push(t);
    if (!state.id) select(t.id); else push();
  }
  $('file').value = '';
};
$('play').onclick = () => {
  players.file.unlock();
  if (state.playing || starting) pause();
  else if (!ready) select(state.id); else go();
};
$('next').onclick = () => next(1);
$('prev').onclick = () => (rawPos() > 4 ? seek(0) : next(-1));
$('bar').oninput = () => { dragging = true; $('time').textContent = mmss(+$('bar').value); };
$('bar').onchange = () => { dragging = false; seek(+$('bar').value); };
$('mute').onclick = () => {
  muted = !muted;
  for (const k in players) players[k].setMuted(muted);
  $('mute').setAttribute('aria-pressed', muted);
};
$('offset').oninput = () => { offsetMs = +$('offset').value; localStorage.setItem('glasba-zamik', offsetMs); showOffset(); };
$('tap').onclick = () => players.file.unlock().then(tick);
players.yt.onError = (msg) => {
  notice(msg);
  if (role === 'host') { clearTimeout(starting); starting = null; if (state.playing) pause(); }
};
$('codein').value = location.hash.slice(1, 7).toUpperCase();
if ($('codein').value) document.body.dataset.invited = '';

// Za preizkuse
export const debug = { players, get state() { return state; }, get ready() { return ready; }, rawPos, hostNow, get delta() { return clockDelta; } };
