// Mogg Tycoon: sirve la pagina web y conecta a los jugadores entre si.
// Opciones (variables de entorno):
//   PORT                puerto; el hosting lo pone solo
//   ANTHROPIC_API_KEY   opcional: si esta, una IA decide el modo appeal. Sin ella decide un jurado automatico
//   IA_MODELO, IA_MAX_DIA   opcionales: modelo y maximo de veredictos de IA por dia
//   DATABASE_URL        base de datos Postgres: activa las cuentas de jugador
//   ADMIN_USUARIO       tu usuario del juego: solo esa cuenta puede abrir /admin
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { WebSocketServer } = require('ws');
const { badName, niceName, nkey } = require('./nombres.js');
const acc = require('./cuentas.js');

const PORT = process.env.PORT || 3000, PUB = path.join(__dirname, 'public'), DATA = path.join(__dirname, 'datos');
const MAX_CONN = 800, MAX_IP = 20, MAX_MSG = 6000, VERSION = 1;

/* ---------- pagina web ---------- */
const TYPE = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.exe': 'application/octet-stream', '.apk': 'application/vnd.android.package-archive' };
const cache = new Map();
function add(url, full) {
  const ext = path.extname(full), body = fs.readFileSync(full), zip = /html|css|js|svg|txt/.test(ext) ? zlib.gzipSync(body) : null;
  cache.set(url, { body, zip, type: TYPE[ext], tag: '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 16) + '"' });
}
// archivos sueltos junto a server.js: solo paginas, imagenes y fuentes (nunca codigo del servidor)
const LOOSE = { '.html': '/', '.svg': '/img/', '.webp': '/img/', '.png': '/img/', '.woff2': '/fuentes/', '.webmanifest': '/' };
for (const f of fs.readdirSync(__dirname)) { const d = LOOSE[path.extname(f)], full = path.join(__dirname, f); if (d && fs.statSync(full).isFile()) add(d + f, full); }
// si existe la carpeta public, manda ella
if (fs.existsSync(PUB)) for (const f of fs.readdirSync(PUB, { recursive: true })) {
  const full = path.join(PUB, f), ext = path.extname(f);
  if (TYPE[ext] && ext !== '.exe' && ext !== '.apk' && fs.statSync(full).isFile()) add('/' + f.split(path.sep).join('/'), full);
}
if (!cache.has('/index.html') || !cache.has('/jugar.html')) console.error('Faltan archivos: no encuentro index.html o jugar.html');
const HEAD = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'SAMEORIGIN' };
const NOINDEX = { '/admin.html': 1 };
// direccion real del visitante: el hosting la pone en estos encabezados
const ipOf = req => String(req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '').trim().slice(0, 60);
const server = http.createServer((req, res) => {
  const end = (code, text, h) => { res.writeHead(code, { ...HEAD, 'content-type': 'text/plain; charset=utf-8', ...h }); res.end(req.method === 'HEAD' ? undefined : text); };
  let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return end(400, 'Direccion no valida'); }
  if (p.startsWith('/api/')) return void acc.api(req, res, p.slice(5), ipOf(req));
  if (req.method !== 'GET' && req.method !== 'HEAD') return end(405, 'No permitido');
  if (p === '/salud') return end(200, 'ok');
  if (p.startsWith('/descargar')) return end(302, '', { location: '/' });
  if (p === '/') p = '/index.html'; else if (p === '/jugar') p = '/jugar.html'; else if (p === '/admin') p = '/admin.html';
  const f = cache.get(p); if (!f) return end(404, 'No encontrado');
  const h = { ...HEAD, ...(NOINDEX[p] ? { 'x-robots-tag': 'noindex' } : {}), 'content-type': f.type, etag: f.tag, 'cache-control': p.endsWith('.html') ? 'no-cache' : 'public, max-age=86400', vary: 'accept-encoding' };
  if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, h); return res.end(); }
  const z = f.zip && /\bgzip\b/.test(req.headers['accept-encoding'] || ''), body = z ? f.zip : f.body;
  if (z) h['content-encoding'] = 'gzip';
  h['content-length'] = body.length; res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : body);
});

