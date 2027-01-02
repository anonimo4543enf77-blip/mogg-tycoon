// Cuentas de jugador: registro, sesion, partidas guardadas, nombres y record.
// Necesita DATABASE_URL (Postgres). Sin ella el juego funciona igual, pero sin cuentas.
// ADMIN_USUARIO: la unica cuenta que puede usar el panel /admin (regalos y mejoras para otros jugadores).
const crypto = require('crypto');
const { nkey, rude } = require('./nombres.js');
const URL_DB = process.env.DATABASE_URL || '';
const on = !!URL_DB;
let pool = null, ready = false;
const names = new Map(), sess = new Map();
const q = (t, v) => pool.query(t, v);
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const DAYS = 90;

async function boot() {
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: URL_DB, max: 5, idleTimeoutMillis: 10000, connectionTimeoutMillis: 15000 });
    pool.on('error', e => console.error('Base de datos:', e.message));
  }
  try {
    await q(`create table if not exists jugadores(id text primary key, usuario text not null, clave text unique not null, pass text not null, rec text not null,
      partida text, rev int not null default 0, gana int not null default 0, pierde int not null default 0, creado timestamptz not null default now())`);
    await q('create table if not exists sesiones(tok text primary key, jugador text not null references jugadores(id) on delete cascade, vence timestamptz not null)');
    await q('create table if not exists nombres(clave text primary key, jugador text not null references jugadores(id) on delete cascade)');
    await q('create index if not exists sesiones_j on sesiones(jugador)');
    await q('create table if not exists seguidores(seguidor text not null references jugadores(id) on delete cascade, seguido text not null references jugadores(id) on delete cascade, creado timestamptz not null default now(), primary key(seguidor, seguido))');
    await q('create index if not exists seguidores_b on seguidores(seguido)');
    await q('create table if not exists fotos(id serial primary key, jugador text not null references jugadores(id) on delete cascade, datos text not null, texto text not null default \'\', creado timestamptz not null default now())');
    await q('create index if not exists fotos_j on fotos(jugador, creado desc)');
    await q('create table if not exists likes(foto int not null references fotos(id) on delete cascade, jugador text not null references jugadores(id) on delete cascade, primary key(foto, jugador))');
    await q('alter table jugadores add column if not exists premio date');
    for (const c of ['gemas int not null default 0', 'gem_dia date', 'racha int not null default 0', 'gem_lk_dia date', 'gem_lk int not null default 0', 'gem_asc timestamptz', "compras text not null default '[]'", 'gem_din_dia date', 'gem_din int not null default 0', 'casillas int not null default 5'])
      await q('alter table jugadores add column if not exists ' + c);
    await q("alter table jugadores add column if not exists bio text not null default ''");
    for (const c of ['pase_t int not null default 1', `pase_tipos text not null default '[]'`, 'pase_xp int not null default 0', 'pase_prem boolean not null default false', `pase_cob text not null default '{"f":[],"p":[]}'`, 'giros int not null default 10', 'giros_esp int not null default 0',
      'xp_dia date', 'xp_torre int not null default 0', 'xp_mew int not null default 0', 'xp_foto int not null default 0', 'xp_asc timestamptz'])
      await q('alter table jugadores add column if not exists ' + c);
    await q('alter table likes add column if not exists creado timestamptz not null default now()');
    for (const c of ["mis text not null default '{}'", 'jefe_sem text', 'jefes int not null default 0', 'pasarela_t timestamptz', 'cir_t timestamptz', 'ref_by text', 'ref_pago boolean not null default false', 'ref_n int not null default 0', "inv text not null default '[]'", 'visto timestamptz', 'car_dia date', 'giro_dia date', "estilos text not null default '[]'"])
      await q('alter table jugadores add column if not exists ' + c);
    await q('create table if not exists clanes(id serial primary key, nombre text not null, tag text not null, lema text not null default \'\', dueno text not null references jugadores(id) on delete cascade, creado timestamptz not null default now())');
    await q('create unique index if not exists clanes_n on clanes(lower(nombre))');
    await q('create table if not exists clan_miembros(jugador text primary key references jugadores(id) on delete cascade, clan int not null references clanes(id) on delete cascade, desde timestamptz not null default now())');
    await q('create table if not exists clan_msgs(id serial primary key, clan int not null references clanes(id) on delete cascade, jugador text not null references jugadores(id) on delete cascade, texto text not null, creado timestamptz not null default now())');
    await q('create index if not exists clan_msgs_c on clan_msgs(clan, id desc)');
    await q('create table if not exists ajustes(k text primary key, v text not null)');
    await q('create table if not exists avisos(id serial primary key, jugador text not null references jugadores(id) on delete cascade, texto text not null, creado timestamptz not null default now())');
    await q('create index if not exists avisos_j on avisos(jugador, id desc)');
    await q('create table if not exists mercado(id serial primary key, vendedor text not null references jugadores(id) on delete cascade, item text not null, precio int not null, creado timestamptz not null default now())');
    try { const x = (await q("select v from ajustes where k='cfg'")).rows[0]; if (x) CFG = { ...CFG, ...JSON.parse(x.v) }; } catch {}
    await q('create table if not exists mundial_votos(t int not null, ronda int not null, partido int not null, jugador text not null references jugadores(id) on delete cascade, voto text not null, primary key(t, ronda, partido, jugador))');
    await q('create table if not exists comentarios(id serial primary key, foto int not null references fotos(id) on delete cascade, jugador text not null references jugadores(id) on delete cascade, texto text not null, creado timestamptz not null default now())');
    await q('create index if not exists comentarios_f on comentarios(foto, id)');
    await q('create table if not exists regalos(id serial primary key, jugador text not null references jugadores(id) on delete cascade, datos text not null, creado timestamptz not null default now())');
    for (const c of ['hist_n int not null default 0', 'hist_dia date', 'car_comp boolean not null default false']) await q('alter table jugadores add column if not exists ' + c);
    { // 3.0: el Modo Carrera se reemplaza por el Modo Historia; compensamos a quienes jugaron carrera
      const cc = (await q('update jugadores set gemas=gemas+20, car_comp=true where car_dia is not null and not car_comp returning id')).rows;
      for (const x of cc) await aviso(x.id, '📖 El Modo Carrera se reemplazó por el Modo Historia. Te regalamos 20 💎 por tu carrera.');
    }
    for (const c of ['rep_pend int not null default 0', 'rep_dia date', 'rep_n int not null default 0']) await q('alter table jugadores add column if not exists ' + c);
    { // 2.5 coleccion: ya no hay casillas, devolvemos los diamantes de las que compraron
      const dv = (await q('update jugadores set gemas=gemas+(case casillas when 6 then 60 when 7 then 180 when 8 then 380 when 9 then 680 else 1130 end), casillas=5 where casillas > 5 returning id, (case casillas when 5 then 0 else 0 end) x')).rows;
      for (const x of dv) await aviso(x.id, '📚 Llegó la Colección: ya no hay casillas. Te devolvimos los diamantes que gastaste en ellas.');
    }
    await q('delete from sesiones where vence < now()');
    names.clear(); for (const r of (await q('select clave, jugador from nombres')).rows) names.set(r.clave, r.jugador);
    ready = true; console.log('Cuentas activas');
  } catch (e) { console.error('No pude conectar la base de datos:', e.message); setTimeout(boot, 10000).unref(); }
}
if (on) boot();

/* ---------- contraseñas ---------- */
let busy = 0; const line = [];
async function scrypt(p, salt) { // de a pocas a la vez, porque cada una usa 32 MB
  if (busy >= 3) { if (line.length > 60) throw new Fail(503, 'Hay mucha gente entrando. Intenta en un minuto.'); await new Promise(k => line.push(k)); }
  busy++;
  try { return await new Promise((ok, no) => crypto.scrypt(p, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? no(e) : ok(k))); } finally { busy--; line.shift()?.(); }
}
const hash = async p => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + (await scrypt(p, s)).toString('hex'); };
const FAKE = '00'.repeat(16) + ':' + '00'.repeat(32);
const check = async (p, h) => { const [s, k] = h.split(':'); return crypto.timingSafeEqual(await scrypt(p, Buffer.from(s, 'hex')), Buffer.from(k, 'hex')); };
const newCode = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.randomBytes(16); return [...b].map(x => A[x % 32]).join('').replace(/(.{4})(?=.)/g, '$1-'); };
const codeHash = c => sha(String(c).toUpperCase().replace(/[^A-Z0-9]/g, ''));

/* ---------- limites de intentos ---------- */
class Fail extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const hits = new Map();
function limit(k, max, min) { const n = Date.now(), a = (hits.get(k) || []).filter(t => n - t < min * 60000); if (a.length >= max) throw new Fail(429, 'Demasiados intentos. Espera unos minutos.'); a.push(n); hits.set(k, a); }
setInterval(() => { const n = Date.now(); for (const [k, a] of hits) if (n - a[a.length - 1] > 3600000) hits.delete(k); for (const [k, s] of sess) if (n - s.at > 300000) sess.delete(k); }, 60000).unref();

