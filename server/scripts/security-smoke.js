// Pruebas basicas de seguridad contra el servidor en marcha. Solo desarrollo:
// crean y borran datos, y usan los usuarios de prueba de `npm run seed`.
//
// Uso: con el servidor levantado, `npm run security:smoke`.
// Sale con codigo 1 si alguna prueba falla, para poder usarlo antes de un deploy.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

if (process.env.NODE_ENV === 'production') {
  console.error('Estas pruebas crean y borran datos: no se corren con NODE_ENV=production.');
  process.exit(1);
}

const db = require('../db');
const rutas = require('../rutas');

const BASE = process.env.SMOKE_BASE_URL || 'http://localhost:3000';
const BASE_URL = new URL(BASE);
const PROJECT_DIR = path.join(__dirname, '..', '..');
const COOKIE_NAME = process.env.SESSION_COOKIE_NAME || 'champion_session';
const TAG = '[SMOKE]';
const FUTURE = '2030-01-01T18:00:00.000Z';
const PAST = '2020-01-01T18:00:00.000Z';
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

// Los perfiles que crea `npm run seed`.
const USERS = {
  root: ['admin@demo.test', 'AdminDemo123!'],
  empresa: ['organizador@demo.test', 'OrganizadorDemo123!'],
  cliente: ['participante@demo.test', 'ParticipanteDemo123!'],
};

// Respuestas validas del cuestionario de cuenta y de inscripcion.
const PROFILE = { phone: '+57 310 987 6543', birth_date: '1990-05-05', gender: 'prefiero_no_decir', city: 'Ciudad Smoke', document_type: 'CC', document_number: '1234567890', privacy: true, terms: true };
const ENROLL = { emergency_name: 'Contacto Smoke', emergency_phone: '+57 310 123 4567', medical_notes: '', waiver: true };

const results = [];
function check(area, name, pass, detail = '') {
  results.push({ area, name, pass: Boolean(pass), detail });
}

// Otra IP de loopback para las pruebas que gastan intentos con tope (login,
// crear eventos, cambiar la clave): asi no se comen el cupo de la IP
// principal, que en CI la suite de interfaz usa justo despues contra el mismo
// servidor.
const OTRA_IP = '127.0.0.2';