/* ---------- nombres: cada uno pertenece a un solo jugador ---------- */
const NF = path.join(DATA, 'nombres.json'); let names = new Map();
try { names = new Map(Object.entries(JSON.parse(fs.readFileSync(NF, 'utf8')))); } catch {}
let saveT = null;
const saveNames = () => { saveT ??= setTimeout(() => { saveT = null; try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(NF + '.tmp', JSON.stringify(Object.fromEntries(names))); fs.renameSync(NF + '.tmp', NF); } catch (e) { console.error('No pude guardar los nombres:', e.message); } }, 1500); };
function claim(who, n) {
  if (typeof n !== 'string' || n.length > 40 || badName(n)) return 'bad';
  if (acc.on) return acc.claim(who, nkey(n));
  const k = nkey(n), o = names.get(k); if (o) return o === who ? 'ok' : 'taken';
  let mine = 0; for (const v of names.values()) if (v === who) mine++;
  if (mine >= 10 || names.size >= 50000) return 'bad';
  names.set(k, who); saveNames(); return 'ok';
}
const free = (who, n) => { const k = nkey(String(n).slice(0, 40)); if (acc.on) return acc.free(who, k); if (names.get(k) === who) { names.delete(k); saveNames(); } };

/* ---------- jurado del modo appeal ---------- */
const num = (x, a, b) => typeof x === 'number' && isFinite(x) ? Math.max(a, Math.min(b, x)) : a;
const STYLES = { calvo: ['calvo', .05], buzz: ['buzz cut', .72], corto: ['pelo corto', .5], chud: ['flequillo con volumen', .62], norm: ['pelo normal', .4], slick: ['slick back', .72], medio: ['medio largo', .66], mod: ['mod cut', .84], slickT: ['slick back con textura', .92], slickR: ['slick back rubio con textura', .97], largo: ['pelo largo', .74], lado: ['peinado de lado', .68], clasico: ['clásico con volumen', .86], galan: ['medio largo elegante', .98], mullet: ['mullet con textura', .86], lacio: ['melena lacia larga', .9], revuelto: ['pelo desaliñado', .32], punta: ['puntas decoloradas', .95], mohicano: ['mohicano', .55], ondas: ['rubio ondulado largo', .9], rizos: ['rizos con corona de laurel', .93] };
const BEARDS = { no: 'sin barba', pelusa: 'pelusa', tres: 'barba de 3 días', candado: 'candado', full: 'barba completa' };
const look = c => { c = c && typeof c === 'object' ? c : {}; return { s: num(c.s, 0, 1), k: num(c.k, 0, 1), b: num(c.b, 0, 1.3), h: num(c.h, 0, 1), cm: num(c.cm, 150, 200), hr: Object.hasOwn(STYLES, c.hr) ? c.hr : 'norm', bd: Object.hasOwn(BEARDS, c.bd) ? c.bd : 'no', pf: num(c.pf, 0, 6) | 0, ro: num(c.ro, 0, 2) | 0 }; };
const PERFUMES = ['sin perfume', 'colonia de feria', 'Agua de Gym', 'Noche de Mogg', 'Oud del Príncipe', 'Élixir Mâchoire', 'Le Chad Absolu'], ROPAS = ['la de siempre', 'un buen conjunto', 'su mejor conjunto'];
const PARTS = [['s', .3, 'Esa mandíbula entró a la sala antes que él.'], ['k', .22, 'Piel tan limpia que el jurado se vio reflejado.'], ['hair', .2, 'El peinado ganó la votación por sí solo.'], ['b', .13, 'El físico terminó de convencer al jurado.'], ['tall', .08, 'Desde allá arriba se gana más fácil.'], ['h', .07, 'Se nota que duerme y come bien.'], ['pf', .12, 'Olía tan bien que el jurado se distrajo.'], ['ro', .07, 'Venía vestido para portada de revista.']];
function autoJury(a, b) {
  const val = c => ({ s: c.s, k: c.k, b: Math.min(1, c.b), h: c.h, hair: STYLES[c.hr][1] - (c.bd === 'pelusa' ? .12 : 0), tall: (c.cm - 160) / 35, pf: c.pf / 6, ro: c.ro / 2 });
  const A = val(a), B = val(b), sum = q => PARTS.reduce((t, p) => t + q[p[0]] * p[1], 0) + (Math.random() - .5) * .14;
  const w = sum(A) >= sum(B) ? 'a' : 'b', W = w === 'a' ? A : B, X = w === 'a' ? B : A;
  return { w, f: [...PARTS].sort((p, q) => (W[q[0]] - X[q[0]]) * q[1] - (W[p[0]] - X[p[0]]) * p[1])[0][2], ia: false };
}
const KEY = process.env.ANTHROPIC_API_KEY, DAY = +process.env.IA_MAX_DIA || 200, AI_URL = process.env.IA_URL || 'https://api.anthropic.com/v1/messages'; let used = 0, day = '';
async function jury(a, b) {
  a = look(a); b = look(b); const t = new Date().toISOString().slice(0, 10); if (t !== day) { day = t; used = 0; }
  if (!KEY || used >= DAY) return autoJury(a, b);
  used++;
  const flip = Math.random() < .5, [x, y] = flip ? [b, a] : [a, b], d = c => `estructura ${Math.round(c.s * 100)}/100, piel ${Math.round(c.k * 100)}/100, físico ${Math.round(Math.min(1, c.b) * 100)}/100, peinado ${STYLES[c.hr][0]}, ${BEARDS[c.bd]}, ${Math.round(c.cm)} cm, perfume: ${PERFUMES[c.pf]}, ropa: ${ROPAS[c.ro]}`;
  try {
    const r = await fetch(AI_URL, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: process.env.IA_MODELO || 'claude-haiku-5-5', max_tokens: 300, messages: [{ role: 'user', content: `Eres juez de un concurso de estilo en un videojuego de caricatura. Compiten dos personajes inventados, A y B. Decide cuál tiene más appeal en conjunto.\nA: ${d(x)}\nB: ${d(y)}\nElige siempre a uno. Responde solo con JSON: {"ganador":"A" o "B","frase":"una frase corta en español, divertida y sin insultos, que explique por qué ganó, sin nombrar letras"}` }] }) });
    if (!r.ok) throw new Error('la IA respondio ' + r.status);
    const text = (await r.json()).content.filter(c => c.type === 'text').map(c => c.text).join(''), j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)), g = String(j.ganador).toUpperCase();
    if (g !== 'A' && g !== 'B') throw new Error('respuesta no valida');
    return { w: (g === 'A') !== flip ? 'a' : 'b', f: String(j.frase || '').slice(0, 200), ia: true };
  } catch (e) { console.error('Jurado IA:', e.message); return autoJury(a, b); }
}

