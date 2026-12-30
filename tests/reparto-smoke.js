// El reparto con organizadores de afuera (D88), de punta a punta y sin plata: levanta un
// Mercado Pago de mentira y su propio servidor contra el, y recorre conectar la cuenta,
// cobrar con comision, devolver y lo que un organizador podria intentar para no pagarla.
//
//   npm run reparto:smoke      (necesita el seed; no necesita el servidor arriba)
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

if (process.env.NODE_ENV === 'production') {
  console.error('Esta prueba crea y borra datos: no se corre con NODE_ENV=production.');
  process.exit(1);
}

const PUERTO = Number(process.env.REPARTO_PORT) || 3055;
const PUERTO_MP = PUERTO + 1;
const BASE = `http://127.0.0.1:${PUERTO}`;
const TAG = '[REPARTO]';
const CHAMPION = '900001';
// Antes de cargar el servidor: config.js lee esto una sola vez. Nada sale del .env.
Object.assign(process.env, {
  PORT: String(PUERTO), HOST: '127.0.0.1', APP_URL: 'https://reparto.test', NODE_ENV: 'development', CURRENCY: 'cop',
  MP_API_URL: `http://127.0.0.1:${PUERTO_MP}`, MP_ACCESS_TOKEN: `APP_USR-1-x-${CHAMPION}`, MP_WEBHOOK_SECRET: '',
  MP_CLIENT_ID: '1234', MP_CLIENT_SECRET: 'secreto', MP_CLAVE_CIFRADO: crypto.randomBytes(32).toString('hex'),
  BREVO_API_KEY: '', CORREO_REMITENTE: '', SESSION_COOKIE_NAME: 'champion_session',
});
// Sobre una copia de la base: cortar la prueba a la mitad no deja nada en la de desarrollo.
const CARPETA = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-'));
process.env.DB_ARCHIVO = path.join(CARPETA, 'champion.sqlite');
{
  const Database = require('better-sqlite3');
  const original = new Database(path.join(__dirname, '..', 'data', 'champion.sqlite'), { fileMustExist: true });
  original.prepare('VACUUM INTO ?').run(process.env.DB_ARCHIVO);
  original.close();
}
const db = require('../server/db');
db.prepare("DELETE FROM ajustes WHERE clave = 'cobro:comision'").run();

const resultados = [];
const check = (nombre, ok, detalle = '') => resultados.push({ nombre, ok: Boolean(ok), detalle });

// --- Mercado Pago de mentira ---------------------------------------------------------
const mp = { codigos: new Map(), tokens: new Map([[`APP_USR-1-x-${CHAMPION}`, CHAMPION]]), refresh: new Map(), preferencias: [], pagos: new Map(), devoluciones: [], errores: [], renovaciones: 0 };

function emitir(cuenta) {
  const access = `APP_USR-1-${crypto.randomUUID()}-${cuenta}`;
  const refresh = `TG-${crypto.randomUUID()}`;
  mp.tokens.set(access, cuenta);
  mp.refresh.set(refresh, cuenta);
  return { access_token: access, refresh_token: refresh, user_id: Number(cuenta), expires_in: 15552000, scope: 'offline_access read write' };
}