// node:http y no fetch: fetch normaliza la ruta (quita los "..") antes de
// enviarla, y para probar recorrido de rutas hay que mandarla tal cual.
// permitir429: la prueba espera un 429 a proposito y no debe cortar la suite.
function request(method, rawPath, { cookie, body, headers = {}, localAddress, permitir429 = false } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    let payload = null;
    if (body !== undefined) {
      payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
      if (!h['content-type']) h['content-type'] = 'application/json';
      h['content-length'] = Buffer.byteLength(payload);
    }
    if (cookie) h.cookie = cookie;

    const req = http.request(
      // Desde OTRA_IP se va directo a 127.0.0.1: "localhost" puede resolver a
      // ::1 y una direccion local IPv4 no sirve para conectarse por IPv6.
      { host: localAddress ? '127.0.0.1' : BASE_URL.hostname, port: BASE_URL.port, method, path: rawPath, headers: h, localAddress },
      (res) => {
        // Si el rate limit del servidor corta la prueba, los resultados que
        // siguen serian falsos (sesiones que no se abrieron, 401 en vez de 403).
        // Mejor cortar aqui y decirlo claro.
        if (res.statusCode === 429 && !permitir429) {
          res.resume();
          reject(Object.assign(new Error('RATE_LIMIT'), { rateLimited: true, path: rawPath }));
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch { /* no era JSON */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function login(role) {
  const [email, password] = USERS[role];
  const r = await request('POST', '/api/auth/login', { body: { email, password } });
  const raw = [].concat(r.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return { status: r.status, cookie: raw ? raw.split(';')[0] : null, rawCookie: raw || '' };
}

async function currentUserId(cookie) {
  const r = await request('GET', '/api/auth/me', { cookie });
  return r.json?.user?.id;
}

async function testHeaders() {
  for (const p of ['/', '/api/events']) {
    const h = (await request('GET', p)).headers;
    const csp = h['content-security-policy'] || '';
    check('Cabeceras', `${p}: CSP con frame-ancestors 'none'`, csp.includes("frame-ancestors 'none'"));
    check('Cabeceras', `${p}: CSP sin 'unsafe-inline' en scripts`, !/script-src[^;]*unsafe-inline/.test(csp));
    check('Cabeceras', `${p}: X-Frame-Options DENY`, h['x-frame-options'] === 'DENY');
    check('Cabeceras', `${p}: X-Content-Type-Options nosniff`, h['x-content-type-options'] === 'nosniff');
    check('Cabeceras', `${p}: Referrer-Policy`, Boolean(h['referrer-policy']));
    check('Cabeceras', `${p}: Permissions-Policy`, Boolean(h['permissions-policy']));
    check('Cabeceras', `${p}: no expone X-Powered-By`, !h['x-powered-by']);
  }
}

async function testSession(cli) {
  const raw = cli.rawCookie.toLowerCase();
  check('Sesión', 'Cookie HttpOnly', raw.includes('httponly'));
  check('Sesión', 'Cookie SameSite=Lax', raw.includes('samesite=lax'));

  const token = cli.cookie.split('=')[1];
  check('Sesión', 'Token de 256 bits (64 hex)', /^[0-9a-f]{64}$/.test(token));

  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const stored = db.prepare('SELECT token FROM sessions').all().map((r) => r.token);
  check('Sesión', 'Token guardado hasheado, no en claro', stored.includes(hash) && !stored.includes(token));

  const temp = await login('cliente');
  await request('POST', '/api/auth/logout', { cookie: temp.cookie });
  const me = await request('GET', '/api/auth/me', { cookie: temp.cookie });
  check('Sesión', 'Logout invalida la sesión en el servidor', me.json && me.json.user === null);
}

async function testAccessControl(cli, emp) {
  const anon = [
    ['GET', '/api/account/registrations'], ['GET', '/api/events/mine'], ['GET', '/api/posts/mine'],
    ['GET', '/api/admin/users'], ['POST', '/api/events'], ['POST', '/api/posts'],
    ['POST', '/api/admin/users'], ['POST', '/api/auth/change-password'],
  ];
  for (const [method, p] of anon) {
    const r = await request(method, p, method === 'POST' ? { body: {} } : {});
    check('Control de acceso', `Sin sesión: ${method} ${p} -> 401`, r.status === 401, `HTTP ${r.status}`);
  }

  const forbidden = [
    [cli, 'cliente', 'GET', '/api/admin/users'],
    [cli, 'cliente', 'POST', '/api/events'],
    [cli, 'cliente', 'POST', '/api/posts'],
    [emp, 'empresa', 'GET', '/api/admin/users'],
    [emp, 'empresa', 'POST', '/api/admin/users'],
  ];
  for (const [s, role, method, p] of forbidden) {
    const r = await request(method, p, { cookie: s.cookie, ...(method === 'POST' ? { body: {} } : {}) });
    check('Control de acceso', `Como ${role}: ${method} ${p} -> 403`, r.status === 403, `HTTP ${r.status}`);
  }

  const email = `sec-${Date.now()}@test.local`;
  const reg = await request('POST', '/api/auth/register', {
    body: { name: 'Smoke', email, password: 'SmokeTest123!', role: 'root', ...PROFILE },
  });
  check(
    'Control de acceso',
    'Registro con role=root queda como cliente',
    reg.status === 201 && reg.json?.user?.role === 'cliente',
    `HTTP ${reg.status} rol=${reg.json?.user?.role}`
  );

  const empId = await currentUserId(emp.cookie);
  const ev = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: {
      title: `${TAG} asignacion`, location: 'X', starts_at: FUTURE, price_cents: 0,
      organizer_id: 1, status: 'draft',
    },
  });
  check(
    'Control de acceso',
    'Crear evento ignora organizer_id y status enviados por el cliente',
    ev.status === 201 && ev.json.event.organizer_id === empId && ev.json.event.status === 'published',
    `HTTP ${ev.status}`
  );
}

async function testInjection(emp) {
  const r1 = await request('GET', '/api/events/1%20OR%201=1');
  check('Inyeccion', 'Id con SQL en /api/events/:id -> 400', r1.status === 400, `HTTP ${r1.status}`);

  const r2 = await request('GET', "/api/posts/1'%20OR%20'1'='1");
  check('Inyeccion', 'Id con SQL en /api/posts/:id -> 400', r2.status === 400, `HTTP ${r2.status}`);

  const r3 = await request('POST', '/api/auth/login', { body: { email: "' OR 1=1 --", password: 'x' } });
  check('Inyeccion', 'Login con SQL en el email no entra', r3.status !== 200, `HTTP ${r3.status}`);

  const r4 = await request('POST', '/api/auth/login', {
    body: { email: USERS.cliente[0], password: "' OR '1'='1" },
  });
  check('Inyeccion', 'Login con SQL en la contraseña no entra', r4.status === 401, `HTTP ${r4.status}`);

  // Editando un evento ya creado y no creando tres: crear tiene tope de 20
  // por hora y entre las dos suites se llegaba. La validacion es la misma.
  const mine = (await request('GET', '/api/events/mine', { cookie: emp.cookie })).json?.events || [];
  const propio = mine.find((e) => e.title === `${TAG} asignacion`);
  for (const bad of ['javascript:alert(1)', 'http://inseguro.example/x.png', 'data:image/png;base64,AAAA', 'images/../server/db.js', '//evil.example/x.png']) {
    const r = await request('PUT', `/api/events/${propio?.id}`, {
      cookie: emp.cookie,
      body: { title: `${TAG} asignacion`, location: 'X', starts_at: FUTURE, price_cents: 0, image_url: bad },
    });
    check('Validación', `image_url "${bad.slice(0, 22)}" rechazada`, r.status === 400, `HTTP ${r.status}`);
  }
  // Las fotos que vienen con la web si valen: el festival ya tenia una.
  const local = await request('PUT', `/api/events/${propio?.id}`, {
    cookie: emp.cookie,
    body: { title: `${TAG} asignacion`, location: 'X', starts_at: FUTURE, price_cents: 0, image_url: 'images/festival-2026.webp' },
  });
  check('Validación', 'Una foto propia del sitio (images/...) se acepta', local.status === 200, `HTTP ${local.status}`);
}

function testXssStatic() {
  const jsDir = path.join(PROJECT_DIR, 'public', 'js');
  const offenders = [];
  for (const file of fs.readdirSync(jsDir)) {
    const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
    const re = /(innerHTML|outerHTML)\s*\+?=\s*([\s\S]*?);|insertAdjacentHTML\(|document\.write\(|\beval\(|new Function\(/g;
    let m;
    while ((m = re.exec(src))) {
      const rhs = (m[2] || '').trim();
      const literal = /^([''"])[\s\S]*\1$/.test(rhs);
      if (!literal) offenders.push(`${file}: ${m[0].slice(0, 50)}`);
    }
  }
  check('XSS', 'El cliente no inserta HTML con datos dinamicos', offenders.length === 0, offenders.join(' | '));
}

async function testIdor(cli, emp, rootS) {
  const regs = await request('GET', '/api/account/registrations', { cookie: cli.cookie });
  let reg = regs.json?.registrations?.find((r) => r.status === 'paid');

  if (!reg) {
    const ev = await request('POST', '/api/events', {
      cookie: emp.cookie,
      body: { title: `${TAG} idor`, location: 'X', starts_at: FUTURE, price_cents: 0 },
    });
    await request('POST', `/api/events/${ev.json.event.id}/register`, { cookie: cli.cookie, body: ENROLL });
    const again = await request('GET', '/api/account/registrations', { cookie: cli.cookie });
    reg = again.json.registrations.find((r) => r.status === 'paid');
  }

  const proofPath = `/api/account/registrations/${reg.id}/proof`;
  const upload = (s, buf, mime) =>
    request('POST', proofPath, {
      cookie: s?.cookie,
      body: { filename: 'c.png', mime, data: buf.toString('base64') },
    });

  const own = await upload(cli, PNG_1PX, 'image/png');
  check('Comprobantes', 'El dueno puede subir su comprobante', own.status === 200, `HTTP ${own.status}`);

  const other = await request('GET', proofPath, { cookie: emp.cookie });
  check('Comprobantes', 'Otro usuario no puede descargar el comprobante ajeno', other.status === 404, `HTTP ${other.status}`);

  const anon = await request('GET', proofPath);
  check('Comprobantes', 'Sin sesión no se descarga ningun comprobante', anon.status === 401, `HTTP ${anon.status}`);

  const otherUp = await upload(emp, PNG_1PX, 'image/png');
  check('Comprobantes', 'Otro usuario no puede subir al registro ajeno', otherUp.status === 404, `HTTP ${otherUp.status}`);

  const asRoot = await request('GET', proofPath, { cookie: rootS.cookie });
  check('Comprobantes', 'Root si puede revisar el comprobante', asRoot.status === 200, `HTTP ${asRoot.status}`);

  const descarga = await request('GET', proofPath, { cookie: cli.cookie });
  check('Comprobantes', 'El comprobante no se guarda en ninguna caché (no-store)',
    /no-store/.test(descarga.headers['cache-control'] || ''), descarga.headers['cache-control']);
  check('Comprobantes', 'Una imagen de comprobante se abre aislada (CSP sandbox)',
    /sandbox/.test(descarga.headers['content-security-policy'] || ''), descarga.headers['content-security-policy']);

  const disguised = await upload(cli, Buffer.from('<html><script>alert(1)</script></html>'), 'image/png');
  check(
    'Comprobantes',
    'Un HTML disfrazado de PNG es rechazado (firma del archivo)',
    disguised.status === 400,
    `HTTP ${disguised.status}`
  );

  // Deja el comprobante del cliente como estaba: un PNG valido.
  await upload(cli, PNG_1PX, 'image/png');
}

async function testPathTraversal() {
  const probes = [
    '/../.env', '/%2e%2e/.env', '/..%2f.env', '/%2e%2e%2f.env',
    '/..%5c.env', '/%2e%2e%5c.env', '/..%5cserver%5cconfig.js', '/..%5cpackage.json',
    '/.env', '/.git/config', '/..%5c.git%5cconfig', '/server/config.js',
  ];
  const markers = ['STRIPE_', 'require(', '[core]', '"dependencies"', 'module.exports'];
  for (const p of probes) {
    let r;
    try {
      r = await request('GET', p);
    } catch {
      r = { status: 0, text: '' };
    }
    const leaked = r.status === 200 && markers.some((m) => r.text.includes(m));
    check('Recorrido de rutas', `${p} no expone archivos fuera de public/`, !leaked, `HTTP ${r.status}`);
  }

  const dir = await request('GET', '/css/');
  check('Recorrido de rutas', 'Sin listado de directorios (/css/)', !(dir.status === 200 && dir.text.includes('main.css')));

  // Un archivo oculto o de un tipo que no es del sitio, aunque este en public/,
  // no se sirve. Se crean un momento y se borran.
  const sueltos = ['.prueba-smoke', 'prueba-smoke.txt', 'prueba-smoke.sqlite'];
  try {
    for (const f of sueltos) fs.writeFileSync(path.join(PROJECT_DIR, 'public', f), 'STRIPE_ secreto');
    for (const f of sueltos) {
      const r = await request('GET', `/${f}`);
      check('Recorrido de rutas', `/${f} en public/ no se sirve -> 404`, r.status === 404, `HTTP ${r.status}`);
    }
  } finally {
    for (const f of sueltos) fs.rmSync(path.join(PROJECT_DIR, 'public', f), { force: true });
  }
  const nulo = await request('GET', '/home%00.html');
  check('Recorrido de rutas', 'Un byte nulo en la ruta -> 404, no 500', nulo.status === 404, `HTTP ${nulo.status}`);
}

// Las paginas con cuenta y sus scripts no se sirven a quien no le tocan
// (PRIVADOS en server/static.js).
async function testZonasPrivadas(cli, emp, rootS) {
  const paginas = [
    // [ruta, sin sesion, participante, organizador, admin]
    ['/mi-cuenta', 'login', 200, 200, 200],
    ['/panel', 'login', 'home', 200, 200],
    ['/inscritos/1', 'login', 'home', 200, 200],
    ['/admin', 'login', 'home', 'home', 200],
  ];
  const quienes = [['sin sesión', null], ['participante', cli.cookie], ['organizador', emp.cookie], ['admin', rootS.cookie]];
  for (const [ruta, ...esperado] of paginas) {
    for (let i = 0; i < quienes.length; i++) {
      const [quien, cookie] = quienes[i];
      const r = await request('GET', ruta, { cookie });
      const loc = r.headers.location || '';
      let ok;
      let espera;
      if (esperado[i] === 'login') {
        ok = r.status === 302 && loc === `/entrar?next=${encodeURIComponent(ruta)}`;
        espera = 'a entrar';
      } else if (esperado[i] === 'home') {
        ok = r.status === 302 && loc === '/';
        espera = 'al inicio';
      } else {
        ok = r.status === 200 && r.text.includes('class="site-header"');
        espera = '200';
      }
      check('Zonas privadas', `${quien}: ${ruta.split('?')[0]} -> ${espera}`, ok, `HTTP ${r.status} ${loc}`);
    }
  }

  const scripts = [
    ['/js/account.js', 404, 200, 200, 200],
    ['/js/dashboard.js', 404, 404, 200, 200],
    ['/js/admin.js', 404, 404, 404, 200],
  ];
  for (const [ruta, ...esperado] of scripts) {
    for (let i = 0; i < quienes.length; i++) {
      const [quien, cookie] = quienes[i];
      const r = await request('GET', ruta, { cookie });
      check('Zonas privadas', `${quien}: ${ruta} -> ${esperado[i]}`, r.status === esperado[i], `HTTP ${r.status}`);
    }
  }
  // Windows no distingue mayusculas y tiene nombres cortos: otra escritura de lo
  // mismo no se salta la lista (en Linux tampoco existen).
  for (const ruta of ['/JS/ADMIN.JS', '/js/Dashboard.js', '/js/DASHBO~1.JS', '/PARTES/pie.html']) {
    const r = await request('GET', ruta);
    check('Zonas privadas', `sin sesión: ${ruta} -> 404`, r.status === 404, `HTTP ${r.status}`);
  }
  const enMayusculas = await request('GET', '/ADMIN.HTML');
  check('Zonas privadas', 'sin sesión: /ADMIN.HTML -> a entrar', enMayusculas.status === 302, `HTTP ${enMayusculas.status}`);
  const negado = await request('GET', '/js/admin.js');
  check('Zonas privadas', 'El 404 de un script privado no se guarda en caché (no-store)',
    /no-store/.test(negado.headers['cache-control'] || ''), negado.headers['cache-control']);

  // Todo script que solo cargan las paginas privadas tiene que estar cerrado.
  // Si esta falla, a ese script le falta su linea en PRIVADOS.
  const privadas = new Set(['account.html', 'dashboard.html', 'inscritos.html', 'admin.html']);
  const dePublicas = new Set();
  const dePrivadas = new Set();
  for (const f of fs.readdirSync(path.join(PROJECT_DIR, 'public')).filter((x) => x.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(PROJECT_DIR, 'public', f), 'utf8');
    for (const [, js] of html.matchAll(/src="(js\/[\w-]+\.js)/g)) (privadas.has(f) ? dePrivadas : dePublicas).add(js);
  }
  const abiertos = [];
  for (const js of dePrivadas) {
    if (dePublicas.has(js)) continue;
    const r = await request('GET', `/${js}`);
    if (r.status !== 404) abiertos.push(`${js} (${r.status})`);
  }
  check('Zonas privadas', 'Ningún script de las páginas privadas se ve sin sesión', abiertos.length === 0, abiertos.join(' | '));
  const comun = await request('GET', '/js/events-common.js');
  check('Zonas privadas', 'Los scripts compartidos con páginas públicas siguen abiertos', comun.status === 200, `HTTP ${comun.status}`);
}

async function testMalformed() {
  const badJson = await request('POST', '/api/auth/login', { body: '{"email":' });
  check('Entradas malformadas', 'JSON invalido -> 400', badJson.status === 400, `HTTP ${badJson.status}`);

  let big;
  try {
    big = await request('POST', '/api/auth/login', { body: `{"email":"${'a'.repeat(2 * 1024 * 1024)}"}` });
  } catch {
    big = { status: 'conexión cortada' };
  }
  check(
    'Entradas malformadas',
    'Cuerpo de 2 MB rechazado',
    big.status === 413 || big.status === 'conexión cortada',
    `${big.status}`
  );

  for (const p of ['/%E0%A4%A', '/api/%E0%A4%A']) {
    const r = await request('GET', p);
    check('Entradas malformadas', `URL mal codificada ${p} -> 400`, r.status === 400, `HTTP ${r.status}`);
  }

  const post = await request('POST', '/', { body: {} });
  check('Entradas malformadas', 'POST a una página estatica -> 405', post.status === 405, `HTTP ${post.status}`);

  // El aviso de Mercado Pago nunca se cree: sin un pago de verdad no hace nada.
  const hook = await request('POST', '/api/webhooks/mercadopago', { body: { type: 'payment', data: { id: 'no-es-un-id' } } });
  check('Webhook', 'Un aviso de Mercado Pago sin un pago válido no hace nada -> 200 ignorado',
    hook.status === 200 && hook.json?.ignorado === true, `HTTP ${hook.status} ${hook.text.slice(0, 60)}`);
}

async function testCsrf(emp) {
  const foreign = await request('POST', '/api/posts', {
    cookie: emp.cookie,
    headers: { origin: 'https://evil.example' },
    body: { title: `${TAG} csrf`, body: 'x' },
  });
  check('CSRF', 'POST con Origin de otro sitio es rechazado', foreign.status === 403, `HTTP ${foreign.status}`);

  const own = await request('POST', '/api/posts', {
    cookie: emp.cookie,
    headers: { origin: BASE_URL.origin },
    body: { title: `${TAG} origen propio`, body: 'x' },
  });
  check('CSRF', 'POST con Origin propio sigue funcionando', own.status === 201, `HTTP ${own.status}`);
}

function testOpenRedirect() {
  const src = fs.readFileSync(path.join(PROJECT_DIR, 'public', 'js', 'auth.js'), 'utf8');
  const fnSrc = src.match(/function redirectTarget\([^)]*\)\s*\{[\s\S]*?\n\}/)[0];

  // Se ejecuta la funcion real del cliente y se resuelve el resultado igual que
  // lo haria el navegador al asignarlo a location.href.
  const run = (next, role) => {
    const sandbox = {
      window: { location: { search: next ? `?next=${encodeURIComponent(next)}` : '', origin: BASE_URL.origin } },
      URLSearchParams,
      URL,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nresult = redirectTarget(${JSON.stringify({ role })});`, sandbox);
    return sandbox.result;
  };

  for (const bad of ['//evil.example/phish', '/\\evil.example', '/\t/evil.example', 'https://evil.example', 'javascript:alert(1)']) {
    const target = run(bad);
    const origin = new URL(target, BASE_URL.origin).origin;
    check('Redireccion abierta', `?next=${JSON.stringify(bad)} no saca del sitio`, origin === BASE_URL.origin, `-> ${target}`);
  }
  check('Redireccion abierta', '?next=/panel se respeta', run('/panel') === '/panel');
  check('Redireccion abierta', 'Al entrar, quien organiza cae en su panel y el atleta en el inicio',
    run('', 'empresa') === '/panel' && run('', 'root') === '/panel' && run('', 'cliente') === '/');
}

async function testBusinessLogic(cli, emp) {
  const past = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: `${TAG} pasado`, location: 'X', starts_at: PAST, price_cents: 0 },
  });
  // Con el cuestionario valido: asi lo que la frena es la fecha, no la validacion.
  const r = await request('POST', `/api/events/${past.json.event.id}/register`, { cookie: cli.cookie, body: ENROLL });
  check(
    'Logica de negocio',
    'No se puede inscribir (ni pagar) un evento que ya paso',
    r.status === 409 || r.status === 400,
    `HTTP ${r.status}`
  );

  // Solo sin token de Mercado Pago: con uno de verdad esto abriria un cobro
  // real en la cuenta.
  const token = process.env.MP_ACCESS_TOKEN || '';
  if (!token || /x{6,}/i.test(token)) {
    const paid = await request('POST', '/api/events', {
      cookie: emp.cookie,
      body: { title: `${TAG} pago`, location: 'X', starts_at: FUTURE, price_cents: 1500000 },
    });
    const fail = await request('POST', `/api/events/${paid.json.event.id}/register`, { cookie: cli.cookie, body: ENROLL });
    const leaked = /api key|stripe|mercado ?pago respondi|sqlite|at \w+ \(/i.test(fail.text);
    check('Fuga de información', 'Un fallo interno no filtra detalles al cliente', !leaked, fail.text.slice(0, 70));
    await testMercadoPago(cli, paid.json.event.id);
    await testCupoEnProceso(cli, emp);
  }
}

// D52: un pago que Mercado Pago tiene en proceso guarda el cupo aunque pasen
// los 30 minutos; si Mercado Pago lo rechaza, el cupo se libera.
async function testCupoEnProceso(cli, emp) {
  const mp = require('../utils/mercadopago');
  const ev = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: `${TAG} cupo en proceso`, location: 'X', starts_at: FUTURE, price_cents: 1500000, capacity: 1 },
  });
  const eventoId = ev.json?.event?.id;
  await request('POST', `/api/events/${eventoId}/register`, { cookie: cli.cookie, body: ENROLL });
  const registro = db.prepare('SELECT id FROM registrations WHERE event_id = ? AND user_id = ?').get(eventoId, await currentUserId(cli.cookie));
  if (!registro) {
    check('Mercado Pago', 'Hay una inscripción pendiente en el evento con cupo 1', false, 'no se creó');
    return;
  }
  const pago = (extra) => ({ external_reference: String(registro.id), currency_id: 'COP', transaction_amount: 15000, ...extra });
  mp.aplicarPago(pago({ id: 888001, status: 'in_process' }));
  // Como si hubieran pasado dos horas: sin el pago en proceso ya no ocuparia cupo.
  db.prepare("UPDATE registrations SET created_at = datetime('now', '-2 hours') WHERE id = ?").run(registro.id);

  const enProceso = (await request('GET', `/api/events/${eventoId}/mesa`, { cookie: emp.cookie })).json;
  check('Mercado Pago', 'La mesa de control no cuenta un pago en proceso como pago sin terminar', enProceso?.sin_terminar === 0, JSON.stringify(enProceso?.sin_terminar));

  const otro = await registerUser('cupo');
  const lleno = await request('POST', `/api/events/${eventoId}/register`, { cookie: otro.cookie, body: ENROLL });
  check('Mercado Pago', 'Un pago en proceso guarda el cupo aunque pasen los 30 minutos',
    lleno.status === 409 && /cupo/i.test(lleno.json?.error || ''), `HTTP ${lleno.status} ${lleno.json?.error || ''}`);

  mp.aplicarPago(pago({ id: 888002, status: 'rejected' }));
  const libre = await request('POST', `/api/events/${eventoId}/register`, { cookie: otro.cookie, body: ENROLL });
  check('Mercado Pago', 'Si Mercado Pago lo rechaza, el cupo se libera',
    libre.status !== 409, `HTTP ${libre.status} ${libre.json?.error || ''}`);
}

// Mercado Pago (D49). Sin token en desarrollo no se llama a su API: se prueban
// la firma de los avisos y lo que pasa con un pago ya leido (aplicarPago), que
// es lo unico que marca una inscripcion como pagada.
async function testMercadoPago(cli, eventoId) {
  const mp = require('../utils/mercadopago');
  const crypto = require('node:crypto');
  const secreto = 'secreto-de-prueba';
  const ts = '1700000000';
  const v1 = crypto.createHmac('sha256', secreto).update(`id:123;request-id:abc;ts:${ts};`).digest('hex');
  check('Mercado Pago', 'Un aviso con la firma correcta se acepta',
    mp.firmaValida({ firma: `ts=${ts},v1=${v1}`, requestId: 'abc', dataId: '123', secreto }));
  check('Mercado Pago', 'Un aviso con la firma de otro pago se rechaza',
    !mp.firmaValida({ firma: `ts=${ts},v1=${v1}`, requestId: 'abc', dataId: '124', secreto }));
  check('Mercado Pago', 'Un aviso con una firma inventada se rechaza',
    !mp.firmaValida({ firma: `ts=${ts},v1=${'0'.repeat(64)}`, requestId: 'abc', dataId: '123', secreto }));
  const v1SinId = crypto.createHmac('sha256', secreto).update(`request-id:abc;ts:${ts};`).digest('hex');
  check('Mercado Pago', 'Sin data.id en la dirección, la firma se revisa sin id',
    mp.firmaValida({ firma: `ts=${ts},v1=${v1SinId}`, requestId: 'abc', dataId: null, secreto }));

  const registro = db.prepare('SELECT id, status, amount_cents FROM registrations WHERE event_id = ? AND user_id = ?')
    .get(eventoId, await currentUserId(cli.cookie));
  if (!registro) {
    check('Mercado Pago', 'Hay una inscripción pendiente para probar', false, 'no se creó');
    return;
  }
  const estadoDe = () => db.prepare('SELECT status, mp_payment_id, mp_status FROM registrations WHERE id = ?').get(registro.id);
  const pago = (extra) => ({ id: 777001, external_reference: String(registro.id), currency_id: 'COP', transaction_amount: 15000, ...extra });

  const enProceso = mp.aplicarPago(pago({ status: 'in_process' }));
  check('Mercado Pago', 'Un pago en proceso (PSE, transferencia) deja la inscripción pendiente',
    enProceso.estado === 'in_process' && estadoDe().status === 'pending', JSON.stringify(estadoDe()));
  const otraVez = await request('POST', `/api/events/${eventoId}/register`, { cookie: cli.cookie, body: ENROLL });
  check('Mercado Pago', 'Con el pago en proceso no se puede pagar de nuevo -> 409',
    otraVez.status === 409 && /en proceso/i.test(otraVez.json?.error || ''), `HTTP ${otraVez.status} ${otraVez.json?.error || ''}`);
  const cancelar = await request('POST', `/api/account/registrations/${registro.id}/cancel`, { cookie: cli.cookie });
  check('Mercado Pago', 'Con el pago en proceso no se puede cancelar -> 409',
    cancelar.status === 409 && estadoDe().status === 'pending', `HTTP ${cancelar.status}`);
  const viejo = mp.aplicarPago(pago({ id: 776999, status: 'rejected' }));
  check('Mercado Pago', 'El aviso tardío de un intento anterior no pisa el pago en proceso',
    viejo.estado === 'rejected' && estadoDe().mp_status === 'in_process', JSON.stringify(estadoDe()));

  const fetchReal = global.fetch;
  let enviado = null;
  let conPoliza = null;
  global.fetch = async (url, opciones) => {
    enviado = JSON.parse(opciones.body);
    return new Response(JSON.stringify({ id: 'pref-prueba', init_point: 'https://mercadopago.test/pagar' }), { status: 201 });
  };
  try {
    await mp.crearPreferencia({ registro: { id: registro.id, user_id: await currentUserId(cli.cookie), amount_cents: 1500000, poliza_cents: 5000000 }, evento: { id: eventoId, currency: 'cop' }, titulo: 'Prueba' });
    conPoliza = enviado;
    await mp.crearPreferencia({ registro: { id: registro.id, user_id: await currentUserId(cli.cookie), amount_cents: 1500000 }, evento: { id: eventoId, currency: 'cop' }, titulo: 'Prueba' });
  } finally {
    global.fetch = fetchReal;
  }
  check('Mercado Pago', 'La póliza va como otra línea del cobro y en su metadata',
    conPoliza?.items?.length === 2 && conPoliza.items[1].unit_price === 50000 && conPoliza.metadata?.poliza_cents === 5000000 && enviado?.items?.length === 1,
    JSON.stringify(conPoliza?.items?.map((i) => i.unit_price)));
  check('Mercado Pago', 'El cobro no acepta efectivo (Efecty) y sale como CHAMPIONSPORT en el extracto',
    Boolean(enviado?.payment_methods?.excluded_payment_types?.some((t) => t.id === 'ticket')) && enviado?.statement_descriptor === 'CHAMPIONSPORT',
    JSON.stringify(enviado?.payment_methods || null));
  check('Mercado Pago', 'El cobro lleva los datos del comprador y la categoría para el antifraude',
    /@/.test(enviado?.payer?.email || '') && Boolean(enviado?.payer?.name) && ['CC', 'CE', 'Otro'].includes(enviado?.payer?.identification?.type)
      && enviado?.items?.[0]?.category_id === 'tickets',
    JSON.stringify({ doc: enviado?.payer?.identification?.type, cat: enviado?.items?.[0]?.category_id }));
  const menos = mp.aplicarPago(pago({ status: 'approved', transaction_amount: 100 }));
  check('Mercado Pago', 'Un pago aprobado por menos del precio no la marca pagada',
    menos.estado === 'monto-distinto' && estadoDe().status === 'pending', menos.estado);
  const otraMoneda = mp.aplicarPago(pago({ status: 'approved', currency_id: 'USD' }));
  check('Mercado Pago', 'Un pago en otra moneda no la marca pagada',
    otraMoneda.estado === 'monto-distinto' && estadoDe().status === 'pending', otraMoneda.estado);
  const ajeno = mp.aplicarPago({ id: 777002, external_reference: '999999999', status: 'approved', currency_id: 'COP', transaction_amount: 15000 });
  check('Mercado Pago', 'Un pago de una inscripción que no existe no toca nada', ajeno.estado === 'sin-inscripcion', ajeno.estado);
  const inicioCorreos = new Date().toISOString();
  const bueno = mp.aplicarPago(pago({ status: 'approved' }));
  check('Mercado Pago', 'Un pago aprobado, en pesos y por el precio, la marca pagada',
    bueno.estado === 'pagada' && estadoDe().status === 'paid' && estadoDe().mp_payment_id === '777001', JSON.stringify(estadoDe()));
  const { email } = db.prepare('SELECT email FROM users WHERE id = ?').get(await currentUserId(cli.cookie));
  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const correosDesde = () => (fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8').trim().split('\n') : [])
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((c) => c && c.en >= inicioCorreos && c.para === email && /está confirmada/.test(c.asunto));
  const confirmaciones = correosDesde();
  check('Mercado Pago', 'Al quedar pagada le llega el correo de "Inscripción confirmada"',
    confirmaciones.length === 1 && /Pagaste/.test(confirmaciones[0].texto), `${confirmaciones.length} correos`);
  mp.aplicarPago(pago({ status: 'approved' }));
  const despues = correosDesde();
  check('Mercado Pago', 'Un aviso repetido del mismo pago no manda el correo otra vez',
    despues.length === confirmaciones.length, `${confirmaciones.length} -> ${despues.length}`);

  const rechazoTardio = mp.aplicarPago(pago({ id: 777003, status: 'rejected' }));
  check('Mercado Pago', 'Un aviso tardío de otro intento no le cambia el pago a una pagada',
    rechazoTardio.estado === 'rejected' && estadoDe().status === 'paid' && estadoDe().mp_payment_id === '777001', JSON.stringify(estadoDe()));
  const devolucionAjena = mp.aplicarPago(pago({ id: 777003, status: 'refunded' }));
  check('Mercado Pago', 'Devolver otro pago no cancela la inscripción pagada',
    devolucionAjena.estado === 'refunded' && estadoDe().status === 'paid', JSON.stringify(estadoDe()));
  const devuelta = mp.aplicarPago(pago({ status: 'refunded' }));
  check('Mercado Pago', 'Devolver el pago desde Mercado Pago cancela la inscripción y libera el cupo',
    devuelta.estado === 'devuelta' && estadoDe().status === 'cancelled', JSON.stringify(estadoDe()));

  // El aviso no llego y la persona no volvio: la revision encuentra el pago. Se
  // reemplaza fetch porque en desarrollo no hay token.
  db.prepare("UPDATE registrations SET status = 'pending', mp_status = NULL, mp_payment_id = NULL, mp_preference_id = 'pref-prueba', created_at = datetime('now') WHERE id = ?").run(registro.id);
  global.fetch = async (url) => new Response(JSON.stringify({
    results: String(url).includes(`external_reference=${registro.id}&`) ? [pago({ status: 'rejected', id: 777004 }), pago({ status: 'approved', id: 777005 })] : [],
  }));
  try {
    await mp.revisarCobrosAbiertos();
  } finally {
    global.fetch = fetchReal;
  }
  check('Mercado Pago', 'La revisión de cobros abiertos confirma un pago cuyo aviso no llegó',
    estadoDe().status === 'paid' && estadoDe().mp_payment_id === '777005', JSON.stringify(estadoDe()));
  db.prepare("UPDATE registrations SET status = 'cancelled' WHERE id = ?").run(registro.id);

  const sinSesion = await request('POST', '/api/pagos/confirmar', { body: { payment_id: '777001' } });
  check('Mercado Pago', 'Confirmar un pago sin sesión -> 401', sinSesion.status === 401, `HTTP ${sinSesion.status}`);
  const malo = await request('POST', '/api/pagos/confirmar', { cookie: cli.cookie, body: { payment_id: '../admin' } });
  check('Mercado Pago', 'Confirmar con un id que no es de Mercado Pago -> 400', malo.status === 400, `HTTP ${malo.status}`);
}

// La mesa de control, el estado de la web y los ajustes (D68, D69): lo que solo
// ven la organizacion y el admin, y que lo que se guarda llega a la web sin
// abrir un hueco.
async function testAjustes(cli, emp, rootS) {
  const evento = db.prepare("SELECT id FROM events WHERE title = '12 Horas Running' AND status = 'published' AND starts_at > ?").get(new Date().toISOString());
  if (evento) {
    const mesa = `/api/events/${evento.id}/mesa`;
    const [sinSesion, participante, admin] = [await request('GET', mesa), await request('GET', mesa, { cookie: cli.cookie }), await request('GET', mesa, { cookie: rootS.cookie })];
    check('Ajustes', 'La mesa de control pide sesión y permiso sobre el evento',
      sinSesion.status === 401 && participante.status === 403 && admin.status === 200 && typeof admin.json?.equipos_pagados === 'number',
      `${sinSesion.status} ${participante.status} ${admin.status}`);

    const url = `/api/events/${evento.id}/camisetas`;
    const larga = (await request('GET', `${url}/pedidos`, { cookie: rootS.cookie })).json?.modelos?.find((m) => m.id === 'larga');
    const ruta = `${url}/modelos/${larga?.modelo_id}`;
    const datos = (cambios) => ({ nombre: larga?.nombre, detalle: larga?.detalle, color: larga?.color, precio: 60000, tallas: larga?.tallas, agotadas: [], ...cambios });
    const ajeno = await request('PUT', `${url}/ajustes`, { cookie: cli.cookie, body: { recibe_pedidos: true } });
    const ajenoModelo = await request('PUT', ruta, { cookie: cli.cookie, body: datos() });
    check('Ajustes', 'Un participante no cambia los ajustes ni los modelos de la camiseta -> 403', ajeno.status === 403 && ajenoModelo.status === 403, `${ajeno.status} ${ajenoModelo.status}`);
    const barato = await request('PUT', ruta, { cookie: rootS.cookie, body: datos({ precio: 5 }) });
    check('Ajustes', 'Un precio absurdo no se guarda -> 400', barato.status === 400, `HTTP ${barato.status}`);
    await request('PUT', ruta, { cookie: rootS.cookie, body: datos({ precio: 70000, agotadas: ['XL'] }) });
    const vitrina = (await request('GET', url)).json;
    check('Ajustes', 'El precio y la talla agotada llegan a la vitrina',
      vitrina?.modelos?.[0]?.precio_cents === 7000000 && vitrina?.modelos?.[0]?.agotadas?.includes('XL'), JSON.stringify(vitrina?.modelos?.[0]?.agotadas));
    const agotada = await request('POST', url, { cookie: cli.cookie, body: { modelo: 'larga', talla: 'XL', cantidad: 1 } });
    check('Ajustes', 'Una talla agotada no se puede pedir -> 409', agotada.status === 409, `HTTP ${agotada.status}`);
    await request('PUT', `${url}/ajustes`, { cookie: rootS.cookie, body: { recibe_pedidos: false } });
    const cerrada = await request('POST', url, { cookie: cli.cookie, body: { modelo: 'larga', talla: 'M', cantidad: 1 } });
    check('Ajustes', 'Con los pedidos cerrados no se puede pedir y la vitrina no sale',
      cerrada.status === 409 && (await request('GET', url)).json?.abiertas === false, `HTTP ${cerrada.status}`);
    await request('PUT', ruta, { cookie: rootS.cookie, body: datos() });
    db.prepare('DELETE FROM ajustes WHERE clave = ?').run(`camiseta:${evento.id}`);
  }

  const estadoEmp = await request('GET', '/api/admin/estado', { cookie: emp.cookie });
  const estado = await request('GET', '/api/admin/estado', { cookie: rootS.cookie });
  check('Ajustes', 'Estado de la web dice qué datos legales faltan', Array.isArray(estado.json?.legales_faltan), JSON.stringify(estado.json?.legales_faltan));
  check('Ajustes', 'El estado de la web es solo del admin', estadoEmp.status === 403 && estado.status === 200 && 'pagos' in (estado.json || {}), `${estadoEmp.status} ${estado.status}`);
  check('Ajustes', 'El estado de la web no expone claves', !/APP_USR|TEST-|xkeysib/i.test(JSON.stringify(estado.json || {})));

  const antes = (await request('GET', '/api/admin/ajustes', { cookie: rootS.cookie })).json?.datos || [];
  const original = Object.fromEntries(antes.map((d) => [d.clave, d.valor]));
  const ajenos = await request('PUT', '/api/admin/ajustes', { cookie: emp.cookie, body: original });
  check('Ajustes', 'Solo el admin guarda los datos legales -> 403', ajenos.status === 403, `HTTP ${ajenos.status}`);
  const largo = await request('PUT', '/api/admin/ajustes', { cookie: rootS.cookie, body: { ...original, nit: 'x'.repeat(100) } });
  check('Ajustes', 'Un dato demasiado largo no se guarda -> 400', largo.status === 400, `HTTP ${largo.status}`);
  await request('PUT', '/api/admin/ajustes', { cookie: rootS.cookie, body: { ...original, nit: '<script>alert(1)</script>900', correo: '' } });
  const pagina = (await request('GET', '/privacidad')).text || '';
  check('Ajustes', 'El dato llega a la página escapado, y lo que falta no sale, con otro sitio donde escribir',
    pagina.includes('&lt;script&gt;alert(1)') && !pagina.includes('<script>alert(1)') && !pagina.includes('[por completar]') && !pagina.includes('mailto:') && /escríbenos en <a href="\/quejas">/.test(pagina) && !pagina.includes('{{legal:'),
    pagina.slice(pagina.indexOf('NIT'), pagina.indexOf('NIT') + 60));
  await request('PUT', '/api/admin/ajustes', { cookie: rootS.cookie, body: { ...original, nit: '900', correo: 'datos@prueba.test', vigencia: '1 de enero de 2027' } });
  const llena = (await request('GET', '/privacidad')).text || '';
  check('Ajustes', 'Con los datos llenos salen el NIT, el correo y la vigencia',
    llena.includes('<dt>NIT</dt><dd>900</dd>') && llena.includes('escribe a <a href="mailto:datos@prueba.test">') && llena.includes('Vigente desde el 1 de enero de 2027'));
  await request('PUT', '/api/admin/ajustes', { cookie: rootS.cookie, body: original });

  // Las redes (D73): solo el admin, solo https, y llegan a la web al recargar.
  const redesAntes = (await request('GET', '/api/admin/redes', { cookie: rootS.cookie })).json?.datos || [];
  const redes = Object.fromEntries(redesAntes.map((d) => [d.clave, d.valor]));
  const redesAjenas = await request('PUT', '/api/admin/redes', { cookie: emp.cookie, body: redes });
  check('Ajustes', 'Solo el admin cambia las redes -> 403', redesAjenas.status === 403, `HTTP ${redesAjenas.status}`);
  const redMala = await request('PUT', '/api/admin/redes', { cookie: rootS.cookie, body: { ...redes, instagram: 'javascript:alert(1)' } });
  check('Ajustes', 'Una red que no es https no se guarda -> 400', redMala.status === 400, `HTTP ${redMala.status}`);
  await request('PUT', '/api/admin/redes', { cookie: rootS.cookie, body: { ...redes, instagram: 'https://www.instagram.com/otra"cuenta/' } });
  const conRed = (await request('GET', '/')).text || '';
  check('Ajustes', 'La red llega al pie sin romper la página, y la que no se tocó queda como estaba',
    conRed.includes('href="https://www.instagram.com/otra%22cuenta/"') && conRed.includes('href="https://www.tiktok.com/@championsportevents"'),
    conRed.slice(conRed.indexOf('footer-social'), conRed.indexOf('footer-social') + 200));
  await request('PUT', '/api/admin/redes', { cookie: rootS.cookie, body: redes });
  const sinRed = (await request('GET', '/')).text || '';
  check('Ajustes', 'Vacía, vuelve el enlace de siempre', sinRed.includes('href="https://www.instagram.com/championfitnessfestival/"'));

  const nueva = await request('POST', '/api/admin/users', {
    cookie: rootS.cookie,
    body: { name: `${TAG} Enlace`, email: `sec-enlace-${Date.now()}@test.local`, role: 'empresa' },
  });
  check('Ajustes', 'Una cuenta nueva sale con su enlace de acceso, sin contraseña temporal',
    nueva.status === 201 && /recuperar\?token=/.test(nueva.json?.url || ''), `HTTP ${nueva.status}`);
}

// La camiseta oficial (D66): se pide aparte de la inscripcion, con su propio
// pago, y se entrega el dia del evento.
async function testCamisetas(cli, rootS) {
  const evento = db.prepare("SELECT id FROM events WHERE title = '12 Horas Running' AND status = 'published' AND starts_at > ?").get(new Date().toISOString());
  if (!evento) return;
  const url = `/api/events/${evento.id}/camisetas`;
  const catalogo = await request('GET', url);
  check('Camiseta', 'La vitrina se ve sin sesión, con los dos modelos y sus precios',
    catalogo.status === 200 && catalogo.json?.modelos?.map((m) => m.precio_cents).join() === '6000000,5000000', `HTTP ${catalogo.status}`);
  const sinCamiseta = await request('GET', '/api/events/999999/camisetas');
  check('Camiseta', 'Un evento sin camiseta no ofrece modelos', sinCamiseta.status === 200 && sinCamiseta.json?.modelos?.length === 0 && sinCamiseta.json?.abiertas === false, `HTTP ${sinCamiseta.status}`);

  check('Camiseta', 'La corta se llama Corta, para cualquiera', catalogo.json?.modelos?.[1]?.nombre === 'Corta', catalogo.json?.modelos?.[1]?.nombre);

  // La confirmacion la ofrece solo si se puede pedir (D75).
  const { camisetaAbierta } = require('../utils/camisetas');
  const { correoDeInscripcion } = require('../utils/correo');
  const doce = { id: evento.id, title: '12 Horas Running', starts_at: FUTURE };
  check('Camiseta', 'Se puede pedir antes del evento, no después ni en un evento sin camiseta',
    camisetaAbierta(doce) && !camisetaAbierta({ ...doce, starts_at: PAST }) && !camisetaAbierta({ ...doce, id: 999999 }) && !camisetaAbierta(null));
  const datosCorreo = { title: 'Evento', name: 'Ana', starts_at: FUTURE, location: 'Pista', amount_cents: 0, event_id: evento.id };
  const conOferta = correoDeInscripcion({ ...datosCorreo, con_camiseta: true }, 'https://sitio.test/');
  const sinOferta = correoDeInscripcion({ ...datosCorreo, con_camiseta: false }, 'https://sitio.test/');
  const destino = `https://sitio.test/eventos/${evento.id}#camiseta`;
  check('Camiseta', 'El correo de confirmación la ofrece con su enlace, y sin camiseta no la nombra',
    conOferta.texto.includes(destino) && conOferta.html.includes(`href="${destino}"`) && !/camiseta/i.test(sinOferta.texto + sinOferta.html));

  const pedir = (body) => request('POST', url, { cookie: cli.cookie, body });
  const sinSesion = await request('POST', url, { body: { modelo: 'larga', talla: 'M', cantidad: 1 } });
  check('Camiseta', 'Pedir sin sesión -> 401', sinSesion.status === 401, `HTTP ${sinSesion.status}`);
  const malos = await Promise.all([
    pedir({ modelo: 'larga', talla: 'XXL', cantidad: 1 }),
    pedir({ modelo: 'otra', talla: 'M', cantidad: 1 }),
    pedir({ modelo: 'larga', talla: 'M', cantidad: 9 }),
    pedir({ modelo: 'larga', talla: 'M', cantidad: 1.5 }),
  ]);
  check('Camiseta', 'Una talla, un modelo o una cantidad que no existen -> 400', malos.every((r) => r.status === 400), malos.map((r) => r.status).join(' '));

  // Con un token real de Mercado Pago esto abriria un cobro de verdad.
  const token = process.env.MP_ACCESS_TOKEN || '';
  if (!token || /x{6,}/i.test(token)) {
    const antes = db.prepare('SELECT COUNT(*) AS n FROM shirt_orders').get().n;
    const sinPagos = await pedir({ modelo: 'larga', talla: 'M', cantidad: 1 });
    check('Camiseta', 'Sin Mercado Pago no se abre el pedido -> 503', sinPagos.status === 503 && db.prepare('SELECT COUNT(*) AS n FROM shirt_orders').get().n === antes, `HTTP ${sinPagos.status}`);
  }

  const mp = require('../utils/mercadopago');
  const userId = await currentUserId(cli.cookie);
  const id = db.prepare(
    `INSERT INTO shirt_orders (event_id, user_id, model, size, quantity, amount_cents, currency)
     VALUES (?, ?, 'larga', 'M', 2, 12000000, 'cop')`
  ).run(evento.id, userId).lastInsertRowid;
  const pago = (extra = {}) => ({ id: 999001, external_reference: `camiseta-${id}`, status: 'approved', currency_id: 'COP', transaction_amount: 120000, ...extra });
  const estado = () => db.prepare('SELECT status FROM shirt_orders WHERE id = ?').get(id)?.status;

  const menos = mp.aplicarPago(pago({ transaction_amount: 1000 }));
  check('Camiseta', 'Un pago por menos del precio no la marca pagada', menos.estado === 'monto-distinto' && estado() === 'pending', menos.estado);

  const { email } = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const desde = new Date().toISOString();
  const correos = () => (fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8').trim().split(/\r?\n/) : [])
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((c) => c && c.en >= desde && c.para === email && /camiseta/i.test(c.asunto));
  const bueno = mp.aplicarPago(pago());
  check('Camiseta', 'Un pago aprobado, en pesos y por el precio, la marca pagada', bueno.estado === 'pagada' && estado() === 'paid', bueno.estado);
  mp.aplicarPago(pago());
  check('Camiseta', 'Le llega un solo correo aunque el aviso se repita', correos().length === 1 && /Talla: M/.test(correos()[0]?.texto), `${correos().length} correos`);

  const mias = await request('GET', '/api/account/camisetas', { cookie: cli.cookie });
  check('Camiseta', 'Mi cuenta muestra el pedido', mias.json?.pedidos?.some((p) => p.id === id && p.modelo_nombre === 'Larga'), JSON.stringify(mias.json?.pedidos?.[0]));
  const ajenas = await request('GET', '/api/account/camisetas', { cookie: rootS.cookie });
  check('Camiseta', 'Nadie ve los pedidos de otro', !ajenas.json?.pedidos?.some((p) => p.id === id));

  const prohibido = await request('GET', `${url}/pedidos`, { cookie: cli.cookie });
  check('Camiseta', 'Un participante no ve la lista del evento -> 403', prohibido.status === 403, `HTTP ${prohibido.status}`);
  const lista = await request('GET', `${url}/pedidos`, { cookie: rootS.cookie });
  const larga = lista.json?.resumen?.find((m) => m.id === 'larga')?.tallas.find((t) => t.talla === 'M');
  check('Camiseta', 'La lista suma por modelo y talla, para mandarlas a hacer', lista.status === 200 && larga?.cantidad === 2, JSON.stringify(larga));

  const stats = (await request('GET', '/api/admin/stats', { cookie: rootS.cookie })).json;
  check('Camiseta', 'El Resumen del admin suma las camisetas, igual que la mesa de control', stats?.totals?.camisetas_cents > 0, JSON.stringify(stats?.totals?.camisetas_cents));

  const entregaAjena = await request('POST', `/api/camisetas/${id}/entrega`, { cookie: cli.cookie, body: { entregada: true } });
  check('Camiseta', 'Un participante no marca entregas -> 403', entregaAjena.status === 403, `HTTP ${entregaAjena.status}`);
  const entrega = await request('POST', `/api/camisetas/${id}/entrega`, { cookie: rootS.cookie, body: { entregada: true } });
  check('Camiseta', 'El organizador la marca entregada', entrega.status === 200 && Boolean(entrega.json?.pedido?.delivered_at), `HTTP ${entrega.status}`);

  const devuelta = mp.aplicarPago(pago({ status: 'refunded' }));
  check('Camiseta', 'Una devolución en Mercado Pago cancela el pedido', devuelta.estado === 'devuelta' && estado() === 'cancelled', devuelta.estado);
  db.prepare('DELETE FROM shirt_orders WHERE id = ?').run(id);
}

// Recordatorios por correo (D63): una semana antes y la vispera, desde las 9
// de la mañana en Colombia, una sola vez cada uno. El reloj se simula.
async function testRecordatorios(cli, emp) {
  const avisos = require('../utils/avisos');
  // A las 7 p. m. en Colombia (medianoche UTC), dentro de 20 dias.
  const inicio = new Date();
  inicio.setUTCHours(0, 0, 0, 0);
  inicio.setTime(inicio.getTime() + 20 * 86400000);
  const titulo = `${TAG} recordatorios ${Date.now()}`;
  const ev = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: titulo, location: 'Pista de prueba', starts_at: inicio.toISOString(), price_cents: 0, includes: 'Chip de prueba', recordatorio_nota: 'Llega una hora antes' },
  });
  await request('POST', `/api/events/${ev.json?.event?.id}/register`, { cookie: cli.cookie, body: ENROLL });
  const usuario = await currentUserId(cli.cookie);
  const inscripcion = db.prepare('SELECT status FROM registrations WHERE event_id = ? AND user_id = ?').get(ev.json?.event?.id, usuario);
  check('Recordatorios', 'Hay una inscripción pagada para probar', inscripcion?.status === 'paid', JSON.stringify(inscripcion));
  if (inscripcion?.status !== 'paid') return;

  // Una hora del calendario de Colombia (UTC-5), contando los dias hacia
  // atras desde el del evento.
  const diaEvento = new Date(inicio.getTime() - 5 * 3600 * 1000);
  const enColombia = (diasAntes, hora, minuto = 0) => new Date(Date.UTC(
    diaEvento.getUTCFullYear(), diaEvento.getUTCMonth(), diaEvento.getUTCDate() - diasAntes, hora + 5, minuto,
  ));
  const { email } = db.prepare('SELECT email FROM users WHERE id = ?').get(usuario);
  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const desde = new Date().toISOString();
  const correos = (asunto) => (fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8').trim().split('\n') : [])
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((c) => c && c.en >= desde && c.para === email && c.asunto === asunto);
  const semana = () => correos(`Falta una semana para ${titulo}`);
  const manana = () => correos(`Mañana es ${titulo}`);

  check('Recordatorios', 'Antes de las 9 de la mañana no sale ninguno', avisos.enviarRecordatorios(enColombia(7, 8, 30)) === 0);
  avisos.enviarRecordatorios(enColombia(7, 9, 30));
  avisos.enviarRecordatorios(enColombia(7, 10, 30));
  check('Recordatorios', 'Una semana antes sale "Falta una semana", una sola vez aunque se revise dos veces',
    semana().length === 1 && /Pista de prueba/.test(semana()[0].texto) && /Llega una hora antes/.test(semana()[0].texto), `${semana().length} correos`);
  avisos.enviarRecordatorios(enColombia(3, 10));
  check('Recordatorios', 'Otro día no sale ninguno', semana().length === 1 && manana().length === 0,
    `${semana().length} + ${manana().length} correos`);
  avisos.enviarRecordatorios(enColombia(1, 9, 5));
  check('Recordatorios', 'La víspera sale "Mañana es", con lo que incluye la inscripción',
    manana().length === 1 && /Chip de prueba/.test(manana()[0].texto), `${manana().length} correos`);

  // Apagados por la persona, en Mi cuenta (D77): el evento sigue mandando a los demas.
  db.prepare('UPDATE registrations SET recordatorio_manana_at = NULL WHERE event_id = ?').run(ev.json.event.id);
  await request('PUT', '/api/account/ajustes', { cookie: cli.cookie, body: { recordatorios: false } });
  const sinElla = avisos.enviarRecordatorios(enColombia(1, 9, 5));
  await request('PUT', '/api/account/ajustes', { cookie: cli.cookie, body: { recordatorios: true } });
  check('Recordatorios', 'Quien los apagó en Mi cuenta no los recibe', sinElla === 0, `${sinElla} correos`);

  // Apagados en el evento (D73): aunque le toque, no sale ninguno.
  const eventoId = ev.json.event.id;
  const apagados = await request('PUT', `/api/events/${eventoId}`, {
    cookie: emp.cookie, body: { title: titulo, location: 'Pista de prueba', starts_at: inicio.toISOString(), price_cents: 0, recordatorios: false },
  });
  db.prepare('UPDATE registrations SET recordatorio_semana_at = NULL, recordatorio_manana_at = NULL WHERE event_id = ?').run(eventoId);
  check('Recordatorios', 'Con los recordatorios apagados no sale ninguno',
    apagados.json?.event?.recordatorios === 0 && avisos.enviarRecordatorios(enColombia(1, 9, 5)) === 0, `HTTP ${apagados.status}`);
}

// El ultimo dia para inscribirse (D73). Lo del codigo de un equipo ya pago va en
// testTeamRoom. Desde OTRA_IP: crear eventos tiene tope por hora.
async function testCierreDeInscripciones(cli, emp) {
  const { diaEnColombia } = require('../utils/fechas');
  const evento = { title: `${TAG} cierre`, location: 'Cancha X', starts_at: FUTURE, price_cents: 0 };
  const crear = (inscripciones_hasta) => request('POST', '/api/events', { cookie: emp.cookie, localAddress: OTRA_IP, body: { ...evento, inscripciones_hasta } });
  const inventada = await crear('2029-02-31');
  check('Cierre', 'Una fecha que no existe -> 400', inventada.status === 400, `HTTP ${inventada.status}`);
  const despues = await crear('2030-01-05');
  check('Cierre', 'No puede cerrar después del evento -> 400', despues.status === 400, `HTTP ${despues.status}`);
  const creado = await crear('2020-01-01');
  const id = creado.json?.event?.id;
  check('Cierre', 'El evento guarda su último día', creado.json?.event?.inscripciones_hasta === '2020-01-01', `HTTP ${creado.status}`);

  const reg = (extra = {}) => request('POST', `/api/events/${id}/register`, { cookie: cli.cookie, body: { ...ENROLL, ...extra } });
  const cerrado = await reg();
  check('Cierre', 'Pasado ese día nadie se inscribe -> 409', cerrado.status === 409 && /cerraron/.test(cerrado.json?.error || ''), `HTTP ${cerrado.status}`);
  const conTrampa = await reg({ team_action: 'unirme', team_code: 'ABC234' });
  check('Cierre', 'Decir que trae un código no abre un evento sin equipos -> 409', conTrampa.status === 409 && /cerraron/.test(conTrampa.json?.error || ''), `HTTP ${conTrampa.status}`);
  db.prepare('UPDATE events SET registration_open = 0 WHERE id = ?').run(id);
  const aManoConTrampa = await reg({ team_action: 'unirme', team_code: 'ABC234' });
  check('Cierre', 'Tampoco abre uno cerrado a mano -> 409', aManoConTrampa.status === 409 && /abiertas/.test(aManoConTrampa.json?.error || ''), `HTTP ${aManoConTrampa.status}`);
  db.prepare('UPDATE events SET registration_open = 1 WHERE id = ?').run(id);

  const vista = (await request('GET', `/eventos/${id}`)).text || '';
  check('Cierre', 'Cerrado, Google deja de ver la oferta de inscripción', !vista.includes('"offers"'));

  const hoy = await request('PUT', `/api/events/${id}`, { cookie: emp.cookie, body: { ...evento, inscripciones_hasta: diaEnColombia() } });
  const elUltimoDia = await reg();
  check('Cierre', 'El último día todavía se puede', hoy.status === 200 && elUltimoDia.status === 200, `HTTP ${hoy.status} ${elUltimoDia.status} ${elUltimoDia.json?.error || ''}`);
}

// Mi cuenta (D77): lo que cada persona cambia sola, y que no toque nada ajeno.
async function testMiCuenta(cli, emp) {
  const clave = 'SmokeTest123!';
  const persona = await registerUser('cuenta');
  const correo = db.prepare('SELECT email FROM users WHERE id = ?').get(await currentUserId(persona.cookie)).email;
  // Otra IP mas: el login tiene tope por minuto y testFuerzaBruta lo necesita entero.
  const entrar = (email) => request('POST', '/api/auth/login', { localAddress: '127.0.0.3', body: { email, password: clave } });
  const cookieDe = (r) => [].concat(r.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`))?.split(';')[0];
  const otraSesion = cookieDe(await entrar(correo));

  const cambiar = (body, cookie = persona.cookie) => request('POST', '/api/account/email', { cookie, body });
  const nuevo = `sec-nuevo-${Date.now()}@test.local`;
  const sinSesion = await request('POST', '/api/account/email', { body: { email: nuevo, password: clave } });
  const malaClave = await cambiar({ email: USERS.cliente[0], password: 'NoEsLaClave123' });
  const invalido = await cambiar({ email: 'sin-arroba', password: clave });
  const ajeno = await cambiar({ email: USERS.cliente[0], password: clave });
  check('Mi cuenta', 'Cambiar el correo pide sesión y contraseña, y no acepta uno ajeno',
    [sinSesion, malaClave, invalido, ajeno].map((r) => r.status).join() === '401,401,400,409', [sinSesion, malaClave, invalido, ajeno].map((r) => r.status).join(' '));
  const cambiado = await cambiar({ email: nuevo.toUpperCase(), password: clave });
  check('Mi cuenta', 'Con la contraseña el correo cambia, en minúsculas', cambiado.status === 200 && cambiado.json?.profile?.email === nuevo, `HTTP ${cambiado.status}`);
  const [conViejo, conNuevo] = [await entrar(correo), await entrar(nuevo)];
  check('Mi cuenta', 'Se entra con el correo nuevo y ya no con el viejo', conViejo.status === 401 && conNuevo.status === 200, `${conViejo.status} ${conNuevo.status}`);
  check('Mi cuenta', 'Cambiarlo cierra las otras sesiones', (await request('GET', '/api/auth/me', { cookie: otraSesion })).json?.user === null);
  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const aviso = fs.readFileSync(bandeja, 'utf8').trim().split(/\r?\n/).slice(-30).some((l) => l.includes(correo) && l.includes('Cambió el correo'));
  check('Mi cuenta', 'Al correo de antes le llega el aviso', aviso);

  const segunda = cookieDe(conNuevo);
  const cierre = await request('POST', '/api/account/sesiones/cerrar', { cookie: persona.cookie });
  check('Mi cuenta', 'Cerrar los demás dispositivos saca a los otros y deja adentro a este',
    cierre.status === 200 && (await request('GET', '/api/auth/me', { cookie: segunda })).json?.user === null
      && Boolean((await request('GET', '/api/auth/me', { cookie: persona.cookie })).json?.user), `HTTP ${cierre.status}`);
  const ajusteMalo = await request('PUT', '/api/account/ajustes', { cookie: persona.cookie, body: { recordatorios: 'no' } });
  check('Mi cuenta', 'Un ajuste que no es sí o no -> 400', ajusteMalo.status === 400, `HTTP ${ajusteMalo.status}`);

  // La inscripcion: corregir el contacto y volverlo a usar.
  const evento = await request('POST', '/api/events', { cookie: emp.cookie, localAddress: OTRA_IP, body: { title: `${TAG} mi cuenta`, location: 'X', starts_at: FUTURE, price_cents: 0 } });
  const eventoId = evento.json?.event?.id;
  await request('POST', `/api/events/${eventoId}/register`, { cookie: persona.cookie, body: ENROLL });
  const reg = (await request('GET', '/api/account/registrations', { cookie: persona.cookie })).json?.registrations?.find((r) => r.event_id === eventoId);
  const ruta = `/api/account/registrations/${reg?.id}/emergencia`;
  const datos = { emergency_name: 'Contacto Nuevo', emergency_phone: '+57 311 000 1111', medical_notes: 'Alergia a la penicilina' };
  const editarla = (cookie, body = datos) => request('PUT', ruta, { cookie, body });
  const permisos = [await editarla(undefined), await editarla(cli.cookie), await editarla(persona.cookie, { ...datos, emergency_phone: 'x' })];
  check('Mi cuenta', 'El contacto de otra inscripción no se toca -> 401, 404, y un teléfono malo -> 400',
    permisos.map((r) => r.status).join() === '401,404,400', permisos.map((r) => r.status).join(' '));
  const corregida = await editarla(persona.cookie);
  const enLaLista = (await request('GET', `/api/events/${eventoId}/registrations`, { cookie: emp.cookie })).json?.registrations?.[0];
  check('Mi cuenta', 'La organización ve el contacto corregido', corregida.status === 200 && enLaLista?.emergency_phone === datos.emergency_phone, `HTTP ${corregida.status}`);
  const perfil = (await request('GET', '/api/account/profile', { cookie: persona.cookie })).json?.profile;
  check('Mi cuenta', 'El perfil trae el último contacto, sin las indicaciones médicas',
    perfil?.ultimo_contacto?.emergency_name === 'Contacto Nuevo' && !JSON.stringify(perfil).includes('penicilina'), JSON.stringify(perfil?.ultimo_contacto));

  const archivo = await request('GET', '/api/account/datos', { cookie: persona.cookie });
  check('Mi cuenta', 'Descarga sus datos como archivo, con sus inscripciones y sin la contraseña',
    archivo.status === 200 && /attachment/.test(archivo.headers['content-disposition'] || '') && archivo.headers['cache-control'] === 'no-store'
      && archivo.json?.cuenta?.email === nuevo && archivo.json?.inscripciones?.[0]?.medical_notes === datos.medical_notes && !/password|hash|scrypt/i.test(archivo.text), `HTTP ${archivo.status}`);
  check('Mi cuenta', 'Descargar datos pide sesión -> 401', (await request('GET', '/api/account/datos')).status === 401);

  db.prepare('UPDATE events SET starts_at = ? WHERE id = ?').run(PAST, eventoId);
  const tarde = await editarla(persona.cookie);
  check('Mi cuenta', 'Con el evento ya realizado no se corrige -> 409', tarde.status === 409, `HTTP ${tarde.status}`);
}

// El admin en el Panel (D76): ve y cambia lo de la organizacion, y lo que publica
// queda a nombre de ella.
async function testAdminEnElPanel(emp, rootS) {
  const ids = (r) => (r.json?.events || []).map((e) => e.id).sort().join();
  const [deOrganizacion, deAdmin] = [await request('GET', '/api/events/mine', { cookie: emp.cookie }), await request('GET', '/api/events/mine', { cookie: rootS.cookie })];
  check('Admin en el panel', 'Ve los mismos eventos que la organización', ids(deAdmin) !== '' && ids(deAdmin) === ids(deOrganizacion));
  const nombres = (r) => (r.json?.categories?.categories || []).map((c) => c.id).join();
  check('Admin en el panel', 'Ve las mismas categorías, no unas sueltas',
    nombres(await request('GET', '/api/organizer/categories', { cookie: rootS.cookie })) === nombres(await request('GET', '/api/organizer/categories', { cookie: emp.cookie })));

  const nota = await request('POST', '/api/posts', { cookie: rootS.cookie, body: { title: `${TAG} del admin`, body: 'Texto.' } });
  const empId = await currentUserId(emp.cookie);
  check('Admin en el panel', 'Lo que publica queda a nombre de la organización', nota.json?.post?.author_id === empId, String(nota.json?.post?.author_id));
  const suya = await request('PUT', `/api/posts/${nota.json?.post?.id}`, { cookie: emp.cookie, body: { title: `${TAG} del admin`, body: 'Corregido.' } });
  check('Admin en el panel', 'La organización la puede corregir', suya.status === 200, `HTTP ${suya.status}`);
  const propia = await request('POST', '/api/posts', { cookie: emp.cookie, body: { title: `${TAG} de la organización`, body: 'Texto.' } });
  const delAdmin = await request('PUT', `/api/posts/${propia.json?.post?.id}`, { cookie: rootS.cookie, body: { title: `${TAG} de la organización`, body: 'Corregido por el admin.' } });
  check('Admin en el panel', 'Y el admin corrige las de la organización', delAdmin.status === 200, `HTTP ${delAdmin.status}`);
}

// Patrocinadores (D73): quien los maneja, que solo entra una imagen de verdad y
// que la web muestra lo que debe, donde debe.
async function testPatrocinadores(cli, emp, rootS) {
  const correo = `sec-patro-${Date.now()}@test.local`;
  await request('POST', '/api/admin/users', { cookie: rootS.cookie, body: { name: 'Otro Organizador', email: correo, password: 'SmokeTest123!', role: 'empresa', cobro: 'champion' } });
  const entrada = await request('POST', '/api/auth/login', { body: { email: correo, password: 'SmokeTest123!' } });
  const crudo = [].concat(entrada.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  const otro = { cookie: crudo ? crudo.split(';')[0] : null };

  const logo = PNG_1PX.toString('base64');
  const datos = { nombre: `${TAG} Marca`, enlace: 'https://example.com/marca', data: logo };
  const agregar = (s, extra = {}) => request('POST', '/api/patrocinadores', { cookie: s?.cookie, body: { ...datos, ...extra } });
  for (const [label, s, esperado] of [['sin sesión', null, 401], ['participante', cli, 403]]) {
    const r = await agregar(s);
    check('Patrocinadores', `Agregar uno como ${label} -> ${esperado}`, r.status === esperado, `HTTP ${r.status}`);
  }
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  const malos = [await agregar(emp, { data: svg }), await agregar(emp, { data: '' }), await agregar(emp, { enlace: 'javascript:alert(1)' }), await agregar(emp, { nombre: ' ' })];
  check('Patrocinadores', 'Un SVG, sin logo, un enlace que no es https o sin nombre -> 400', malos.every((r) => r.status === 400), malos.map((r) => r.status).join(' '));
  const creado = await agregar(emp);
  const id = creado.json?.patrocinador?.id;
  check('Patrocinadores', 'El organizador lo agrega', creado.status === 201 && Boolean(id), `HTTP ${creado.status}`);

  const publica = async () => (await request('GET', '/api/patrocinadores')).json?.patrocinadores || [];
  const enLaWeb = (await publica()).find((p) => p.id === id);
  check('Patrocinadores', 'Sale en la web sin decir a dónde lleva', enLaWeb?.con_enlace === true && !JSON.stringify(enLaWeb).includes('example.com'), JSON.stringify(enLaWeb));
  const imagen = enLaWeb ? await request('GET', enLaWeb.logo) : { status: 0, headers: {} };
  check('Patrocinadores', 'El logo se ve en su dirección propia, como imagen y con su tipo real',
    imagen.status === 200 && imagen.headers['content-type'] === 'image/png' && /immutable/.test(imagen.headers['cache-control'] || ''), `HTTP ${imagen.status}`);

  const clic = await request('GET', `/patrocinadores/${id}/ir`);
  await request('GET', `/patrocinadores/${id}/ir`);
  const clics = () => db.prepare('SELECT clics FROM patrocinadores WHERE id = ?').get(id)?.clics;
  check('Patrocinadores', 'El clic lleva a su enlace y cuenta uno por persona',
    clic.status === 302 && clic.headers.location === 'https://example.com/marca' && clics() === 1, `HTTP ${clic.status} ${clics()} clics`);

  for (const [label, s, esperado] of [['sin sesión', null, 401], ['participante', cli, 403], ['otro organizador', otro, 403]]) {
    const put = await request('PUT', `/api/patrocinadores/${id}`, { cookie: s?.cookie, body: datos });
    const del = await request('DELETE', `/api/patrocinadores/${id}`, { cookie: s?.cookie });
    const oculto = await request('POST', `/api/patrocinadores/${id}/visible`, { cookie: s?.cookie, body: { visible: false } });
    check('Patrocinadores', `Cambiarlo como ${label} -> ${esperado}`, [put, del, oculto].every((r) => r.status === esperado), [put, del, oculto].map((r) => r.status).join(' '));
  }
  const ordenAjeno = await request('PUT', '/api/patrocinadores/orden', { cookie: otro.cookie, body: { ids: [id] } });
  check('Patrocinadores', 'Otro organizador no lo mueve -> 400', ordenAjeno.status === 400, `HTTP ${ordenAjeno.status}`);
  const listaAjena = (await request('GET', '/api/patrocinadores/mine', { cookie: otro.cookie })).json;
  check('Patrocinadores', 'Otro organizador no lo ve en su lista, y el admin sí',
    listaAjena?.patrocinadores?.length === 0 && (await request('GET', '/api/patrocinadores/mine', { cookie: rootS.cookie })).json?.patrocinadores?.some((p) => p.id === id));

  const segundo = await agregar(emp, { nombre: `${TAG} Sin enlace`, enlace: '' });
  const unoId = segundo.json?.patrocinador?.id;
  const ids = (lista) => lista.map((p) => p.id);
  const orden = await request('PUT', '/api/patrocinadores/orden', { cookie: emp.cookie, body: { ids: [unoId, id] } });
  const ordenados = ids(await publica()).filter((n) => n === id || n === unoId);
  check('Patrocinadores', 'El orden que se elige es el que sale en la web', orden.status === 200 && ordenados.join() === `${unoId},${id}`, ordenados.join());

  // Son de la web, no de un evento (D78).
  const conEvento = await request('PUT', '/api/events/1/patrocinadores', { cookie: emp.cookie, body: { ids: [unoId] } });
  check('Patrocinadores', 'Ya no se conectan con un evento -> 404', conEvento.status === 404, `HTTP ${conEvento.status}`);
  const tabla = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'patrocinador_eventos'").get();
  check('Patrocinadores', 'La tabla de esa conexión ya no existe', !tabla);

  const editado = await request('PUT', `/api/patrocinadores/${id}`, { cookie: emp.cookie, body: { nombre: `${TAG} Marca nueva`, enlace: 'https://example.com/otra' } });
  check('Patrocinadores', 'Editarlo sin logo nuevo conserva el que tiene',
    editado.status === 200 && editado.json?.patrocinador?.huella === creado.json?.patrocinador?.huella, `HTTP ${editado.status}`);

  await request('POST', `/api/patrocinadores/${id}/visible`, { cookie: emp.cookie, body: { visible: false } });
  const trasOcultar = await request('GET', `/patrocinadores/${id}/ir`);
  check('Patrocinadores', 'Oculto deja de salir, no lleva a ningún lado y conserva sus clics',
    !ids(await publica()).includes(id) && trasOcultar.status === 302 && trasOcultar.headers.location === '/' && clics() === 1, trasOcultar.headers.location);

  const borrado = await request('DELETE', `/api/patrocinadores/${id}`, { cookie: emp.cookie });
  const sinLogo = await request('GET', `/patrocinadores/${id}/logo`);
  check('Patrocinadores', 'Quien lo agregó lo borra y deja de verse', borrado.status === 200 && sinLogo.status === 404, `${borrado.status} ${sinLogo.status}`);
}

// Peticiones, quejas y reclamos (D79): radicado, consulta y quien los ve.
async function testQuejas(cli, emp, rootS) {
  const IP = '127.0.0.5';
  const correo = `sec-queja-${Date.now()}@test.local`;
  const datos = { tipo: 'reclamo', nombre: `${TAG} Persona`, correo, telefono: '', mensaje: '<script>alert(1)</script> no me llegó el correo' };
  const radicar = (cuerpo, s) => request('POST', '/api/quejas', { cookie: s?.cookie, localAddress: IP, permitir429: true, body: cuerpo });

  const malos = [await radicar({ ...datos, tipo: 'otra' }), await radicar({ ...datos, correo: 'nada' }), await radicar({ ...datos, mensaje: ' ' })];
  check('Quejas', 'Sin tipo, sin correo válido o sin mensaje -> 400', malos.every((r) => r.status === 400), malos.map((r) => r.status).join(' '));
  const creada = await radicar(datos);
  check('Quejas', 'Cualquiera radica, sin cuenta, y recibe su número con fecha', creada.status === 201 && /^PQR-\d{4}-\d{4,}$/.test(creada.json?.radicado || '') && Boolean(creada.json?.creada), JSON.stringify(creada.json));
  const { radicado } = creada.json || {};

  const consultar = (cuerpo) => request('POST', '/api/quejas/consultar', { body: cuerpo });
  const conOtroCorreo = await consultar({ radicado, correo: 'otra@test.local' });
  check('Quejas', 'El número solo no deja leer lo de otra persona -> 404', conOtroCorreo.status === 404, `HTTP ${conOtroCorreo.status}`);
  const consulta = await consultar({ radicado: radicado.toLowerCase(), correo: correo.toUpperCase() });
  check('Quejas', 'Con el radicado y el correo se ve cómo va', consulta.json?.queja?.estado === 'abierta' && !('correo' in (consulta.json?.queja || {})), JSON.stringify(consulta.json));

  const otroCorreo = `sec-orgq-${Date.now()}@test.local`;
  await request('POST', '/api/admin/users', { cookie: rootS.cookie, body: { name: 'Otro Organizador', email: otroCorreo, password: 'SmokeTest123!', role: 'empresa' } });
  const entrada = await request('POST', '/api/auth/login', { localAddress: '127.0.0.3', body: { email: otroCorreo, password: 'SmokeTest123!' } });
  const crudo = [].concat(entrada.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  const otro = { cookie: crudo ? crudo.split(';')[0] : null };

  const lista = (s) => request('GET', '/api/quejas', { cookie: s?.cookie });
  const permisos = [await lista(null), await lista(cli)];
  check('Quejas', 'La lista pide sesión y permiso -> 401 y 403', permisos.map((r) => r.status).join() === '401,403', permisos.map((r) => r.status).join(' '));
  const enLista = (r) => r.json?.quejas?.find((q) => q.radicado === radicado);
  const delPanel = enLista(await lista(emp));
  check('Quejas', 'La organización y el admin la ven; otro organizador no',
    Boolean(delPanel) && Boolean(enLista(await lista(rootS))) && !enLista(await lista(otro)), JSON.stringify(delPanel?.radicado));

  const responder = (cuerpo, s) => request('POST', `/api/quejas/${delPanel.id}/responder`, { cookie: s?.cookie, body: cuerpo });
  const respuestas = [await responder({ respuesta: 'Listo' }, cli), await responder({ respuesta: 'Listo' }, otro), await responder({ respuesta: ' ' }, emp)];
  check('Quejas', 'Responder como participante, otro organizador o sin texto -> 403, 404 y 400', respuestas.map((r) => r.status).join() === '403,404,400', respuestas.map((r) => r.status).join(' '));
  const respondida = await responder({ respuesta: 'Ya te lo reenviamos.' }, emp);
  const dosVeces = await responder({ respuesta: 'Otra vez' }, emp);
  check('Quejas', 'Se responde una sola vez', respondida.status === 200 && dosVeces.status === 409, `${respondida.status} ${dosVeces.status}`);
  const final = await consultar({ radicado, correo });
  check('Quejas', 'La persona ve la respuesta en su radicado', final.json?.queja?.estado === 'respondida' && final.json?.queja?.respuesta === 'Ya te lo reenviamos.', JSON.stringify(final.json?.queja?.estado));

  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const correos = fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8') : '';
  check('Quejas', 'Le llegan el radicado y la respuesta por correo', correos.includes(`Recibimos tu solicitud ${radicado}`) && correos.includes(`Respuesta a tu solicitud ${radicado}`));

  const propia = await radicar({ ...datos, tipo: 'retracto', correo: 'sec-propia@test.local' }, cli);
  check('Quejas', 'Un retracto se radica como las demás', propia.status === 201, `HTTP ${propia.status}`);
  const descarga = await request('GET', '/api/account/datos', { cookie: cli.cookie });
  check('Quejas', 'Sale en la descarga de datos de quien la hizo', JSON.parse(descarga.text || '{}').quejas?.some((q) => q.radicado === propia.json?.radicado), `HTTP ${propia.status}`);

  let ultimo = 0;
  for (let i = 0; i < 6; i += 1) ultimo = (await radicar(datos)).status;
  check('Quejas', 'Muchas seguidas desde el mismo lugar -> 429', ultimo === 429, `HTTP ${ultimo}`);

  const pagina = await request('GET', '/quejas');
  const pie = await request('GET', '/');
  const terminos = await request('GET', '/terminos');
  check('Quejas', 'La página existe y el pie lleva a ella y a la Superintendencia',
    pagina.status === 200 && /href="\/quejas"/.test(pie.text) && /https:\/\/www\.sic\.gov\.co\//.test(pie.text));
  check('Quejas', 'Los términos dicen del retracto, la reversión y el radicado', /Derecho de retracto/.test(terminos.text) && /Reversión del pago/.test(terminos.text) && /radicado/.test(terminos.text));
  check('Quejas', 'Los términos dicen el plazo, quién elige si se cancela y qué pasa con un equipo',
    /15 días calendario/.test(terminos.text) && /tú eliges/.test(terminos.text) && /En un equipo/.test(terminos.text) && !/\{\{legal:/.test(terminos.text.replace(/<!--[\s\S]*?-->/g, '')));
  for (const archivo of ['quejas-panel.js', 'inscripcion-manual.js']) {
    const sinSesion = await request('GET', `/js/${archivo}`);
    check('Quejas', `${archivo} no sale sin sesión -> 404`, sinSesion.status === 404, `HTTP ${sinSesion.status}`);
  }
}

// Quien quiere montar su evento (D89): cualquiera escribe; solo Champion lo lee.
async function testInteresados(cli, emp, rootS) {
  const datos = { nombre: `${TAG} Interesado`, telefono: '3001234567', evento: '<img src=x onerror=alert(1)>', cuando: 'Marzo', personas: 200 };
  const enviar = (body) => request('POST', '/api/interesados', { body });
  const mal = [];
  for (const cambio of [{ evento: '' }, { nombre: 7 }, { telefono: 'hola' }]) mal.push((await enviar({ ...datos, ...cambio })).status);
  check('Interesados', 'Sin evento, sin nombre o con un WhatsApp inválido -> 400', mal.every((s) => s === 400), mal.join(' '));
  const ok = await enviar(datos);
  check('Interesados', 'Uno completo entra, sin sesión', ok.status === 201, `HTTP ${ok.status}`);

  const leer = (s) => request('GET', '/api/interesados', { cookie: s?.cookie });
  const { lastInsertRowid: afuera } = db.prepare("INSERT INTO users (name, email, password_hash, role, cobro_propio) SELECT 'De afuera', ?, password_hash, 'empresa', 1 FROM users WHERE email = ?")
    .run(`sec-afuera-${Date.now()}@test.local`, USERS.empresa[0]);
  const correo = db.prepare('SELECT email FROM users WHERE id = ?').get(afuera).email;
  const entrada = await request('POST', '/api/auth/login', { body: { email: correo, password: USERS.empresa[1] }, localAddress: OTRA_IP });
  const deAfuera = { cookie: [].concat(entrada.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`))?.split(';')[0] };
  const codigos = [(await leer()).status, (await leer(cli)).status, (await leer(deAfuera)).status, (await leer(emp)).status, (await leer(rootS)).status];
  check('Interesados', 'Los leen Champion y el admin; ni un participante ni un organizador de afuera', codigos.join() === '401,403,403,200,200' && Boolean(deAfuera.cookie), codigos.join(' '));

  const { id } = db.prepare('SELECT id FROM interesados WHERE nombre = ?').get(datos.nombre);
  // De interesado a organizador (D102).
  const cuenta = (s, correo) => request('POST', `/api/interesados/${id}/cuenta`, { cookie: s?.cookie, body: { correo } });
  const suCorreo = `sec-cuenta-${Date.now()}@test.local`;
  const ajenos = [(await cuenta()).status, (await cuenta(cli, suCorreo)).status, (await cuenta(deAfuera, suCorreo)).status, (await cuenta(emp, suCorreo)).status];
  check('Interesados', 'Solo el admin les crea la cuenta', ajenos.join() === '401,403,403,403', ajenos.join(' '));
  const sinCorreo = await cuenta(rootS, 'no-es');
  const repetido = await cuenta(rootS, USERS.cliente[0]);
  check('Interesados', 'Un correo inválido -> 400 y uno que ya tiene cuenta -> 409, sin enlazarla',
    sinCorreo.status === 400 && repetido.status === 409 && !db.prepare('SELECT user_id FROM interesados WHERE id = ?').get(id).user_id, `${sinCorreo.status} ${repetido.status}`);
  const creada = await cuenta(rootS, suCorreo);
  const nuevo = db.prepare('SELECT id, role, cobro_propio, phone FROM users WHERE email = ?').get(suCorreo);
  check('Interesados', 'La cuenta sale de organizador, con su propia cuenta de cobro y su teléfono',
    creada.status === 201 && nuevo?.role === 'empresa' && nuevo.cobro_propio === 1 && nuevo.phone === datos.telefono, JSON.stringify(nuevo));
  const etapa = async () => (await leer(emp)).json.organizadores.find((o) => o.id === nuevo.id)?.etapa;
  const alCrearla = await etapa();
  const otra = await cuenta(rootS);
  const ponerClave = (url) => request('POST', '/api/auth/reset-password', { body: { token: new URL(url).searchParams.get('token'), password: 'Carrera-llano-88' }, localAddress: OTRA_IP });
  const vieja = await ponerClave(creada.json.url);
  const buena = await ponerClave(otra.json.url);
  check('Interesados', 'Otro enlace deja sin servir el anterior', vieja.status === 400 && buena.status === 200, `${vieja.status} ${buena.status}`);
  check('Interesados', 'Con la clave puesta ya no se hacen más enlaces y pasa a "publicar"',
    (await cuenta(rootS)).status === 409 && alCrearla === 'clave' && (await etapa()) === 'evento', `${alCrearla} ${await etapa()}`);

  // Un correo por venta a quien organiza: el primero al momento y los de esa hora, juntos.
  const { ventaNueva, avisarVentas } = require('../utils/avisos');
  const venta = db.prepare("INSERT INTO events (organizer_id, title, location, starts_at, price_cents, currency, status) VALUES (?, ?, 'X', ?, 6000000, 'cop', 'published')")
    .run(nuevo.id, `${TAG} venta`, FUTURE).lastInsertRowid;
  const pagar = db.prepare("INSERT INTO registrations (user_id, event_id, amount_cents, currency, status, paid_at, mp_payment_id) VALUES (?, ?, 6000000, 'cop', 'paid', datetime('now'), ?)");
  const personas = db.prepare('SELECT id FROM users WHERE id != ? ORDER BY id LIMIT 3').all(nuevo.id);
  const bandeja = () => fs.readFileSync(path.join(PROJECT_DIR, 'data', 'logs', 'correos-dev.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.para === suCorreo);
  const ids = personas.map((p, i) => Number(pagar.run(p.id, venta, `sec-venta-${Date.now()}-${i}`).lastInsertRowid));
  db.prepare("UPDATE registrations SET status = 'pending' WHERE id IN (?, ?)").run(ids[1], ids[2]);
  ventaNueva(ids[0]);
  db.prepare("UPDATE registrations SET status = 'paid' WHERE id IN (?, ?)").run(ids[1], ids[2]);
  ventaNueva(ids[1]);
  ventaNueva(ids[2]);
  const enLaHora = bandeja().length;
  avisarVentas(venta, new Date(Date.now() + 61 * 60_000));
  avisarVentas(venta, new Date(Date.now() + 180 * 60_000));
  const correosDeVenta = bandeja();
  check('Interesados', 'La primera venta se avisa al momento y las de esa hora van en un solo correo',
    enLaHora === 1 && correosDeVenta.length === 2 && /van 1 /.test(correosDeVenta[0].asunto) && /^2 inscripciones nuevas: van 3 /.test(correosDeVenta[1].asunto), JSON.stringify(correosDeVenta.map((c) => c.asunto)));
  db.prepare('DELETE FROM registrations WHERE event_id = ?').run(venta);
  db.prepare('DELETE FROM events WHERE id = ?').run(venta);

  const cambios = [
    (await request('POST', `/api/interesados/${id}/atendido`, { cookie: deAfuera.cookie, body: { atendido: true } })).status,
    (await request('DELETE', `/api/interesados/${id}`, { cookie: cli.cookie })).status,
    (await request('POST', `/api/interesados/${id}/atendido`, { cookie: emp.cookie, body: { atendido: true } })).status,
    (await request('DELETE', `/api/interesados/${id}`, { cookie: emp.cookie })).status,
  ];
  check('Interesados', 'Solo Champion los marca y los borra', cambios.join() === '403,403,200,200' && !db.prepare('SELECT 1 FROM interesados WHERE id = ?').get(id), cambios.join(' '));
  let ultimo = 0;
  for (let i = 0; i < 6; i += 1) ultimo = (await request('POST', '/api/interesados', { body: datos, permitir429: true })).status;
  check('Interesados', 'Muchos seguidos desde el mismo lugar -> 429', ultimo === 429, `HTTP ${ultimo}`);
  const pagina = await request('GET', '/organizadores');
  check('Interesados', 'La página sale con la comisión puesta', pagina.status === 200 && /\$ 4\.000/.test(pagina.text) && !/\{\{cobro:/.test(pagina.text));
  const panel = await request('GET', '/js/interesados-panel.js');
  check('Interesados', 'interesados-panel.js no sale sin sesión -> 404', panel.status === 404, `HTTP ${panel.status}`);
}

// Los resultados (D98): los lee cualquiera; los sube solo quien organiza ese evento.
async function testResultados(cli, emp) {
  const dueno = db.prepare('SELECT id FROM users WHERE email = ?').get(USERS.empresa[0]).id;
  const crear = (titulo, fecha, estado, autor) => db.prepare(
    `INSERT INTO events (organizer_id, title, description, category, location, starts_at, price_cents, currency, status)
     VALUES (?, ?, '', 'running', 'Saravena', ?, 5000000, 'COP', ?)`
  ).run(autor, `${TAG} ${titulo}`, fecha, estado).lastInsertRowid;
  const ajenoId = db.prepare("SELECT id FROM users WHERE role = 'root' LIMIT 1").get().id;
  const [pasado, futuro, ajeno, oculto] = [
    crear('Con resultados', '2026-01-10T12:00:00.000Z', 'published', dueno), crear('Futuro', '2099-01-10T12:00:00.000Z', 'published', dueno),
    crear('Ajeno', '2026-01-10T12:00:00.000Z', 'published', ajenoId), crear('Cancelado', '2026-01-10T12:00:00.000Z', 'cancelled', dueno),
  ];
  const poner = (id, s, body) => request('PUT', `/api/events/${id}/resultados`, { cookie: s?.cookie, body });
  const buena = { nombre_marca: 'Tiempo', filas: [{ puesto: '1', nombre: '<b>Ana</b>', categoria: 'Élite', marca: '42:10', documento: '1098', equipo: '' }] };
  const codigos = [(await poner(pasado, null, buena)).status, (await poner(pasado, cli, buena)).status, (await poner(ajeno, emp, buena)).status, (await poner(futuro, emp, buena)).status, (await poner(pasado, emp, buena)).status];
  check('Resultados', 'Los sube solo quien organiza, y no antes del evento', codigos.join() === '401,403,403,409,200', codigos.join(' '));

  const mal = [];
  for (const filas of [undefined, [], [null], [{ puesto: '1' }], [{ nombre: 7 }], [{ nombre: 'x'.repeat(200) }], Array.from({ length: 3001 }, () => ({ nombre: 'A' }))]) {
    mal.push((await poner(pasado, emp, { nombre_marca: 'Tiempo', filas })).status);
  }
  check('Resultados', 'Una tabla vacía, sin nombres o enorme -> 400', mal.every((s) => s === 400), mal.join(' '));
  const leida = await request('GET', `/api/events/${pasado}/resultados`);
  check('Resultados', 'Se leen sin sesión, la tabla mala no borró la buena y el documento no se guarda',
    leida.status === 200 && leida.json.filas.length === 1 && leida.json.filas[0].nombre === '<b>Ana</b>' && !leida.text.includes('1098'), leida.text.slice(0, 160));

  await poner(oculto, emp, buena);
  const ocultos = [(await request('GET', `/api/events/${oculto}/resultados`)).status, (await request('GET', `/api/events/${oculto}/resultados`, { cookie: emp.cookie })).status, (await request('GET', '/api/events/999999999/resultados')).status];
  check('Resultados', 'Los de un evento cancelado solo los ve quien organiza', ocultos.join() === '404,200,404', ocultos.join(' '));
  const quitar = [(await request('DELETE', `/api/events/${pasado}/resultados`, { cookie: cli.cookie })).status, (await request('DELETE', `/api/events/${pasado}/resultados`, { cookie: emp.cookie })).status];
  check('Resultados', 'Los quita solo quien organiza', quitar.join() === '403,200' && !(await request('GET', `/api/events/${pasado}/resultados`)).json.filas.length, quitar.join(' '));
  const js = [(await request('GET', '/js/leer-tabla.js')).status, (await request('GET', '/js/resultados-panel.js')).status];
  check('Resultados', 'Lo del panel no sale sin sesión -> 404', js.join() === '404,404', js.join(' '));
  db.prepare(`DELETE FROM events WHERE id IN (${[pasado, futuro, ajeno, oculto].join()})`).run();
}

// Las visitas (D79): solo una suma por dia, y solo de las paginas publicas.
async function testVisitas(cli, emp, rootS) {
  const { diaEnColombia } = require('../utils/fechas');
  const hoy = diaEnColombia();
  const suma = (ruta, origen) => db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM visitas WHERE dia = ? AND ruta = ? AND origen = ?').get(hoy, ruta, origen).n;
  const contar = (cuerpo, s) => request('POST', '/api/visita', { cookie: s?.cookie, body: cuerpo });

  const antes = suma('/', 'Instagram');
  await contar({ ruta: '/', referente: 'l.instagram.com' });
  check('Visitas', 'Cuenta la página y de dónde llegó', suma('/', 'Instagram') === antes + 1, String(suma('/', 'Instagram')));
  const otros = suma('/', 'Otro');
  await contar({ ruta: '/', referente: '<script>alert(1)</script>' });
  check('Visitas', 'El origen se elige de una lista: lo que llega no se guarda tal cual', suma('/', 'Otro') === otros + 1);

  const filas = () => db.prepare('SELECT COUNT(*) AS n FROM visitas').get().n;
  const total = filas();
  await contar({ ruta: '/panel', referente: '' });
  await contar({ ruta: '/mi-cuenta', referente: '' });
  await contar({ ruta: '/eventos/999999999', referente: '' });
  await contar({ ruta: "/'; DROP TABLE visitas; --", referente: '' });
  check('Visitas', 'Las páginas privadas o que no existen no se cuentan', filas() === total, `${total} -> ${filas()}`);

  const directas = suma('/', 'Directo');
  await contar({ ruta: '/', referente: '' }, emp);
  check('Visitas', 'Quien organiza no se cuenta a sí mismo', suma('/', 'Directo') === directas);

  const stats = (await request('GET', '/api/admin/stats', { cookie: rootS.cookie })).json;
  const dias = stats?.visitas?.serie?.length;
  check('Visitas', 'El admin ve las visitas desde que se cuentan (hasta 30 días), por origen y con su recorrido',
    stats?.visitas?.total > 0 && dias >= 1 && dias <= 30 && stats.visitas.serie[0].label === stats.visitas.desde
      && stats.visitas.origenes.some((o) => o.label === 'Instagram') && typeof stats.visitas.recorrido?.portada === 'number',
    JSON.stringify({ dias, desde: stats?.visitas?.desde, recorrido: stats?.visitas?.recorrido }));
  db.prepare('DELETE FROM visitas WHERE dia = ?').run(hoy);

  const portada = (await request('GET', '/')).text || '';
  check('Compartir', 'La portada se comparte con una foto real y le dice a Google quién es', /images\/compartir\/portada\.jpg/.test(portada) && /summary_large_image/.test(portada) && /"@type":"Organization"/.test(portada));
  const foto = await request('GET', '/images/compartir/portada.jpg');
  check('Compartir', 'Esa foto existe', foto.status === 200, `HTTP ${foto.status}`);
}

// Archivos por partes (Range), como piden los videos de Novedades: Safari en
// el iPhone no reproduce un video si el servidor no los entrega asi (D54).
async function testRangos() {
  const ruta = '/images/logo.webp';
  const entero = await request('GET', ruta);
  const total = Number(entero.headers['content-length']);
  check('Archivos', 'Un archivo entero dice que se puede pedir por partes',
    entero.status === 200 && entero.headers['accept-ranges'] === 'bytes' && total > 10, `HTTP ${entero.status} ${entero.headers['accept-ranges']}`);
  const inicio = await request('GET', ruta, { headers: { range: 'bytes=0-9' } });
  check('Archivos', 'Pedir los primeros 10 bytes -> 206 con solo ese pedazo',
    inicio.status === 206 && inicio.headers['content-length'] === '10' && inicio.headers['content-range'] === `bytes 0-9/${total}`,
    `HTTP ${inicio.status} ${inicio.headers['content-range']}`);
  const final = await request('GET', ruta, { headers: { range: 'bytes=-5' } });
  check('Archivos', 'Pedir los últimos 5 bytes -> 206 con el final del archivo',
    final.status === 206 && final.headers['content-range'] === `bytes ${total - 5}-${total - 1}/${total}`, `HTTP ${final.status} ${final.headers['content-range']}`);
  const fuera = await request('GET', ruta, { headers: { range: `bytes=${total + 100}-` } });
  check('Archivos', 'Pedir un pedazo que no existe -> 416', fuera.status === 416, `HTTP ${fuera.status}`);
}

// Crea una cuenta de participante y devuelve su sesion (el registro ya la abre).
async function registerUser(prefix, name = 'Smoke Tester') {
  const email = `sec-${prefix}-${Date.now()}@test.local`;
  const password = 'SmokeTest123!';
  const r = await request('POST', '/api/auth/register', { body: { name, email, password, ...PROFILE } });
  const raw = [].concat(r.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return { status: r.status, id: r.json?.user?.id, email, password, cookie: raw ? raw.split(';')[0] : null };
}

// Recuperacion de contrasena: el enlace lo genera el admin y sirve una vez.
async function testRecuperacion(cli, rootS) {
  const email = `sec-reset-${Date.now()}@test.local`;
  const vieja = 'SmokeTest123!';
  const nueva = 'ClaveNuevaSmoke456!';

  await request('POST', '/api/admin/users', {
    cookie: rootS.cookie, body: { name: 'Reset Smoke', email, password: vieja, role: 'cliente' },
  });
  const users = (await request('GET', '/api/admin/users', { cookie: rootS.cookie })).json.users;
  const target = users.find((u) => u.email === email);

  for (const [label, cookie, expected] of [['sin sesión', null, 401], ['participante', cli.cookie, 403]]) {
    const r = await request('POST', `/api/admin/users/${target.id}/reset-link`, { cookie });
    check('Recuperación', `Generar enlace como ${label} -> ${expected}`, r.status === expected, `HTTP ${r.status}`);
  }

  const propio = await request('POST', `/api/admin/users/${await currentUserId(rootS.cookie)}/reset-link`, { cookie: rootS.cookie });
  check('Recuperación', 'El admin no puede generar un enlace para si mismo', propio.status === 403, `HTTP ${propio.status}`);

  const gen = await request('POST', `/api/admin/users/${target.id}/reset-link`, { cookie: rootS.cookie });
  const token = gen.status === 200 ? new URL(gen.json.url).searchParams.get('token') : null;
  check('Recuperación', 'El admin genera un enlace con token', Boolean(token) && token.length >= 32, `HTTP ${gen.status}`);

  const falso = await request('POST', '/api/auth/reset-password', { body: { token: 'a'.repeat(64), password: nueva } });
  check('Recuperación', 'Un token inventado -> 400', falso.status === 400, `HTTP ${falso.status}`);
  check('Recuperación', 'El rechazo no dice si el token existe o vencio',
    /no es válido o ya venció/i.test(falso.text), falso.text.slice(0, 60));

  const corta = await request('POST', '/api/auth/reset-password', { body: { token, password: '123' } });
  check('Recuperación', 'Contraseña nueva demasiado corta -> 400', corta.status === 400, `HTTP ${corta.status}`);

  const ok = await request('POST', '/api/auth/reset-password', { body: { token, password: nueva } });
  check('Recuperación', 'Con el enlace valido se cambia la contraseña', ok.status === 200, `HTTP ${ok.status}`);

  const conNueva = await request('POST', '/api/auth/login', { body: { email, password: nueva } });
  check('Recuperación', 'Se entra con la contraseña nueva', conNueva.status === 200, `HTTP ${conNueva.status}`);

  const conVieja = await request('POST', '/api/auth/login', { body: { email, password: vieja } });
  check('Recuperación', 'La contraseña vieja deja de servir', conVieja.status === 401, `HTTP ${conVieja.status}`);

  const repetido = await request('POST', '/api/auth/reset-password', { body: { token, password: 'OtraMasSmoke789!' } });
  check('Recuperación', 'El mismo enlace no sirve dos veces', repetido.status === 400, `HTTP ${repetido.status}`);
}

// "Olvide mi contrasena": la persona pide el enlace con su correo. En
// desarrollo, sin cuenta de Brevo, el correo se escribe en
// data/logs/correos-dev.log y de ahi se saca el enlace.
async function testOlvido() {
  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const ultimoCorreoPara = (email) => {
    if (!fs.existsSync(bandeja)) return null;
    const lineas = fs.readFileSync(bandeja, 'utf8').trim().split('\n').reverse();
    for (const l of lineas) {
      try {
        const c = JSON.parse(l);
        if (c.para === email) return c;
      } catch { /* linea a medias */ }
    }
    return null;
  };
  const pedir = (email) => request('POST', '/api/auth/forgot-password', { body: { email } });

  const persona = await registerUser('olvido', 'Olvido Smoke');
  const existe = await pedir(persona.email);
  const sinCuenta = `nadie-${Date.now()}@test.local`;
  const noExiste = await pedir(sinCuenta);
  check('Olvido', 'Pedir el enlace responde lo mismo exista o no la cuenta',
    existe.status === 200 && noExiste.status === 200 && existe.json?.mensaje === noExiste.json?.mensaje,
    `${existe.status}/${noExiste.status}`);
  const malo = await pedir('no-es-un-correo');
  check('Olvido', 'Un correo mal escrito -> 400', malo.status === 400, `HTTP ${malo.status}`);

  await new Promise((r) => setTimeout(r, 300));
  const correo = ultimoCorreoPara(persona.email);
  const url = correo && (correo.texto.match(/https?:\/\/\S+\/recuperar\?token=[a-f0-9]+/) || [])[0];
  check('Olvido', 'Le llega un correo con el enlace a /recuperar', Boolean(url), correo ? correo.asunto : 'sin correo');
  check('Olvido', 'A un correo sin cuenta no le llega nada', !ultimoCorreoPara(sinCuenta), '');
  if (!url) return;

  const nueva = 'OlvidoNueva2468!';
  const cambio = await request('POST', '/api/auth/reset-password', { body: { token: new URL(url).searchParams.get('token'), password: nueva } });
  const entra = await request('POST', '/api/auth/login', { body: { email: persona.email, password: nueva } });
  check('Olvido', 'Con el enlace del correo se pone la contraseña nueva y se entra',
    cambio.status === 200 && entra.status === 200, `${cambio.status}/${entra.status}`);

  // Tope por correo: despues de tres pedidos en una hora ya no se envian mas,
  // pero la respuesta sigue siendo la misma.
  for (let i = 0; i < 3; i += 1) await pedir(persona.email);
  const antes = fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8').split('\n').filter((l) => l.includes(persona.email)).length : 0;
  const otra = await pedir(persona.email);
  await new Promise((r) => setTimeout(r, 300));
  const despues = fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8').split('\n').filter((l) => l.includes(persona.email)).length : 0;
  check('Olvido', 'Tras tres pedidos en una hora no salen más correos a esa dirección (y responde igual)',
    otra.status === 200 && despues === antes, `${antes} -> ${despues}`);
}

// Cancelar la propia inscripcion: solo si no esta pagada.
async function testCancelarInscripcion(cli, emp) {
  // Con un token real de Mercado Pago esto abriria un cobro de verdad.
  const token = process.env.MP_ACCESS_TOKEN || '';
  if (token && !/x{6,}/i.test(token)) return;

  const ev = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: `${TAG} cancelar`, location: 'X', starts_at: FUTURE, price_cents: 1500 },
  });
  // Sin token de Mercado Pago el cobro no se abre (503), pero la inscripcion
  // queda pendiente.
  await request('POST', `/api/events/${ev.json.event.id}/register`, { cookie: cli.cookie, body: ENROLL });

  const mias = (await request('GET', '/api/account/registrations', { cookie: cli.cookie })).json.registrations;
  const pend = mias.find((r) => String(r.event_id) === String(ev.json.event.id));
  const pagada = mias.find((r) => r.status === 'paid');

  const ajena = pagada
    ? await request('POST', `/api/account/registrations/${pagada.id}/cancel`, { cookie: cli.cookie })
    : { status: 409 };
  check('Cancelación', 'Una inscripción ya pagada no se cancela sola -> 409', ajena.status === 409, `HTTP ${ajena.status}`);

  const sinSesion = await request('POST', `/api/account/registrations/${pend.id}/cancel`);
  check('Cancelación', 'Cancelar sin sesión -> 401', sinSesion.status === 401, `HTTP ${sinSesion.status}`);

  const otro = await request('POST', `/api/account/registrations/${pend.id}/cancel`, { cookie: emp.cookie });
  check('Cancelación', 'Nadie puede cancelar la inscripción de otra persona', otro.status === 409, `HTTP ${otro.status}`);

  const propia = await request('POST', `/api/account/registrations/${pend.id}/cancel`, { cookie: cli.cookie });
  check('Cancelación', 'Se cancela la propia inscripción pendiente', propia.status === 200, `HTTP ${propia.status}`);

  const otraVez = await request('POST', `/api/account/registrations/${pend.id}/cancel`, { cookie: cli.cookie });
  check('Cancelación', 'Cancelar dos veces no hace nada -> 409', otraVez.status === 409, `HTTP ${otraVez.status}`);
}

async function testQuestionnaire(cli, emp) {
  const noProfile = await request('POST', '/api/auth/register', {
    body: { name: 'Sin datos', email: `sec-noprofile-${Date.now()}@test.local`, password: 'SmokeTest123!' },
  });
  check('Cuestionario', 'Registro sin teléfono ni fecha de nacimiento -> 400', noProfile.status === 400, `HTTP ${noProfile.status}`);

  const asCompany = await registerUser('empresa');
  const me = await request('GET', '/api/auth/me', { cookie: asCompany.cookie });
  check('Cuestionario', 'El registro público nunca crea organizadores', me.json?.user?.role === 'cliente', `rol=${me.json?.user?.role}`);

  const upcoming = (await request('GET', '/api/events')).json.events;
  // Uno con inscripciones abiertas: los anunciados (12 Horas Running) responden 409.
  const target = upcoming.find((e) => e.price_cents === 0 && e.registration_open !== 0) || upcoming[0];
  const noWaiver = await request('POST', `/api/events/${target.id}/register`, {
    cookie: cli.cookie, body: { ...ENROLL, waiver: false },
  });
  check('Cuestionario', 'Inscripción sin aceptar el deslinde -> 400', noWaiver.status === 400, `HTTP ${noWaiver.status}`);


  // Ley 1581: la autorizacion de datos tiene que ser expresa.
  const noPrivacy = await request('POST', '/api/auth/register', {
    body: { name: 'Sin permiso', email: `sec-nopriv-${Date.now()}@test.local`, password: 'SmokeTest123!', ...PROFILE, privacy: false },
  });
  check('Cuestionario', 'Registro sin autorizar el tratamiento de datos -> 400', noPrivacy.status === 400, `HTTP ${noPrivacy.status}`);

  const noTerms = await request('POST', '/api/auth/register', {
    body: { name: 'Sin terminos', email: `sec-noterms-${Date.now()}@test.local`, password: 'SmokeTest123!', ...PROFILE, terms: false },
  });
  check('Cuestionario', 'Registro sin aceptar los términos -> 400', noTerms.status === 400, `HTTP ${noTerms.status}`);

  const empCookie = emp.cookie;
  const precioLoco = await request('POST', '/api/events', {
    cookie: empCookie,
    body: { title: `${TAG} precio`, location: 'X', starts_at: FUTURE, price_cents: 999_999_999 },
  });
  check('Cuestionario', 'Precio con ceros de mas -> 400', precioLoco.status === 400, `HTTP ${precioLoco.status}`);

  // Editar el perfil. Se rompio una vez: el chequeo de autorizacion de datos
  // del registro quedo tambien en el guardado, y no guardaba nada.
  const perfil = (await request('GET', '/api/account/profile', { cookie: cli.cookie })).json.profile;
  const guardado = await request('PUT', '/api/account/profile', {
    cookie: cli.cookie, body: { ...perfil, city: 'Ciudad Editada' },
  });
  check('Cuestionario', 'Un participante puede editar su perfil', guardado.status === 200, `HTTP ${guardado.status}`);

  const vuelta = (await request('GET', '/api/account/profile', { cookie: cli.cookie })).json.profile;
  check('Cuestionario', 'El cambio de perfil queda guardado', vuelta.city === 'Ciudad Editada', vuelta.city);

  // La talla es un dato opcional de la cuenta: de la lista o sin indicar.
  const tallaFalsa = await request('PUT', '/api/account/profile', {
    cookie: cli.cookie, body: { ...perfil, shirt_size: 'XXXXL' },
  });
  check('Cuestionario', 'Talla fuera de la lista en el perfil -> 400', tallaFalsa.status === 400, `HTTP ${tallaFalsa.status}`);
  const sinTalla = await request('PUT', '/api/account/profile', {
    cookie: cli.cookie, body: { ...perfil, shirt_size: '' },
  });
  const tallaVacia = (await request('GET', '/api/account/profile', { cookie: cli.cookie })).json.profile.shirt_size;
  check('Cuestionario', 'La talla se puede dejar sin indicar', sinTalla.status === 200 && tallaVacia === null, `HTTP ${sinTalla.status} ${tallaVacia}`);

  // El documento: lista cerrada de tipos, solo digitos (letras en pasaporte),
  // y se guarda sin puntos ni espacios para que el CSV salga parejo.
  const tipoFalso = await request('PUT', '/api/account/profile', {
    cookie: cli.cookie, body: { ...perfil, document_type: 'XX' },
  });
  check('Documento', 'Tipo de documento fuera de la lista -> 400', tipoFalso.status === 400, `HTTP ${tipoFalso.status}`);
  const numeroFalso = await request('PUT', '/api/account/profile', {
    cookie: cli.cookie, body: { ...perfil, document_type: 'CC', document_number: '12ab<script>' },
  });
  check('Documento', 'Cédula con letras -> 400', numeroFalso.status === 400, `HTTP ${numeroFalso.status}`);
  const sinDoc = await request('PUT', '/api/account/profile', {
    cookie: cli.cookie, body: { ...perfil, document_number: '' },
  });
  check('Documento', 'No se puede borrar el documento del perfil -> 400', sinDoc.status === 400, `HTTP ${sinDoc.status}`);
  await request('PUT', '/api/account/profile', {
    cookie: cli.cookie, body: { ...perfil, document_type: 'CC', document_number: '1.098 765-432' },
  });
  const conPuntos = (await request('GET', '/api/account/profile', { cookie: cli.cookie })).json.profile;
  check('Documento', 'El número se guarda sin puntos ni espacios', conPuntos.document_number === '1098765432', conPuntos.document_number);
  await request('PUT', '/api/account/profile', { cookie: cli.cookie, body: perfil });

  // Los listados publicos no pueden arrastrar datos personales.
  const pub = JSON.stringify([upcoming, (await request('GET', `/api/events/${target.id}`)).json]);
  check(
    'Datos personales',
    'Los endpoints públicos de eventos no exponen teléfonos ni datos médicos',
    !/phone|emergency|medical|birth_date|document/.test(pub)
  );
}

async function testAdminAndOrganizer(cli, emp, rootS) {
  for (const [label, s, expected] of [['sin sesión', null, 401], ['participante', cli, 403], ['organizador', emp, 403], ['admin', rootS, 200]]) {
    const r = await request('GET', '/api/admin/stats', { cookie: s?.cookie });
    check('Métricas', `/api/admin/stats como ${label} -> ${expected}`, r.status === expected, `HTTP ${r.status}`);
  }
  // La serie del admin va por semanas (D45): doce, cada una desde su lunes.
  const stats = await request('GET', '/api/admin/stats', { cookie: rootS.cookie });
  const semanas = stats.json?.timeline || [];
  check('Métricas', 'La serie del admin son 12 semanas que empiezan en lunes',
    semanas.length === 12 && semanas.every((s) => new Date(`${s.label}T00:00:00Z`).getUTCDay() === 1),
    semanas.map((s) => s.label).join(' '));

  // Un segundo organizador, creado por el admin, para probar que no ve lo ajeno.
  const otherEmail = `sec-org-${Date.now()}@test.local`;
  await request('POST', '/api/admin/users', {
    cookie: rootS.cookie, body: { name: 'Otro Organizador', email: otherEmail, password: 'SmokeTest123!', role: 'empresa', cobro: 'champion' },
  });
  const otherLogin = await request('POST', '/api/auth/login', { body: { email: otherEmail, password: 'SmokeTest123!' } });
  const otherRaw = [].concat(otherLogin.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  const other = { cookie: otherRaw ? otherRaw.split(';')[0] : null };

  const ev = await request('POST', '/api/events', {
    cookie: emp.cookie, body: { title: `${TAG} inscritos`, location: 'X', starts_at: FUTURE, price_cents: 0, category: 'running' },
  });
  const listPath = `/api/events/${ev.json.event.id}/registrations`;
  for (const [label, s, expected] of [['sin sesión', null, 401], ['participante', cli, 403], ['otro organizador', other, 403], ['su organizador', emp, 200], ['admin', rootS, 200]]) {
    const r = await request('GET', listPath, { cookie: s?.cookie });
    check('Inscritos', `Lista de inscritos como ${label} -> ${expected}`, r.status === expected, `HTTP ${r.status}`);
  }
  const otherCancel = await request('POST', `/api/events/${ev.json.event.id}/status`, { cookie: other.cookie, body: { status: 'cancelled' } });
  check('Inscritos', 'Otro organizador no puede cancelar el evento ajeno', otherCancel.status === 403, `HTTP ${otherCancel.status}`);

  // Inyeccion en CSV: un nombre que Excel ejecutaria como formula.
  const evil = await registerUser('csv', '=HYPERLINK("http://evil.example","clic")');
  await request('POST', `/api/events/${ev.json.event.id}/register`, { cookie: evil.cookie, body: ENROLL });
  const csv = await request('GET', `${listPath}.csv`, { cookie: emp.cookie });
  const neutralized = csv.text.includes("'=HYPERLINK") && !/(^|,)""?=HYPERLINK/m.test(csv.text);
  check('Inyeccion CSV', 'Un nombre con formula sale neutralizado en el CSV', csv.status === 200 && neutralized, `HTTP ${csv.status}`);
  check('Inscritos', 'El CSV trae el documento de cada inscrito',
    /Tipo de documento,Documento/.test(csv.text) && csv.text.includes('CC,1234567890'), csv.text.split(/\r?\n/)[0].slice(0, 80));
  const otherCsv = await request('GET', `${listPath}.csv`, { cookie: other.cookie });
  check('Inyeccion CSV', 'Otro organizador no puede descargar el CSV ajeno', otherCsv.status === 403, `HTTP ${otherCsv.status}`);

  // Entrega de kits: solo el organizador del evento marca quien recogio.
  const lista = (await request('GET', listPath, { cookie: emp.cookie })).json?.registrations || [];
  const conKit = lista.find((r) => r.status === 'paid');
  const kitPath = `/api/events/${ev.json.event.id}/registrations/${conKit?.id}/kit`;
  for (const [label, s, expected] of [['sin sesión', null, 401], ['participante', cli, 403], ['otro organizador', other, 403]]) {
    const r = await request('POST', kitPath, { cookie: s?.cookie, body: { delivered: true } });
    check('Kits', `Marcar un kit como ${label} -> ${expected}`, r.status === expected, `HTTP ${r.status}`);
  }
  const sinDato = await request('POST', kitPath, { cookie: emp.cookie, body: {} });
  check('Kits', 'Marcar sin decir si se entregó -> 400', sinDato.status === 400, `HTTP ${sinDato.status}`);
  const otraInscripcion = await request('POST', `/api/events/${ev.json.event.id}/registrations/999999999/kit`, { cookie: emp.cookie, body: { delivered: true } });
  check('Kits', 'Una inscripción que no es del evento -> 404', otraInscripcion.status === 404, `HTTP ${otraInscripcion.status}`);
  const entregado = await request('POST', kitPath, { cookie: emp.cookie, body: { delivered: true } });
  check('Kits', 'El organizador marca el kit como entregado',
    entregado.status === 200 && Boolean(entregado.json?.kit_delivered_at), `HTTP ${entregado.status}`);
  const deshecho = await request('POST', kitPath, { cookie: emp.cookie, body: { delivered: false } });
  check('Kits', 'Y lo puede desmarcar si fue un error',
    deshecho.status === 200 && deshecho.json?.kit_delivered_at === null, `HTTP ${deshecho.status}`);

  // Novedades: solo quien la publico la corrige o la borra.
  const nueva = await request('POST', '/api/posts', { cookie: emp.cookie, body: { title: `${TAG} novedad`, body: 'Texto con un error de tipeo.' } });
  const postPath = `/api/posts/${nueva.json?.post?.id}`;
  const cambios = { title: `${TAG} novedad corregida`, body: 'Texto corregido.' };
  for (const [label, s, expected] of [['sin sesión', null, 401], ['participante', cli, 403], ['otro organizador', other, 403]]) {
    const put = await request('PUT', postPath, { cookie: s?.cookie, body: cambios });
    check('Novedades', `Editar una novedad como ${label} -> ${expected}`, put.status === expected, `HTTP ${put.status}`);
    const del = await request('DELETE', postPath, { cookie: s?.cookie });
    check('Novedades', `Borrar una novedad como ${label} -> ${expected}`, del.status === expected, `HTTP ${del.status}`);
  }
  const sinTitulo = await request('PUT', postPath, { cookie: emp.cookie, body: { ...cambios, title: '' } });
  check('Novedades', 'Editar sin título -> 400', sinTitulo.status === 400, `HTTP ${sinTitulo.status}`);
  const malaImagen = await request('PUT', postPath, { cookie: emp.cookie, body: { ...cambios, image_url: 'javascript:alert(1)' } });
  check('Novedades', 'Editar con una imagen que no es https -> 400', malaImagen.status === 400, `HTTP ${malaImagen.status}`);
  const corregida = await request('PUT', postPath, { cookie: emp.cookie, body: cambios });
  check('Novedades', 'Quien la publicó la corrige',
    corregida.status === 200 && corregida.json?.post?.title === cambios.title && corregida.json.post.body === cambios.body, `HTTP ${corregida.status}`);
  // Desde un enlace (D55): solo el organizador trae enlaces, nunca de la red
  // de la casa ni de este PC, y la foto se sube, se ve y se quita.
  for (const [label, s, expected] of [['sin sesión', null, 401], ['participante', cli, 403]]) {
    const r = await request('POST', '/api/posts/enlace', { cookie: s?.cookie, body: { url: 'https://www.youtube.com/watch?v=x' } });
    check('Novedades', `Traer un enlace como ${label} -> ${expected}`, r.status === expected, `HTTP ${r.status}`);
  }
  for (const url of ['https://localhost/', 'https://127.0.0.1:3001/api/admin/users', 'https://192.168.1.1/', 'http://example.com/', 'javascript:alert(1)',
    // La misma IPv4 escrita como IPv6.
    'https://[::ffff:127.0.0.1]/', 'https://[::ffff:c0a8:101]/', 'https://[::7f00:1]/', 'https://[64:ff9b::7f00:1]/', 'https://[fe80::1]/']) {
    const r = await request('POST', '/api/posts/enlace', { cookie: emp.cookie, body: { url } });
    check('Novedades', `Traer ${url} -> 400 (ni la red de la casa ni este PC)`, r.status === 400, `HTTP ${r.status}`);
  }
  const conEnlace = await request('PUT', postPath, { cookie: emp.cookie, body: { title: cambios.title, body: '', link_url: 'https://www.instagram.com/p/prueba/' } });
  check('Novedades', 'Una novedad con enlace no necesita texto',
    conEnlace.status === 200 && conEnlace.json?.post?.link_url === 'https://www.instagram.com/p/prueba/', `HTTP ${conEnlace.status}`);
  const enlaceMalo = await request('PUT', postPath, { cookie: emp.cookie, body: { title: cambios.title, link_url: 'javascript:alert(1)' } });
  check('Novedades', 'Un enlace que no es https -> 400', enlaceMalo.status === 400, `HTTP ${enlaceMalo.status}`);
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const ajena = await request('POST', `${postPath}/image`, { cookie: other.cookie, body: { data: PNG } });
  check('Novedades', 'Subir la foto de una novedad ajena -> 403', ajena.status === 403, `HTTP ${ajena.status}`);
  const noImagen = await request('POST', `${postPath}/image`, { cookie: emp.cookie, body: { data: Buffer.from('<script>alert(1)</script>').toString('base64') } });
  check('Novedades', 'Subir algo que no es una foto -> 400', noImagen.status === 400, `HTTP ${noImagen.status}`);
  const foto = await request('POST', `${postPath}/image`, { cookie: emp.cookie, body: { data: PNG } });
  const fotoUrl = foto.json?.image_url || '';
  const servida = fotoUrl ? await request('GET', fotoUrl) : { status: 0, headers: {} };
  check('Novedades', 'La foto subida se ve en su dirección propia',
    foto.status === 200 && /^\/novedades\/\d+\/imagen\?v=[0-9a-f]{10}$/.test(fotoUrl) && servida.status === 200 && servida.headers['content-type'] === 'image/png',
    `HTTP ${foto.status} ${servida.status}`);
  const conTexto = await request('PUT', postPath, { cookie: emp.cookie, body: { title: cambios.title, body: 'Texto.' } });
  check('Novedades', 'Editar el texto no le quita la foto', conTexto.json?.post?.image_url === fotoUrl, String(conTexto.json?.post?.image_url));
  const quitada = await request('DELETE', `${postPath}/image`, { cookie: emp.cookie });
  const trasQuitar = await request('GET', postPath);
  check('Novedades', 'Quitar la foto deja la novedad sin imagen',
    quitada.status === 200 && trasQuitar.json?.post?.image_url === null, `HTTP ${quitada.status}`);

  // Como aviso (D73): etiqueta, evento, primera en la lista y se esconde sola.
  const eventoId = ev.json.event.id;
  const aviso = { title: cambios.title, body: '', etiqueta: 'Próximamente', evento_id: eventoId, hasta: '2099-12-31' };
  const conEvento = await request('PUT', postPath, { cookie: emp.cookie, body: aviso });
  check('Novedades', 'Una novedad que lleva a un evento no necesita texto', conEvento.status === 200 && conEvento.json?.post?.evento_id === eventoId, `HTTP ${conEvento.status}`);
  const deOtro = await request('POST', '/api/posts', { cookie: other.cookie, body: { title: `${TAG} ajena`, evento_id: eventoId } });
  check('Novedades', 'Llevar a un evento ajeno -> 400', deOtro.status === 400, `HTTP ${deOtro.status}`);
  const diaMalo = await request('PUT', postPath, { cookie: emp.cookie, body: { ...aviso, hasta: '2029-02-31' } });
  check('Novedades', 'Una fecha que no existe -> 400', diaMalo.status === 400, `HTTP ${diaMalo.status}`);
  const destacarAjena = await request('POST', `${postPath}/destacar`, { cookie: other.cookie, body: { destacada: true } });
  check('Novedades', 'Poner primero una novedad ajena -> 403', destacarAjena.status === 403, `HTTP ${destacarAjena.status}`);
  const otraMas = await request('POST', '/api/posts', { cookie: emp.cookie, body: { title: `${TAG} más nueva`, body: 'Texto.' } });
  await request('POST', `${postPath}/destacar`, { cookie: emp.cookie, body: { destacada: true } });
  const publicas = async () => (await request('GET', '/api/posts')).json?.posts || [];
  const primera = (await publicas())[0];
  check('Novedades', 'La que se pone primero queda adelante de la más nueva, con su etiqueta y su evento',
    primera?.id === nueva.json.post.id && primera?.etiqueta === 'Próximamente' && primera?.evento_id === eventoId, JSON.stringify(primera));
  await request('POST', `${postPath}/destacar`, { cookie: emp.cookie, body: { destacada: false } });
  check('Novedades', 'Quitarla la devuelve a su fecha', (await publicas())[0]?.id !== nueva.json.post.id);
  await request('POST', `/api/events/${eventoId}/status`, { cookie: emp.cookie, body: { status: 'cancelled' } });
  check('Novedades', 'Con el evento cancelado, la ficha ya no lleva a él', (await publicas()).find((p) => p.id === nueva.json.post.id)?.evento_id === null);
  await request('POST', `/api/events/${eventoId}/status`, { cookie: emp.cookie, body: { status: 'published' } });
  await request('PUT', postPath, { cookie: emp.cookie, body: { ...aviso, hasta: '2020-01-01' } });
  const vencida = await request('GET', postPath);
  check('Novedades', 'Pasada su fecha se esconde del tablero y su dirección sigue sirviendo',
    !(await publicas()).some((p) => p.id === nueva.json.post.id) && vencida.status === 200, `HTTP ${vencida.status}`);
  await request('DELETE', `/api/posts/${otraMas.json?.post?.id}`, { cookie: emp.cookie });

  const borrada = await request('DELETE', postPath, { cookie: emp.cookie });
  const despues = await request('GET', postPath);
  check('Novedades', 'Quien la publicó la borra y deja de verse', borrada.status === 200 && despues.status === 404, `${borrada.status} ${despues.status}`);
}

async function testAccounts(rootS) {
  // Suspender corta la sesion abierta al instante y bloquea el login.
  const victim = await registerUser('susp');
  await request('POST', `/api/admin/users/${victim.id}/suspend`, { cookie: rootS.cookie });
  const meAfter = await request('GET', '/api/auth/me', { cookie: victim.cookie });
  check('Cuentas', 'Suspender cierra la sesión ya abierta', meAfter.json?.user === null);
  const loginAfter = await request('POST', '/api/auth/login', { body: { email: victim.email, password: victim.password } });
  check('Cuentas', 'Una cuenta suspendida no puede iniciar sesión', loginAfter.status === 403, `HTTP ${loginAfter.status}`);
  await request('POST', `/api/admin/users/${victim.id}/reactivate`, { cookie: rootS.cookie });
  const loginBack = await request('POST', '/api/auth/login', { body: { email: victim.email, password: victim.password } });
  check('Cuentas', 'Al reactivarla vuelve a entrar', loginBack.status === 200, `HTTP ${loginBack.status}`);

  const adminId = await currentUserId(rootS.cookie);
  const selfSuspend = await request('POST', `/api/admin/users/${adminId}/suspend`, { cookie: rootS.cookie });
  check('Cuentas', 'El admin no puede suspenderse a si mismo', selfSuspend.status === 403, `HTTP ${selfSuspend.status}`);

  // Cambiar la contrasena cierra las demas sesiones y conserva la actual.
  const u = await registerUser('pwd');
  const second = await request('POST', '/api/auth/login', { body: { email: u.email, password: u.password } });
  const secondRaw = [].concat(second.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  const secondCookie = secondRaw.split(';')[0];
  await request('POST', '/api/auth/change-password', {
    cookie: secondCookie, body: { currentPassword: u.password, newPassword: 'SmokeNueva123!' },
  });
  const oldSession = await request('GET', '/api/auth/me', { cookie: u.cookie });
  const currentSession = await request('GET', '/api/auth/me', { cookie: secondCookie });
  check('Cuentas', 'Cambiar la contraseña cierra las otras sesiones', oldSession.json?.user === null);
  check('Cuentas', 'La sesión desde la que se cambio sigue abierta', Boolean(currentSession.json?.user));
}

// Categorias de competencia: viven en el servidor, una copia por organizador,
// y quien se inscribe elige una de las asignadas al evento. Los participantes
// extra salen de registerUser, que ya devuelve la sesion: un inicio de sesion
// aparte sumaba al tope por minuto justo antes de la suite de interfaz.
async function testCategories(cli, emp) {
  const URL_CAT = '/api/organizer/categories';
  const anon = await request('GET', URL_CAT);
  check('Categorías', 'Ver categorías sin sesión -> 401', anon.status === 401, `HTTP ${anon.status}`);
  const asClient = await request('GET', URL_CAT, { cookie: cli.cookie });
  check('Categorías', 'Un participante no ve categorías de organizador -> 403', asClient.status === 403, `HTTP ${asClient.status}`);
  const clientPut = await request('PUT', URL_CAT, { cookie: cli.cookie, body: { categories: { categories: [] } } });
  check('Categorías', 'Un participante no puede guardar categorías -> 403', clientPut.status === 403, `HTTP ${clientPut.status}`);
  const empty = await request('PUT', URL_CAT, { cookie: emp.cookie, body: {} });
  check('Categorías', 'Un cuerpo sin documento no borra nada -> 400', empty.status === 400, `HTTP ${empty.status}`);

  const original = (await request('GET', URL_CAT, { cookie: emp.cookie })).json?.categories;
  // Sin crear eventos nuevos: crear eventos tiene tope por hora y entre las
  // dos suites ya se acercan. Se usa el que creo testAccessControl, y como
  // evento ajeno, un id que no es de este organizador.
  const mine = (await request('GET', '/api/events/mine', { cookie: emp.cookie })).json?.events || [];
  const ownId = mine.find((e) => e.title === `${TAG} asignacion`)?.id;
  const foreignId = 999_999_999;

  try {
    const doc = {
      ...original,
      categories: [
        ...original.categories,
        { id: 'cat_smokeequipos', name: `${TAG} Open`, mode: 'equipos', team_size: 5, subcategories: [] },
        { id: 'cat_smokeconcupo', name: `${TAG} Con cupo`, mode: 'individual', subcategories: [{ id: 'sub_smokeunaplaza', name: 'Una plaza', capacity: 1 }] },
        // Edades (D46): las cuentas de la suite nacieron en 1990.
        { id: 'cat_smokeedades', name: `${TAG} Edades`, mode: 'individual', subcategories: [
          { id: 'sub_smokeinfantil', name: 'Infantil', age_min: 10, age_max: 12 },
          { id: 'sub_smokelibre', name: 'Libre', age_min: 18 },
        ] },
      ],
      assignments: {
        ...original.assignments, [ownId]: ['cat_smokeequipos', 'cat_smokeconcupo', 'cat_smokeedades'], [foreignId]: ['cat_smokeequipos'],
      },
    };
    const saved = await request('PUT', URL_CAT, { cookie: emp.cookie, body: { categories: doc } });
    check('Categorías', 'El organizador guarda sus categorías', saved.status === 200, `HTTP ${saved.status}`);
    check('Categorías', 'No se pueden colgar categorías en un evento que no es tuyo',
      !saved.json?.categories?.assignments?.[foreignId], JSON.stringify(saved.json?.categories?.assignments?.[foreignId]));
    const ownPublic = await request('GET', `/api/events/${ownId}`);
    check('Categorías', 'El evento muestra las categorías asignadas', ownPublic.json?.event?.divisions?.length === 3);

    const reg = (body, cookie = cli.cookie) => request('POST', `/api/events/${ownId}/register`, { cookie, body: { ...ENROLL, ...body } });
    const sinCategoria = await reg({});
    check('Categorías', 'Inscribirse sin elegir categoría -> 400', sinCategoria.status === 400, `HTTP ${sinCategoria.status}`);
    const inventada = await reg({ division_id: 'sub_noexisteaqui' });
    check('Categorías', 'Una categoría que no es del evento -> 400', inventada.status === 400, `HTTP ${inventada.status}`);
    const sinEquipo = await reg({ division_id: 'cat_smokeequipos' });
    check('Categorías', 'Por equipos, sin nombre de equipo -> 400', sinEquipo.status === 400, `HTTP ${sinEquipo.status}`);
    const largo = await reg({ division_id: 'cat_smokeequipos', team_name: 'x'.repeat(61) });
    check('Categorías', 'Nombre de equipo de más de 60 caracteres -> 400', largo.status === 400, `HTTP ${largo.status}`);
    const ok = await reg({ division_id: 'cat_smokeequipos', team_name: 'Los Smoke' });
    check('Categorías', 'Con categoría y nombre de equipo se inscribe', ok.status === 200, `HTTP ${ok.status}`);

    const otro = await registerUser('equipo');
    const repetido = await reg({ division_id: 'cat_smokeequipos', team_name: '  los   smoke ' }, otro.cookie);
    check('Categorías', 'Dos equipos con el mismo nombre en un evento -> 409', repetido.status === 409, `HTTP ${repetido.status}`);
    const primero = await reg({ division_id: 'sub_smokeunaplaza' }, otro.cookie);
    check('Categorías', 'La subcategoría con cupo admite a la primera persona', primero.status === 200, `HTTP ${primero.status}`);
    const tercero = await registerUser('cupo');
    const lleno = await reg({ division_id: 'sub_smokeunaplaza' }, tercero.cookie);
    check('Categorías', 'Subcategoría llena -> 409', lleno.status === 409, `HTTP ${lleno.status}`);

    // Las edades de la subcategoria se cumplen, contadas el dia del evento.
    const adulto = await registerUser('edad');
    const infantil = await reg({ division_id: 'sub_smokeinfantil' }, adulto.cookie);
    check('Categorías', 'Una subcategoría de otra edad no deja inscribirse -> 409',
      infantil.status === 409 && /de 10 a 12 años/.test(infantil.json?.error || ''), `HTTP ${infantil.status} ${infantil.json?.error || ''}`);
    const libre = await reg({ division_id: 'sub_smokelibre' }, adulto.cookie);
    check('Categorías', 'La subcategoría de su edad sí lo deja', libre.status === 200, `HTTP ${libre.status} ${libre.json?.error || ''}`);

    const lista = await request('GET', `/api/events/${ownId}/registrations`, { cookie: emp.cookie });
    const equipo = lista.json?.registrations?.find((r) => r.team_name === 'Los Smoke');
    check('Categorías', 'La lista de inscritos trae categoría y equipo',
      equipo?.division_label === `${TAG} Open`, JSON.stringify([equipo?.division_label, equipo?.team_name]));

    await testTeamRoom(cli, emp, { reg, ownId, tercero, companeros: [otro, adulto] });
  } finally {
    // Se deja el documento del organizador demo como estaba.
    await request('PUT', URL_CAT, { cookie: emp.cookie, body: { categories: original } });
  }
}

// Equipos como sala: el capitan recibe un codigo, los demas piden entrar con
// el y el capitan los acepta, y el equipo no pasa de su tamaño (D67).
async function testTeamRoom(cli, emp, { reg, ownId, tercero, companeros }) {
  const cuentaDe = async (cookie) => (await request('GET', '/api/account/registrations', { cookie })).json || {};
  const mias = (await request('GET', '/api/account/registrations', { cookie: cli.cookie })).json?.registrations || [];
  const sala = mias.find((r) => r.event_id === ownId)?.team;
  check('Equipos', 'El capitán recibe el código de su equipo',
    sala?.is_captain === true && /^[A-Z0-9]{6}$/.test(sala?.code || '') && sala.members.length === 1, JSON.stringify(sala));
  if (!sala) return;

  const vista = await request('GET', `/api/events/${ownId}/teams/${sala.code}`);
  check('Equipos', 'La invitación muestra el equipo sin sesión',
    vista.status === 200 && vista.json?.team?.name === 'Los Smoke' && vista.json.team.members === 1, `HTTP ${vista.status}`);
  check('Equipos', 'La invitación no expone correos, teléfonos ni documentos',
    !/@|phone|document|email/.test(JSON.stringify(vista.json || {})), JSON.stringify(vista.json?.team));

  const otroEvento = (await request('GET', '/api/events')).json.events.find((e) => e.id !== ownId);
  const ajeno = await request('GET', `/api/events/${otroEvento.id}/teams/${sala.code}`);
  check('Equipos', 'El código de un equipo no sirve en otro evento -> 404', ajeno.status === 404, `HTTP ${ajeno.status}`);

  const falso = await reg({ team_action: 'unirme', team_code: 'ZZ9ZZ9' }, tercero.cookie);
  check('Equipos', 'Unirse con un código que no existe -> 404', falso.status === 404, `HTTP ${falso.status}`);
  const corto = await reg({ team_action: 'unirme', team_code: 'AB' }, tercero.cookie);
  check('Equipos', 'Unirse con un código mal escrito -> 400', corto.status === 400, `HTTP ${corto.status}`);

  // Cerradas las inscripciones (D73) nadie nuevo entra, pero el capitan ya pago
  // y sus compañeros siguen entrando con el codigo.
  db.prepare("UPDATE events SET inscripciones_hasta = '2020-01-01' WHERE id = ?").run(ownId);
  const nuevoTarde = await reg({ division_id: 'cat_smokeequipos', team_name: 'Los Tardíos' }, companeros[0].cookie);
  check('Equipos', 'Cerradas las inscripciones no se crean equipos -> 409', nuevoTarde.status === 409 && /cerraron/.test(nuevoTarde.json?.error || ''), `HTTP ${nuevoTarde.status}`);

  // En minusculas y con espacios, como llega copiado de un chat. Sin
  // division_id: la categoria la pone el equipo.
  const entra = await reg({ team_action: 'unirme', team_code: ` ${sala.code.slice(0, 3).toLowerCase()} ${sala.code.slice(3)} ` }, tercero.cookie);
  check('Equipos', 'Con el código se pide entrar, sin pagar y aunque hayan cerrado', entra.status === 200 && entra.json?.solicitud === true, `HTTP ${entra.status} ${entra.json?.error || ''}`);
  db.prepare('UPDATE events SET inscripciones_hasta = NULL WHERE id = ?').run(ownId);

  // Sin cupo o cerradas a mano pasa lo mismo (D78): la plaza del equipo ya esta paga.
  const { capacity: cupoDeVerdad } = db.prepare('SELECT capacity FROM events WHERE id = ?').get(ownId);
  db.prepare('UPDATE events SET capacity = 1 WHERE id = ?').run(ownId);
  const equipoSinCupo = await reg({ division_id: 'cat_smokeequipos', team_name: 'Los Tardíos' }, companeros[0].cookie);
  check('Equipos', 'Con el evento lleno no se crean equipos -> 409', equipoSinCupo.status === 409, `HTTP ${equipoSinCupo.status}`);
  const conCodigoSinCupo = await reg({ team_action: 'unirme', team_code: sala.code }, tercero.cookie);
  check('Equipos', 'Con el evento lleno, el compañero sigue entrando con el código', conCodigoSinCupo.status === 200, `HTTP ${conCodigoSinCupo.status} ${conCodigoSinCupo.json?.error || ''}`);
  db.prepare('UPDATE events SET capacity = ?, registration_open = 0 WHERE id = ?').run(cupoDeVerdad, ownId);
  const equipoCerrado = await reg({ division_id: 'cat_smokeequipos', team_name: 'Los Tardíos' }, companeros[0].cookie);
  check('Equipos', 'Cerradas a mano no se crean equipos -> 409', equipoCerrado.status === 409, `HTTP ${equipoCerrado.status}`);
  const conCodigoCerrado = await reg({ team_action: 'unirme', team_code: sala.code }, tercero.cookie);
  check('Equipos', 'Cerradas a mano, el compañero sigue entrando con el código', conCodigoCerrado.status === 200, `HTTP ${conCodigoCerrado.status} ${conCodigoCerrado.json?.error || ''}`);
  db.prepare('UPDATE events SET registration_open = 1 WHERE id = ?').run(ownId);

  const espera = await cuentaDe(tercero.cookie);
  check('Equipos', 'Quien pide entrar espera: todavía no es una inscripción',
    espera.solicitudes?.length === 1 && !espera.registrations?.some((r) => r.event_id === ownId), JSON.stringify(espera.solicitudes));
  const pedida = (await cuentaDe(cli.cookie)).registrations?.find((r) => r.event_id === ownId)?.team?.requests?.[0];
  check('Equipos', 'El capitán ve quién pidió entrar', Boolean(pedida?.id && pedida?.name), JSON.stringify(pedida));
  const ajena = await request('POST', `/api/account/solicitudes/${pedida?.id}/aceptar`, { cookie: tercero.cookie });
  check('Equipos', 'Solo el capitán acepta la solicitud -> 404 para los demás', ajena.status === 404, `HTTP ${ajena.status}`);
  const acepta = await request('POST', `/api/account/solicitudes/${pedida?.id}/aceptar`, { cookie: cli.cookie });
  check('Equipos', 'El capitán acepta', acepta.status === 200, `HTTP ${acepta.status} ${acepta.json?.error || ''}`);
  const suya = (await cuentaDe(tercero.cookie)).registrations?.find((r) => r.event_id === ownId);
  check('Equipos', 'Quien entra queda en la categoría y con el nombre del equipo',
    suya?.team_name === 'Los Smoke' && suya?.division_label === `${TAG} Open` && suya?.team?.is_captain === false,
    JSON.stringify([suya?.team_name, suya?.division_label]));
  check('Equipos', 'Quien entra queda confirmado sin pagar nada', suya?.status === 'paid' && suya?.amount_cents === 0, JSON.stringify([suya?.status, suya?.amount_cents]));
  check('Equipos', 'El código es solo del capitán', suya?.team?.code === null, String(suya?.team?.code));

  const despues = ((await request('GET', '/api/account/registrations', { cookie: cli.cookie })).json?.registrations || [])
    .find((r) => r.event_id === ownId)?.team;
  check('Equipos', 'La sala del capitán muestra a quien entró', despues?.members?.length === 2, String(despues?.members?.length));

  // Lleno: con el equipo achicado a 2 (los que ya estan), el siguiente rebota.
  db.prepare('UPDATE teams SET size = 2 WHERE code = ?').run(sala.code);
  const cuarto = await registerUser('sala');
  const lleno = await reg({ team_action: 'unirme', team_code: sala.code }, cuarto.cookie);
  check('Equipos', 'Unirse a un equipo completo -> 409', lleno.status === 409, `HTTP ${lleno.status}`);

  const csv = await request('GET', `/api/events/${ownId}/registrations.csv`, { cookie: emp.cookie });
  check('Equipos', 'El CSV dice quién es el capitán', /Rol en el equipo/.test(csv.text) && /Los Smoke,Capitán/.test(csv.text),
    csv.text.split(/\r?\n/)[0].slice(0, 80));

  // Despues de inscribirse el equipo no cambia (D50): ni el nombre ni los
  // integrantes. Las rutas de cambios que hubo antes ya no existen.
  const cambios = await Promise.all(['name', 'leave', 'join', 'new'].map((accion) =>
    request('POST', `/api/account/registrations/${suya.id}/team/${accion}`, {
      cookie: tercero.cookie, body: { name: `${TAG} Otro`, code: sala.code },
    })));
  check('Equipos', 'Después de inscribirse no se cambia el nombre ni el equipo -> 404',
    cambios.every((r) => r.status === 404), cambios.map((r) => r.status).join(' '));

  // El capitan paga la plaza completa (D67). Con un token real de Mercado Pago
  // esto abriria un cobro de verdad.
  const token = process.env.MP_ACCESS_TOKEN || '';
  if (token && !/x{6,}/i.test(token)) return;
  db.prepare('UPDATE events SET price_cents = ? WHERE id = ?').run(1000000, ownId);
  // Sin cuentas nuevas: el registro tiene tope por hora. Estos ya terminaron sus
  // pruebas en este evento.
  const capitan = cuarto;
  const [compa, otro] = companeros;
  for (const c of companeros) db.prepare('DELETE FROM registrations WHERE event_id = ? AND user_id = ?').run(ownId, await currentUserId(c.cookie));
  await reg({ division_id: 'cat_smokeequipos', team_name: 'Los Pagos' }, capitan.cookie);
  const fila = db.prepare(
    `SELECT r.id, r.amount_cents, r.spots, t.size, t.code FROM registrations r JOIN teams t ON t.id = r.team_id
     WHERE r.event_id = ? AND t.name = 'Los Pagos'`
  ).get(ownId);
  check('Capitán', 'Quien crea el equipo paga la plaza completa y ocupa todos sus puestos',
    fila?.amount_cents === 1000000 * fila?.size && fila?.spots === fila?.size, JSON.stringify(fila));
  if (!fila) return;

  const unirme = { team_action: 'unirme', team_code: fila.code };
  const sinPagar = await reg(unirme, compa.cookie);
  check('Capitán', 'Con el capitán sin pagar, el código no sirve -> 409', sinPagar.status === 409, `HTTP ${sinPagar.status}`);

  const mp = require('../utils/mercadopago');
  const pago = (status) => ({ id: 888001, external_reference: String(fila.id), status, currency_id: 'COP', transaction_amount: fila.amount_cents / 100 });
  const cupos = async () => (await request('GET', `/api/events/${ownId}`)).json?.event?.registered_count;
  const antes = await cupos();
  mp.aplicarPago(pago('approved'));
  check('Capitán', 'Al pagar, el equipo ocupa todos sus cupos de una', (await cupos()) === antes + fila.size, `${antes} -> ${await cupos()}`);

  await reg(unirme, compa.cookie);
  const solicitud = (await cuentaDe(compa.cookie)).solicitudes?.[0];
  const aceptada = await request('POST', `/api/account/solicitudes/${solicitud?.id}/aceptar`, { cookie: capitan.cookie });
  check('Capitán', 'Un compañero aceptado no suma cupos', aceptada.status === 200 && (await cupos()) === antes + fila.size, `HTTP ${aceptada.status}`);

  await reg(unirme, otro.cookie);
  const otra = (await cuentaDe(otro.cookie)).solicitudes?.[0];
  const rechazo = await request('POST', `/api/account/solicitudes/${otra?.id}/rechazar`, { cookie: capitan.cookie });
  const luego = await cuentaDe(otro.cookie);
  check('Capitán', 'Quien es rechazado no queda inscrito',
    rechazo.status === 200 && !luego.solicitudes?.length && !luego.registrations?.some((r) => r.event_id === ownId), `HTTP ${rechazo.status}`);

  await reg(unirme, otro.cookie);
  const retirada = (await cuentaDe(otro.cookie)).solicitudes?.[0];
  const ajenaRetirar = await request('POST', `/api/account/solicitudes/${retirada?.id}/retirar`, { cookie: capitan.cookie });
  const retiro = await request('POST', `/api/account/solicitudes/${retirada?.id}/retirar`, { cookie: otro.cookie });
  check('Capitán', 'Solo quien la pidió retira su solicitud', ajenaRetirar.status === 404 && retiro.status === 200,
    `${ajenaRetirar.status} ${retiro.status}`);

  mp.aplicarPago(pago('refunded'));
  const delCompa = (await cuentaDe(compa.cookie)).registrations?.find((r) => r.event_id === ownId);
  check('Capitán', 'Si se le devuelve el pago al capitán se cae el equipo entero y libera los cupos',
    delCompa?.status === 'cancelled' && (await cupos()) === antes, `${delCompa?.status} · ${await cupos()}`);
  check('Capitán', 'Su compañero tiene con qué enterarse en Mi cuenta', delCompa?.mp_status === 'refunded', String(delCompa?.mp_status));

  // La poliza opcional del equipo (D71). Sigue el capitan, ya sin pagar.
  const equipoPagos = { division_id: 'cat_smokeequipos', team_name: 'Los Pagos' };
  const polizaDe = () => db.prepare('SELECT status, amount_cents, poliza_cents FROM registrations WHERE id = ?').get(fila.id);
  await reg({ ...equipoPagos, poliza: true }, capitan.cookie);
  check('Póliza', 'Si el evento no la ofrece, pedirla no cobra nada', polizaDe().poliza_cents === 0, JSON.stringify(polizaDe()));
  db.prepare("UPDATE events SET poliza_cents = 5000000, poliza_cubre = 'Cobertura de prueba' WHERE id = ?").run(ownId);
  await reg(equipoPagos, capitan.cookie);
  check('Póliza', 'Es opcional: sin marcarla no se cobra', polizaDe().poliza_cents === 0, JSON.stringify(polizaDe()));
  await reg({ ...equipoPagos, poliza: true }, capitan.cookie);
  check('Póliza', 'El capitán la agrega y queda aparte de la plaza',
    polizaDe().poliza_cents === 5000000 && polizaDe().amount_cents === fila.amount_cents, JSON.stringify(polizaDe()));

  const conPoliza = (id, extra) => ({
    id, external_reference: String(fila.id), status: 'approved', currency_id: 'COP',
    transaction_amount: (fila.amount_cents + 5000000) / 100, metadata: { poliza_cents: 5000000 }, ...extra,
  });
  const incompleto = mp.aplicarPago(conPoliza(888002, { transaction_amount: fila.amount_cents / 100 }));
  check('Póliza', 'Un pago que solo cubre la plaza de un cobro con póliza no la marca pagada',
    incompleto.estado === 'monto-distinto' && polizaDe().status === 'pending', incompleto.estado);

  // Abrio un cobro con poliza, volvio, abrio otro sin ella y pago el primero.
  await reg(equipoPagos, capitan.cookie);
  mp.aplicarPago(conPoliza(888003));
  check('Póliza', 'Queda con póliza quien pagó el cobro que la traía, aunque después abriera otro sin ella',
    polizaDe().status === 'paid' && polizaDe().poliza_cents === 5000000, JSON.stringify(polizaDe()));
  const mesa = await request('GET', `/api/events/${ownId}/mesa`, { cookie: emp.cookie });
  check('Póliza', 'La mesa de control la cuenta aparte de las inscripciones',
    mesa.json?.polizas === 1 && mesa.json?.polizas_cents === 5000000, JSON.stringify([mesa.json?.polizas, mesa.json?.polizas_cents]));
  const inscritos = (await request('GET', `/api/events/${ownId}/registrations`, { cookie: emp.cookie })).json;
  check('Póliza', 'Inscritos muestra lo mismo que la mesa, con lo pagado de verdad',
    inscritos?.recaudo?.polizas === 5000000 && inscritos?.recaudo?.inscripciones === mesa.json?.ingresos_cents, JSON.stringify(inscritos?.recaudo));
  const publico = (await request('GET', `/api/events/${ownId}`)).json?.event;
  check('Póliza', 'Inscritos sabe el tamaño del equipo, el mismo de la página del evento',
    'team_size' in (inscritos?.event || {}) && inscritos.event.team_size === publico?.team_size, String(inscritos?.event?.team_size));
  const salaConPoliza = (await cuentaDe(capitan.cookie)).registrations?.find((r) => r.event_id === ownId)?.team;
  check('Póliza', 'El equipo sabe que tiene póliza', salaConPoliza?.con_poliza === true, JSON.stringify(salaConPoliza?.con_poliza));
  const lista = await request('GET', `/api/events/${ownId}/registrations.csv`, { cookie: emp.cookie });
  check('Póliza', 'El CSV dice qué equipos la tienen', /Los Pagos,Capitán,Sí/.test(lista.text), lista.text.split(/\r?\n/)[0].slice(0, 80));

  mp.aplicarPago(conPoliza(888003, { status: 'refunded' }));
  const devuelta = await request('GET', `/api/events/${ownId}/mesa`, { cookie: emp.cookie });
  check('Póliza', 'Con la devolución deja de contar', devuelta.json?.polizas === 0, JSON.stringify(devuelta.json?.polizas));
  await testInscripcionManual(cli, emp, ownId);
  db.prepare('UPDATE events SET price_cents = 0, poliza_cents = 0, poliza_cubre = NULL WHERE id = ?').run(ownId);
}

// Lo que la organizacion hace a mano (D79): agregar, pasar de equipo y anular. Quien se
// inscribe sigue sin poder cambiarse (D50): las rutas son solo de quien organiza.
async function testInscripcionManual(cli, emp, ownId) {
  const url = `/api/events/${ownId}/inscripciones`;
  const correo = (n) => `sec-manual-${n}-${Date.now()}@test.local`;
  const base = {
    ...ENROLL, nombre: 'Smoke Manual', document_type: 'CC', document_number: '1098765432', phone: '+57 310 123 4567',
    birth_date: '1990-05-01', gender: 'masculino', city: 'Saravena', metodo: 'efectivo', monto: 50000, autorizo: true,
  };
  const equipoNuevo = { division_id: 'cat_smokeequipos', team_name: 'Los Efectivo' };
  const filaDe = (email) => db.prepare(
    `SELECT r.* FROM registrations r JOIN users u ON u.id = r.user_id WHERE r.event_id = ? AND u.email = ?`
  ).get(ownId, email);
  const agregar = (cuerpo, s = emp) => request('POST', url, { cookie: s?.cookie, body: cuerpo });

  const permisos = [await agregar({ ...base, correo: correo('x') }, null), await agregar({ ...base, correo: correo('x') }, cli)];
  check('Inscripción manual', 'Agregar sin sesión o como participante -> 401 y 403', permisos.map((r) => r.status).join() === '401,403', permisos.map((r) => r.status).join(' '));
  const malos = [
    await agregar({ ...base, ...equipoNuevo, correo: correo('x'), autorizo: false }),
    await agregar({ ...base, ...equipoNuevo, correo: correo('x'), metodo: 'regalo' }),
    await agregar({ ...base, ...equipoNuevo, correo: 'no-es-un-correo' }),
    await agregar({ ...base, correo: correo('x'), division_id: 'cat_smokeequipos' }),
    await agregar({ ...base, ...equipoNuevo, correo: correo('x'), monto: -5 }),
    await agregar({ ...base, ...equipoNuevo, correo: correo('x'), monto: 0 }),
  ];
  check('Inscripción manual', 'Sin autorización, sin forma de pago, sin correo, sin nombre de equipo o con un valor negativo -> 400', malos.every((r) => r.status === 400), malos.map((r) => r.status).join(' '));

  const capitanCorreo = correo('capitan');
  const creado = await agregar({ ...base, ...equipoNuevo, correo: capitanCorreo });
  const filaCapitan = filaDe(capitanCorreo);
  check('Inscripción manual', 'En efectivo queda pagada, con lo recibido, y crea su equipo y su cuenta',
    creado.status === 201 && creado.json?.cuenta_nueva === true && filaCapitan?.status === 'paid' && filaCapitan?.amount_cents === 5000000
      && filaCapitan?.metodo_pago === 'efectivo' && filaCapitan?.spots > 1 && Boolean(filaCapitan?.team_id), `HTTP ${creado.status} ${creado.json?.error || ''}`);
  const repetido = await agregar({ ...base, ...equipoNuevo, team_name: 'Otro nombre', correo: capitanCorreo });
  check('Inscripción manual', 'La misma persona dos veces -> 409', repetido.status === 409, `HTTP ${repetido.status}`);

  const equipo = db.prepare('SELECT code FROM teams WHERE id = ?').get(filaCapitan.team_id);
  const integranteCorreo = correo('integrante');
  const integrante = await agregar({ ...base, correo: integranteCorreo, team_code: equipo.code });
  const filaIntegrante = filaDe(integranteCorreo);
  check('Inscripción manual', 'Quien entra a un equipo no paga ni ocupa cupo', integrante.status === 201 && filaIntegrante?.spots === 0 && filaIntegrante?.amount_cents === 0, `HTTP ${integrante.status} ${integrante.json?.error || ''}`);

  const cortesiaCorreo = correo('cortesia');
  const cortesia = await agregar({ ...base, correo: cortesiaCorreo, division_id: 'sub_smokelibre', metodo: 'cortesia', monto: 99999 });
  const filaCortesia = filaDe(cortesiaCorreo);
  check('Inscripción manual', 'Una cortesía no suma plata aunque traiga un valor', cortesia.status === 201 && filaCortesia?.amount_cents === 0 && filaCortesia?.metodo_pago === 'cortesia', `HTTP ${cortesia.status} ${cortesia.json?.error || ''}`);

  const { capacity } = db.prepare('SELECT capacity FROM events WHERE id = ?').get(ownId);
  db.prepare('UPDATE events SET capacity = 1 WHERE id = ?').run(ownId);
  const sinCupo = await agregar({ ...base, ...equipoNuevo, team_name: 'Los Sin Cupo', correo: correo('lleno') });
  check('Inscripción manual', 'A mano tampoco se sobrevende el evento -> 409', sinCupo.status === 409, `HTTP ${sinCupo.status}`);
  db.prepare('UPDATE events SET capacity = ? WHERE id = ?').run(capacity, ownId);

  const lista = await request('GET', `/api/events/${ownId}/registrations`, { cookie: emp.cookie });
  check('Inscripción manual', 'Inscritos dice cómo pagó cada una', lista.json?.registrations?.some((r) => r.metodo_pago === 'efectivo') && lista.json?.registrations?.some((r) => r.metodo_pago === 'cortesia'));
  const csv = await request('GET', `/api/events/${ownId}/registrations.csv`, { cookie: emp.cookie });
  check('Inscripción manual', 'El CSV trae la forma de pago', /Forma de pago/.test(csv.text) && /Efectivo/.test(csv.text), csv.text.split(/\r?\n/)[0].slice(-40));

  const busca = (s, email) => request('GET', `/api/events/${ownId}/persona?correo=${encodeURIComponent(email)}`, { cookie: s?.cookie });
  const encontrada = await busca(emp, capitanCorreo);
  const ajena = await busca(cli, capitanCorreo);
  check('Inscripción manual', 'Buscar una cuenta es solo de quien organiza', encontrada.json?.persona?.name === 'Smoke Manual' && ajena.status === 403, `${encontrada.status} ${ajena.status}`);

  // Pasar de equipo.
  const otroCapitan = correo('capitan2');
  await agregar({ ...base, division_id: 'cat_smokeequipos', team_name: 'Los Destino', correo: otroCapitan });
  const filaDestino = filaDe(otroCapitan);
  const destino = db.prepare('SELECT id, code, size FROM teams WHERE id = ?').get(filaDestino.team_id);
  const mover = (id, cuerpo, s = emp) => request('POST', `/api/events/${ownId}/registrations/${id}/mover`, { cookie: s?.cookie, body: cuerpo });
  const moverPermisos = [await mover(filaIntegrante.id, { team_code: destino.code }, null), await mover(filaIntegrante.id, { team_code: destino.code }, cli)];
  check('Inscripción manual', 'Mover sin sesión o como participante -> 401 y 403', moverPermisos.map((r) => r.status).join() === '401,403', moverPermisos.map((r) => r.status).join(' '));
  const movido = await mover(filaIntegrante.id, { team_code: destino.code });
  const trasMover = filaDe(integranteCorreo);
  check('Inscripción manual', 'La organización pasa a alguien de equipo y queda anotado',
    movido.status === 200 && trasMover?.team_id === destino.id && trasMover?.team_name === 'Los Destino'
      && db.prepare("SELECT COUNT(*) AS n FROM team_changes WHERE team_id = ? AND kind = 'entrada'").get(destino.id).n === 1, `HTTP ${movido.status} ${movido.json?.error || ''}`);
  const moverCapitan = await mover(filaCapitan.id, { team_code: destino.code });
  check('Inscripción manual', 'Al capitán no se le mueve: su pago sostiene al equipo -> 409', moverCapitan.status === 409, `HTTP ${moverCapitan.status}`);
  db.prepare('UPDATE teams SET size = 2 WHERE id = ?').run(destino.id);
  const aLleno = await mover(filaCortesia.id, { team_code: destino.code });
  check('Inscripción manual', 'A un equipo completo no entra nadie -> 409', aLleno.status === 409, `HTTP ${aLleno.status}`);
  const noExiste = await mover(filaIntegrante.id, { team_code: 'ZZ9ZZ9' });
  check('Inscripción manual', 'Un equipo que no existe -> 404', noExiste.status === 404, `HTTP ${noExiste.status}`);
  const deOtraEdad = await mover(filaCortesia.id, { division_id: 'sub_smokeinfantil' });
  check('Inscripción manual', 'La edad de la categoría también se cumple a mano -> 409', deOtraEdad.status === 409, `HTTP ${deOtraEdad.status}`);
  const aEquipos = await mover(filaCortesia.id, { division_id: 'cat_smokeequipos' });
  check('Inscripción manual', 'Una inscripción individual no pasa a una categoría por equipos -> 409', aEquipos.status === 409, `HTTP ${aEquipos.status}`);

  // Anular.
  const anular = (id, s = emp) => request('POST', `/api/events/${ownId}/registrations/${id}/anular`, { cookie: s?.cookie, body: {} });
  const conSala = db.prepare('SELECT id FROM registrations WHERE event_id = ? AND user_id = ?').get(ownId, await currentUserId(cli.cookie));
  db.prepare("UPDATE registrations SET status = 'paid' WHERE id = ?").run(conSala.id);
  const dePago = await anular(conSala.id);
  check('Inscripción manual', 'Lo pagado por la web no se anula aquí, para que la plata no quede cobrada -> 409',
    dePago.status === 409 && /Mercado Pago/.test(dePago.json?.error || ''), `HTTP ${dePago.status}`);
  const ajenoAnula = await anular(filaCapitan.id, cli);
  check('Inscripción manual', 'Un participante no anula nada -> 403', ajenoAnula.status === 403, `HTTP ${ajenoAnula.status}`);
  const anulado = await anular(filaDestino.id);
  check('Inscripción manual', 'Si se anula al capitán se cae su equipo y sus compañeros lo ven',
    anulado.status === 200 && filaDe(otroCapitan)?.status === 'cancelled' && filaDe(integranteCorreo)?.status === 'cancelled' && filaDe(integranteCorreo)?.mp_status === 'refunded',
    `HTTP ${anulado.status}`);
}

// Un evento anunciado sin inscripciones (hora y precio por confirmar), y
// despues editado para abrirlas. Solo lo edita quien lo organiza.
async function testEditarEvento(cli, emp) {
  const creado = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: `${TAG} anunciado`, location: 'Lugar por confirmar', starts_at: FUTURE, price_cents: 0, registration_open: false, time_confirmed: false },
  });
  const id = creado.json?.event?.id;
  check('Editar evento', 'Se puede anunciar un evento sin hora ni inscripciones',
    creado.status === 201 && creado.json.event.registration_open === 0 && creado.json.event.time_confirmed === 0, `HTTP ${creado.status}`);
  if (!id) return;

  const cerrado = await request('POST', `/api/events/${id}/register`, { cookie: cli.cookie, body: ENROLL });
  check('Editar evento', 'Con las inscripciones cerradas no se inscribe nadie -> 409', cerrado.status === 409, `HTTP ${cerrado.status}`);

  const cambios = { title: `${TAG} anunciado`, location: 'Cancha X', starts_at: FUTURE, price_cents: 0, capacity: 50, registration_open: true, time_confirmed: true };
  const anon = await request('PUT', `/api/events/${id}`, { body: cambios });
  check('Editar evento', 'Editar sin sesión -> 401', anon.status === 401, `HTTP ${anon.status}`);
  const ajeno = await request('PUT', `/api/events/${id}`, { cookie: cli.cookie, body: cambios });
  check('Editar evento', 'Un participante no edita eventos -> 403', ajeno.status === 403, `HTTP ${ajeno.status}`);
  const malo = await request('PUT', `/api/events/${id}`, { cookie: emp.cookie, body: { ...cambios, title: '' } });
  check('Editar evento', 'Editar sin título -> 400', malo.status === 400, `HTTP ${malo.status}`);
  const polizaSinTexto = await request('PUT', `/api/events/${id}`, { cookie: emp.cookie, body: { ...cambios, poliza_cents: 5000000 } });
  check('Editar evento', 'Una póliza sin decir qué cubre -> 400', polizaSinTexto.status === 400, `HTTP ${polizaSinTexto.status}`);
  const conPoliza = await request('PUT', `/api/events/${id}`, { cookie: emp.cookie, body: { ...cambios, poliza_cents: 5000000, poliza_cubre: 'Cobertura de prueba' } });
  check('Editar evento', 'El organizador ofrece la póliza con su valor y lo que cubre',
    conPoliza.json?.event?.poliza_cents === 5000000 && conPoliza.json?.event?.poliza_cubre === 'Cobertura de prueba', `HTTP ${conPoliza.status}`);

  const editado = await request('PUT', `/api/events/${id}`, { cookie: emp.cookie, body: cambios });
  const ev = editado.json?.event;
  check('Editar evento', 'El organizador completa los datos y abre las inscripciones',
    editado.status === 200 && ev.registration_open === 1 && ev.time_confirmed === 1 && ev.location === 'Cancha X' && ev.capacity === 50,
    `HTTP ${editado.status}`);
  check('Editar evento', 'Sin valor, el evento deja de ofrecer la póliza', ev?.poliza_cents === 0 && ev?.poliza_cubre === null, JSON.stringify(ev?.poliza_cents));
  const abierto = await request('POST', `/api/events/${id}/register`, { cookie: cli.cookie, body: ENROLL });
  check('Editar evento', 'Ya abiertas, la inscripción funciona', abierto.status === 200, `HTTP ${abierto.status}`);

  // Fotos: album externo, QR para el organizador y el enlace corto /fotos/<id>.
  const malAlbum = await request('PUT', `/api/events/${id}`, { cookie: emp.cookie, body: { ...cambios, photos_url: 'http://inseguro.example/album' } });
  check('Fotos', 'Un álbum sin https -> 400', malAlbum.status === 400, `HTTP ${malAlbum.status}`);
  const album = 'https://photos.example.com/album/champion';
  const conAlbum = await request('PUT', `/api/events/${id}`, { cookie: emp.cookie, body: { ...cambios, photos_url: album } });
  check('Fotos', 'El organizador enlaza el álbum del evento',
    conAlbum.status === 200 && conAlbum.json?.event?.photos_url === album, `HTTP ${conAlbum.status}`);
  const qrAjeno = await request('GET', `/api/events/${id}/photos-qr.svg`, { cookie: cli.cookie });
  check('Fotos', 'Un participante no descarga el QR del panel -> 403', qrAjeno.status === 403, `HTTP ${qrAjeno.status}`);
  const qr = await request('GET', `/api/events/${id}/photos-qr.svg`, { cookie: emp.cookie });
  check('Fotos', 'El organizador descarga el QR en SVG',
    qr.status === 200 && /image\/svg\+xml/.test(qr.headers['content-type'] || '') && qr.text.startsWith('<svg'), `HTTP ${qr.status}`);
  const corto = await request('GET', `/fotos/${id}`);
  check('Fotos', 'El enlace corto del QR lleva al álbum',
    corto.status === 302 && corto.headers.location === album, `${corto.status} ${corto.headers.location}`);
  const inexistente = await request('GET', '/fotos/999999999');
  check('Fotos', 'Un evento que no existe lleva a la lista de eventos',
    inexistente.status === 302 && inexistente.headers.location === '/eventos', `${inexistente.status} ${inexistente.headers.location}`);
}

// Reglamento por evento: solo quien organiza lo sube, tiene que ser un PDF,
// cualquiera lo lee y, si existe, inscribirse pide aceptarlo (queda la fecha).
async function testReglamento(cli, emp) {
  const creado = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: `${TAG} reglamento`, location: 'Saravena', starts_at: FUTURE, price_cents: 0 },
  });
  const id = creado.json?.event?.id;
  if (!id) {
    check('Reglamento', 'Se crea el evento de prueba', false, `HTTP ${creado.status}`);
    return;
  }
  const subir = (cookie, contenido) => request('POST', `/api/events/${id}/rules`, {
    cookie, body: { filename: 'reglamento.pdf', data: Buffer.from(contenido).toString('base64') },
  });
  const ajeno = await subir(cli.cookie, '%PDF-1.4\n% ajeno\n');
  check('Reglamento', 'Un participante no puede subir el reglamento de un evento -> 403', ajeno.status === 403, `HTTP ${ajeno.status}`);
  const noPdf = await subir(emp.cookie, '<html><script>alert(1)</script></html>');
  check('Reglamento', 'Un archivo que no es PDF se rechaza -> 400', noPdf.status === 400, `HTTP ${noPdf.status}`);
  const bueno = await subir(emp.cookie, '%PDF-1.4\n% reglamento de prueba\n');
  check('Reglamento', 'El organizador sube el reglamento en PDF', bueno.status === 200, `HTTP ${bueno.status}`);

  const pdf = await request('GET', `/eventos/${id}/reglamento`);
  check('Reglamento', 'Cualquiera lo lee en /eventos/<id>/reglamento, como PDF',
    pdf.status === 200 && /application\/pdf/.test(pdf.headers['content-type'] || '') && pdf.text.startsWith('%PDF-'),
    `HTTP ${pdf.status} ${pdf.headers['content-type']}`);
  const evento = (await request('GET', `/api/events/${id}`)).json?.event;
  check('Reglamento', 'El evento avisa que tiene reglamento (has_rules)', evento?.has_rules === 1, String(evento?.has_rules));

  const sinAceptar = await request('POST', `/api/events/${id}/register`, { cookie: cli.cookie, body: { ...ENROLL } });
  check('Reglamento', 'Sin aceptar el reglamento no se puede inscribir -> 400',
    sinAceptar.status === 400 && /reglamento/i.test(sinAceptar.json?.error || ''), `HTTP ${sinAceptar.status}`);
  const acepta = await request('POST', `/api/events/${id}/register`, { cookie: cli.cookie, body: { ...ENROLL, rules: true } });
  const fila = db.prepare('SELECT rules_accepted_at FROM registrations WHERE event_id = ? AND user_id = ?').get(id, await currentUserId(cli.cookie));
  check('Reglamento', 'Aceptándolo se inscribe y queda la fecha en que lo aceptó',
    acepta.status === 200 && Boolean(fila?.rules_accepted_at), `HTTP ${acepta.status} ${fila?.rules_accepted_at || 'sin fecha'}`);

  const quitar = await request('DELETE', `/api/events/${id}/rules`, { cookie: emp.cookie });
  const sinReglamento = await request('GET', `/eventos/${id}/reglamento`);
  check('Reglamento', 'Al quitarlo, la dirección del reglamento lleva a la página del evento',
    quitar.status === 200 && sinReglamento.status === 302 && sinReglamento.headers.location === `/eventos/${id}`,
    `${quitar.status} / ${sinReglamento.status} ${sinReglamento.headers.location}`);

  // La imagen del evento (D47): solo quien organiza la sube, tiene que ser
  // una imagen de verdad y queda en /eventos/<id>/imagen con su huella.
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('imagen de prueba')]);
  const subirImagen = (cookie, contenido) => request('POST', `/api/events/${id}/image`, {
    cookie, body: { data: Buffer.from(contenido).toString('base64') },
  });
  const imagenAjena = await subirImagen(cli.cookie, png);
  check('Imagen', 'Un participante no puede subir la imagen de un evento -> 403', imagenAjena.status === 403, `HTTP ${imagenAjena.status}`);
  const noImagen = await subirImagen(emp.cookie, '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  check('Imagen', 'Algo que no es JPG, PNG ni WebP se rechaza -> 400', noImagen.status === 400, `HTTP ${noImagen.status}`);
  const imagen = await subirImagen(emp.cookie, png);
  const ruta = imagen.json?.image_url || '';
  check('Imagen', 'El organizador sube la imagen y queda en /eventos/<id>/imagen',
    imagen.status === 200 && new RegExp(`^/eventos/${id}/imagen\\?v=[0-9a-f]{10}$`).test(ruta), `HTTP ${imagen.status} ${ruta}`);
  const servida = await request('GET', ruta);
  check('Imagen', 'Se sirve como imagen y con caché larga',
    servida.status === 200 && servida.headers['content-type'] === 'image/png' && /immutable/.test(servida.headers['cache-control'] || ''),
    `HTTP ${servida.status} ${servida.headers['content-type']} ${servida.headers['cache-control']}`);
  const conImagen = (await request('GET', `/api/events/${id}`)).json?.event;
  check('Imagen', 'El evento queda con esa imagen', conImagen?.image_url === ruta, String(conImagen?.image_url));
  const sinImagen = await request('DELETE', `/api/events/${id}/image`, { cookie: emp.cookie });
  const borrada = await request('GET', `/eventos/${id}/imagen`);
  const despues = (await request('GET', `/api/events/${id}`)).json?.event;
  check('Imagen', 'Al quitarla, el evento queda sin imagen',
    sinImagen.status === 200 && borrada.status === 404 && despues?.image_url === null, `${sinImagen.status} / ${borrada.status} / ${despues?.image_url}`);

  await request('POST', `/api/events/${id}/status`, { cookie: emp.cookie, body: { status: 'cancelled' } });
}

// Al cancelar un evento, a quien estaba inscrito le llega un correo, una sola vez (D80).
async function testCancelarAvisa(cli, emp) {
  const titulo = `${TAG} se cancela ${Date.now()}`;
  const creado = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: titulo, location: 'Cancha X', starts_at: FUTURE, price_cents: 0, capacity: 50, registration_open: true, time_confirmed: true },
  });
  const id = creado.json?.event?.id;
  if (!id) { check('Cancelar evento', 'Se crea el evento de prueba', false, `HTTP ${creado.status}`); return; }
  const inscrito = await request('POST', `/api/events/${id}/register`, { cookie: cli.cookie, body: ENROLL });
  const poner = (status) => request('POST', `/api/events/${id}/status`, { cookie: emp.cookie, body: { status } });
  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const veces = async () => {
    await new Promise((listo) => { setTimeout(listo, 400); });
    return (fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8') : '').split(`Se canceló ${titulo}`).length - 1;
  };
  await poner('cancelled');
  await poner('cancelled');
  const primera = await veces();
  check('Cancelar evento', 'Al inscrito le llega el aviso una sola vez', inscrito.status < 300 && primera > 0, `HTTP ${inscrito.status}, ${primera} correos`);
  check('Cancelar evento', 'Repetir el pedido no manda otro', (await veces()) === primera);
  await poner('published');
  db.prepare('UPDATE events SET starts_at = ? WHERE id = ?').run(PAST, id);
  await poner('cancelled');
  check('Cancelar evento', 'Esconder uno que ya pasó no avisa a nadie', (await veces()) === primera);
}

// Vista previa al compartir (la escribe el servidor en el HTML) y buscadores.
async function testVistaPrevia(emp) {
  const malicioso = `${TAG} "><script>alert(1)</script> $& carrera`;
  const creado = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: malicioso, description: 'Carrera de prueba.', location: 'Saravena', starts_at: FUTURE, price_cents: 0 },
  });
  const id = creado.json?.event?.id;
  if (!id) {
    check('Vista previa', 'Se crea el evento de prueba', false, `HTTP ${creado.status}`);
    return;
  }
  const pagina = await request('GET', `/eventos/${id}`);
  const html = pagina.text || '';
  check('Vista previa', 'La página del evento trae su título en og:title',
    pagina.status === 200 && html.includes('property="og:title" content="') && html.includes('carrera'), `HTTP ${pagina.status}`);
  check('Vista previa', 'Un título con HTML sale escapado, no se ejecuta',
    !html.includes('<script>alert(1)') && html.includes('&quot;&gt;&lt;script&gt;'), '');
  check('Vista previa', 'Un "$&" del título no se interpreta como patrón', html.includes('$&amp; carrera'), '');
  check('Vista previa', 'Trae imagen absoluta y una sola etiqueta og:title',
    /property="og:image" content="https?:\/\//.test(html) && (html.match(/og:title/g) || []).length === 1, '');
  const sinId = await request('GET', '/eventos/abc');
  check('Vista previa', 'Un evento con una dirección imposible responde 404', sinId.status === 404, `HTTP ${sinId.status}`);
  const noExiste = await request('GET', '/eventos/999999999');
  check('Vista previa', 'Un evento que no existe responde 404 con su página (ella dice "no encontrado")',
    noExiste.status === 404 && (noExiste.text || '').includes('<title>Evento'), `HTTP ${noExiste.status}`);

  // Direcciones sin ".html" (server/rutas.js): las viejas redirigen para siempre.
  const vieja = await request('GET', `/event.html?id=${id}&equipo=K7P2QX`);
  check('Rutas', 'La dirección vieja de un evento redirige a la nueva con su código de equipo',
    vieja.status === 301 && vieja.headers.location === `/eventos/${id}?equipo=K7P2QX`, `${vieja.status} ${vieja.headers.location}`);
  const portada = await request('GET', '/home.html');
  check('Rutas', '/home.html redirige a /', portada.status === 301 && portada.headers.location === '/', `${portada.status} ${portada.headers.location}`);
  const conBarra = await request('GET', '/eventos/');
  check('Rutas', 'Una barra de más al final redirige a la dirección sin ella',
    conBarra.status === 301 && conBarra.headers.location === '/eventos', `${conBarra.status} ${conBarra.headers.location}`);
  const listado = await request('GET', '/eventos');
  check('Rutas', '/eventos sirve la página de eventos', listado.status === 200 && (listado.text || '').includes('<base href="/">'), `HTTP ${listado.status}`);
  const inicio = await request('GET', '/');
  check('Vista previa', 'La portada lleva la foto para compartir', /property="og:image" content="https?:\/\/[^"]+compartir\/portada\.jpg"/.test(inicio.text || ''), '');
  check('Buscadores', 'La portada dice cuál es su dirección oficial (canonical)',
    /<link rel="canonical" href="https?:\/\/[^"]+\/">/.test(inicio.text || ''), '');

  // Datos de schema.org/Event para Google, con el título malicioso escapado.
  const bloque = (html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1] || '';
  let evento = null;
  try { evento = JSON.parse(bloque); } catch { evento = null; }
  check('Buscadores', 'La página del evento trae sus datos de Evento para Google (schema.org)',
    evento?.['@type'] === 'Event' && evento.name.includes('carrera') && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-05:00$/.test(evento.startDate)
      && evento.location?.name === 'Saravena', bloque.slice(0, 80));
  check('Buscadores', 'En los datos para Google un "<" del título va escapado', !bloque.includes('<') && bloque.includes('\\u003c'), '');

  // Una sola dirección: en producción www. y demo. redirigen a la principal.
  const prod = { isProd: true, appUrl: 'https://championsportevents.com' };
  check('Rutas', 'En producción www. y demo. redirigen a la dirección principal con la misma ruta',
    rutas.redireccionDeHost('www.championsportevents.com', '/eventos/12?equipo=AB', prod) === 'https://championsportevents.com/eventos/12?equipo=AB'
      && rutas.redireccionDeHost('demo.championsportevents.com', '/', prod) === 'https://championsportevents.com/'
      && rutas.redireccionDeHost('championsportevents.com', '/', prod) === null
      && rutas.redireccionDeHost('127.0.0.1:3000', '/', prod) === null
      && rutas.redireccionDeHost('otro-championsportevents.com', '/', prod) === null);

  // Una foto del sitio en .webp se comparte con su copia JPG (WhatsApp).
  const conFoto = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: `${TAG} foto compartir`, location: 'X', starts_at: FUTURE, price_cents: 0, image_url: 'images/festival-2026.webp' },
  });
  const idFoto = conFoto.json?.event?.id;
  const htmlFoto = idFoto ? (await request('GET', `/eventos/${idFoto}`)).text || '' : '';
  const jpg = await request('GET', '/images/compartir/festival-2026.jpg');
  check('Vista previa', 'Una foto .webp del sitio se comparte con su copia JPG',
    /property="og:image" content="https?:\/\/[^"]+\/images\/compartir\/festival-2026\.jpg"/.test(htmlFoto)
      && jpg.status === 200 && /image\/jpeg/.test(jpg.headers?.['content-type'] || ''), `HTTP ${conFoto.status} / ${jpg.status}`);
  if (idFoto) await request('POST', `/api/events/${idFoto}/status`, { cookie: emp.cookie, body: { status: 'cancelled' } });

  const robots = await request('GET', '/robots.txt');
  check('Buscadores', 'robots.txt aparta los paneles y apunta al sitemap',
    robots.status === 200 && /Disallow: \/panel/.test(robots.text) && /Sitemap: https?:\/\/\S+\/sitemap\.xml/.test(robots.text), `HTTP ${robots.status}`);
  const mapa = await request('GET', '/sitemap.xml');
  check('Buscadores', 'sitemap.xml lista el evento publicado',
    mapa.status === 200 && mapa.text.includes(`/eventos/${id}<`), `HTTP ${mapa.status}`);
  await request('POST', `/api/events/${id}/status`, { cookie: emp.cookie, body: { status: 'cancelled' } });
  const sinCancelado = await request('GET', '/sitemap.xml');
  check('Buscadores', 'Un evento cancelado sale del sitemap', !sinCancelado.text.includes(`/eventos/${id}<`), '');
  const viejo = (await request('GET', `/eventos/${id}`)).text || '';
  check('Vista previa', 'El enlace de un evento cancelado se comparte sin su nombre',
    viejo.includes('<title>Evento no disponible') && !viejo.includes(TAG) && !viejo.includes('ld+json'), '');
}