/* ---------- sesion ---------- */
const cookie = req => /(?:^|;\s*)mogg=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
async function who(req) {
  const c = cookie(req); if (!ready || !c) return null; const t = sha(c), m = sess.get(t); if (m && Date.now() - m.at < 300000) return m.id;
  const r = (await q('select jugador from sesiones where tok=$1 and vence > now()', [t])).rows[0]; if (!r) return null; sess.set(t, { id: r.jugador, at: Date.now() }); return r.jugador;
}
const setCookie = (req, res, v, age) => res.setHeader('set-cookie', `mogg=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
async function login(req, res, id) { const t = crypto.randomBytes(32).toString('hex'); await q(`insert into sesiones values($1,$2,now()+interval '${DAYS} days')`, [sha(t), id]); setCookie(req, res, t, DAYS * 86400); }
const drop = id => { for (const [k, s] of sess) if (s.id === id) sess.delete(k); };

const ukey = u => String(u).toLowerCase();
function badUser(u) { if (typeof u !== 'string' || !/^[A-Za-z0-9_]{3,16}$/.test(u)) return 'El usuario lleva de 3 a 16 letras, números o guion bajo.'; if (rude(u)) return 'Elige otro usuario.'; return ''; }
function badPass(p, u) { if (typeof p !== 'string' || p.length < 8) return 'La contraseña necesita 8 caracteres o más.'; if (p.length > 100) return 'La contraseña es muy larga.'; if (ukey(p) === ukey(u) || /^(.)\1+$/.test(p) || /^(12345678|123456789|1234567890|password|contraseña|contrasena|qwertyui|qwerty123|abcd1234|moggtycoon)$/i.test(p)) return 'Esa contraseña es muy fácil de adivinar.'; return ''; }

/* ---------- panel de admin: solo la cuenta de ADMIN_USUARIO ---------- */
const ADMIN = String(process.env.ADMIN_USUARIO || '').trim().toLowerCase();
// personaje exclusivo: solo esta cuenta puede tenerlo
const EXCL = { tipo: 'nelson', clave: 'nelsoooonx' };
const TIPOS = ['chud', 'normie', 'pretty', 'vampiro', 'prince', 'heroico', 'jock', 'ogro', 'bully', 'wolf', 'zombie', 'badboy', 'surf', 'ultra', 'adonis', 'olimp', 'raw', 'fallen', 'starboy', 'rpretty', 'nerd', 'bullyr', 'goodboy', 'vamps', 'incel', 'tiktok', 'gigachad', 'darkm', 'golden', 'oldmoney', 'sigma', 'looks', 'hardm', 'indie', 'gentle', 'alpha', 'doomer', 'street', 'grunge', 'gymcel', 'heightcel', 'framecel', 'anglem', 'football', 'italian', 'raypeat', 'gothic', 'volcel', 'dprince', 'hunter'], AREAS = ['bone', 'skin', 'hair', 'food', 'gym', 'alt'];
async function admin(c) {
  if (!ADMIN || !c.id) throw new Fail(404, 'No encontrado');
  const r = (await q('select clave from jugadores where id=$1', [c.id])).rows[0];
  if (!r || r.clave !== ADMIN) throw new Fail(404, 'No encontrado');
  limit('adm' + c.id, 240, 10);
}
function resumen(p) { // personajes guardados de un jugador, sin el resto de la partida
  let d = null; try { d = JSON.parse(p); } catch {} const l = Array.isArray(d?.slots) ? d.slots : [];
  return l.map(x => x && typeof x === 'object' ? { nm: String(x.nm || '').slice(0, 30), t: TIPOS_FOTO.includes(x.type) ? x.type : '?', taps: +x.taps || 0, money: Math.round(+x.money || 0) } : null);
}

/* ---------- Moggram: la red social del juego ---------- */
const TOP_PREMIO = 500, FILTROS = ['sol', 'rosa', 'menta', 'noche', 'oro', 'diamante', 'arcoiris', 'fuego'], VIP = ['diamante', 'arcoiris', 'fuego'], POSES = ['selfie', 'cuerpo', 'flex', 'jarra', 'saludo'], TIPOS_FOTO = [...TIPOS, EXCL.tipo];
const nro = (x, a, b) => typeof x === 'number' && isFinite(x) ? Math.round(Math.max(a, Math.min(b, x)) * 1000) / 1000 : a;
const palabra = x => typeof x === 'string' && /^[a-zA-Z]{1,12}$/.test(x) ? x : '';
function foto(p) { // solo numeros y palabras cortas: el juego dibuja la foto con esto
  p = p && typeof p === 'object' ? p : {};
  if (!TIPOS_FOTO.includes(p.t)) throw new Fail(400, 'Esa foto no se puede subir.');
  const n = String(p.n || '').replace(/[^\p{L} '-]/gu, '').trim().slice(0, 30);
  return { n, t: p.t, x: nro(p.x, 0, 100), s: nro(p.s, 0, 1), k: nro(p.k, 0, 1), b: nro(p.b, 0, 1.3), h: nro(p.h, 0, 1), o: nro(p.o, 0, 1), cm: nro(p.cm, 140, 210), hr: palabra(p.hr), bd: palabra(p.bd), pf: nro(p.pf, 0, 6) | 0, ro: nro(p.ro, 0, 2) | 0, f: FILTROS.includes(p.f) ? p.f : 'sol', po: POSES.includes(p.po) ? p.po : 'selfie' };
}
const texto = (x, n = 80) => String(x || '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const segs = 'select count(*)::int from seguidores where seguido=';
async function esAdmin(c) { if (!ADMIN || !c.id) return false; const r = (await q('select clave from jugadores where id=$1', [c.id])).rows[0]; return !!r && r.clave === ADMIN; }
async function posts(c, where, args) {
  const r = (await q(`select f.id, f.datos, f.texto, f.creado, j.usuario u, j.id jid, (select count(*)::int from likes l where l.foto=f.id) lk,
    exists(select 1 from likes l where l.foto=f.id and l.jugador=$1) yo, exists(select 1 from seguidores s where s.seguidor=$1 and s.seguido=j.id) sigo, (select count(*)::int from comentarios k where k.foto=f.id) nc
    , j.compras like '%"marco"%' vip, j.compras comp from fotos f join jugadores j on j.id=f.jugador ${where} order by f.creado desc limit 40`, [c.id || '', ...args])).rows;
  return r.map(x => ({ id: x.id, p: JSON.parse(x.datos), txt: x.texto, at: x.creado, u: x.u, lk: x.lk, yo: x.yo, sigo: x.sigo, mia: x.jid === c.id, vip: x.vip, nc: x.nc, ...adorno(x.comp) }));
}
function adorno(comp) { let l = []; try { l = JSON.parse(comp); } catch {} const t = l.filter(x => typeof x === 'string' && x.startsWith('t:')).pop();
  return { tit: t ? t.slice(2) : '', mk: l.includes('marco_t2') ? 't2' : l.includes('marco_leyenda') ? 'leyenda' : l.includes('marco_t1') ? 't1' : '' }; }
let topRed = { at: 0, l: [] };
async function top() {
  if (Date.now() - topRed.at > 20000) topRed = { at: Date.now(), l: (await q(`select j.id, j.usuario u, count(s.seguidor)::int n from jugadores j join seguidores s on s.seguido=j.id
    group by j.id order by n desc, min(s.creado) asc limit 10`)).rows };
  return topRed.l;
}
// el top 1 de seguidores recibe $500 en todos sus personajes, una vez al dia
async function premio(c) {
  const t = (await top())[0]; if (!t || t.id !== c.id) return;
  const r = await q('update jugadores set premio=current_date where id=$1 and (premio is null or premio < current_date)', [c.id]);
  if (r.rowCount) await q('insert into regalos(jugador, datos) values($1,$2)', [c.id, JSON.stringify({ nm: '*', max: [], dinero: TOP_PREMIO, tipo: '', descanso: false, msg: 'Premio diario por ser el top 1 de Moggram' })]);
}
/* ---------- diamantes: moneda de la cuenta ---------- */
// todo se suma y se descuenta aqui; el navegador solo muestra y aplica lo que el servidor aprueba
/* ---------- ajustes que el admin cambia sin subir otra version ---------- */
let CFG = { off: [] }; // off: arquetipos temporales que ya no salen en la ruleta
const TEMPORALES = ['vamps'];
/* ---------- misiones: el juego avisa que la cumplio, el servidor pone topes ---------- */
const MIS = { d: { n: 3, g: 5, xp: 60 }, w: { n: 3, g: 20, xp: 200 } };
const semana = () => { const d = new Date(Date.now() - 3 * 3600e3), y = new Date(Date.UTC(d.getUTCFullYear(), 0, 1)); return d.getUTCFullYear() + '-' + Math.ceil(((d - y) / 864e5 + y.getUTCDay() + 1) / 7); };
const diaCL = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
/* ---------- jefes: uno por semana, premio una vez ---------- */
const JEFE_G = 25;
/* ---------- 2.2: eventos, cirugias, accesorios, invitaciones ---------- */
const EVS = { aura: { n: '✨ Lluvia de aura', d: 'Tus clicks valen el doble.' }, dinero: { n: '💸 Día de pago', d: 'Ganas el doble de dinero.' }, luz: { n: '🔌 Corte de luz en el gym', d: 'El gym rinde la mitad… pero la barbería y el spa rinden el doble.' }, talento: { n: '🕶️ Llegó un cazatalentos', d: 'La pasarela paga el doble de diamantes y no tienes que esperar.' } };
const hashS = t => { let h = 2166136261; for (const ch of String(t)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; };
function evento() { // el del admin manda; si no, hay eventos automaticos 3 veces al dia por 30 minutos
  if (CFG.ev && CFG.ev.fin > Date.now() && EVS[CFG.ev.k]) return { k: CFG.ev.k, fin: CFG.ev.fin, ...EVS[CFG.ev.k], admin: true };
  const cl = new Date(Date.now() - 3 * 3600e3), dia = cl.toISOString().slice(0, 10), h = cl.getUTCHours(), m = cl.getUTCMinutes();
  const horas = [11 + hashS(dia) % 3, 16 + hashS(dia + 'b') % 3, 20 + hashS(dia + 'c') % 3];
  if (m < 30 && horas.includes(h)) { const k = Object.keys(EVS)[hashS(dia + h) % 4]; return { k, fin: Date.now() + (30 - m) * 6e4 - cl.getUTCSeconds() * 1e3, ...EVS[k] }; }
  const sig = horas.map(x => x * 60).find(x => x > h * 60 + m); return { k: null, prox: sig != null ? Date.now() + (sig - h * 60 - m) * 6e4 : null };
}
const CIR = { cland: { p: 15, mal: .75, n: 'Clandestina' }, clin: { p: 40, mal: .57, n: 'Clínica' }, pro: { p: 100, mal: .30, n: 'Cirujano Pro' } };
const ACC = { lentes: { n: 'Lentes de sol', w: 40 }, plata: { n: 'Cadena de plata', w: 30 }, aro: { n: 'Aro de oro', w: 15 }, oro: { n: 'Cadena de oro', w: 9 }, marca: { n: 'Lentes de marca', w: 5 }, corona: { n: 'Corona', w: 1 } };
const ESTILO_P = { normie_uni: 60, pretty_cap: 60, ultra_profe: 60, vampiro_uni: 60, chud_ajedrez: 60, bully_fondo: 60, adonis_presi: 60, nerd_feria: 60, incel_compu: 60, oldm_new: 60, bully_rock: 60, prince_play: 60, ultra_mist: 60, incel_beta: 60, pretty_soft: 60, normie_mog: 60, normie_bloom: 60, rpretty_asc: 60, adonis_model: 60, starboy_super: 60, vampiro_sin: 60, olimp_war: 60, pretty_vik: 60 };
const EVO = { normie: { ultra: 150 }, pretty: { prince: 220, rpretty: 220 }, chud: { nerd: 120 }, bully: { badboy: 250, bullyr: 250 }, adonis: { olimp: 300 } };
// 3.1: la tienda muestra solo 5 estilos y cambia cada 7 horas (igual para todos)
const ROT_MS = 7 * 3600e3;
function rotEst(slot) {
  let a = slot * 2654435761 >>> 0; const rnd = () => { a = a + 0x6D2B79F5 >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const l = Object.keys(ESTILO_P).sort(); for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
  return l.slice(0, 5);
}
async function estilos(id) { try { return JSON.parse((await q('select estilos from jugadores where id=$1', [id])).rows[0]?.estilos || '[]'); } catch { return []; } }
const ACC_P = { lentes: 20, plata: 25, aro: 40, oro: 60, marca: 90 };
const accRand = () => { let x = Math.random() * 100; for (const [k, v] of Object.entries(ACC)) { if ((x -= v.w) < 0) return k; } return 'lentes'; };
async function inv(id) { try { return JSON.parse((await q('select inv from jugadores where id=$1', [id])).rows[0]?.inv || '[]'); } catch { return []; } }
async function darAcc(id, k) { await q("update jugadores set inv=(coalesce(inv,'[]')::jsonb || to_jsonb($2::text))::text where id=$1", [id, k]); }
async function aviso(id, t) { await q('insert into avisos(jugador, texto) values($1,$2)', [id, t]); await q('delete from avisos where jugador=$1 and id < (select min(id) from (select id from avisos where jugador=$1 order by id desc limit 30) x)', [id]); }
async function pagarRef(id) { // el invitado llego a nivel 2 del pase: premio para los dos
  const r = (await q("update jugadores set ref_pago=true where id=$1 and ref_by is not null and not ref_pago and pase_xp >= $2 returning ref_by, usuario", [id, 2 * PASE.xpNivel])).rows[0]; if (!r) return;
  const a = await q('update jugadores set ref_n=ref_n+1, gemas=gemas+15 where id=$1 and ref_n < 10 returning usuario', [r.ref_by]);
  await gemas(id, 15); await aviso(id, '🎁 ¡Llegaste a nivel 2 del pase! Tú y quien te invitó ganaron 15 💎.');
  if (a.rowCount) await aviso(r.ref_by, `🎁 ${r.usuario} entró con tu código y ya juega en serio: +15 💎.`);
}
/* ---------- clanes ---------- */
const CLAN_MAX = 20, CLAN_P = 30;
const MALA = /(mierd|culia|culiao|conchetum|conchat|ctm|csm|pendej|porno|hitler|fuck|nigg|fagg|pedofil|violad|nazi|maric|weon|hueon|puta|puto|verga|zorra|sexo|xxx|droga|suicid|matate)/i;
const limpiar = t => texto(t, 140).replace(/https?:\/\/\S+|www\.\S+|\S+\.(com|cl|net|org|gg|io|me|ly)\b\S*/gi, '***').replace(/(\+?\d[\d\s.-]{6,}\d)/g, '***').replace(/\S+/g, w => MALA.test(w.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) ? '***' : w);
const clanN = x => texto(x, 24).replace(/[^\p{L}\p{N} _-]/gu, '').trim();
async function miClan(id) { return (await q('select c.* from clan_miembros m join clanes c on c.id=m.clan where m.jugador=$1', [id])).rows[0] || null; }
async function clanInfo(cid, id) {
  const c = (await q('select c.id, c.nombre, c.tag, c.lema, c.creado, j.usuario dueno from clanes c join jugadores j on j.id=c.dueno where c.id=$1', [cid])).rows[0]; if (!c) return null;
  const m = (await q('select j.usuario u, j.gana w, j.jefes jf, m.desde, j.id=$2 yo from clan_miembros m join jugadores j on j.id=m.jugador where m.clan=$1 order by j.gana desc, m.desde', [cid, id || ''])).rows;
  const msgs = (await q('select k.id, k.texto t, k.creado, j.usuario u from clan_msgs k join jugadores j on j.id=k.jugador where k.clan=$1 order by k.id desc limit 60', [cid])).rows.reverse();
  return { ...c, pts: m.reduce((a, x) => a + x.w * 10 + x.jf * 50, 0), m, msgs, max: CLAN_MAX };
}
async function clanTop(qs) {
  return (await q(`select c.id, c.nombre, c.tag, c.lema, count(m.jugador)::int n, coalesce(sum(j.gana * 10 + j.jefes * 50), 0)::int pts from clanes c left join clan_miembros m on m.clan=c.id left join jugadores j on j.id=m.jugador
    ${qs ? 'where lower(c.nombre) like $1 or lower(c.tag) like $1' : ''} group by c.id order by pts desc, c.id limit 30`, qs ? ['%' + qs.toLowerCase() + '%'] : [])).rows;
}
/* ---------- Mundial de arquetipos: 16 arquetipos, 1 vs 1, la gente vota quien avanza ---------- */
const MUNDIAL = { t: 1, ini: '2026-12-30T03:00:00Z', horas: 48, octavos: [['prince', 'pretty'], ['adonis', 'olimp'], ['chud', 'normie'], ['ogro', 'ultra'], ['vampiro', 'vamps'], ['fallen', 'starboy'], ['jock', 'bully'], ['wolf', 'raw']] };
const RONDAS = ['Octavos de final', 'Cuartos de final', 'Semifinal', 'Final'];
async function mundial(id, todo) {
  const ini = Date.parse(MUNDIAL.ini), dur = MUNDIAL.horas * 3600e3, cur = Math.floor((Date.now() - ini) / dur);
  const votos = {}; for (const x of (await q('select ronda, partido, voto, count(*)::int n from mundial_votos where t=$1 group by 1, 2, 3', [MUNDIAL.t])).rows) votos[`${x.ronda}:${x.partido}:${x.voto}`] = x.n;
  const mis = {}; if (id) for (const x of (await q('select ronda, partido, voto from mundial_votos where t=$1 and jugador=$2', [MUNDIAL.t, id])).rows) mis[`${x.ronda}:${x.partido}`] = x.voto;
  const rondas = []; let pares = MUNDIAL.octavos;
  for (let r = 0; r < 4; r++) {
    const abierta = r === cur, cerrada = r < cur;
    const p = pares.map(([a, b], i) => {
      const va = votos[`${r}:${i}:${a}`] || 0, vb = votos[`${r}:${i}:${b}`] || 0, yo = mis[`${r}:${i}`] || null, ver = cerrada || !!yo || !!todo;
      return { a, b, va: ver ? va : null, vb: ver ? vb : null, yo, g: cerrada ? (vb > va ? b : a) : null };
    });
    rondas.push({ n: RONDAS[r], abierta, cerrada, p });
    if (!cerrada) break;
    pares = []; for (let i = 0; i < p.length; i += 2) if (p[i + 1]) pares.push([p[i].g, p[i + 1].g]);
    if (!pares.length) break;
  }
  const fin = cur < 0 ? ini : cur < 4 ? ini + (cur + 1) * dur : null;
  return { t: MUNDIAL.t, cur, fin, rondas, campeon: cur >= 4 ? rondas[3]?.p[0]?.g : null };
}
const CAS_P = [60, 120, 200, 300, 450]; // precio de la casilla 6, 7, 8, 9 y 10: cada una cuesta mas
const TIENDA = { filtros: { p: 30, unico: 1 }, marco: { p: 40, unico: 1 }, dinero: { p: 15, dia: 3 }, energia: { p: 8 } };
async function gemas(id, n) { await q('update jugadores set gemas=gemas+$2 where id=$1', [id, n]); }
async function estado(id) {
  const r = (await q('select gemas, racha, gem_dia, compras, casillas, (gem_dia is not null and gem_dia >= current_date) hoy from jugadores where id=$1', [id])).rows[0];
  if (!r) throw new Fail(401, 'Entra a tu cuenta primero.'); let c = []; try { c = JSON.parse(r.compras); } catch {}
  const cas = Math.min(Math.max(r.casillas | 0, 5), 10);
  return { g: r.gemas, racha: r.racha, hoy: r.hoy, compras: Array.isArray(c) ? c : [], tienda: TIENDA, cas, casP: CAS_P[cas - 5] ?? null };
}
/* ---------- pase de batalla: temporada 1 ---------- */
const PASE = { t: 2, nombre: 'Look School', fin: '2027-03-01T03:00:00Z', precio: 250, xpNivel: 100, niveles: 100, giro: 3, giroEsp: 50 };
const REP_G = {'football': 2, 'italian': 8, 'raypeat': 4, 'gothic': 12, 'heightcel': 1, 'framecel': 1, 'anglem': 1, 'street': 2, 'grunge': 1, 'gymcel': 1, 'volcel': 2, 'dprince': 12, 'hunter': 2, 'doomer': 1, 'indie': 1, 'gentle': 4, 'alpha': 12, 'tiktok': 2, 'gigachad': 15, 'darkm': 8, 'golden': 12, 'oldmoney': 4, 'sigma': 8, 'looks': 1, 'hardm': 2, 'chud': 1, 'normie': 1, 'vampiro': 8, 'incel': 1, 'pretty': 1, 'prince': 8, 'heroico': 8, 'jock': 12, 'bully': 8, 'ogro': 1, 'wolf': 12, 'zombie': 12, 'badboy': 15, 'surf': 2, 'ultra': 2, 'adonis': 2, 'olimp': 4, 'raw': 15, 'nerd': 12, 'bullyr': 15, 'goodboy': 15, 'fallen': 15, 'vamps': 15, 'starboy': 12, 'rpretty': 8, 'nelson': 15}; // diamantes por repetido segun rareza
const TIPOS_PASE = { 30: 'nerd', 60: 'bullyr', 100: 'goodboy' };
// arquetipos que se pueden comprar con diamantes (no todos)
const TIENDA_T = { pretty: 40, surf: 40, adonis: 60, vampiro: 120, heroico: 150, wolf: 250 };
const PREMIOS = (() => { // [gratis, premium] por nivel
  const T = { 20: 'Delegado de curso', 40: 'Mejor compañero', 80: 'Rey del recreo', 90: 'Cuadro de honor' }, l = [];
  for (let n = 1; n <= PASE.niveles; n++) {
    const f = n === 100 ? { k: 'titulo', v: 'Graduado T2' } : n % 10 === 0 ? { k: 'giro', n: 1 } : n % 5 === 0 ? { k: 'gemas', n: 5 } : n % 3 === 0 ? { k: 'energia' } : { k: 'dinero', n: 200 * n };
    const p = TIPOS_PASE[n] ? { k: 'tipo', v: TIPOS_PASE[n] } : n === 50 ? { k: 'marco', v: 'marco_t2' } : T[n] ? { k: 'titulo', v: T[n] } : n % 25 === 0 ? { k: 'giro_esp', n: 1 } : n % 10 === 0 ? { k: 'giro', n: 2 }
      : n % 5 === 0 ? { k: 'gemas', n: 15 } : n % 2 === 0 ? { k: 'dinero', n: 600 * n } : { k: 'gemas', n: 3 };
    l.push([f, p]);
  }
  return l;
})();
async function xp(id, n) { await q('update jugadores set pase_xp=least(pase_xp+$2, $3) where id=$1', [id, n, PASE.niveles * PASE.xpNivel]); try { await pagarRef(id); } catch {} }
async function hoyXp(id) { await q('update jugadores set xp_dia=current_date, xp_torre=0, xp_mew=0, xp_foto=0 where id=$1 and (xp_dia is null or xp_dia < current_date)', [id]); }
const acabo = () => Date.now() > Date.parse(PASE.fin);
async function pase(id) {
  let r = (await q('select pase_t, pase_tipos, pase_xp, pase_prem, pase_cob, giros, giros_esp, gemas, (giro_dia is null or giro_dia < current_date) diario from jugadores where id=$1', [id])).rows[0]; if (!r) throw new Fail(401, 'Entra a tu cuenta primero.');
  if (r.pase_t !== PASE.t) { // temporada nueva: el pase parte de cero (los giros y diamantes se mantienen)
    await q(`update jugadores set pase_t=$2, pase_xp=0, pase_prem=false, pase_cob='{"f":[],"p":[]}', pase_tipos='[]' where id=$1 and pase_t<>$2`, [id, PASE.t]);
    r = { ...r, pase_t: PASE.t, pase_xp: 0, pase_prem: false, pase_cob: '{"f":[],"p":[]}', pase_tipos: '[]' };
  }
  let cob = { f: [], p: [] }; try { cob = JSON.parse(r.pase_cob); } catch {}
  let tipos = []; try { tipos = JSON.parse(r.pase_tipos).filter(k => TIPOS.includes(k)); } catch {}
  return { t: PASE.t, nombre: PASE.nombre, fin: PASE.fin, acabo: acabo(), tipos: acabo() ? [] : tipos, xp: r.pase_xp, nivel: Math.min(PASE.niveles, Math.floor(r.pase_xp / PASE.xpNivel)), prem: r.pase_prem, cob, giros: r.giros, giros_esp: r.giros_esp, diario: r.diario, g: r.gemas, precio: PASE.precio, xpNivel: PASE.xpNivel, giro: PASE.giro, giroEsp: PASE.giroEsp, premios: PREMIOS };
}
const red = c => { if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para usar Moggram.'); };

const API = {
  async 'GET pase'(c) { if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); return pase(c.id); },
  async 'POST pase-xp'(c) { // lo que el juego reporta, con topes por dia
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('xp' + c.id, 60, 1); await hoyXp(c.id); const k = c.b.k; let r;
    if (k === 'torre') r = await q('update jugadores set xp_torre=xp_torre+1 where id=$1 and xp_torre < 12 returning 40 n', [c.id]);
    else if (k === 'repetido') r = await q('update jugadores set xp_mew=xp_mew+1 where id=$1 and xp_mew < 5 returning 20 n', [c.id]);
    else if (k === 'ascenso') r = await q("update jugadores set xp_asc=now() where id=$1 and (xp_asc is null or xp_asc < now() - interval '6 hours') returning 200 n", [c.id]);
    else throw new Fail(400, 'No válido.');
    const n = r.rows[0]?.n || 0; if (n) await xp(c.id, n); return { n, ...await pase(c.id) };
  },
  async 'POST pase-comprar'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); if (acabo()) throw new Fail(400, 'La temporada ya terminó.'); await pase(c.id);
    const r = await q('update jugadores set gemas=gemas-$2, pase_prem=true where id=$1 and not pase_prem and gemas >= $2', [c.id, PASE.precio]);
    if (!r.rowCount) { const p = await pase(c.id); throw new Fail(400, p.prem ? 'Ya tienes el pase premium.' : `Te faltan diamantes: el pase premium cuesta ${PASE.precio} 💎.`); }
    return pase(c.id);
  },
  async 'POST pase-cobrar'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('pc' + c.id, 120, 1);
    const n = c.b.n, tr = c.b.p ? 'p' : 'f'; if (!Number.isInteger(n) || n < 1 || n > PASE.niveles) throw new Fail(400, 'Nivel no válido.');
    const e = await pase(c.id); if (e.acabo) throw new Fail(400, 'La temporada ya terminó.'); if (e.nivel < n) throw new Fail(400, 'Todavía no llegas a ese nivel.'); if (tr === 'p' && !e.prem) throw new Fail(400, 'Ese premio es del pase premium.');
    if (e.cob[tr].includes(n)) throw new Fail(400, 'Ya lo cobraste.');
    const cob = { ...e.cob, [tr]: [...e.cob[tr], n] }, old = JSON.stringify(e.cob);
    const u = await q('update jugadores set pase_cob=$2 where id=$1 and pase_cob=$3', [c.id, JSON.stringify(cob), (await q('select pase_cob from jugadores where id=$1', [c.id])).rows[0].pase_cob]);
    if (!u.rowCount) throw new Fail(409, 'Intenta de nuevo.');
    const P = PREMIOS[n - 1][tr === 'p' ? 1 : 0], gift = d => q('insert into regalos(jugador, datos) values($1,$2)', [c.id, JSON.stringify({ nm: '*', max: [], dinero: 0, tipo: '', descanso: false, ...d, msg: `Pase de batalla, nivel ${n}` })]);
    if (P.k === 'gemas') await gemas(c.id, P.n);
    else if (P.k === 'giro') await q('update jugadores set giros=giros+$2 where id=$1', [c.id, P.n]);
    else if (P.k === 'giro_esp') await q('update jugadores set giros_esp=giros_esp+$2 where id=$1', [c.id, P.n]);
    else if (P.k === 'dinero') await gift({ dinero: P.n });
    else if (P.k === 'energia') await gift({ descanso: true });
    else if (P.k === 'tipo') { if (!e.tipos.includes(P.v)) await q('update jugadores set pase_tipos=$2 where id=$1', [c.id, JSON.stringify([...e.tipos, P.v])]); }
    else { const l = (await estado(c.id)).compras, v = P.k === 'titulo' ? 't:' + P.v : P.v; if (!l.includes(v)) await q('update jugadores set compras=$2 where id=$1', [c.id, JSON.stringify([...l, v])]); }
    return { premio: P, ...await pase(c.id) };
  },
  async 'POST pase-cobrar-todo'(c) { // cobra todo lo pendiente de una vez y junta el dinero en un solo regalo
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('pct' + c.id, 10, 1);
    const raw = (await q('select pase_cob from jugadores where id=$1', [c.id])).rows[0].pase_cob, e = await pase(c.id), cob = { f: [...e.cob.f], p: [...e.cob.p] };
    if (e.acabo) throw new Fail(400, 'La temporada ya terminó.');
    let gem = 0, gir = 0, esp = 0, din = 0, ene = false, n = 0; const add = [], tip = [...e.tipos];
    for (let i = 1; i <= e.nivel; i++) for (const tr of e.prem ? ['f', 'p'] : ['f']) {
      if (cob[tr].includes(i)) continue; cob[tr].push(i); n++; const P = PREMIOS[i - 1][tr === 'p' ? 1 : 0];
      if (P.k === 'gemas') gem += P.n; else if (P.k === 'giro') gir += P.n; else if (P.k === 'giro_esp') esp += P.n; else if (P.k === 'dinero') din += P.n; else if (P.k === 'energia') ene = true; else if (P.k === 'tipo') { if (!tip.includes(P.v)) tip.push(P.v); } else add.push(P.k === 'titulo' ? 't:' + P.v : P.v);
    }
    if (!n) return { n, ...e };
    const l = (await estado(c.id)).compras, comp = JSON.stringify([...l, ...add.filter(v => !l.includes(v))]);
    const u = await q('update jugadores set pase_cob=$2, gemas=gemas+$4, giros=giros+$5, giros_esp=giros_esp+$6, compras=$7, pase_tipos=$8 where id=$1 and pase_cob=$3', [c.id, JSON.stringify(cob), raw, gem, gir, esp, comp, JSON.stringify(tip)]);
    if (!u.rowCount) throw new Fail(409, 'Intenta de nuevo.');
    if (din || ene) await q('insert into regalos(jugador, datos) values($1,$2)', [c.id, JSON.stringify({ nm: '*', max: [], dinero: din, tipo: '', descanso: ene, msg: 'Pase de batalla' })]);
    return { n, ...await pase(c.id) };
  },
  async 'POST historia'(c) { // premio por terminar un capitulo del Modo Historia: una vez por capitulo, en orden y uno por dia
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('hist' + c.id, 10, 1);
    const n = c.b.n | 0; if (n < 0 || n > 9) throw new Fail(400, 'Capítulo no válido.');
    const g = n == 9 ? 30 : 10;
    const u = await q('update jugadores set hist_n=$2+1, hist_dia=current_date, gemas=gemas+$3 where id=$1 and hist_n=$2 and (hist_dia is null or hist_dia < current_date) returning gemas', [c.id, n, g]);
    if (!u.rowCount) return { n: 0, g: (await pase(c.id)).g };
    return { n: g, g: u.rows[0].gemas };
  },
  async 'POST repetido'(c) { // diamantes por un arquetipo repetido en la ruleta (solo despues de un giro, maximo 30 al dia)
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('rep' + c.id, 30, 1);
    const k = c.b.k; if (!TIPOS.includes(k)) throw new Fail(400, 'Arquetipo no válido.');
    const n = REP_G[k] || 1;
    await q('update jugadores set rep_dia=current_date, rep_n=0 where id=$1 and (rep_dia is null or rep_dia < current_date)', [c.id]);
    const u = await q('update jugadores set rep_pend=rep_pend-1, rep_n=rep_n+$2, gemas=gemas+$2 where id=$1 and rep_pend > 0 and rep_n+$2 <= 30 returning gemas', [c.id, n]);
    if (!u.rowCount) { await q('update jugadores set rep_pend=greatest(rep_pend-1, 0) where id=$1', [c.id]); return { n: 0, g: (await pase(c.id)).g }; }
    return { n, g: u.rows[0].gemas };
  },
  async 'POST pase-usar'(c) { // pone en una casilla un arquetipo ganado en el pase (se puede guardar hasta que acabe la temporada)
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('pu' + c.id, 20, 1);
    const e = await pase(c.id), k = c.b.k; if (e.acabo) throw new Fail(400, 'La temporada ya terminó.');
    if (!e.tipos.includes(k)) throw new Fail(400, 'No tienes ese arquetipo por reclamar.');
    const u = await q("update jugadores set pase_tipos=$2 where id=$1 and pase_tipos like $3", [c.id, JSON.stringify(e.tipos.filter(x => x !== k)), '%"' + k + '"%']);
    if (!u.rowCount) throw new Fail(409, 'Intenta de nuevo.');
    return pase(c.id);
  },
  async 'GET tienda'(c) { const slot = Math.floor(Date.now() / ROT_MS); return { l: Object.entries(TIENDA_T).map(([k, p]) => ({ k, p })), g: c.id ? (await pase(c.id)).g : 0, est: rotEst(slot), fin: (slot + 1) * ROT_MS }; },
  async 'POST tienda-comprar'(c) {
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para comprar en la tienda.'); limit('tc' + c.id, 20, 1);
    const k = c.b.k, p = TIENDA_T[k]; if (!p) throw new Fail(400, 'Ese arquetipo no está en la tienda.');
    const r = await q('update jugadores set gemas=gemas-$2 where id=$1 and gemas >= $2 returning gemas', [c.id, p]);
    if (!r.rowCount) throw new Fail(400, `Te faltan diamantes: cuesta ${p} 💎.`);
    return { k, g: r.rows[0].gemas };
  },
  async 'POST girar'(c) { // cada giro de ruleta: primero los gratis, despues diamantes
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('gir' + c.id, 30, 1);
    const esp = !!c.b.esp, col = esp ? 'giros_esp' : 'giros', precio = esp ? PASE.giroEsp : PASE.giro;
    let r = esp ? { rowCount: 0 } : await q('update jugadores set giro_dia=current_date where id=$1 and (giro_dia is null or giro_dia < current_date)', [c.id]), pago = 'diario';
    if (!r.rowCount) { r = await q(`update jugadores set ${col}=${col}-1 where id=$1 and ${col} > 0`, [c.id]); pago = 'giro'; }
    if (!r.rowCount) { r = await q('update jugadores set gemas=gemas-$2 where id=$1 and gemas >= $2', [c.id, precio]); pago = 'gemas'; }
    if (r.rowCount) await q('update jugadores set rep_pend=least(rep_pend+1, 5) where id=$1', [c.id]);
    if (!r.rowCount) throw new Fail(400, esp ? `Un giro especial cuesta ${precio} 💎 y no te alcanza.` : `Se acabaron tus giros gratis. Cada giro cuesta ${precio} 💎 y no te alcanza.`);
    return { pago, ...await pase(c.id) };
  },
  async 'GET misiones'(c) {
    if (!c.id) return { cuenta: false };
    let m = {}; try { m = JSON.parse((await q('select mis from jugadores where id=$1', [c.id])).rows[0]?.mis || '{}'); } catch {}
    const d = diaCL(), w = semana(); return { cuenta: true, dia: d, sem: w, dl: m.d === d ? m.dl || [] : [], wl: m.w === w ? m.wl || [] : [], jefe: (await q('select jefe_sem from jugadores where id=$1', [c.id])).rows[0]?.jefe_sem === w };
  },
  async 'POST mision'(c) { // cobrar una mision cumplida
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para cobrar misiones.'); limit('mis' + c.id, 30, 1);
    const per = c.b.per === 'w' ? 'w' : 'd', k = String(c.b.k || '').slice(0, 20); if (!/^[a-z0-9]+$/.test(k)) throw new Fail(400, 'Misión no válida.');
    const row = (await q('select mis from jugadores where id=$1', [c.id])).rows[0]; let m = {}; try { m = JSON.parse(row?.mis || '{}'); } catch {}
    const cur = per === 'd' ? diaCL() : semana(), l = m[per] === cur ? (m[per + 'l'] || []) : [];
    if (l.includes(k)) throw new Fail(400, 'Ya cobraste esta misión.'); if (l.length >= MIS[per].n) throw new Fail(400, 'Ya cobraste todas las misiones de ' + (per === 'd' ? 'hoy.' : 'esta semana.'));
    m[per] = cur; m[per + 'l'] = [...l, k];
    const u = await q('update jugadores set mis=$2, gemas=gemas+$3 where id=$1 and mis=$4', [c.id, JSON.stringify(m), MIS[per].g, row.mis]); if (!u.rowCount) throw new Fail(409, 'Intenta de nuevo.');
    await xp(c.id, MIS[per].xp); let acc = null; if (per === 'w' && Math.random() < .5) { acc = accRand(); await darAcc(c.id, acc); } return { ...await estado(c.id), n: MIS[per].g, xp: MIS[per].xp, acc };
  },
  async 'GET evento'(c) { return evento(); },
  async 'POST saludo'(c) { // saludar a otro jugador en la ciudad
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para saludar.'); limit('sal' + c.id, 20, 10);
    const e = ['👋', '🔥', '💀', '😎'].includes(c.b.e) ? c.b.e : '👋', x = (await q('select id from jugadores where clave=$1', [ukey(c.b.u)])).rows[0]; if (!x || x.id === c.id) throw new Fail(404, 'No encontré a ese jugador.');
    if ((await q("select 1 from avisos where jugador=$1 and texto like $2 and creado > now() - interval '10 minutes'", [x.id, '%' + (await q('select usuario from jugadores where id=$1', [c.id])).rows[0].usuario + ' te%'])).rowCount) throw new Fail(400, 'Ya lo saludaste hace poco.');
    const yo = (await q('select usuario from jugadores where id=$1', [c.id])).rows[0].usuario; await aviso(x.id, `${e} ${yo} te saludó en Mogg City.`); return { ok: true };
  },
  async 'POST estilo-comprar'(c) { // estilos (skins) de la tienda: solo cambian el look
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para comprar.'); limit('est' + c.id, 20, 1); const k = c.b.k, p = ESTILO_P[k]; if (!p) throw new Fail(400, 'Ese estilo no existe.');
    const l = await estilos(c.id); if (l.includes(k)) throw new Fail(400, 'Ya tienes ese estilo.');
    const sl = Math.floor(Date.now() / ROT_MS); if (!rotEst(sl).includes(k) && !(Date.now() - sl * ROT_MS < 120e3 && rotEst(sl - 1).includes(k))) throw new Fail(400, 'Ese estilo ya no está en la tienda. La tienda cambia cada 7 horas.');
    const u = await q('update jugadores set gemas=gemas-$2 where id=$1 and gemas >= $2', [c.id, p]); if (!u.rowCount) throw new Fail(400, `Cuesta ${p} 💎 y no te alcanza.`);
    await q('update jugadores set estilos=$2 where id=$1', [c.id, JSON.stringify([...l, k])]); return { est: [...l, k], ...await estado(c.id) };
  },
  async 'POST evolucionar'(c) { // evolucion de un arquetipo: cuesta muchos diamantes
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para evolucionar.'); limit('evo' + c.id, 10, 1); const p = EVO[c.b.de]?.[c.b.a]; if (!p) throw new Fail(400, 'Esa evolución no existe.');
    const u = await q('update jugadores set gemas=gemas-$2 where id=$1 and gemas >= $2', [c.id, p]); if (!u.rowCount) throw new Fail(400, `Evolucionar cuesta ${p} 💎 y no te alcanza.`);
    return { ok: true, ...await estado(c.id) };
  },
  async 'POST acc-comprar'(c) { // tienda de accesorios: lentes, collares y aros
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para comprar.'); limit('acc' + c.id, 20, 1); const p = ACC_P[c.b.k]; if (!p) throw new Fail(400, 'Ese accesorio no se vende en la tienda.');
    const u = await q('update jugadores set gemas=gemas-$2 where id=$1 and gemas >= $2', [c.id, p]); if (!u.rowCount) throw new Fail(400, `Cuesta ${p} 💎 y no te alcanza.`);
    await darAcc(c.id, c.b.k); return { inv: await inv(c.id), ...await estado(c.id) };
  },
  async 'POST cirugia'(c) {
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para operarte.'); limit('cir' + c.id, 10, 1);
    const T = CIR[c.b.nivel]; if (!T) throw new Fail(400, 'Elige una cirugía.');
    const u = await q("update jugadores set gemas=gemas-$2, cir_t=now() where id=$1 and gemas >= $2 and (cir_t is null or cir_t < now() - interval '6 hours') returning id", [c.id, T.p]);
    if (!u.rowCount) { const r = (await q('select gemas, cir_t from jugadores where id=$1', [c.id])).rows[0]; const w = r?.cir_t ? Date.parse(r.cir_t) + 6 * 3600e3 - Date.now() : 0;
      throw new Fail(400, w > 0 ? `El doctor dice: vuelve cuando te baje la hinchazón (en ${Math.ceil(w / 36e5)} h).` : `Esta cirugía cuesta ${T.p} 💎 y no te alcanza.`); }
    const ok = Math.random() >= T.mal; let dev = 0; if (!ok && c.b.nivel === 'pro') { dev = Math.floor(T.p / 2); await gemas(c.id, dev); }
    return { ok, dev, ...await estado(c.id) };
  },
  async 'GET avisos'(c) { if (!c.id) return { l: [] }; return { l: (await q('select id, texto t, creado from avisos where jugador=$1 order by id desc limit 20', [c.id])).rows }; },
  async 'GET vecinos'(c) { // jugadores que jugaron hace poco, para verlos caminar por la ciudad
    const rows = (await q("select j.usuario, j.partida, j.gana, k.tag from jugadores j left join clan_miembros m on m.jugador=j.id left join clanes k on k.id=m.clan where j.visto > now() - interval '3 days' and j.partida is not null and j.id <> $1 order by random() limit 8", [c.id || ''])).rows;
    const out = []; for (const r of rows) { try { const d = JSON.parse(r.partida), x = d.slots?.[d.cur | 0] || d.slots?.find(Boolean); if (!x || typeof x.type !== 'string') continue;
      const ts = Object.values(x.d || {}).map(o => +o?.t || 0), f = ts.length ? Math.min(1, ts.reduce((a, b) => a + b, 0) / ts.length / 5) : 0;
      out.push({ u: r.usuario, t: x.type, nm: texto(x.nm || '', 30), f: Math.round(f * 100) / 100, w: r.gana, tag: r.tag || null, acc: Array.isArray(x.acc) ? x.acc.filter(a => ACC[a]).slice(0, 3) : [] }); } catch {} }
    return { l: out };
  },
  async 'GET mercado'(c) {
    const l = (await q('select m.id, m.item, m.precio, j.usuario u, m.vendedor=$1 mio from mercado m join jugadores j on j.id=m.vendedor order by m.id desc limit 60', [c.id || ''])).rows;
    return { l, inv: c.id ? await inv(c.id) : [], est: c.id ? await estilos(c.id) : [], acc: ACC, imp: 10, precios: ACC_P };
  },
  async 'POST mercado-vender'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('mv2' + c.id, 20, 1);
    const k = c.b.item, p = Math.round(+c.b.precio); if (!ACC[k]) throw new Fail(400, 'Ese accesorio no existe.'); if (!(p >= 5 && p <= 1000)) throw new Fail(400, 'El precio va de 5 a 1.000 💎.');
    const j = (await q('select creado from jugadores where id=$1', [c.id])).rows[0]; if (Date.now() - Date.parse(j.creado) < 2 * 864e5) throw new Fail(400, 'Tu cuenta necesita 2 días de antigüedad para vender.');
    if ((await q('select count(*)::int n from mercado where vendedor=$1', [c.id])).rows[0].n >= 5) throw new Fail(400, 'Puedes tener máximo 5 cosas a la venta.');
    if ((await q("select count(*)::int n from avisos where jugador=$1 and texto like '🛒 Vendiste%' and creado > now() - interval '1 day'", [c.id])).rows[0].n >= 10) throw new Fail(400, 'Ya vendiste 10 cosas hoy. Vuelve mañana.');
    const l = await inv(c.id), i = l.indexOf(k); if (i < 0) throw new Fail(400, 'No tienes ese accesorio.'); l.splice(i, 1);
    await q('update jugadores set inv=$2 where id=$1', [c.id, JSON.stringify(l)]); await q('insert into mercado(vendedor, item, precio) values($1,$2,$3)', [c.id, k, p]);
    return API['GET mercado'](c);
  },
  async 'POST mercado-quitar'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); const r = (await q('delete from mercado where id=$1 and vendedor=$2 returning item', [+c.b.id, c.id])).rows[0];
    if (r) await darAcc(c.id, r.item); return API['GET mercado'](c);
  },
  async 'POST mercado-comprar'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('mc' + c.id, 20, 1);
    const x = (await q('select * from mercado where id=$1', [+c.b.id])).rows[0]; if (!x) throw new Fail(404, 'Alguien lo compró antes que tú.'); if (x.vendedor === c.id) throw new Fail(400, 'No puedes comprar lo tuyo.');
    const pay = await q('update jugadores set gemas=gemas-$2 where id=$1 and gemas >= $2', [c.id, x.precio]); if (!pay.rowCount) throw new Fail(400, `Cuesta ${x.precio} 💎 y no te alcanza.`);
    const del = await q('delete from mercado where id=$1', [x.id]); if (!del.rowCount) { await gemas(c.id, x.precio); throw new Fail(404, 'Alguien lo compró antes que tú.'); }
    const neto = Math.floor(x.precio * .9); await gemas(x.vendedor, neto); await darAcc(c.id, x.item);
    const yo = (await q('select usuario from jugadores where id=$1', [c.id])).rows[0].usuario; await aviso(x.vendedor, `🛒 Vendiste ${ACC[x.item].n} a ${yo}: +${neto} 💎 (10% de impuesto).`);
    return API['GET mercado'](c);
  },
  async 'POST carrera'(c) { // premio del Modo Carrera, una vez al dia
    if (!c.id) return { n: 0 }; const n = Math.max(0, Math.min(15, Math.round(+c.b.n || 0)));
    const u = await q('update jugadores set car_dia=current_date, gemas=gemas+$2 where id=$1 and (car_dia is null or car_dia < current_date)', [c.id, n]); return { n: u.rowCount ? n : 0, ...await estado(c.id) };
  },
  async 'POST admin-evento'(c) { await admin(c); const k = c.b.k, min = Math.max(5, Math.min(240, +c.b.min || 60));
    CFG = { ...CFG, ev: EVS[k] ? { k, fin: Date.now() + min * 6e4 } : null }; await q("insert into ajustes(k, v) values('cfg', $1) on conflict (k) do update set v=excluded.v", [JSON.stringify(CFG)]); return { ev: evento() }; },
  async 'POST pasarela'(c) { // desfilar: unos diamantes cada 3 horas
    if (!c.id) return { n: 0, cuenta: false }; limit('pas' + c.id, 10, 1);
    const ev = evento().k === 'talento', n = (2 + Math.floor(Math.random() * 5)) * (ev ? 2 : 1);
    const u = await q(`update jugadores set pasarela_t=now(), gemas=gemas+$2 where id=$1 and (pasarela_t is null or pasarela_t < now() - interval '3 hours'${ev ? " or pasarela_t < now() - interval '2 minutes'" : ''}) returning gemas`, [c.id, n]);
    let acc = null; if (u.rowCount && Math.random() < .25) { acc = accRand(); await darAcc(c.id, acc); }
    const t = (await q('select pasarela_t from jugadores where id=$1', [c.id])).rows[0]?.pasarela_t;
    return { n: u.rowCount ? n : 0, prox: t ? Date.parse(t) + 3 * 3600e3 : 0, g: u.rows[0]?.gemas, acc };
  },
  async 'POST jefe'(c) { // vencer al jefe de la semana: premio una vez por semana
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para cobrar el premio del jefe.'); limit('jefe' + c.id, 10, 1);
    const w = semana(), u = await q('update jugadores set jefe_sem=$2, jefes=jefes+1, gemas=gemas+$3 where id=$1 and (jefe_sem is null or jefe_sem <> $2)', [c.id, w, JEFE_G]);
    let acc = null; if (u.rowCount) { await xp(c.id, 300); acc = accRand(); await darAcc(c.id, acc); } return { n: u.rowCount ? JEFE_G : 0, acc, ...await estado(c.id) };
  },
  async 'GET clan'(c) { const qs = clanN(new URL(c.req.url, 'http://x').searchParams.get('q') || '').slice(0, 16); const mc = c.id ? await miClan(c.id) : null;
    return { mio: mc ? await clanInfo(mc.id, c.id) : null, top: await clanTop(qs), precio: CLAN_P, max: CLAN_MAX }; },
  async 'POST clan-crear'(c) {
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para tener clan.'); limit('cc' + c.id, 5, 10);
    if (await miClan(c.id)) throw new Fail(400, 'Ya estás en un clan. Sal primero.');
    const n = clanN(c.b.nombre), t = clanN(c.b.tag).replace(/\s/g, '').toUpperCase().slice(0, 4), lema = limpiar(c.b.lema).slice(0, 80);
    if (n.length < 3) throw new Fail(400, 'El nombre del clan lleva al menos 3 letras.'); if (t.length < 2) throw new Fail(400, 'La sigla lleva de 2 a 4 letras.');
    if (MALA.test(n) || MALA.test(t) || rude(n)) throw new Fail(400, 'Elige otro nombre para el clan.');
    const g = await q('update jugadores set gemas=gemas-$2 where id=$1 and gemas >= $2', [c.id, CLAN_P]); if (!g.rowCount) throw new Fail(400, `Crear un clan cuesta ${CLAN_P} 💎 y no te alcanza.`);
    try { const k = (await q('insert into clanes(nombre, tag, lema, dueno) values($1,$2,$3,$4) returning id', [n, t, lema, c.id])).rows[0]; await q('insert into clan_miembros(jugador, clan) values($1,$2)', [c.id, k.id]); }
    catch (e) { await gemas(c.id, CLAN_P); throw new Fail(400, 'Ya existe un clan con ese nombre.'); }
    return API['GET clan'](c);
  },
  async 'POST clan-unirse'(c) {
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para unirte a un clan.'); limit('cu' + c.id, 10, 1);
    if (await miClan(c.id)) throw new Fail(400, 'Ya estás en un clan. Sal primero.'); const id = +c.b.id;
    const n = (await q('select count(*)::int n from clan_miembros where clan=$1', [id])).rows[0].n; if (!(await q('select 1 from clanes where id=$1', [id])).rowCount) throw new Fail(404, 'Ese clan ya no existe.');
    if (n >= CLAN_MAX) throw new Fail(400, `Ese clan está lleno (${CLAN_MAX} de ${CLAN_MAX}).`);
    await q('insert into clan_miembros(jugador, clan) values($1,$2) on conflict do nothing', [c.id, id]); return API['GET clan'](c);
  },
  async 'POST clan-salir'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); const mc = await miClan(c.id); if (!mc) throw new Fail(400, 'No estás en un clan.');
    await q('delete from clan_miembros where jugador=$1', [c.id]);
    if (mc.dueno === c.id) { const o = (await q('select jugador from clan_miembros where clan=$1 order by desde limit 1', [mc.id])).rows[0]; if (o) await q('update clanes set dueno=$2 where id=$1', [mc.id, o.jugador]); else await q('delete from clanes where id=$1', [mc.id]); }
    return API['GET clan'](c);
  },
  async 'POST clan-echar'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); const mc = await miClan(c.id); if (!mc || mc.dueno !== c.id) throw new Fail(403, 'Solo el líder puede echar a alguien.');
    const r = await q('delete from clan_miembros where clan=$1 and jugador=(select id from jugadores where clave=$2) and jugador<>$3', [mc.id, ukey(c.b.u), c.id]); if (!r.rowCount) throw new Fail(404, 'No encontré a ese miembro.');
    return API['GET clan'](c);
  },
  async 'POST clan-msg'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('cm' + c.id, 12, 1); const mc = await miClan(c.id); if (!mc) throw new Fail(400, 'No estás en un clan.');
    const t = limpiar(c.b.t); if (!t || t.replace(/\*/g, '').trim().length < 1) throw new Fail(400, 'Escribe algo primero.');
    await q('insert into clan_msgs(clan, jugador, texto) values($1,$2,$3)', [mc.id, c.id, t]);
    await q('delete from clan_msgs where clan=$1 and id < (select min(id) from (select id from clan_msgs where clan=$1 order by id desc limit 200) x)', [mc.id]);
    return API['GET clan'](c);
  },
  async 'GET admin-stats'(c) {
    await admin(c); const one = async (sql, a = []) => (await q(sql, a)).rows[0];
    const j = await one(`select count(*)::int total, count(*) filter (where creado > now() - interval '1 day')::int hoy, count(*) filter (where creado > now() - interval '7 days')::int semana,
      coalesce(sum(gemas), 0)::int gemas, count(*) filter (where pase_prem)::int premium, coalesce(sum(gana), 0)::int peleas, count(*) filter (where casillas > 5)::int casillas from jugadores`);
    const cl = await one('select count(*)::int n from clanes'), mv = await one('select count(*)::int n, count(distinct jugador)::int j from mundial_votos where t=$1', [MUNDIAL.t]);
    const top = (await q('select usuario u, gana w, gemas g from jugadores order by gana desc limit 10')).rows;
    return { j, clanes: cl.n, votos: mv, top, cfg: CFG, temporales: TEMPORALES, mundial: await mundial(null, true), ev: evento(), evs: EVS };
  },
  async 'POST admin-cfg'(c) {
    await admin(c); const off = (Array.isArray(c.b.off) ? c.b.off : []).filter(k => TEMPORALES.includes(k)); CFG = { ...CFG, off };
    await q("insert into ajustes(k, v) values('cfg', $1) on conflict (k) do update set v=excluded.v", [JSON.stringify(CFG)]); return { cfg: CFG };
  },
  async 'POST admin-gemas'(c) {
    await admin(c); const n = Math.round(+c.b.n || 0), us = (Array.isArray(c.b.u) ? c.b.u : [c.b.u]).filter(u => typeof u === 'string').slice(0, 100);
    if (!n || Math.abs(n) > 100000 || !us.length) throw new Fail(400, 'Elige jugadores y una cantidad de diamantes.');
    const r = await q('update jugadores set gemas=greatest(0, gemas+$2) where clave = any($1)', [us.map(ukey), n]); return { n: r.rowCount };
  },
  async 'GET admin-clanes'(c) { await admin(c); const l = await clanTop(''); for (const x of l) x.msgs = (await q('select k.id, k.texto t, j.usuario u, k.creado from clan_msgs k join jugadores j on j.id=k.jugador where k.clan=$1 order by k.id desc limit 8', [x.id])).rows; return { l }; },
  async 'POST admin-clan-borrar'(c) { await admin(c); const r = await q('delete from clanes where id=$1', [+c.b.id]); return { n: r.rowCount }; },
  async 'POST admin-msg-borrar'(c) { await admin(c); const r = await q('delete from clan_msgs where id=$1', [+c.b.id]); return { n: r.rowCount }; },
  async 'GET mundial'(c) { return mundial(c.id); },
  async 'POST mundial-votar'(c) {
    if (!c.id) throw new Fail(401, 'Crea una cuenta o entra para votar.'); limit('mv' + c.id, 40, 1);
    const m = await mundial(c.id), r = m.rondas[m.cur], i = c.b.p, k = c.b.k;
    if (!r || !r.abierta) throw new Fail(400, m.cur < 0 ? 'El Mundial todavía no empieza.' : 'La votación de esta ronda ya cerró.');
    const x = Number.isInteger(i) ? r.p[i] : null; if (!x || (k !== x.a && k !== x.b)) throw new Fail(400, 'Ese partido no existe.');
    const u = await q('insert into mundial_votos(t, ronda, partido, jugador, voto) values($1, $2, $3, $4, $5) on conflict do nothing', [MUNDIAL.t, m.cur, i, c.id, k]);
    if (!u.rowCount) throw new Fail(400, 'Ya votaste en este partido.');
    return mundial(c.id);
  },
  async 'POST casilla-comprar'(c) { // desbloquea la siguiente casilla de personaje
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('cas' + c.id, 20, 1);
    throw new Fail(400, 'Ya no hay casillas: ahora es una colección, con un personaje por arquetipo.');
    const e = await estado(c.id); if (e.casP == null) throw new Fail(400, 'Ya tienes las 10 casillas.');
    const r = await q('update jugadores set gemas=gemas-$2, casillas=casillas+1 where id=$1 and casillas=$3 and gemas >= $2', [c.id, e.casP, e.cas]);
    if (!r.rowCount) throw new Fail(400, `La casilla ${e.cas + 1} cuesta ${e.casP} 💎 y no te alcanza.`);
    return estado(c.id);
  },
  async 'GET gemas'(c) { if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); return estado(c.id); },
  async 'POST gemas-diario'(c) { // premio por entrar cada dia: 5 + la racha, hasta 12
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.');
    const r = (await q(`update jugadores set racha=case when gem_dia = current_date - 1 then racha + 1 else 1 end, gem_dia=current_date
      where id=$1 and (gem_dia is null or gem_dia < current_date) returning racha`, [c.id])).rows[0];
    let n = 0; if (r) { n = Math.min(5 + r.racha, 12); await gemas(c.id, n); await xp(c.id, 60); }
    return { n, ...await estado(c.id) };
  },
  async 'POST gemas-ascenso'(c) { // ascender da 10, como maximo una vez cada 6 horas
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.');
    const r = await q("update jugadores set gem_asc=now(), gemas=gemas+10 where id=$1 and (gem_asc is null or gem_asc < now() - interval '6 hours')", [c.id]);
    return { n: r.rowCount ? 10 : 0, ...await estado(c.id) };
  },
  async 'POST gemas-comprar'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('gc' + c.id, 30, 1);
    const k = c.b.item, it = Object.hasOwn(TIENDA, k) ? TIENDA[k] : null; if (!it) throw new Fail(400, 'Ese producto no existe.');
    const e = await estado(c.id);
    if (it.unico && e.compras.includes(k)) throw new Fail(400, 'Ya lo tienes.');
    if (it.dia) { const d = (await q('select (gem_din_dia = current_date) hoy, gem_din from jugadores where id=$1', [c.id])).rows[0]; if (d.hoy && d.gem_din >= it.dia) throw new Fail(429, `Solo puedes comprar esto ${it.dia} veces al día.`); }
    const compras = it.unico ? JSON.stringify([...e.compras, k]) : JSON.stringify(e.compras);
    const r = await q('update jugadores set gemas=gemas-$2, compras=$3 where id=$1 and gemas >= $2', [c.id, it.p, compras]);
    if (!r.rowCount) throw new Fail(400, 'No te alcanzan los diamantes.');
    if (it.dia) await q('update jugadores set gem_din=case when gem_din_dia = current_date then gem_din + 1 else 1 end, gem_din_dia=current_date where id=$1', [c.id]);
    return { ok: k, ...await estado(c.id) };
  },
  async 'GET red-feed'(c) {
    const ver = new URL(c.req.url, 'http://x').searchParams.get('ver');
    const l = ver === 'siguiendo' ? await posts(c, 'where f.jugador in (select seguido from seguidores where seguidor=$1)', []) : await posts(c, '', []);
    return { l, adm: await esAdmin(c) };
  },
  async 'GET red-perfil'(c) {
    const u = ukey(new URL(c.req.url, 'http://x').searchParams.get('u') || '');
    const j = (await q('select id, usuario, creado, bio, compras from jugadores where clave=$1', [u])).rows[0]; if (!j) throw new Fail(404, 'Ese jugador no existe.');
    const [a, b] = await Promise.all([q(segs + '$1', [j.id]), q('select count(*)::int from seguidores where seguidor=$1', [j.id])]);
    return { u: j.usuario, bio: j.bio, tit: adorno(j.compras).tit, yo: j.id === c.id, seg: a.rows[0].count, sig: b.rows[0].count, sigo: !!c.id && (await q('select 1 from seguidores where seguidor=$1 and seguido=$2', [c.id, j.id])).rowCount > 0,
      top: (await top()).findIndex(x => x.id === j.id) + 1, l: await posts(c, 'where f.jugador=$2', [j.id]), adm: await esAdmin(c) };
  },
  async 'GET red-com'(c) {
    const id = +new URL(c.req.url, 'http://x').searchParams.get('id'); if (!Number.isInteger(id)) throw new Fail(400, 'Falta la foto.');
    const f = (await q('select jugador from fotos where id=$1', [id])).rows[0]; if (!f) throw new Fail(404, 'Esa foto ya no está.');
    const adm = await esAdmin(c), r = (await q('select k.id, k.texto, k.creado, k.jugador, j.usuario u from comentarios k join jugadores j on j.id=k.jugador where k.foto=$1 order by k.id desc limit 50', [id])).rows.reverse();
    return { l: r.map(x => ({ id: x.id, u: x.u, txt: x.texto, at: x.creado, borra: !!c.id && (x.jugador === c.id || f.jugador === c.id || adm) })) };
  },
  async 'POST red-com'(c) {
    red(c); const id = c.b.id, t = texto(c.b.txt, 120); if (!Number.isInteger(id) || !t) throw new Fail(400, 'Escribe algo primero.');
    try { limit('com1' + c.id, 1, 4 / 60); } catch { throw new Fail(429, 'Espera unos segundos antes de comentar otra vez.'); }
    try { limit('com' + c.id, 80, 24 * 60); } catch { throw new Fail(429, 'Ya comentaste mucho hoy. Vuelve mañana.'); }
    if (!(await q('select 1 from fotos where id=$1', [id])).rowCount) throw new Fail(404, 'Esa foto ya no está.');
    await q('insert into comentarios(foto, jugador, texto) values($1,$2,$3)', [id, c.id, t]); return {};
  },
  async 'POST red-com-borrar'(c) {
    red(c); const id = c.b.id; if (!Number.isInteger(id)) throw new Fail(400, 'Falta el comentario.');
    const r = await esAdmin(c) ? await q('delete from comentarios where id=$1', [id]) : await q('delete from comentarios k where id=$1 and (jugador=$2 or exists(select 1 from fotos f where f.id=k.foto and f.jugador=$2))', [id, c.id]);
    if (!r.rowCount) throw new Fail(404, 'Ese comentario ya no está.'); return {};
  },
  async 'GET red-actividad'(c) {
    red(c); const r = (await q(`(select 'like' k, j.usuario u, l.creado at, '' txt from likes l join fotos f on f.id=l.foto join jugadores j on j.id=l.jugador where f.jugador=$1 and l.jugador<>$1 order by l.creado desc limit 30)
      union all (select 'sigue', j.usuario, s.creado, '' from seguidores s join jugadores j on j.id=s.seguidor where s.seguido=$1 order by s.creado desc limit 30)
      union all (select 'comenta', j.usuario, k.creado, k.texto from comentarios k join fotos f on f.id=k.foto join jugadores j on j.id=k.jugador where f.jugador=$1 and k.jugador<>$1 order by k.creado desc limit 30)
      order by at desc limit 40`, [c.id])).rows;
    return { l: r };
  },
  async 'GET red-buscar'(c) {
    const t = String(new URL(c.req.url, 'http://x').searchParams.get('q') || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 16); if (!t) return { l: [] };
    const r = (await q(`select j.usuario u, j.bio, (select count(*)::int from seguidores s where s.seguido=j.id) n from jugadores j where clave like $1 order by n desc, clave limit 20`, ['%' + t + '%'])).rows;
    return { l: r };
  },
  async 'POST red-bio'(c) { red(c); limit('bio' + c.id, 20, 60); const t = texto(c.b.txt, 80); await q('update jugadores set bio=$2 where id=$1', [c.id, t]); return { bio: t }; },
  async 'GET red-top'(c) { const l = await top(); return { l: l.map(x => ({ u: x.u, n: x.n, yo: x.id === c.id })), premio: TOP_PREMIO }; },
  async 'POST red-foto'(c) {
    red(c); try { limit('foto1' + c.id, 1, .25); } catch { throw new Fail(429, 'Espera unos segundos antes de subir otra foto.'); } try { limit('foto' + c.id, 30, 24 * 60); } catch { throw new Fail(429, 'Ya subiste muchas fotos hoy. Vuelve mañana.'); }
    const p = foto(c.b.p), t = texto(c.b.txt);
    if (VIP.includes(p.f) && !(await estado(c.id)).compras.includes('filtros')) p.f = 'sol';
    const r = await q('insert into fotos(jugador, datos, texto) values($1,$2,$3) returning id', [c.id, JSON.stringify(p), t]);
    await q('delete from fotos where jugador=$1 and id not in (select id from fotos where jugador=$1 order by creado desc limit 60)', [c.id]);
    await hoyXp(c.id); if ((await q('update jugadores set xp_foto=xp_foto+1 where id=$1 and xp_foto < 3', [c.id])).rowCount) await xp(c.id, 15);
    return { id: r.rows[0].id };
  },
  async 'POST red-borrar'(c) {
    red(c); const id = c.b.id; if (!Number.isInteger(id)) throw new Fail(400, 'Falta la foto.');
    const r = await esAdmin(c) ? await q('delete from fotos where id=$1', [id]) : await q('delete from fotos where id=$1 and jugador=$2', [id, c.id]);
    if (!r.rowCount) throw new Fail(404, 'Esa foto ya no está.'); return {};
  },
  async 'POST red-like'(c) {
    red(c); limit('like' + c.id, 120, 1); const id = c.b.id; if (!Number.isInteger(id)) throw new Fail(400, 'Falta la foto.');
    const d = await q('delete from likes where foto=$1 and jugador=$2', [id, c.id]);
    if (!d.rowCount) { const f = (await q('select jugador from fotos where id=$1', [id])).rows[0]; if (!f) throw new Fail(404, 'Esa foto ya no está.'); const n = await q('insert into likes(foto, jugador) values($1,$2) on conflict do nothing', [id, c.id]);
      if (n.rowCount && f.jugador !== c.id) await q(`update jugadores set gemas=gemas+1, gem_lk=case when gem_lk_dia = current_date then gem_lk + 1 else 1 end, gem_lk_dia=current_date
        where id=$1 and (gem_lk_dia is null or gem_lk_dia < current_date or gem_lk < 10)`, [f.jugador]); }
    return { yo: !d.rowCount, lk: (await q('select count(*)::int n from likes where foto=$1', [id])).rows[0].n };
  },
  async 'POST red-seguir'(c) {
    red(c); limit('seg' + c.id, 60, 1); const u = typeof c.b.u === 'string' ? ukey(c.b.u) : '';
    const j = (await q('select id from jugadores where clave=$1', [u])).rows[0]; if (!j) throw new Fail(404, 'Ese jugador no existe.');
    if (j.id === c.id) throw new Fail(400, 'No te puedes seguir a ti mismo.');
    const d = await q('delete from seguidores where seguidor=$1 and seguido=$2', [c.id, j.id]);
    if (!d.rowCount) await q('insert into seguidores(seguidor, seguido) values($1,$2) on conflict do nothing', [c.id, j.id]);
    topRed.at = 0; return { sigo: !d.rowCount, seg: (await q(segs + '$1', [j.id])).rows[0].count };
  },
  async 'GET admin-yo'(c) { await admin(c); return { ok: true }; },
  async 'GET admin-jugadores'(c) {
    await admin(c); const t = String(new URL(c.req.url, 'http://x').searchParams.get('q') || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 16);
    const r = (await q(`select usuario, partida, gana, pierde, creado, (select count(*) from regalos g where g.jugador=j.id)::int pend from jugadores j
      where clave like $1 order by creado desc limit 60`, ['%' + t + '%'])).rows;
    return { l: r.map(x => ({ u: x.usuario, w: x.gana, l: x.pierde, creado: x.creado, pend: x.pend, pj: resumen(x.partida) })) };
  },
  async 'POST admin-regalo'(c) {
    await admin(c); const b = c.b, us = Array.isArray(b.u) ? b.u : [b.u];
    if (!us.length || us.length > 100 || us.some(u => typeof u !== 'string' || u.length > 16)) throw new Fail(400, 'Elige a quién darle el regalo.');
    const g = { nm: typeof b.nm === 'string' ? b.nm.slice(0, 30) : '*', max: (Array.isArray(b.max) ? b.max : []).filter(a => AREAS.includes(a)),
      dinero: Math.max(0, Math.min(1e9, Math.round(+b.dinero || 0))), gemas: Math.max(0, Math.min(100000, Math.round(+b.gemas || 0))), pase: !!b.pase, niveles: Math.max(0, Math.min(PASE.niveles, Math.round(+b.niveles || 0))), tipo: TIPOS.includes(b.tipo) ? b.tipo : '', descanso: !!b.descanso, msg: String(b.msg || '').slice(0, 120) };
    if (!g.max.length && !g.dinero && !g.tipo && !g.descanso && !g.gemas && !g.pase && !g.niveles) throw new Fail(400, 'El regalo está vacío: elige algo para dar.');
    const ids = (await q('select id from jugadores where clave = any($1)', [us.map(ukey)])).rows.map(x => x.id);
    if (!ids.length) throw new Fail(404, 'No encontré a esos jugadores.');
    if (g.gemas) await q('update jugadores set gemas=gemas+$2 where id = any($1)', [ids, g.gemas]);
    if (g.pase || g.niveles) { // pase de batalla: premium y/o niveles, de la temporada actual
      await q(`update jugadores set pase_xp=0, pase_prem=false, pase_cob='{"f":[],"p":[]}', pase_tipos='[]', pase_t=$2 where id = any($1) and pase_t<>$2`, [ids, PASE.t]);
      if (g.pase) await q('update jugadores set pase_prem=true where id = any($1)', [ids]);
      if (g.niveles) await q('update jugadores set pase_xp=least(pase_xp+$2, $3) where id = any($1)', [ids, g.niveles * PASE.xpNivel, PASE.niveles * PASE.xpNivel]);
    }
    if (g.max.length || g.dinero || g.tipo || g.descanso) for (const id of ids) await q('insert into regalos(jugador, datos) values($1,$2)', [id, JSON.stringify(g)]);
    return { n: ids.length };
  },
  async 'POST admin-cancelar'(c) { await admin(c); const u = c.b.u; if (typeof u !== 'string') throw new Fail(400, 'Falta el jugador.'); const r = await q('delete from regalos where jugador=(select id from jugadores where clave=$1)', [ukey(u)]); return { n: r.rowCount }; },
  async 'GET regalos'(c) { if (!c.id) return { l: [] };
    try { // el exclusivo le llega a su dueño mientras no lo tenga guardado (si una version vieja del juego lo descarto, se reenvia)
      const j = (await q('select clave, partida, compras from jugadores where id=$1', [c.id])).rows[0];
      if (j?.clave === EXCL.clave && !String(j.partida || '').includes('"type":"' + EXCL.tipo + '"')) {
        const pend = (await q("select 1 from regalos where jugador=$1 and datos like $2", [c.id, '%"tipo":"' + EXCL.tipo + '"%'])).rowCount;
        if (!pend) await q('insert into regalos(jugador, datos) values($1,$2)', [c.id, JSON.stringify({ nm: '*', max: [], dinero: 0, tipo: EXCL.tipo, descanso: false, msg: 'Personaje exclusivo: solo tú lo tienes en todo el juego' })]);
      }
    } catch (e) { console.error('Exclusivo:', e.message); } try { await premio(c); } catch (e) { console.error('Premio Moggram:', e.message); } return { l: (await q('select id, datos from regalos where jugador=$1 order by id limit 20', [c.id])).rows.map(x => ({ id: x.id, ...JSON.parse(x.datos) })) }; },
  async 'POST regalos-ok'(c) { if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); const l = (Array.isArray(c.b.ids) ? c.b.ids : []).filter(Number.isInteger).slice(0, 20); if (l.length) await q('delete from regalos where jugador=$1 and id = any($2)', [c.id, l]); return {}; },
  async 'GET yo'(c) { const r = c.id && (await q('select usuario, partida, rev, gana, pierde from jugadores where id=$1', [c.id])).rows[0]; return r ? { cuentas: true, u: r.usuario, rev: r.rev, w: r.gana, l: r.pierde, save: c.rev === r.rev ? undefined : r.partida } : { cuentas: true }; },
  async 'POST registro'(c) {
    const { u, p } = c.b, e = badUser(u) || badPass(p, u); if (e) throw new Fail(400, e); limit('reg' + c.ip, 6, 60);
    if ((await q('select 1 from jugadores where clave=$1', [ukey(u)])).rowCount) throw new Fail(409, 'Ese usuario ya existe. Prueba con otro.');
    const id = crypto.randomBytes(12).toString('hex'), code = newCode();
    const r = await q('insert into jugadores(id,usuario,clave,pass,rec) values($1,$2,$3,$4,$5) on conflict(clave) do nothing', [id, u, ukey(u), await hash(p), codeHash(code)]);
    if (!r.rowCount) throw new Fail(409, 'Ese usuario ya existe. Prueba con otro.');
    if (typeof c.b.ref === 'string' && c.b.ref.length < 40) { const x = (await q('select id from jugadores where clave=$1', [ukey(c.b.ref)])).rows[0]; if (x && x.id !== id) await q('update jugadores set ref_by=$2 where id=$1', [id, x.id]); }
    await login(c.req, c.res, id); return { u, code, rev: 0, w: 0, l: 0, save: null };
  },
  async 'POST entrar'(c) {
    const { u, p } = c.b; if (typeof u !== 'string' || typeof p !== 'string' || u.length > 40 || p.length > 100) throw new Fail(400, 'Escribe tu usuario y tu contraseña.');
    limit('ip' + c.ip, 30, 15); limit('u' + ukey(u), 10, 15);
    const r = (await q('select * from jugadores where clave=$1', [ukey(u)])).rows[0], ok = await check(p, r ? r.pass : FAKE);
    if (!r || !ok) throw new Fail(401, 'El usuario o la contraseña no coinciden.');
    hits.delete('u' + ukey(u)); await login(c.req, c.res, r.id); return { u: r.usuario, rev: r.rev, w: r.gana, l: r.pierde, save: r.partida };
  },
  async 'POST recuperar'(c) {
    const { u, code, p } = c.b; if (typeof u !== 'string' || typeof code !== 'string' || u.length > 40 || code.length > 60) throw new Fail(400, 'Escribe tu usuario y tu código.');
    const e = badPass(p, u); if (e) throw new Fail(400, e); limit('ip' + c.ip, 30, 15); limit('rec' + ukey(u), 8, 60);
    const r = (await q('select * from jugadores where clave=$1 and rec=$2', [ukey(u), codeHash(code)])).rows[0]; if (!r) throw new Fail(401, 'El usuario o el código no coinciden.');
    const next = newCode(); await q('update jugadores set pass=$2, rec=$3 where id=$1', [r.id, await hash(p), codeHash(next)]); await q('delete from sesiones where jugador=$1', [r.id]); drop(r.id);
    await login(c.req, c.res, r.id); return { u: r.usuario, code: next, rev: r.rev, w: r.gana, l: r.pierde, save: r.partida };
  },
  async 'POST salir'(c) { const t = cookie(c.req); if (t) { await q('delete from sesiones where tok=$1', [sha(t)]); sess.delete(sha(t)); } setCookie(c.req, c.res, '', 0); return {}; },
  async 'POST partida'(c) {
    if (!c.id) throw new Fail(401, 'Tu sesión terminó. Entra de nuevo.'); limit('save' + c.id, 60, 5);
    let { save, rev } = c.b; if (typeof save !== 'string' || save.length > 150000 || !Number.isInteger(rev)) throw new Fail(400, 'Partida no válida.'); let d; try { d = JSON.parse(save); if (!d.slots) throw 0; } catch { throw new Fail(400, 'Partida no válida.'); }
    if (save.includes('"' + EXCL.tipo + '"') && Array.isArray(d.slots) && d.slots.some(x => x?.type === EXCL.tipo)) { // nadie mas puede guardar el exclusivo
      const j = (await q('select clave from jugadores where id=$1', [c.id])).rows[0];
      if (j?.clave !== EXCL.clave) { d.slots = d.slots.map(x => x?.type === EXCL.tipo ? null : x); save = JSON.stringify(d); }
    }
    if (Array.isArray(d.slots) && d.slots.length > 40) { d.slots = d.slots.slice(0, 40); save = JSON.stringify(d); } // coleccion: un personaje por arquetipo
    const r = (await q('update jugadores set partida=$2, rev=rev+1, visto=now() where id=$1 and rev=$3 returning rev', [c.id, save, rev])).rows[0]; if (r) return { rev: r.rev };
    const o = (await q('select partida, rev from jugadores where id=$1', [c.id])).rows[0]; if (!o) throw new Fail(401, 'Tu sesión terminó. Entra de nuevo.'); return { conflict: true, save: o.partida, rev: o.rev };
  },
  async 'POST borrar'(c) {
    if (!c.id) throw new Fail(401, 'Entra a tu cuenta primero.'); limit('del' + c.id, 6, 15); const r = (await q('select pass from jugadores where id=$1', [c.id])).rows[0];
    if (!r || typeof c.b.p !== 'string' || c.b.p.length > 100 || !await check(c.b.p, r.pass)) throw new Fail(401, 'La contraseña no coincide.');
    await q('delete from jugadores where id=$1', [c.id]); drop(c.id); for (const [k, v] of names) if (v === c.id) names.delete(k); setCookie(c.req, c.res, '', 0); return {};
  },
  async 'GET ranking'() { if (!rank.l || Date.now() - rank.at > 30000) rank = { at: Date.now(), l: (await q('select usuario u, gana w, pierde l from jugadores where gana > 0 order by gana desc, pierde asc, creado asc limit 20')).rows }; return { l: rank.l }; }
};
let rank = { at: 0, l: null };

async function api(req, res, path, ip) {
  if (path === 'config.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); return res.end('window.MOGG_CFG=' + JSON.stringify({ off: CFG.off, ev: evento() }) + ';'); }
  const out = (code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(o)); };
  try {
    if (!on) return out(200, { cuentas: false, l: [] }); if (!ready) return out(503, { error: 'Las cuentas están despertando. Intenta en unos segundos.' });
    const f = API[req.method + ' ' + path]; if (!f || !Object.hasOwn(API, req.method + ' ' + path)) return out(404, { error: 'No encontrado' });
    let b = {}, u = new URL(req.url, 'http://x');
    if (req.method === 'POST') {
      // solo se aceptan pedidos hechos desde la propia pagina
      const o = req.headers.origin; if (!/^application\/json/.test(req.headers['content-type'] || '') || o && new URL(o).host !== req.headers.host) return out(403, { error: 'No permitido' });
      let n = 0; const a = []; for await (const x of req) { n += x.length; if (n > 130000) { out(413, { error: 'Muy grande' }); return req.destroy(); } a.push(x); }
      try { b = JSON.parse(Buffer.concat(a)); } catch { b = null; } if (!b || typeof b !== 'object') return out(400, { error: 'No se entiende el pedido.' });
    }
    out(200, await f({ req, res, b, ip, id: await who(req), rev: +(u.searchParams.get('rev') ?? -1) }));
  } catch (e) { if (e instanceof Fail) return out(e.code, { error: e.message }); console.error('api', path, e.message); if (!res.headersSent) out(500, { error: 'Algo falló. Intenta de nuevo.' }); }
}

/* ---------- nombres de personaje y resultados ---------- */
function claim(id, k) { const o = names.get(k); if (o) return o === id ? 'ok' : 'taken'; let m = 0; for (const v of names.values()) if (v === id) m++; if (m >= 10) return 'bad'; names.set(k, id); q('insert into nombres values($1,$2) on conflict do nothing', [k, id]).catch(e => { names.delete(k); console.error('nombre', e.message); }); return 'ok'; }
function free(id, k) { if (names.get(k) === id) { names.delete(k); q('delete from nombres where clave=$1 and jugador=$2', [k, id]).catch(e => console.error('nombre', e.message)); } }
const pairs = new Map();
function result(win, lose) { // maximo 10 victorias al dia entre las mismas dos personas
  if (win === lose) return false; const k = new Date().toISOString().slice(0, 10) + [win, lose].sort().join(), n = pairs.get(k) || 0; if (n >= 10) return false; if (pairs.size > 20000) pairs.clear(); pairs.set(k, n + 1);
  q('update jugadores set gana=gana+(id=$1)::int, pierde=pierde+(id=$2)::int, gemas=gemas+3*(id=$1)::int, pase_xp=least(pase_xp+case when id=$1 then 80 else 20 end, 10000) where id in ($1,$2)', [win, lose]).catch(e => console.error('resultado', e.message)); return true;
}
module.exports = { on, isReady: () => ready, api, who, claim, free, names, result };