const servidorMp = http.createServer(async (req, res) => {
  const trozos = [];
  for await (const t of req) trozos.push(t);
  const cuerpo = trozos.length ? JSON.parse(Buffer.concat(trozos)) : {};
  const url = new URL(req.url, 'http://mp');
  const responder = (estado, datos) => { res.writeHead(estado, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(datos)); };
  if (url.pathname === '/oauth/token') {
    if (cuerpo.client_id !== '1234' || cuerpo.client_secret !== 'secreto') return responder(400, { error: 'invalid_client' });
    if (cuerpo.grant_type === 'refresh_token') {
      const cuenta = mp.refresh.get(cuerpo.refresh_token);
      if (!cuenta) return responder(400, { error: 'invalid_grant' });
      mp.refresh.delete(cuerpo.refresh_token);
      mp.renovaciones += 1;
      return responder(200, emitir(cuenta));
    }
    const c = mp.codigos.get(cuerpo.code);
    mp.codigos.delete(cuerpo.code);
    const reto = crypto.createHash('sha256').update(cuerpo.code_verifier || '').digest('base64url');
    if (!c || c.reto !== reto || c.vuelta !== cuerpo.redirect_uri) return responder(400, { error: 'invalid_grant' });
    return responder(200, emitir(c.cuenta));
  }
  const cuenta = mp.tokens.get((req.headers.authorization || '').replace('Bearer ', ''));
  if (!cuenta) return responder(401, { message: 'invalid access token' });
  if (url.pathname === '/users/me') return responder(200, { first_name: 'Organizador', last_name: cuenta });
  if (url.pathname === '/checkout/preferences') {
    mp.preferencias.push({ cuenta, ...cuerpo });
    return responder(201, { id: `pref-${mp.preferencias.length}`, init_point: 'https://mp.test/pagar' });
  }
  if (url.pathname === '/v1/payments/search') {
    const ref = url.searchParams.get('external_reference');
    return responder(200, { results: [...mp.pagos.values()].filter((p) => String(p.collector_id) === cuenta && p.external_reference === ref) });
  }
  const [, id, devolver] = /^\/v1\/payments\/(\d+)(\/refunds)?$/.exec(url.pathname) || [];
  const pago = mp.pagos.get(id);
  if (!pago || ![String(pago.collector_id), String(pago.payer_mp)].includes(cuenta)) return responder(404, { message: 'not found' });
  if (devolver) {
    mp.devoluciones.push({ id, cuenta });
    pago.status = 'refunded';
    return responder(201, { id: 1, status: 'approved' });
  }
  return responder(200, pago);
});

let siguientePago = 7_000_000;
function pagar(pref, cambios = {}) {
  const id = String(siguientePago += 1);
  mp.pagos.set(id, {
    id: Number(id), status: 'approved', currency_id: 'COP', collector_id: Number(pref.cuenta),
    external_reference: pref.external_reference, metadata: pref.metadata,
    transaction_amount: pref.items.reduce((s, i) => s + i.unit_price * i.quantity, 0),
    fee_details: [{ type: 'mercadopago_fee', amount: 3000 }, ...(pref.marketplace_fee ? [{ type: 'application_fee', amount: pref.marketplace_fee }] : [])],
    ...cambios,
  });
  return id;
}