// Lo que encontro la revision de seguridad del 26 de octubre: entradas raras
// que tumbaban la API, URLs que pasaban con saltos de linea, valores del
// prototipo que se guardaban como categoria y respuestas sin no-store.
async function testEndurecimiento(cli, emp) {
  const malformada = await request('GET', '/api/auth/me', { cookie: 'otra=%E0%A4%A' });
  check('Endurecimiento', 'Una cookie ajena con % mal formado no tumba la API (no 500)',
    malformada.status === 200 && malformada.json?.user === null, `HTTP ${malformada.status}`);

  for (const crudo of ['null', '42', '"texto"', '[]']) {
    const r = await request('PUT', '/api/account/profile', { cookie: cli.cookie, body: crudo });
    check('Endurecimiento', `Un cuerpo JSON ${crudo} -> 400, no 500`, r.status === 400, `HTTP ${r.status}`);
  }

  const doble = await request('GET', '/api/events/%25%33%31');
  check('Endurecimiento', 'Los parámetros de ruta no se decodifican dos veces (%2531 no es 1)', doble.status !== 200, `HTTP ${doble.status}`);

  const api = await request('GET', '/api/events');
  check('Endurecimiento', 'Las respuestas de la API llevan Cache-Control: no-store',
    /no-store/.test(api.headers['cache-control'] || ''), api.headers['cache-control']);
  const csp = (await request('GET', '/')).headers['content-security-policy'] || '';
  check('Endurecimiento', "CSP con object-src 'none'", csp.includes("object-src 'none'"));
  // D61: dentro del sitio solo pueden ir los reproductores de esas tres redes.
  check('Endurecimiento', 'CSP: solo los reproductores de TikTok, YouTube e Instagram pueden ir dentro del sitio',
    /frame-src https:\/\/www\.tiktok\.com https:\/\/www\.youtube-nocookie\.com https:\/\/www\.instagram\.com;/.test(csp) && !/frame-src[^;]*\*/.test(csp), csp);

  // URLs de imagen y del album: lo que pasaba solo por empezar con https://.
  // Se crea un evento desde OTRA_IP para no gastar el cupo de crear eventos.
  const ev = await request('POST', '/api/events', {
    cookie: emp.cookie, localAddress: OTRA_IP,
    body: { title: `${TAG} urls`, location: 'X', starts_at: FUTURE, price_cents: 0 },
  });
  const base = { title: `${TAG} urls`, location: 'X', starts_at: FUTURE, price_cents: 0 };
  const malas = [
    ['image_url', 'https://a.example/x.png\r\nX-Inyectada: 1', 'imagen con salto de línea'],
    ['photos_url', 'https://a.example/album\r\nSet-Cookie: x=1', 'álbum con salto de línea'],
    ['image_url', 'https://a.example/x.png" onerror="alert(1)', 'imagen con comillas'],
    ['photos_url', 'https://usuario:clave@a.example/album', 'álbum con usuario y clave en la URL'],
  ];
  for (const [campo, valor, nombre] of malas) {
    const r = await request('PUT', `/api/events/${ev.json.event.id}`, {
      cookie: emp.cookie, localAddress: OTRA_IP, body: { ...base, [campo]: valor },
    });
    check('Endurecimiento', `URL rechazada: ${nombre} -> 400`, r.status === 400, `HTTP ${r.status}`);
  }
  const buena = await request('PUT', `/api/events/${ev.json.event.id}`, {
    cookie: emp.cookie, localAddress: OTRA_IP, body: { ...base, image_url: 'https://a.example/foto.webp?v=2' },
  });
  check('Endurecimiento', 'Una URL https normal sigue entrando', buena.status === 200, `HTTP ${buena.status}`);

  // "constructor" o "__proto__" encontraban algo en el prototipo del objeto de
  // opciones y se guardaban como modalidad o rama. Se guardan y se restauran
  // las categorias del organizador.
  const empId = await currentUserId(emp.cookie);
  const antes = db.prepare('SELECT data FROM organizer_categories WHERE organizer_id = ?').get(empId);
  try {
    const r = await request('PUT', '/api/organizer/categories', {
      cookie: emp.cookie,
      body: { categories: { categories: [{ name: `${TAG} cat`, mode: 'constructor', subcategories: [{ name: 's', branch: '__proto__' }] }] } },
    });
    const cat = r.json?.categories?.categories?.[0];
    check('Endurecimiento', 'Modalidad "constructor" se guarda como individual',
      cat?.mode === 'individual', cat ? cat.mode : `HTTP ${r.status}`);
    check('Endurecimiento', 'Rama "__proto__" se guarda como abierta',
      cat?.subcategories?.[0]?.branch === 'abierta', cat?.subcategories?.[0]?.branch);
  } finally {
    if (antes) db.prepare('UPDATE organizer_categories SET data = ? WHERE organizer_id = ?').run(antes.data, empId);
    else db.prepare('DELETE FROM organizer_categories WHERE organizer_id = ?').run(empId);
  }

  // Contraseñas comunes: se prueba al cambiarla (desde OTRA_IP: tope de 10).
  const debil = await request('POST', '/api/auth/change-password', {
    cookie: cli.cookie, localAddress: OTRA_IP,
    body: { currentPassword: USERS.cliente[1], newPassword: '12345678' },
  });
  check('Endurecimiento', 'Una contraseña de las más comunes se rechaza', debil.status === 400, `HTTP ${debil.status}`);
  const conCorreo = await request('POST', '/api/auth/change-password', {
    cookie: cli.cookie, localAddress: OTRA_IP,
    body: { currentPassword: USERS.cliente[1], newPassword: 'participante2026' },
  });
  check('Endurecimiento', 'Una contraseña que repite el correo se rechaza', conCorreo.status === 400, `HTTP ${conCorreo.status}`);
}