/* ---------- sala ---------- */
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MSG }), room = new Map(), ips = new Map();
const send = (c, o) => { if (c.ws.readyState === 1 && c.ws.bufferedAmount < 5e5) c.ws.send(JSON.stringify(o)); };
const all = (o, but) => { const s = JSON.stringify(o); for (const c of room.values()) if (c !== but && c.ready && c.ws.readyState === 1 && c.ws.bufferedAmount < 5e5) c.ws.send(s); };
// la sesion solo cuenta si la conexion viene de la propia pagina
const sameSite = req => { try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; } };
const DENY = new Set(['__proto__', 'constructor', 'prototype']);
server.on('upgrade', (req, sock, head) => {
  const ip = ipOf(req);
  if (!/^\/sala\/?(\?|$)/.test(req.url) || room.size >= MAX_CONN || (ips.get(ip) || 0) >= MAX_IP) { sock.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, ws => {
    const c = { ws, id: crypto.randomBytes(8).toString('hex'), p: {}, who: '', ready: false, alive: true, tok: 60, at: Date.now(), judging: false, pair: null, ip, req: { headers: { cookie: sameSite(req) ? req.headers.cookie : '' } } };
    room.set(c.id, c); ips.set(ip, (ips.get(ip) || 0) + 1);
    ws.on('pong', () => c.alive = true); ws.on('error', () => {});
    ws.on('message', (m, bin) => { if (!bin) handle(c, m).catch(e => console.error(e.message)); });
    ws.on('close', () => { room.delete(c.id); const n = ips.get(ip) - 1; n > 0 ? ips.set(ip, n) : ips.delete(ip); if (c.ready) all({ t: 'x', id: c.id }); });
  });
});
async function handle(c, raw) {
  const now = Date.now(); c.tok = Math.min(60, c.tok + (now - c.at) / 1000 * 25); c.at = now;
  if (--c.tok < 0) { if (c.tok < -200) c.ws.terminate(); return; }
  let m; try { m = JSON.parse(raw); } catch { return; } if (!m || typeof m !== 'object') return;
  if (m.t === 'hi' && !c.ready) {
    if (typeof m.tok !== 'string' || m.tok.length < 20 || m.tok.length > 100) return c.ws.close();
    if (m.v !== VERSION) { send(c, { t: 'old' }); return c.ws.close(); }
    if (acc.on) { c.who = await acc.who(c.req).catch(() => null); if (!c.who) { send(c, { t: 'login' }); return c.ws.close(); } if (c.ready || c.ws.readyState !== 1) return; }
    else c.who = crypto.createHash('sha256').update(m.tok).digest('hex').slice(0, 32);
    c.ready = true;
    const mine = {}; if (Array.isArray(m.names)) for (const n of m.names.slice(0, 5)) if (typeof n === 'string' && n.length <= 40) mine[nkey(n)] = claim(c.who, n);
    send(c, { t: 'yo', id: c.id, ia: !!KEY, names: mine, all: [...room.values()].filter(o => o !== c && o.ready).map(o => [o.id, o.p]) });
    return all({ t: 'u', id: c.id, p: {} }, c);
  }
  if (!c.ready) return;
  if (m.t === 'p' && m.d && typeof m.d === 'object' && !Array.isArray(m.d)) {
    const was = c.p.m?.id, p = { ...c.p };
    for (const [k, v] of Object.entries(m.d).slice(0, 10)) { if (DENY.has(k) || k.length > 12) continue; if (v === null) delete p[k]; else p[k] = v; }
    // nadie puede mostrarse con un nombre que es de otra persona
    if (p.card) { const n = p.card.n; if (typeof n !== 'string' || badName(n)) delete p.card; else { const o = (acc.on ? acc.names : names).get(nkey(n)); if (o && o !== c.who) delete p.card; else p.card = { ...p.card, n: niceName(n) }; } }
    if (JSON.stringify(p).length > 4096) return;
    c.p = p;
    if (p.ac) for (const o of room.values()) if (o !== c && o.p.ch?.to === c.id && o.p.ch.id === p.ac) { c.pair = o.id; o.pair = c.id; if (!games.has(p.ac)) games.set(p.ac, { a: c.id, b: o.id, who: { [c.id]: c.who, [o.id]: o.who }, at: now, said: {} }); }
    // en plena pelea, los clicks viajan solo al rival
    const o = p.m && was === p.m.id && Object.keys(m.d).length === 1 && m.d.m ? room.get(c.pair) : null;
    return o ? send(o, { t: 'u', id: c.id, p }) : all({ t: 'u', id: c.id, p }, c);
  }
  if (m.t === 'claim') return send(c, { t: 'r', q: m.q, r: claim(c.who, m.n) });
  if (m.t === 'free') return free(c.who, m.n);
  if (m.t === 'fin') { const g = typeof m.id === 'string' && games.get(m.id); if (!g || !g.who[c.id] || c.id in g.said || now - g.at < 3000) return; g.said[c.id] = !!m.win; return score(m.id, g); }
  if (m.t === 'judge') { if (c.judging || now - (c.judgedAt || 0) < 3000) return send(c, { t: 'r', q: m.q, r: null }); c.judging = true; c.judgedAt = now; try { send(c, { t: 'r', q: m.q, r: await jury(m.a, m.b) }); } finally { c.judging = false; } }
}
/* ---------- resultados: cuentan cuando los dos jugadores dicen lo mismo, o si el perdedor se fue ---------- */
const games = new Map();
function score(id, g) {
  const x = g.said[g.a], y = g.said[g.b], gone = k => !room.has(k);
  const win = x === true && (y === false || y === undefined && gone(g.b)) ? g.a : y === true && (x === false || x === undefined && gone(g.a)) ? g.b : null;
  if (win) { games.delete(id); if (acc.on) acc.result(g.who[win], g.who[win === g.a ? g.b : g.a]); } else if (x !== undefined && y !== undefined) games.delete(id);
}
setInterval(() => { for (const [k, g] of games) if (Date.now() - g.at > 900000) games.delete(k); }, 60000).unref();
setInterval(() => { for (const c of room.values()) { if (!c.alive || (!c.ready && Date.now() - c.at > 15000)) { c.ws.terminate(); continue; } c.alive = false; c.ws.ping(); } }, 25000).unref();
server.listen(PORT, () => console.log(`Mogg Tycoon listo en http://localhost:${PORT}`));
module.exports = { server };