// --- El sitio --------------------------------------------------------------------------
async function pedir(metodo, ruta, { cookie, body } = {}) {
  const res = await fetch(BASE + ruta, {
    method: metodo, redirect: 'manual',
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const texto = await res.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* no era JSON */ }
  return { status: res.status, json, texto, location: res.headers.get('location'), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
const entrar = async (email, password) => (await pedir('POST', '/api/auth/login', { body: { email, password } })).cookie;
const aviso = (cuenta, pagoId, vendedor) => pedir('POST', `/api/webhooks/mercadopago${cuenta ? `?cuenta=${cuenta}` : ''}`, { body: { type: 'payment', data: { id: pagoId }, user_id: vendedor } });
const fila = (id) => db.prepare('SELECT * FROM registrations WHERE id = ?').get(id);
const ultima = () => mp.preferencias.at(-1);
const FICHA = { emergency_name: 'Contacto', emergency_phone: '+57 310 123 4567', medical_notes: '', waiver: true };

async function conectar(cookie, cuenta, { conCookie = cookie, codigo = true } = {}) {
  const { json } = await pedir('POST', '/api/cobros/conectar', { cookie });
  const url = new URL(json.url);
  const p = url.searchParams;
  const code = `TG-${crypto.randomUUID()}`;
  mp.codigos.set(code, { cuenta, reto: p.get('code_challenge'), vuelta: p.get('redirect_uri') });
  const vuelta = `/api/cobros/vuelta?${new URLSearchParams({ ...(codigo ? { code } : {}), state: p.get('state') })}`;
  const r = await pedir('GET', vuelta, { cookie: conCookie });
  return { url, vuelta, resultado: /cobro=([\w-]+)/.exec(r.location || '')?.[1] ?? r.location };
}

async function probar() {
  const root = await entrar('admin@demo.test', 'AdminDemo123!');
  const deChampion = await entrar('organizador@demo.test', 'OrganizadorDemo123!');
  const atleta = await entrar('participante@demo.test', 'ParticipanteDemo123!');
  if (!root || !deChampion || !atleta) throw new Error('No pude entrar con las cuentas de prueba. Corre `npm run seed` primero.');

  const clave = 'RepartoSmoke123!';
  const nuevo = async (n, extra = {}) => {
    const email = `reparto-${n}-${Date.now()}@test.local`;
    const { json } = await pedir('POST', '/api/admin/users', { cookie: root, body: { name: `Afuera ${n}`, email, password: clave, role: 'empresa', ...extra } });
    return { id: json.user.id, cookie: await entrar(email, clave) };
  };
  const [a, b] = [await nuevo('a'), await nuevo('b')];
  check('Un organizador nuevo cobra en su cuenta; el de Champion, en la de Champion',
    (await pedir('GET', '/api/cobros', { cookie: a.cookie })).json.propio === true && (await pedir('GET', '/api/cobros', { cookie: deChampion })).json.propio === false);
  check('Conectar es solo para organizadores de afuera',
    (await pedir('POST', '/api/cobros/conectar', { cookie: deChampion })).status === 403 && (await pedir('POST', '/api/cobros/conectar', { cookie: atleta })).status === 403
      && (await pedir('POST', '/api/cobros/conectar')).status === 401);

  // Lo que sale en la web de Champion
  const novedad = { title: `${TAG} novedad`, body: 'Texto de prueba.' };
  const patro = { nombre: `${TAG} patrocinador`, data: 'iVBORw0KGgo=' };
  const cerradas = [];
  for (const [metodo, ruta, body] of [['POST', '/api/posts', novedad], ['PUT', '/api/posts/1', novedad], ['POST', '/api/posts/1/destacar', { destacada: true }],
    ['DELETE', '/api/posts/0'], ['POST', '/api/posts/1/image', {}], ['DELETE', '/api/posts/0/image'], ['POST', '/api/posts/enlace', { url: 'https://x.test' }],
    ['POST', '/api/patrocinadores', patro], ['PUT', '/api/patrocinadores/orden', { ids: [1] }], ['PUT', '/api/patrocinadores/0', patro],
    ['POST', '/api/patrocinadores/0/visible', { visible: false }], ['DELETE', '/api/patrocinadores/0']]) {
    cerradas.push((await pedir(metodo, ruta, { cookie: a.cookie, body })).status);
  }
  check('Uno de afuera no publica novedades ni patrocinadores en la web de Champion', cerradas.every((s) => s === 403), cerradas.join(' '));
  const propia = await pedir('POST', '/api/posts', { cookie: deChampion, body: novedad });
  check('Champion sí los publica', propia.status === 201
    && (await pedir('DELETE', `/api/posts/${propia.json.post?.id ?? propia.json.id}`, { cookie: deChampion })).status === 200, String(propia.status));

  // Publicar
  const evento = (precio, extra = {}) => ({ title: `${TAG} ${crypto.randomUUID()}`, location: 'Pista', starts_at: '2031-01-05T12:00:00.000Z', price_cents: precio, registration_open: true, time_confirmed: true, ...extra });
  const crear = (quien, datos) => pedir('POST', '/api/events', { cookie: quien.cookie, body: datos });
  const sinCuenta = await crear(a, evento(6000000));
  const anunciado = await crear(a, evento(0, { registration_open: false }));
  check('Sin cuenta conectada se anuncia, pero no se abren inscripciones', sinCuenta.status === 409 && anunciado.status === 201, `${sinCuenta.status} ${anunciado.status}`);

  // Conectar
  const c1 = await conectar(a.cookie, '500001', { conCookie: b.cookie });
  check('Un regreso que empezó otra persona no conecta nada', c1.resultado === 'vencida', c1.resultado);
  check('Sin permiso en Mercado Pago, no conecta', (await conectar(a.cookie, '500001', { codigo: false })).resultado === 'cancelada');
  check('La cuenta de Champion no se puede conectar', (await conectar(a.cookie, CHAMPION)).resultado === 'de-champion');
  const c2 = await conectar(a.cookie, '500001');
  check('Conecta, con PKCE y la dirección fija de regreso', c2.resultado === 'conectada' && c2.url.searchParams.get('code_challenge_method') === 'S256'
    && c2.url.searchParams.get('redirect_uri').endsWith('/api/cobros/vuelta'), c2.resultado);
  check('El mismo regreso no sirve dos veces', /cobro=vencida/.test((await pedir('GET', c2.vuelta, { cookie: a.cookie })).location));
  check('Sin sesión, el regreso lleva a entrar', (await pedir('GET', c2.vuelta)).location === '/entrar?next=/panel');
  check('Una cuenta de Mercado Pago no sirve a dos organizadores', (await conectar(b.cookie, '500001')).resultado === 'de-otro');
  await conectar(b.cookie, '500002');
  const cuentaA = db.prepare('SELECT * FROM mp_cuentas WHERE user_id = ?').get(a.id);
  const cuentaB = db.prepare('SELECT * FROM mp_cuentas WHERE user_id = ?').get(b.id);
  const estado = await pedir('GET', '/api/cobros', { cookie: a.cookie });
  check('Los permisos se guardan cifrados y no salen por la API',
    !/APP_USR|TG-/.test(cuentaA.access_token + cuentaA.refresh_token) && !/token/.test(estado.texto) && estado.json.cuenta.nombre === 'Organizador 500001', estado.texto);
  check('Un precio que no cubre la comisión no abre', (await crear(a, evento(500000))).status === 400);
  const ev = (await crear(a, evento(6000000, { poliza_cents: 1000000, poliza_cubre: 'Accidentes' }))).json.event;

  // Inscribirse
  const inscribir = (id, extra = {}) => pedir('POST', `/api/events/${id}/register`, { cookie: atleta, body: { ...FICHA, ...extra } });
  const idAtleta = (await pedir('GET', '/api/auth/me', { cookie: atleta })).json.user.id;
  const mia = (id) => db.prepare('SELECT * FROM registrations WHERE event_id = ? AND user_id = ?').get(id, idAtleta);
  await inscribir(ev.id);
  let pref = ultima();
  check('El cobro se abre en la cuenta del organizador con $4.000 de comisión',
    pref.cuenta === '500001' && pref.marketplace_fee === 4000 && pref.items[0].unit_price === 60000 && pref.notification_url.endsWith(`/api/webhooks/mercadopago?cuenta=${cuentaA.id}`), JSON.stringify(pref));

  // Trampas
  const reg = mia(ev.id);
  await aviso(cuentaB.id, pagar({ ...pref, cuenta: '500002' }), 500002);
  check('Un pago en la cuenta de otro organizador no inscribe a nadie', fila(reg.id).status === 'pending');
  await aviso(null, pagar({ ...pref, cuenta: '500002' }, { payer_mp: CHAMPION }), null);
  check('Tampoco si se lee con la cuenta de Champion', fila(reg.id).status === 'pending');
  await aviso(cuentaA.id, pagar({ ...pref, cuenta: '777777' }, { payer_mp: '500001' }), 500001);
  check('Ni un pago que el organizador le hizo a otra persona', fila(reg.id).status === 'pending');
  await aviso(cuentaA.id, pagar(pref, { transaction_amount: 1000 }), 500001);
  check('Ni uno por menos plata', fila(reg.id).status === 'pending');

  const pagoBueno = pagar(pref);
  const [w1] = await Promise.all([aviso(cuentaA.id, pagoBueno, 500001), aviso(cuentaA.id, pagoBueno, 500001)]);
  let r = fila(reg.id);
  check('El pago aprobado inscribe y guarda la cuenta y la comisión', w1.status === 200 && r.status === 'paid' && r.mp_cuenta_id === cuentaA.id && r.comision_cents === 400000, JSON.stringify([r.status, r.mp_cuenta_id, r.comision_cents]));
  const csv = (await pedir('GET', `/api/events/${ev.id}/pagos.csv`, { cookie: a.cookie })).texto;
  check('El CSV del contador trae la comisión', /Comisión de Champion/.test(csv) && /Pagado,4000/.test(csv), csv.split('\n')[1]);
  check('El admin ve la comisión', (await pedir('GET', '/api/admin/stats', { cookie: root })).json.totals.comisiones_cents >= 400000);
  check('Otro organizador no puede devolverlo', (await pedir('POST', `/api/events/${ev.id}/registrations/${reg.id}/devolver`, { cookie: b.cookie })).status === 403);
  const dev = await pedir('POST', `/api/events/${ev.id}/registrations/${reg.id}/devolver`, { cookie: a.cookie });
  check('Devolver sale de la cuenta del organizador y cancela', dev.json.estado === 'devuelta' && mp.devoluciones.at(-1).cuenta === '500001' && fila(reg.id).status === 'cancelled', dev.texto);

  // Equipo de 5, con poliza: comision por atleta y no sobre la poliza.
  await pedir('PUT', '/api/organizer/categories', { cookie: a.cookie, body: { categories: {
    categories: [{ id: 'cat_reparto', name: 'Relevos', mode: 'equipos', team_size: 5, subcategories: [] }], assignments: { [ev.id]: ['cat_reparto'] } } } });
  const divisiones = (await pedir('GET', `/api/events/${ev.id}`)).json.event.divisions;
  const eq = await inscribir(ev.id, { division_id: divisiones[0]?.id, team_name: 'Los Cinco', poliza: true });
  pref = ultima();
  check('Un equipo de 5 lleva $20.000 de comisión, aunque compre póliza',
    pref.marketplace_fee === 20000 && pref.items.length === 2 && pref.items[0].unit_price === 300000, eq.texto + JSON.stringify(pref.items));

  // Al volver, sin aviso.
  const pagoEquipo = pagar(pref);
  const confirma = await pedir('POST', '/api/pagos/confirmar', { cookie: atleta, body: { payment_id: pagoEquipo } });
  check('Al volver de Mercado Pago se confirma con la cuenta correcta', confirma.json?.estado === 'pagada' && mia(ev.id).comision_cents === 2000000, confirma.texto);

  // El precio de la comision
  const malas = await Promise.all(['', 'abc', '-1', '4000.5', '999999'].map((comision) => pedir('PUT', '/api/admin/comision', { cookie: root, body: { comision } })));
  const ajena = await pedir('PUT', '/api/admin/comision', { cookie: a.cookie, body: { comision: '0' } });
  const antes = db.prepare("SELECT valor FROM ajustes WHERE clave = 'cobro:comision'").get()?.valor;
  try {
    const buena = await pedir('PUT', '/api/admin/comision', { cookie: root, body: { comision: '5.000' } });
    const ev2 = (await crear(a, evento(6000000))).json.event;
    await inscribir(ev2.id);
    check('El admin cambia la comisión; el organizador no', malas.every((m) => m.status === 400) && ajena.status === 403
      && buena.json.datos[0].valor === '5000' && ultima().marketplace_fee === 5000 && mia(ev.id).comision_cents === 2000000, malas.map((m) => m.status).join());
    // Si el aviso no llega y la persona no vuelve.
    pagar(ultima());
    await require('../server/utils/mercadopago').revisarCobrosAbiertos().catch((e) => mp.errores.push(e.message));
    check('La revisión de cada 5 minutos lo encuentra', mia(ev2.id).status === 'paid', mp.errores.join());
  } finally {
    if (antes === undefined) db.prepare("DELETE FROM ajustes WHERE clave = 'cobro:comision'").run();
    else db.prepare("UPDATE ajustes SET valor = ? WHERE clave = 'cobro:comision'").run(antes);
  }

  // Champion, igual que siempre.
  const propio = (await pedir('POST', '/api/events', { cookie: deChampion, body: evento(6000000) })).json.event;
  await inscribir(propio.id);
  pref = ultima();
  check('Un evento de Champion se cobra en su cuenta y sin comisión', pref.cuenta === CHAMPION && pref.marketplace_fee === undefined && !pref.notification_url.includes('?'));
  await aviso(null, pagar(pref), Number(CHAMPION));
  check('Y se confirma como antes', mia(propio.id).status === 'paid' && mia(propio.id).mp_cuenta_id === null && mia(propio.id).comision_cents === 0);

  // Renovar, caerse y desconectar
  const ev3 = (await crear(a, evento(6000000))).json.event;
  const vencer = db.prepare("UPDATE mp_cuentas SET vence_at = '2020-01-01T00:00:00.000Z' WHERE id = ?");
  vencer.run(cuentaA.id);
  await inscribir(ev3.id);
  check('Un permiso vencido se renueva solo y el cobro sigue', mp.renovaciones === 1 && ultima().cuenta === '500001');
  mp.tokens.forEach((cuenta, t) => { if (cuenta === '500001') mp.tokens.delete(t); });
  mp.refresh.forEach((cuenta, t) => { if (cuenta === '500001') mp.refresh.delete(t); });
  const roto = await inscribir(ev3.id);
  const despues = await inscribir(ev3.id);
  check('Si el organizador quita el permiso, no se cobra en ninguna parte', roto.status === 502 && despues.status === 503
    && (await pedir('GET', '/api/cobros', { cookie: a.cookie })).json.cuenta.caida === true, `${roto.status} ${despues.status}`);
  check('Al conectarla de nuevo vuelve a cobrar', (await conectar(a.cookie, '500001')).resultado === 'conectada' && (await inscribir(ev3.id)).status === 200);
  await pedir('POST', '/api/cobros/desconectar', { cookie: a.cookie });
  check('Desconectada no recibe más, pero lo cobrado se puede devolver', (await inscribir(ev3.id)).status === 503
    && (await pedir('POST', `/api/events/${ev.id}/registrations/${mia(ev.id).id}/devolver`, { cookie: a.cookie })).json.estado === 'devuelta');
  await conectar(a.cookie, '500009');
  check('Puede conectar otra cuenta', (await inscribir(ev3.id)).status === 200 && ultima().cuenta === '500009');
  check('Solo el admin cambia a quién le cae la plata', (await pedir('POST', `/api/admin/users/${a.id}/cobro`, { cookie: a.cookie, body: { propio: false } })).status === 403
    && (await pedir('POST', `/api/admin/users/${a.id}/cobro`, { cookie: root, body: { propio: false } })).status === 200);

  await pedir('POST', `/api/admin/users/${a.id}/cobro`, { cookie: root, body: { propio: true } });
  // Con mas eventos que Champion, uno de afuera no pasa a ser la organizacion principal.
  const { organizacionDe } = require('../server/utils/organizacion');
  const idChampion = (await pedir('GET', '/api/auth/me', { cookie: deChampion })).json.user.id;
  const poner = db.prepare("INSERT INTO events (organizer_id, title, starts_at) VALUES (?, ?, '2031-01-01T00:00:00.000Z')");
  for (let i = 0; i < 40; i += 1) poner.run(b.id, `${TAG} relleno ${i}`);
  check('La organización principal sigue siendo Champion', organizacionDe({ role: 'root', id: 1 }) === idChampion);
}

(async () => {
  // El proceso de la prueba usa las mismas claves que su servidor (revisarCobrosAbiertos).
  await new Promise((ok) => { servidorMp.listen(PUERTO_MP, '127.0.0.1', ok); });
  const servidor = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
  let falla = false;
  try {
    for (let i = 0; ; i += 1) {
      if (await fetch(`${BASE}/api/events`).then((r) => r.ok, () => false)) break;
      if (i > 50) throw new Error('el servidor de la prueba no arrancó');
      await new Promise((ok) => { setTimeout(ok, 200); });
    }
    await probar();
  } catch (err) {
    console.error('La prueba se interrumpió:', err);
    falla = true;
  } finally {
    servidor.kill();
    await new Promise((ok) => { servidor.once('exit', ok); });
    db.close();
    fs.rmSync(CARPETA, { recursive: true, force: true });
  }
  for (const r of resultados) console.log(`  ${r.ok ? 'PASA ' : 'FALLA'}  ${r.nombre}${r.ok || !r.detalle ? '' : `   (${r.detalle})`}`);
  const malas = resultados.filter((r) => !r.ok).length;
  console.log(`\n${resultados.length - malas}/${resultados.length} pruebas pasan.`);
  process.exit(malas || falla ? 1 : 0);
})();