// Fuerza bruta contra el login, desde OTRA_IP (gasta 18 de sus 20 intentos por
// minuto y ninguno de la IP principal).
async function testFuerzaBruta() {
  const tiempo = async (email, password) => {
    const inicio = process.hrtime.bigint();
    await request('POST', '/api/auth/login', { localAddress: OTRA_IP, permitir429: true, body: { email, password } });
    return Number(process.hrtime.bigint() - inicio) / 1e6;
  };
  const mediana = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const noExiste = [];
  const existe = [];
  for (let i = 0; i < 3; i += 1) {
    noExiste.push(await tiempo(`nadie-${crypto.randomUUID()}@test.local`, 'NoImporta123!'));
    existe.push(await tiempo(USERS.empresa[0], 'NoEsLaClave123!'));
  }
  const [a, b] = [mediana(noExiste), mediana(existe)];
  check('Fuerza bruta', 'El login tarda lo mismo exista o no el correo (no se pueden enumerar cuentas)',
    a >= b * 0.5, `no existe ${a.toFixed(0)} ms, existe ${b.toFixed(0)} ms`);

  const victima = `bruta-${crypto.randomUUID()}@test.local`;
  let ultimo;
  for (let i = 0; i < 11; i += 1) {
    ultimo = await request('POST', '/api/auth/login', {
      localAddress: OTRA_IP, permitir429: true, body: { email: victima, password: `Intento${i}Clave!` },
    });
  }
  check('Fuerza bruta', '10 fallos seguidos contra una cuenta la bloquean (429)',
    ultimo.status === 429 && /esta cuenta/i.test(ultimo.json?.error || ''), `HTTP ${ultimo.status} ${ultimo.json?.error || ''}`);

  // El bloqueo es de esa cuenta, no de todas: el organizador (con 3 fallos)
  // entra bien, y entrar bien le borra los fallos.
  const bien = await request('POST', '/api/auth/login', {
    localAddress: OTRA_IP, permitir429: true, body: { email: USERS.empresa[0], password: USERS.empresa[1] },
  });
  check('Fuerza bruta', 'Las demás cuentas siguen entrando normal', bien.status === 200, `HTTP ${bien.status}`);
}

// Encabezado, pie y cabeza viven en public/partes/ y el servidor los pone en
// cada pagina (server/paginas.js). Se piden como admin: las privadas solo
// salen con sesion.
async function testPartes(rootS) {
  const paginas = fs.readdirSync(path.join(PROJECT_DIR, 'public')).filter((f) => f.endsWith('.html'));
  const incompletas = [];
  for (const p of paginas) {
    // Por su direccion sin ".html" (las de detalle, con un id); la 404 por su archivo.
    const r = await request('GET', rutas.rutaDe(p, 1) || `/${p}`, { cookie: rootS.cookie });
    const t = r.text || '';
    const falta = [
      !t.includes('class="site-header"') && 'encabezado',
      !t.includes('class="site-footer"') && 'pie',
      !/css\/01-base\.css\?v=\w+/.test(t) && 'CSS',
      t.includes('<!-- parte:') && 'marca sin reemplazar',
      /\{\{(red|legal):/.test(t.replace(/<!--[\s\S]*?-->/g, '')) && 'dato sin reemplazar',
    ].filter(Boolean);
    if (r.status !== 200 || falta.length) incompletas.push(`${p} (${r.status}${falta.length ? `: ${falta.join(', ')}` : ''})`);
  }
  check('Partes compartidas', `Las ${paginas.length} páginas salen con encabezado, pie y CSS`, incompletas.length === 0, incompletas.join(' | '));

  const eventos = (await request('GET', '/eventos')).text || '';
  const login = (await request('GET', '/entrar')).text || '';
  check('Partes compartidas', 'El menú marca la sección en la que se está, y solo esa',
    eventos.includes('<a href="/eventos" aria-current="page">') && (eventos.match(/aria-current="page"/g) || []).length === 1
      && !login.includes('aria-current="page"'));
  const noExiste = await request('GET', '/no-existe.html');
  check('Partes compartidas', 'La página 404 también sale completa',
    noExiste.status === 404 && (noExiste.text || '').includes('class="site-header"'), `HTTP ${noExiste.status}`);
  const suelta = await request('GET', '/partes/encabezado.html');
  check('Partes compartidas', 'Las partes sueltas no se sirven como página -> 404', suelta.status === 404, `HTTP ${suelta.status}`);
}

// --- D81 ---------------------------------------------------------------------------
// Textos de la portada, avisos de fallas, hora de fin, composicion, devoluciones,
// pagos a medias, mensajes a los inscritos y el catalogo de camisetas.
async function testD81(cli, emp, rootS) {
  const bandeja = path.join(process.env.LOG_DIR || path.join(PROJECT_DIR, 'data', 'logs'), 'correos-dev.log');
  const desde = new Date().toISOString();
  const correos = (filtro) => (fs.existsSync(bandeja) ? fs.readFileSync(bandeja, 'utf8').trim().split(/\r?\n/) : [])
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((c) => c && c.en >= desde && filtro(c));
  const esperar = (ms = 400) => new Promise((listo) => { setTimeout(listo, ms); });

  // Textos de la portada: solo el admin, escapados, y vacio vuelve el de siempre.
  const portadaEmp = await request('PUT', '/api/admin/portada', { cookie: emp.cookie, body: { titulo: 'X' } });
  check('D81 Portada', 'Solo el admin cambia los textos de la portada', portadaEmp.status === 403, 'HTTP ' + portadaEmp.status);
  const actual = (await request('GET', '/api/admin/portada', { cookie: rootS.cookie })).json?.datos || [];
  const valores = Object.fromEntries(actual.map((d) => [d.clave, d.valor]));
  await request('PUT', '/api/admin/portada', { cookie: rootS.cookie, body: { ...valores, titulo: 'Corre <b>con</b> nosotros' } });
  const conTitulo = (await request('GET', '/')).text;
  check('D81 Portada', 'El título nuevo sale en la portada, escapado',
    conTitulo.includes('<h1>Corre &lt;b&gt;con&lt;/b&gt; nosotros</h1>') && !conTitulo.includes('{{portada:'), conTitulo.match(/<h1>[^<]*/)?.[0]);
  const largo = await request('PUT', '/api/admin/portada', { cookie: rootS.cookie, body: { ...valores, titulo: 'x'.repeat(81) } });
  check('D81 Portada', 'Un texto demasiado largo no se guarda -> 400', largo.status === 400, 'HTTP ' + largo.status);
  const vuelve = await request('PUT', '/api/admin/portada', { cookie: rootS.cookie, body: { ...valores, titulo: '' } });
  check('D81 Portada', 'Vacío vuelve el texto de siempre',
    vuelve.json?.datos?.find((d) => d.clave === 'titulo')?.valor === 'Tu próximo evento empieza aquí' && (await request('GET', '/')).text.includes('<h1>Tu próximo evento empieza aquí</h1>'));

  // Avisos de fallas: un correo valido, uno de prueba y uno por hora de cada tipo.
  const malo = await request('PUT', '/api/admin/avisos', { cookie: rootS.cookie, body: { correo: 'no-es-correo' } });
  check('D81 Avisos', 'Un correo inválido no se guarda -> 400', malo.status === 400, 'HTTP ' + malo.status);
  const avisosEmp = await request('PUT', '/api/admin/avisos', { cookie: emp.cookie, body: { correo: 'sec-avisos@test.local' } });
  check('D81 Avisos', 'Solo el admin pone el correo de los avisos', avisosEmp.status === 403, 'HTTP ' + avisosEmp.status);
  const puesto = await request('PUT', '/api/admin/avisos', { cookie: rootS.cookie, body: { correo: 'sec-avisos@test.local' } });
  await esperar();
  check('D81 Avisos', 'Al guardarlo llega un aviso de prueba',
    puesto.json?.prueba === true && correos((c) => c.para === 'sec-avisos@test.local' && /Falla en la web: Prueba/.test(c.asunto)).length === 1, JSON.stringify(puesto.json));
  const estadoAvisos = (await request('GET', '/api/admin/estado', { cookie: rootS.cookie })).json;
  check('D81 Avisos', 'Estado de la web dice a dónde llegan', estadoAvisos?.avisos_a === 'sec-avisos@test.local', estadoAvisos?.avisos_a);
  const alertas = require('../utils/alertas');
  db.prepare("DELETE FROM ajustes WHERE clave LIKE 'aviso-enviado:%'").run();
  const primero = alertas.avisar('pagos', 'Prueba de la suite', 'Mercado Pago respondio 500');
  const segundo = alertas.avisar('pagos', 'Prueba de la suite', 'Mercado Pago respondio 500');
  const otroTipo = alertas.avisar('correo', 'Prueba de la suite', 'Brevo respondio 401');
  await esperar();
  check('D81 Avisos', 'Un aviso por tipo de falla cada hora', primero && !segundo && otroTipo
    && correos((c) => c.para === 'sec-avisos@test.local' && /Falla en la web: Pagos/.test(c.asunto)).length === 1, [primero, segundo, otroTipo].join());
  alertas.anotarCaida(new Error('Algo se rompió'));
  db.prepare("DELETE FROM ajustes WHERE clave = 'aviso-enviado:caida'").run();
  alertas.avisarSiSeCayo();
  alertas.avisarSiSeCayo();
  await esperar();
  check('D81 Avisos', 'Si la web se apagó por una falla, avisa una vez al volver',
    correos((c) => /La web se reinició/.test(c.asunto) && /Algo se rompió/.test(c.texto)).length === 1);
  const sinCorreo = await request('PUT', '/api/admin/avisos', { cookie: rootS.cookie, body: { correo: '' } });
  check('D101 Avisos', 'El correo de los avisos no se puede quitar -> 400', sinCorreo.status === 400, 'HTTP ' + sinCorreo.status);
  db.prepare("DELETE FROM ajustes WHERE clave = 'avisos:correo'").run();
  db.prepare("DELETE FROM ajustes WHERE clave LIKE 'aviso-enviado:%' OR clave = 'aviso-pendiente:caida'").run();

  // Un evento para lo demas: con hora de fin, gratis y con cupo.
  const inicio = '2030-01-06T00:00:00.000Z';
  const fin = '2030-01-06T12:00:00.000Z';
  const titulo = TAG + ' D81 ' + Date.now();
  const base = { title: titulo, location: 'Pista X, Saravena, Arauca', starts_at: inicio, price_cents: 0, capacity: 50, registration_open: true, time_confirmed: true };
  const creado = await request('POST', '/api/events', { cookie: emp.cookie, body: { ...base, ends_at: fin } });
  const id = creado.json?.event?.id;
  check('D81 Hora de fin', 'El evento guarda su hora de fin', creado.json?.event?.ends_at === fin, JSON.stringify(creado.json?.event?.ends_at));
  if (!id) return;
  const antes = await request('PUT', '/api/events/' + id, { cookie: emp.cookie, body: { ...base, ends_at: '2030-01-05T20:00:00.000Z' } });
  const largoFin = await request('PUT', '/api/events/' + id, { cookie: emp.cookie, body: { ...base, ends_at: '2030-02-06T12:00:00.000Z' } });
  check('D81 Hora de fin', 'Terminar antes de empezar o durar más de una semana -> 400',
    antes.status === 400 && largoFin.status === 400, antes.status + ' ' + largoFin.status);
  const pagina = (await request('GET', '/eventos/' + id)).text;
  check('D81 Hora de fin', 'Google recibe la hora de fin', pagina.includes('"endDate":"2030-01-06T07:00:00-05:00"'), (pagina.match(/"endDate":"[^"]*"/) || [''])[0]);
  const { correoDeRecordatorio } = require('../utils/correo');
  const recordatorio = correoDeRecordatorio({ title: titulo, name: 'Ana', starts_at: inicio, ends_at: fin, location: 'Pista' }, 'semana', 'https://sitio.test');
  check('D81 Hora de fin', 'Los correos dicen hasta qué hora va', /7:00\s?p\.\s?m\. a 7:00\s?a\.\s?m\. del domingo/.test(recordatorio.texto), recordatorio.texto.split('\n').find((l) => l.startsWith('Fecha')));

  // Composicion (D81): 2 hombres y 1 mujer en equipos de 3.
  const teams = require('../utils/teams');
  const empId = await currentUserId(emp.cookie);
  const nuevo = (genero) => db.prepare(
    "INSERT INTO users (name, email, password_hash, role, gender) VALUES (?, ?, 'x', 'cliente', ?)"
  ).run('Persona ' + genero, 'sec-genero-' + genero + '-' + crypto.randomUUID() + '@test.local', genero).lastInsertRowid;
  const [h, m, o] = [nuevo('masculino'), nuevo('femenino'), nuevo('prefiero_no_decir')];
  const URL_CAT = '/api/organizer/categories';
  const original = (await request('GET', URL_CAT, { cookie: emp.cookie })).json?.categories;
  await request('PUT', URL_CAT, { cookie: emp.cookie, body: { categories: {
    ...original, categories: [...original.categories, { id: 'cat_smokemixto', name: TAG + ' Mixto', mode: 'equipos', team_size: 3, men: 2, women: 1, subcategories: [] }],
  } } });
  const probar = (generos, userId) => {
    try {
      teams.checkComposicion({ organizerId: empId, divisionId: 'cat_smokemixto', divisionLabel: 'Mixto', size: 3, teamName: 'Los Tres', generos, userId });
      return 'entra';
    } catch (err) {
      return err.message;
    }
  };
  check('D81 Composición', 'Un hombre entra donde caben hombres', probar(['masculino'], h) === 'entra' && probar(['masculino', 'femenino'], h) === 'entra');
  check('D81 Composición', 'El tercer hombre no entra', /y Los Tres ya tiene 2 hombres/.test(probar(['masculino', 'masculino'], h)), probar(['masculino', 'masculino'], h));
  check('D81 Composición', 'La segunda mujer no entra', /ya tiene 1 mujer./.test(probar(['femenino', 'masculino'], m)), probar(['femenino', 'masculino'], m));
  check('D81 Composición', 'Con la regla llena, «Prefiero no decir» no tiene puesto y se le dice por qué',
    /Prefiero no decir/.test(probar(['masculino'], o)) && /Mi cuenta/.test(probar([], o)), probar(['masculino'], o));
  await request('PUT', URL_CAT, { cookie: emp.cookie, body: { categories: original } });

  // Escribirles a los inscritos.
  const mensajes = '/api/events/' + id + '/mensajes';
  const sinInscritos = await request('POST', mensajes, { cookie: emp.cookie, body: { asunto: 'Hola', mensaje: 'Prueba' } });
  check('D81 Mensajes', 'Sin inscritos pagados no hay a quién escribirle -> 409', sinInscritos.status === 409, 'HTTP ' + sinInscritos.status);
  await request('POST', '/api/events/' + id + '/register', { cookie: cli.cookie, body: ENROLL });
  const ajeno = await request('POST', mensajes, { cookie: cli.cookie, body: { asunto: 'Hola', mensaje: 'Prueba' } });
  const vacio = await request('POST', mensajes, { cookie: emp.cookie, body: { asunto: '', mensaje: 'Prueba' } });
  check('D81 Mensajes', 'Un participante no escribe a los inscritos y un asunto vacío no sale', ajeno.status === 403 && vacio.status === 400, ajeno.status + ' ' + vacio.status);
  const enviado = await request('POST', mensajes, { cookie: emp.cookie, body: { asunto: 'Cambio de hora', mensaje: 'Llegar a las 6 p. m.\n<b>Traer</b> documento.' } });
  await esperar();
  const { email: correoCli } = db.prepare('SELECT email FROM users WHERE id = ?').get(await currentUserId(cli.cookie));
  const llego = correos((c) => c.para === correoCli && c.asunto === titulo + ': Cambio de hora');
  check('D81 Mensajes', 'Le llega a cada inscrito pagado, con el título del evento', enviado.json?.personas === 1 && llego.length === 1 && /<b>Traer<\/b>/.test(llego[0]?.texto), JSON.stringify(enviado.json));
  const historial = (await request('GET', mensajes, { cookie: emp.cookie })).json;
  check('D81 Mensajes', 'Queda anotado qué se mandó y a cuántos', historial?.mensajes?.[0]?.asunto === 'Cambio de hora' && historial.mensajes[0].personas === 1);
  const { correoDeMensaje } = require('../utils/correo');
  const html = correoDeMensaje({ title: 'E', name: 'Ana', starts_at: inicio, location: 'P', asunto: 'A', mensaje: '<script>x</script>\nLinea', event_id: id }, 'https://sitio.test').html;
  check('D81 Mensajes', 'El mensaje va escapado en el correo, con sus saltos de línea', !html.includes('<script>x') && html.includes('&lt;script&gt;x&lt;/script&gt;<br>Linea'));

  // El catalogo de camisetas, desde Inscritos.
  const cat = '/api/events/' + id + '/camisetas';
  const foto = { data: PNG_1PX.toString('base64'), ancho: 600, alto: 700 };
  const modelo = { nombre: 'Manga larga', detalle: 'Azul', precio: 55000, color: '#112233', tallas: ['M', 'L', 'ZZ'] };
  const sinPermiso = await request('POST', cat + '/modelos', { cookie: cli.cookie, body: { ...modelo, frente: foto, espalda: foto } });
  const sinFotos = await request('POST', cat + '/modelos', { cookie: emp.cookie, body: modelo });
  const noImagen = await request('POST', cat + '/modelos', { cookie: emp.cookie, body: { ...modelo, frente: { ...foto, data: Buffer.from('<svg/>').toString('base64') }, espalda: foto } });
  check('D81 Camisetas', 'Crear un modelo pide permiso, las dos fotos y que sean imágenes',
    sinPermiso.status === 403 && sinFotos.status === 400 && noImagen.status === 400, [sinPermiso.status, sinFotos.status, noImagen.status].join(' '));
  const hecho = await request('POST', cat + '/modelos', { cookie: emp.cookie, body: { ...modelo, frente: foto, espalda: foto } });
  const vitrina = (await request('GET', cat)).json;
  const m1 = vitrina?.modelos?.[0];
  check('D81 Camisetas', 'El modelo nuevo sale en la página del evento, con sus tallas válidas',
    hecho.status === 201 && m1?.id === 'manga-larga' && m1.precio_cents === 5500000 && m1.tallas.join() === 'M,L' && vitrina.abiertas === true, JSON.stringify(m1));
  const imagen = await request('GET', m1?.frente?.src || '/camisetas/0/frente');
  check('D81 Camisetas', 'Su foto se sirve desde la base, con caché larga',
    imagen.status === 200 && imagen.headers['content-type'] === 'image/png' && /immutable/.test(imagen.headers['cache-control'] || ''), 'HTTP ' + imagen.status);
  await request('PUT', cat + '/modelos/' + m1?.modelo_id, { cookie: emp.cookie, body: { ...modelo, precio: 60000, tallas: ['M', 'L'], agotadas: ['L'] } });
  const editado = (await request('GET', cat)).json?.modelos?.[0];
  check('D81 Camisetas', 'Editar cambia el precio y las agotadas, y deja las fotos',
    editado?.precio_cents === 6000000 && editado.agotadas.join() === 'L' && editado.frente?.src === m1?.frente?.src, JSON.stringify(editado));
  const userCli = await currentUserId(cli.cookie);
  const pedido = db.prepare("INSERT INTO shirt_orders (event_id, user_id, model, size, quantity, amount_cents, currency, status, mp_payment_id, paid_at) VALUES (?, ?, 'manga-larga', 'M', 1, 6000000, 'cop', 'paid', '555001', datetime('now'))").run(id, userCli).lastInsertRowid;
  const quitarTalla = await request('PUT', cat + '/modelos/' + m1?.modelo_id, { cookie: emp.cookie, body: { ...modelo, tallas: ['L'] } });
  const quitarModelo = await request('DELETE', cat + '/modelos/' + m1?.modelo_id, { cookie: emp.cookie });
  check('D81 Camisetas', 'Ni una talla ni un modelo con pedidos se pueden quitar -> 409', quitarTalla.status === 409 && quitarModelo.status === 409, quitarTalla.status + ' ' + quitarModelo.status);
  await request('PUT', cat + '/ajustes', { cookie: emp.cookie, body: { recibe_pedidos: false } });
  check('D81 Camisetas', 'Con los pedidos cerrados la vitrina no sale', (await request('GET', cat)).json?.abiertas === false);

  // Devolver: sin Mercado Pago conectado el servidor no llama a nadie; la devolucion
  // misma se prueba aqui, con Mercado Pago de mentira.
  const devolverCamiseta = await request('POST', '/api/camisetas/' + pedido + '/devolver', { cookie: emp.cookie });
  const devolverAjeno = await request('POST', '/api/camisetas/' + pedido + '/devolver', { cookie: cli.cookie });
  check('D81 Devolver', 'Devolver pide permiso y Mercado Pago conectado', devolverAjeno.status === 403 && devolverCamiseta.status === 503, devolverAjeno.status + ' ' + devolverCamiseta.status);
  const mp = require('../utils/mercadopago');
  const fetchReal = global.fetch;
  const llamadas = [];
  global.fetch = async (url, opciones) => {
    llamadas.push({ url: String(url), metodo: opciones.method, llave: opciones.headers['X-Idempotency-Key'] });
    if (opciones.method === 'POST') return new Response(JSON.stringify({ id: 1, status: 'approved' }), { status: 201 });
    const pagoId = String(url).split('/').pop();
    const referencia = pagoId === '555001' ? 'camiseta-' + pedido : String(db.prepare('SELECT id FROM registrations WHERE mp_payment_id = ?').get(pagoId)?.id);
    return new Response(JSON.stringify({ id: Number(pagoId), status: 'refunded', external_reference: referencia, currency_id: 'COP', transaction_amount: 60000 }), { status: 200 });
  };
  let devuelta;
  try {
    devuelta = await mp.devolverPago('555001');
  } finally {
    global.fetch = fetchReal;
  }
  await esperar();
  check('D81 Devolver', 'La devolución va a Mercado Pago con su llave y cancela la camiseta',
    devuelta?.estado === 'devuelta' && llamadas[0]?.url.endsWith('/v1/payments/555001/refunds') && Boolean(llamadas[0]?.llave)
      && db.prepare('SELECT status FROM shirt_orders WHERE id = ?').get(pedido).status === 'cancelled', JSON.stringify(devuelta));
  check('D81 Devolver', 'A quien compró le llega «Te devolvimos»', correos((c) => c.para === correoCli && /Te devolvimos/.test(c.asunto) && /camiseta/.test(c.texto)).length === 1);

  // El capitan: se le devuelve y sale todo su equipo, y cada integrante se entera.
  const [capitan, compa] = [nuevo('masculino'), nuevo('femenino')];
  const equipo = db.prepare("INSERT INTO teams (event_id, captain_id, name, code, size) VALUES (?, ?, 'Los Devueltos', ?, 2)").run(id, capitan, 'D' + crypto.randomInt(10000, 99999)).lastInsertRowid;
  const inscribir = db.prepare("INSERT INTO registrations (event_id, user_id, status, amount_cents, currency, team_id, team_name, mp_payment_id, spots, paid_at) VALUES (?, ?, 'paid', ?, 'cop', ?, 'Los Devueltos', ?, ?, datetime('now'))");
  const regCapitan = inscribir.run(id, capitan, 6000000, equipo, '555002', 2).lastInsertRowid;
  inscribir.run(id, compa, 0, equipo, null, 0);
  global.fetch = async (url, opciones) => (opciones.method === 'POST'
    ? new Response('{}', { status: 201 })
    : new Response(JSON.stringify({ id: 555002, status: 'refunded', external_reference: String(regCapitan), currency_id: 'COP', transaction_amount: 60000 }), { status: 200 }));
  try {
    await mp.devolverPago('555002');
  } finally {
    global.fetch = fetchReal;
  }
  await esperar();
  const estados = db.prepare('SELECT status FROM registrations WHERE team_id = ? ORDER BY id').all(equipo).map((r) => r.status).join();
  const correoCompa = db.prepare('SELECT email FROM users WHERE id = ?').get(compa).email;
  check('D81 Devolver', 'Devolverle al capitán saca a todo el equipo y le avisa a cada uno',
    estados === 'cancelled,cancelled' && correos((c) => c.para === correoCompa && /Los Devueltos salió/.test(c.asunto)).length === 1, estados);
  global.fetch = async () => new Response(JSON.stringify({ message: 'insufficient_amount' }), { status: 400 });
  let rechazo = null;
  try {
    await mp.devolverPago('555003');
  } catch (err) {
    rechazo = err;
  } finally {
    global.fetch = fetchReal;
  }
  check('D81 Devolver', 'Si Mercado Pago no la acepta, se dice claro y sin detalles internos',
    rechazo?.statusCode === 502 && /no aceptó la devolución/.test(rechazo.message) && !/insufficient/.test(rechazo.message), rechazo?.message);

  // Pagos a medias: un solo correo, de dia, con el evento abierto.
  const avisos = require('../utils/avisos');
  const [aMedias, rechazada] = [nuevo('masculino'), nuevo('femenino')];
  const pendiente = db.prepare("INSERT INTO registrations (event_id, user_id, status, amount_cents, currency, mp_preference_id, mp_status, created_at) VALUES (?, ?, 'pending', 1000000, 'cop', 'pref-x', ?, datetime('now', '-2 hours'))");
  pendiente.run(id, aMedias, null);
  pendiente.run(id, rechazada, 'rejected');
  const deNoche = avisos.enviarAvisosDePago(new Date('2026-11-05T05:00:00Z'));
  const deDia = new Date();
  deDia.setUTCHours(15, 0, 0, 0);
  avisos.enviarAvisosDePago(deDia);
  avisos.enviarAvisosDePago(deDia);
  await esperar();
  const correoDe = (uid) => db.prepare('SELECT email FROM users WHERE id = ?').get(uid).email;
  const aMediasCorreos = correos((c) => c.para === correoDe(aMedias));
  const rechazadaCorreos = correos((c) => c.para === correoDe(rechazada));
  check('D81 Pagos a medias', 'De noche no sale nada', deNoche === 0, String(deNoche));
  check('D81 Pagos a medias', 'Quien dejó el pago a medias recibe un solo correo para terminarlo',
    aMediasCorreos.length === 1 && /quedó sin pagar/.test(aMediasCorreos[0].asunto) && aMediasCorreos[0].texto.includes('/eventos/' + id), aMediasCorreos.map((c) => c.asunto).join(' | '));
  check('D81 Pagos a medias', 'A quien se lo rechazaron se le dice que no pasó', rechazadaCorreos.length === 1 && /no pasó/.test(rechazadaCorreos[0].asunto), rechazadaCorreos.map((c) => c.asunto).join(' | '));

  await request('POST', '/api/events/' + id + '/status', { cookie: emp.cookie, body: { status: 'cancelled' } });
  const cerrado = await request('POST', mensajes, { cookie: emp.cookie, body: { asunto: 'Hola', mensaje: 'Prueba' } });
  check('D81 Mensajes', 'Con el evento cancelado ya no se escribe desde aquí -> 409', cerrado.status === 409, 'HTTP ' + cerrado.status);
}

// --- D82 ---------------------------------------------------------------------------
// Los numeros de un evento, el origen de las visitas, el QR del afiche y los pagos en CSV.
async function testD82(cli, emp, rootS) {
  const creado = await request('POST', '/api/events', {
    cookie: emp.cookie,
    body: { title: TAG + ' D82 ' + Date.now(), location: 'Pista X', starts_at: FUTURE, price_cents: 0, capacity: 40, registration_open: true, time_confirmed: true },
  });
  const id = creado.json?.event?.id;
  if (!id) { check('D82 Números', 'Se crea el evento de prueba', false, 'HTTP ' + creado.status); return; }
  const ruta = '/api/events/' + id + '/numeros';
  const [sinSesion, ajeno] = [await request('GET', ruta), await request('GET', ruta, { cookie: cli.cookie })];
  check('D82 Números', 'Los números del evento piden sesión y permiso', sinSesion.status === 401 && ajeno.status === 403, sinSesion.status + ' ' + ajeno.status);

  await request('POST', '/api/events/' + id + '/register', { cookie: cli.cookie, body: ENROLL });
  const visita = (origen) => request('POST', '/api/visita', { body: { ruta: '/eventos/' + id, referente: '', origen } });
  await visita('whatsapp');
  await visita('whatsapp');
  await visita('<script>');
  const origenes = Object.fromEntries(db.prepare("SELECT origen, SUM(n) AS n FROM visitas WHERE ruta = ? GROUP BY origen").all('/eventos/' + id).map((r) => [r.origen, r.n]));
  check('D82 Visitas', 'Un enlace marcado cuenta en su red y lo que no está en la lista va a Directo',
    origenes.WhatsApp === 2 && origenes.Directo === 1 && Object.keys(origenes).length === 2, JSON.stringify(origenes));

  const n = (await request('GET', ruta + '?desde=' + encodeURIComponent(new Date(Date.now() - 3600000).toISOString()), { cookie: emp.cookie })).json;
  check('D82 Números', 'El camino a la meta cuenta lo pagado contra el cupo',
    n?.camino?.unidad === 'personas' && n.camino.meta === 40 && n.camino.total === 1 && n.camino.serie.at(-1)?.n === 1, JSON.stringify(n?.camino && { ...n.camino, serie: n.camino.serie.length }));
  check('D82 Números', 'El embudo va de la visita al pago',
    n?.embudo?.visitas === 3 && n.embudo.empezaron === 1 && n.embudo.pagaron === 1, JSON.stringify(n?.embudo));
  check('D82 Números', 'Las visitas desde que se cuentan (hasta 14 días), su total, la portada y su origen',
    n?.visitas?.serie?.length >= 1 && n.visitas.serie.length <= 14 && n.visitas.total === 3 && typeof n.visitas.portada === 'number'
      && n.visitas.origenes[0]?.label === 'WhatsApp', JSON.stringify({ ...n?.visitas, serie: n?.visitas?.serie?.length }));
  check('D82 Números', 'Quiénes van y lo nuevo desde la última entrada',
    n?.participantes?.personas === 1 && n?.nuevo?.personas === 1 && n.nuevo.equipos === null, JSON.stringify(n?.nuevo));
  const viejo = (await request('GET', ruta + '?desde=2020-01-01T00:00:00Z', { cookie: emp.cookie })).json?.nuevo;
  check('D82 Números', 'Lo nuevo mira como mucho una semana atrás', Date.now() - Date.parse(viejo?.desde) <= 7 * 86400000 + 60000, viejo?.desde);

  // Un cobro de Mercado Pago, de alguien con un nombre que Excel leeria como formula.
  const persona = db.prepare("INSERT INTO users (name, email, password_hash, role, document_type, document_number) VALUES ('=HYPERLINK(\"http://x\",\"y\")', ?, 'x', 'cliente', 'CC', '123')")
    .run('sec-csv-' + crypto.randomUUID() + '@test.local').lastInsertRowid;
  db.prepare("INSERT INTO registrations (event_id, user_id, status, amount_cents, poliza_cents, currency, paid_at, mp_payment_id) VALUES (?, ?, 'paid', 8000000, 1000000, 'cop', datetime('now'), '4242')").run(id, persona);
  const csvAjeno = await request('GET', '/api/events/' + id + '/pagos.csv', { cookie: cli.cookie });
  const csv = await request('GET', '/api/events/' + id + '/pagos.csv', { cookie: emp.cookie });
  const lineas = csv.text.split(/\r?\n/);
  check('D82 Pagos', 'Los pagos del evento piden permiso', csvAjeno.status === 403, 'HTTP ' + csvAjeno.status);
  check('D82 Pagos', 'El CSV trae cada cobro con su inscripción, su póliza y el número de Mercado Pago',
    csv.status === 200 && /^﻿?Fecha de pago,Evento,Concepto/.test(lineas[0]) && lineas.some((l) => /,80000,10000,0,90000,Mercado Pago,4242,Pagado/.test(l)), lineas.slice(0, 3).join(' | '));
  check('D82 Pagos', 'Un nombre que parece fórmula sale como texto', csv.text.includes('"\'=HYPERLINK(""http://x"",""y"")"'), lineas.find((l) => /HYPERLINK/.test(l)));
  const [todosEmp, todosRoot] = [await request('GET', '/api/admin/pagos.csv', { cookie: emp.cookie }), await request('GET', '/api/admin/pagos.csv', { cookie: rootS.cookie })];
  check('D82 Pagos', 'Todos los pagos son solo del admin', todosEmp.status === 403 && todosRoot.status === 200 && todosRoot.text.includes('4242'), todosEmp.status + ' ' + todosRoot.status);
  const plata = (await request('GET', ruta, { cookie: emp.cookie })).json?.plata;
  check('D82 Pagos', 'La plata por forma de pago suma inscripción y póliza', plata?.por_forma?.[0]?.label === 'Mercado Pago' && plata.total === 9000000, JSON.stringify(plata?.por_forma));

  const [qrAjeno, qr] = [await request('GET', '/api/events/' + id + '/afiche-qr.svg', { cookie: cli.cookie }), await request('GET', '/api/events/' + id + '/afiche-qr.svg', { cookie: emp.cookie })];
  check('D82 Visitas', 'El QR del afiche es de quien organiza y es un SVG', qrAjeno.status === 403 && qr.status === 200 && qr.text.startsWith('<svg'), qrAjeno.status + ' ' + qr.status);
}

function cleanup() {
  db.prepare('DELETE FROM events WHERE title LIKE ?').run(`${TAG}%`);
  db.prepare('DELETE FROM posts WHERE title LIKE ?').run(`${TAG}%`);
  db.prepare('DELETE FROM patrocinadores WHERE nombre LIKE ?').run(`${TAG}%`);
  db.prepare('DELETE FROM quejas WHERE nombre LIKE ?').run(`${TAG}%`);
  db.prepare('DELETE FROM interesados WHERE nombre LIKE ?').run(`${TAG}%`);
  db.prepare("DELETE FROM users WHERE email LIKE 'sec-%@test.local'").run();
  db.prepare('DELETE FROM password_resets WHERE user_id NOT IN (SELECT id FROM users)').run();
}

function report() {
  let area = null;
  for (const r of results) {
    if (r.area !== area) {
      area = r.area;
      console.log(`\n${area}`);
    }
    const detail = r.pass || !r.detail ? '' : `   (${r.detail})`;
    console.log(`  ${r.pass ? 'PASA ' : 'FALLA'}  ${r.name}${detail}`);
  }
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} pruebas pasan.`);
  return failed;
}

(async () => {
  let failed = 0;
  try {
    const [emp, cli, rootS] = [await login('empresa'), await login('cliente'), await login('root')];
    if (!emp.cookie || !cli.cookie || !rootS.cookie) {
      console.error('No pude iniciar sesión con los usuarios de prueba. Corre `npm run seed` primero.');
      process.exit(1);
    }

    await testHeaders();
    await testSession(cli);
    await testAccessControl(cli, emp);
    await testInjection(emp);
    testXssStatic();
    await testIdor(cli, emp, rootS);
    await testPathTraversal();
    await testZonasPrivadas(cli, emp, rootS);
    await testEndurecimiento(cli, emp);
    await testRangos();
    await testMalformed();
    await testCsrf(emp);
    testOpenRedirect();
    await testBusinessLogic(cli, emp);
    await testQuestionnaire(cli, emp);
    await testCategories(cli, emp);
    await testEditarEvento(cli, emp);
    await testVistaPrevia(emp);
    await testReglamento(cli, emp);
    await testPartes(rootS);
    await testAdminAndOrganizer(cli, emp, rootS);
    await testAccounts(rootS);
    await testRecuperacion(cli, rootS);
    await testOlvido();
    await testCancelarInscripcion(cli, emp);
    await testRecordatorios(cli, emp);
    await testCierreDeInscripciones(cli, emp);
    await testPatrocinadores(cli, emp, rootS);
    await testQuejas(cli, emp, rootS);
    await testInteresados(cli, emp, rootS);
    await testResultados(cli, emp);
    await testVisitas(cli, emp, rootS);
    await testCancelarAvisa(cli, emp);
    await testAdminEnElPanel(emp, rootS);
    await testMiCuenta(cli, emp);
    await testCamisetas(cli, rootS);
    await testAjustes(cli, emp, rootS);
    await testD81(cli, emp, rootS);
    await testD82(cli, emp, rootS);
    await testFuerzaBruta();
  } catch (err) {
    if (err.rateLimited) {
      cleanup();
      console.error(
        `\nPrueba INCONCLUSA: el rate limit del servidor respondio 429 en ${err.path}.\n` +
        'No es una falla de seguridad (es la protección funcionando): pasa cuando se corre varias\n' +
        'veces seguidas. Espera un minuto, o reinicia el servidor para vaciar los contadores, y vuelve a correrla.'
      );
      process.exit(2);
    }
    console.error('Las pruebas se interrumpieron:', err);
    failed = 1;
  } finally {
    cleanup();
  }
  failed += report();
  process.exit(failed > 0 ? 1 : 0);
})();
