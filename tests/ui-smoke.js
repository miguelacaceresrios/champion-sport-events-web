// Pruebas de usuario automatizadas.
//
// Abre un navegador de verdad y usa el sitio como lo haria una persona: hace
// clic, escribe, envia formularios y comprueba lo que pasa despues. Existe
// porque mirar capturas de pantalla no detecta que un boton no guarda nada.
//
//   npm run ui:smoke        (con el servidor levantado y npm run seed hecho)
//
// Necesita Edge o Chrome instalado. Si esta en otra ruta: EDGE_PATH=... npm run ui:smoke
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.DEVTOOLS_PORT) || 9350;
const PERFIL = path.join(require('os').tmpdir(), 'champion-ui-smoke');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Marca para poder borrar despues todo lo que crean estas pruebas.
const TAG = '[UI]';
const MAIL = '@ui-smoke.test';

if (process.env.NODE_ENV === 'production') {
  console.error('Estas pruebas crean y borran datos. No se corren en produccion.');
  process.exit(1);
}

const NAVEGADORES = [
  process.env.EDGE_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const USERS = {
  participante: ['participante@demo.test', 'ParticipanteDemo123!'],
  organizador: ['organizador@demo.test', 'OrganizadorDemo123!'],
  admin: ['admin@demo.test', 'AdminDemo123!'],
};

const results = [];
const consoleErrors = [];
const check = (area, name, pass, detail = '') => results.push({ area, name, pass: Boolean(pass), detail });

async function newPage(browser, width = 1280) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.emulateTimezone('America/Bogota');
  await page.setViewport({ width, height: width < 500 ? 780 : 900 });
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${page.url()}] ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`[${page.url()}] pageerror: ${e.message}`));
  // Los confirm() de suspender o cancelar se aceptan solos.
  page.on('dialog', async (d) => { await d.accept(); });
  return page;
}

const api = (page, p) => page.evaluate(async (url) => (await fetch(url)).json(), `${BASE}/${p}`);

// Un formulario que responde "demasiadas peticiones" no es un fallo del sitio,
// es el rate limit. La suite tiene que decir eso y no inventar errores.
async function cortarSiEsRateLimit(page, selector = '#form-alert') {
  const msg = await visibleText(page, selector);
  if (msg && /demasiadas peticiones/i.test(msg)) {
    const err = new Error(`El servidor corto por rate limit: ${msg}`);
    err.rateLimited = true;
    throw err;
  }
  return msg;
}

async function login(page, role) {
  const [email, password] = USERS[role];
  await page.goto(`${BASE}/entrar`, { waitUntil: 'networkidle0' });
  await page.type('#email', email);
  await page.type('#password', password);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}),
    page.click('#submit-btn'),
  ]);

  // Sin esta comprobacion, un login fallido se nota cinco pruebas despues y
  // parece un fallo del sitio.
  const { user } = await api(page, 'api/auth/me');
  if (!user) {
    const motivo = await visibleText(page, '#form-alert');
    const err = new Error(`No pude iniciar sesion como ${role}: ${motivo || 'sin mensaje'}`);
    if (/demasiadas peticiones/i.test(motivo || '')) err.rateLimited = true;
    throw err;
  }
}

// Texto de un elemento solo si esta a la vista: un mensaje de error escondido
// no sirve de nada.
const visibleText = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el || el.hidden || el.offsetParent === null) return null;
  return el.textContent.trim();
}, sel);

// El contacto de la ultima inscripcion ya viene escrito (D77): se reemplaza, como
// lo haria una persona, y no se escribe encima.
async function escribirContacto(p, nombre, telefono) {
  await p.$eval('#emergency_name', (i) => { i.value = ''; });
  await p.$eval('#emergency_phone', (i) => { i.value = ''; });
  await p.type('#emergency_name', nombre);
  await p.type('#emergency_phone', telefono);
}

// El formulario de Nuevo evento va por pasos (js/pasos-evento.js): antes de
// escribir en un campo hay que abrir su bloque, como lo haria una persona.
async function irAPaso(page, paso) {
  await page.click(`#pasos-nav [data-paso="${paso}"]`);
  await pause(150);
}

const pasoActual = (page) => page.evaluate(() => document.querySelector('#event-form .paso.is-actual')?.dataset.paso || null);

// Publica un evento propio de la suite. Sin esto la segunda corrida se queda
// sin eventos libres, porque la primera ya inscribio a la participante.
async function crearEvento(browser, { precio, categorias = false, imagen = false, poliza = false }) {
  const page = await newPage(browser);
  await login(page, 'organizador');
  await page.goto(`${BASE}/panel#nuevo-evento`, { waitUntil: 'networkidle0' });
  await pause(400);

  const titulo = `${TAG} ${precio > 0 ? 'pago' : 'gratis'} ${Date.now()}`;
  await page.type('#title', titulo);
  await irAPaso(page, 'fecha');
  await page.type('#location', 'Cancha de prueba');
  await page.$eval('#starts_at', (el) => { el.value = '2030-05-05T10:00'; });
  await irAPaso(page, 'inscripcion');
  await page.$eval('#price', (el, v) => { el.value = String(v); }, precio);
  await page.type('#includes', 'Camiseta oficial\nHidratacion');
  if (poliza) {
    await page.type('#poliza_valor', '50000');
    await page.type('#poliza_cubre', 'Cobertura de prueba');
  }
  if (categorias) {
    // Categoria por equipos creada desde el mismo formulario, como haria el
    // organizador con la Open de 12 Horas Running.
    await irAPaso(page, 'categorias');
    await page.type('#quick-cat-name', `${TAG} Open ${Date.now()}`);
    await page.select('#quick-cat-mode', 'equipos');
    await page.click('#quick-cat-add');
    await pause(200);
  }
  await irAPaso(page, 'imagen');
  if (imagen) {
    // Como desde el celular: se elige el archivo y se ve antes de guardar (D47).
    const tmp = path.join(require('os').tmpdir(), 'imagen-evento-ui-smoke.png');
    fs.writeFileSync(tmp, PNG);
    await (await page.$('#image_file')).uploadFile(tmp);
    await pause(800);
    check('Panel', 'La imagen elegida se ve antes de guardar',
      await page.$eval('#image-preview', (img) => !img.hidden && img.src.startsWith('data:image/jpeg')));
  }
  await page.click('#submit-btn');
  await pause(1500);
  await cortarSiEsRateLimit(page);
  // Las categorias se guardan solas medio segundo despues: se espera a que
  // el servidor confirme antes de cerrar.
  await page.waitForSelector('#cat-guardado[data-estado="guardado"]', { timeout: 8000 }).catch(() => {});

  const { events } = await api(page, 'api/events');
  await page.close();
  return events.find((e) => e.title === titulo) || null;
}

// PNG de 1x1 para la prueba de comprobante.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

// La misma regla de public/js/events-common.js: anunciado = registration_open 0.
const registrationOpenTest = (e) => e.registration_open !== 0
  && !(e.capacity && e.capacity - (e.registered_count || 0) <= 0);

// ------------------------------------------------------------- sin sesion
async function pruebasAnonimo(browser) {
  const page = await newPage(browser);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });

  // El hero es la marca y no habla de ningun evento; el proximo va en grande debajo
  // y los demas en el carrusel (D89).
  const { events: proximos } = await api(page, 'api/events');
  const hero = await page.evaluate(() => ({
    titulo: document.querySelector('#hero h1').textContent.trim(),
    botones: document.querySelectorAll('#hero .btn').length,
    sigue: document.querySelector('#sigue:not([hidden]) .ano-sigue h3')?.textContent.trim() || '',
    realizados: document.querySelectorAll('.anos-antes').length,
    agenda: [...document.querySelectorAll('#otros-eventos-grid .event-card h3')].map((h) => h.textContent.trim()),
    agendaVisible: !document.getElementById('otros-eventos').hidden,
    organiza: document.querySelector('.monta .btn')?.getAttribute('href'),
  }));
  check('Inicio', 'El hero es el de la marca, sin botones ni eventos', hero.botones === 0 && !proximos.some((e) => hero.titulo.includes(e.title)), hero.titulo);
  if (proximos.length) {
    check('Inicio', 'El próximo evento sale en grande y los demás en el carrusel',
      hero.sigue === proximos[0].title && hero.agendaVisible === (proximos.length > 1) && hero.agenda.join() === proximos.slice(1, 13).map((e) => e.title).join(),
      `${hero.sigue} // ${hero.agenda.join(' | ')}`);
  }
  check('Inicio', 'Los realizados no van aquí, sino en Eventos', hero.realizados === 0);
  // El video de la portada anda solo, sin sonido, y se puede parar.
  await page.waitForSelector('#hero .video-pausa', { timeout: 8000 }).catch(() => {});
  const video = () => page.$eval('#hero video', (v) => ({ corre: !v.paused, mudo: v.muted }));
  const corriendo = await video();
  await page.$eval('#hero .video-pausa', (b) => b.click()).catch(() => {});
  check('Inicio', 'El video de la portada corre sin sonido y se puede pausar', corriendo.corre && corriendo.mudo && !(await video()).corre, JSON.stringify(corriendo));
  check('Inicio', 'La franja para quien organiza lleva a Organizadores', hero.organiza === '/organizadores', hero.organiza);

  // Como funciona: la pista se recorre al llegar y termina con los tres pasos
  // encendidos, todo a la vista y sin nada que tocar.
  await page.$eval('#steps-track', (p) => p.scrollIntoView({ block: 'center' }));
  await pause(5600); // la meta se termina de encender a los 5.1 s
  const pasos = await page.evaluate(() => ({
    corrida: document.getElementById('steps-track').classList.contains('is-run'),
    titulo: getComputedStyle(document.getElementById('steps-title')).color,
    numeros: [...document.querySelectorAll('#steps-track .step-number')].map((n) => getComputedStyle(n).color),
    textos: [...document.querySelectorAll('#steps-track .step')].map((p) => p.innerText.trim().length > 0),
    ocultos: document.querySelectorAll('#steps-track [hidden]').length,
    tocables: document.querySelectorAll('.section--steps a, .section--steps button').length,
  }));
  check('Inicio', 'La pista de "Cómo funciona" se recorre al llegar y deja los tres números encendidos',
    pasos.corrida && pasos.numeros.length === 3 && pasos.numeros.every((c) => c === pasos.titulo), JSON.stringify(pasos));
  check('Inicio', 'Los tres pasos se leen sin abrir nada y la sección no tiene botones ni enlaces',
    pasos.textos.every(Boolean) && pasos.ocultos === 0 && pasos.tocables === 0, JSON.stringify(pasos));

  // La 404 dice que direccion no existe (sin decodificar, para que no se lea
  // como un mensaje) y ofrece los proximos eventos de verdad.
  await page.goto(`${BASE}/eventos/no%20existe`, { waitUntil: 'networkidle0' });
  const fuera = await page.evaluate(() => ({
    ruta: document.getElementById('fuera-ruta').textContent,
    eventos: [...document.querySelectorAll('#fuera-lista .fuera-evento-titulo')].map((t) => t.textContent),
    visible: !document.getElementById('fuera-proximos').hidden,
  }));
  check('404', 'Dice la dirección que no existe, tal cual', fuera.ruta === '/eventos/no%20existe', JSON.stringify(fuera));
  check('404', 'Ofrece los próximos eventos reales, hasta tres',
    proximos.length
      ? fuera.visible && fuera.eventos.join('|') === proximos.slice(0, 3).map((e) => e.title).join('|')
      : !fuera.visible,
    JSON.stringify(fuera));
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });

  // Pagina de Eventos: el mas cercano va grande, con su boton (inscribirse o ver el
  // evento), los realizados al lado y los demas debajo. Sin foto, se ve como afiche.
  if (proximos.length) {
    await page.goto(`${BASE}/eventos`, { waitUntil: 'networkidle0' });
    await pause(400);
    const primera = await page.evaluate(() => {
      const card = document.querySelector('#eventos-fila .ano--sigue');
      return {
        titulo: card.querySelector('h3').textContent,
        boton: card.querySelector('.btn')?.textContent || '',
        realizados: [...document.querySelectorAll('#eventos-fila .anos-antes strong')].map((t) => t.textContent),
        demas: document.querySelectorAll('#event-grid .event-card').length,
        afiche: card.querySelector('.afiche')?.dataset.disciplina || null,
      };
    });
    const { events: pasados } = await api(page, 'api/events/past');
    check('Eventos', 'Las ediciones anteriores salen debajo, la más reciente primero, con las de 2025 a 2022, y los demás por venir después',
      pasados.slice(0, 4).every((e) => primera.realizados.includes(e.title)) && primera.realizados.slice(-4).join() === [2025, 2024, 2023, 2022].map((a) => `Champion Fitness Festival ${a}`).join() && primera.demas === proximos.length - 1, JSON.stringify(primera));
    check('Eventos', 'El próximo evento sale grande, con su botón',
      primera.titulo === proximos[0].title && primera.boton === (registrationOpenTest(proximos[0]) ? 'Inscribirme' : 'Ver evento'), JSON.stringify(primera));
    if (!proximos[0].image_url) {
      check('Eventos', 'Sin foto, la portada es el afiche de su disciplina', primera.afiche === proximos[0].category, JSON.stringify(primera));
    }
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  }

  const { events } = await api(page, 'api/events');

  // Un evento anunciado sin inscripciones (12 Horas Running): lo dice en vez de mostrar
  // un precio, y el boton no deja seguir.
  const anunciado = events.find((e) => e.registration_open === 0);
  if (anunciado) {
    await page.goto(`${BASE}/eventos/${anunciado.id}`, { waitUntil: 'networkidle0' });
    await pause(500);
    const panel = await page.evaluate(() => ({
      precio: document.getElementById('panel-price').textContent,
      sinBoton: document.getElementById('register-btn').hidden && document.getElementById('register-btn').disabled,
      aviso: document.getElementById('panel-hint').textContent,
      meta: document.getElementById('event-meta').textContent,
    }));
    check('Inicio', 'Un evento sin inscripciones abiertas no muestra precio ni deja inscribirse',
      /muy pronto/i.test(panel.precio) && panel.sinBoton && Boolean(panel.aviso), JSON.stringify(panel));
    if (anunciado.time_confirmed === 0) {
      check('Inicio', 'Sin hora confirmada dice "Hora por confirmar"', /hora por confirmar/i.test(panel.meta), panel.meta);
    }
  }

  const libre = events.find((e) => e.price_cents === 0 && e.registration_open !== 0)
    || (eventoLibre = await crearEvento(browser, { precio: 0 }));
  await page.goto(`${BASE}/eventos/${libre.id}`, { waitUntil: 'networkidle0' });
  await page.click('#register-btn');
  await page.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {});
  check('Inscripcion', 'Sin sesion, inscribirse manda al login', page.url().includes('/entrar'), page.url().slice(0, 70));
  check('Inscripcion', 'El login recuerda a donde volver', page.url().includes('next='), page.url().slice(0, 90));

  // Y al entrar, vuelve al evento y no a la home.
  await page.type('#email', USERS.participante[0]);
  await page.type('#password', USERS.participante[1]);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#submit-btn')]);
  check('Inscripcion', 'Tras iniciar sesion vuelve al evento que querias',
    page.url().includes(`/eventos/${libre.id}`), page.url().slice(0, 70));

  const anon = await newPage(browser);
  await anon.goto(`${BASE}/entrar`, { waitUntil: 'networkidle0' });
  await anon.type('#email', USERS.participante[0]);
  await anon.type('#password', 'ClaveIncorrecta123');
  await anon.click('#submit-btn');
  await pause(900);
  const errLogin = await visibleText(anon, '#form-alert');
  check('Login', 'Contrasena incorrecta muestra un mensaje', Boolean(errLogin), errLogin || 'sin mensaje');
  check('Login', 'Con error no se sale de la pagina', anon.url().includes('/entrar'));
  check('Login', 'El boton vuelve a quedar utilizable tras el error',
    await anon.$eval('#submit-btn', (b) => !b.disabled && /iniciar/i.test(b.textContent)));

  // "¿Olvidaste tu contraseña?" lleva a pedir el enlace por correo; la
  // respuesta no dice si la cuenta existe.
  const olvido = await anon.$eval('.auth-olvido', (a) => a.getAttribute('href'));
  await anon.goto(`${BASE}${olvido}`, { waitUntil: 'networkidle0' });
  const formulario = await anon.evaluate(() => ({
    pedir: !document.getElementById('forgot-form').hidden,
    poner: !document.getElementById('reset-form').hidden,
  }));
  await anon.type('#forgot-email', `nadie-${Date.now()}@ui-smoke.test`);
  await anon.click('#forgot-btn');
  await pause(800);
  const aviso = await visibleText(anon, '#forgot-success');
  check('Login', '"¿Olvidaste tu contraseña?" deja pedir el enlace por correo y responde sin decir si la cuenta existe',
    olvido === '/recuperar' && formulario.pedir && !formulario.poner && /si ese correo tiene una cuenta/i.test(aviso || ''),
    JSON.stringify({ olvido, ...formulario, aviso }));

  await anon.goto(`${BASE}/registro`, { waitUntil: 'networkidle0' });
  await anon.click('#submit-btn');
  await pause(700);
  check('Registro', 'Formulario vacio muestra un mensaje', Boolean(await visibleText(anon, '#form-alert')));
  check('Registro', 'El boton no se queda bloqueado tras el error', await anon.$eval('#submit-btn', (b) => !b.disabled));

  async function llenarRegistro(p, email, { terminos = true, privacidad = true, repetida = 'PruebaUI12345' } = {}) {
    await p.goto(`${BASE}/registro`, { waitUntil: 'networkidle0' });
    await p.type('#name', 'Persona Prueba');
    await p.select('#document_type', 'CC');
    await p.type('#document_number', String(1_000_000_000 + (Date.now() % 900_000_000)));
    await p.type('#email', email);
    await p.type('#password', 'PruebaUI12345');
    await p.type('#password_confirm', repetida);
    await p.type('#phone', '+57 310 222 3344');
    await p.$eval('#birth_date', (el) => { el.value = '1996-03-20'; });
    await p.select('#gender', 'femenino');
    await p.type('#city', 'Saravena');
    if (terminos) await p.click('#terms');
    if (privacidad) await p.click('#privacy');
  }

  // Repetir la contraseña: el aviso en vivo y el freno al enviar.
  await llenarRegistro(anon, `otra-clave-${Date.now()}${MAIL}`, { repetida: 'PruebaUI1234X' });
  const enVivo = await anon.$eval('#pass-match', (el) => ({ texto: el.textContent, error: el.classList.contains('hint-error') }));
  check('Registro', 'Si la contraseña repetida no coincide, lo dice en vivo', enVivo.error && /no coinciden/i.test(enVivo.texto), JSON.stringify(enVivo));
  await anon.click('#submit-btn');
  await pause(800);
  const otraClave = await visibleText(anon, '#form-alert');
  check('Registro', 'Con las contraseñas distintas no crea la cuenta',
    /no coinciden/i.test(otraClave || '') && anon.url().includes('/registro'), otraClave || 'sin mensaje');
  await anon.$eval('#password_confirm', (el) => { el.value = ''; });
  await anon.type('#password_confirm', 'PruebaUI12345');
  const iguales = await anon.$eval('#pass-match', (el) => el.classList.contains('hint-ok'));
  const medidor = await anon.$eval('#pass-meter', (el) => Number(el.dataset.nivel));
  check('Registro', 'Al corregirla dice que coinciden y el medidor marca la clave', iguales && medidor >= 3, `coinciden=${iguales} nivel=${medidor}`);

  await llenarRegistro(anon, `sin-terminos-${Date.now()}${MAIL}`, { terminos: false });
  await anon.click('#submit-btn');
  await pause(800);
  const sinTerminos = await visibleText(anon, '#form-alert');
  check('Registro', 'Sin aceptar los terminos avisa y no crea la cuenta',
    /t[eé]rminos/i.test(sinTerminos || '') && anon.url().includes('/registro'), sinTerminos || 'sin mensaje');

  await llenarRegistro(anon, `sin-permiso-${Date.now()}${MAIL}`, { privacidad: false });
  await anon.click('#submit-btn');
  await pause(800);
  check('Registro', 'Sin autorizar datos avisa y no crea la cuenta',
    Boolean(await visibleText(anon, '#form-alert')) && anon.url().includes('/registro'));

  await llenarRegistro(anon, `nueva-${Date.now()}${MAIL}`);
  await Promise.all([anon.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}), anon.click('#submit-btn')]);
  // Esta cuenta nueva despues entra al equipo de la participante demo.
  cuentaNueva = anon;
  // El registro tambien tiene tope por hora. Sin esto, correr la suite muchas
  // veces seguidas parecia una cuenta que no se crea.
  await cortarSiEsRateLimit(anon);
  check('Registro', 'Una cuenta valida se crea y entra', !anon.url().includes('/registro'), anon.url().slice(0, 60));

  const nav = await anon.$$eval('#nav-actions a, #nav-actions button', (els) => els.map((e) => e.textContent.trim()));
  check('Sesion', 'Con sesion la barra ofrece cerrar sesion', nav.some((t) => /cerrar sesi[oó]n/i.test(t)), nav.join(' | '));
}

// ----------------------------------------------------------- participante
// La cuenta que crea pruebasAnonimo; pruebasParticipante la usa para entrar
// a un equipo con la invitacion.
let cuentaNueva = null;
// El evento gratis que crea pruebasAnonimo, si tuvo que crearlo: el
// participante lo reusa. Crear eventos tiene tope por hora.
let eventoLibre = null;

async function pruebasEquipo(capitana, evento) {
  await capitana.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
  await pause(700);
  const inscrita = await capitana.$eval('#register-btn', (b) => {
    const s = getComputedStyle(b);
    return { texto: b.textContent, opacidad: s.opacity, fondo: s.backgroundColor, azul: getComputedStyle(document.documentElement).getPropertyValue('--color-btn-bg') };
  });
  check('Equipos', '«Ya estás inscrito» es un estado en gris, no un azul lavado',
    /inscrito/i.test(inscrita.texto) && inscrita.opacidad === '1' && !/rgb\(32, 80, 212\)/.test(inscrita.fondo), JSON.stringify(inscrita));

  await capitana.goto(`${BASE}/mi-cuenta`, { waitUntil: 'networkidle0' });
  await pause(600);
  const sala = await capitana.evaluate((titulo) => {
    const card = [...document.querySelectorAll('#registrations-body .reg-card')].find((c) => c.textContent.includes(titulo));
    const room = card && card.querySelector('.team-room');
    return room ? {
      code: room.querySelector('.team-room-code strong')?.textContent,
      libres: room.querySelectorAll('.team-room-free').length,
      boton: Boolean(room.querySelector('.team-room-invite button')),
    } : null;
  }, evento.title);
  check('Equipos', 'Mi cuenta muestra la sala con el código y los puestos libres',
    sala && /^[A-Z0-9]{6}$/.test(sala.code || '') && sala.libres > 0 && sala.boton, JSON.stringify(sala));
  if (!sala || !cuentaNueva) return;

  const p = cuentaNueva;
  await p.goto(`${BASE}/eventos/${evento.id}?equipo=${sala.code}`, { waitUntil: 'networkidle0' });
  await pause(900);
  const banner = await visibleText(p, '#invite-banner');
  check('Equipos', 'El enlace de invitación dice a qué equipo entras', /Equipo UI/.test(banner || ''), banner || 'sin aviso');

  await p.click('#register-btn');
  await pause(500);
  const formulario = await p.evaluate(() => ({
    codigo: document.getElementById('team_code').value,
    unirme: !document.getElementById('team-join').hidden,
    sinCategoria: document.getElementById('division-field').hidden,
    estado: document.getElementById('team-code-status').textContent,
  }));
  check('Equipos', 'Con la invitación el formulario viene en «Tengo un código» y ya revisado',
    formulario.unirme && formulario.codigo === sala.code && formulario.sinCategoria && /vas a entrar/i.test(formulario.estado),
    JSON.stringify(formulario));

  await escribirContacto(p, 'Contacto Equipo', '+57 310 555 3344');
  await p.click('#waiver');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}), p.click('#enroll-submit')]);
  check('Equipos', 'El compañero pide entrar y espera en Mi cuenta', p.url().includes('/mi-cuenta'), p.url().slice(0, 70));
  await pause(600);
  const espera = await visibleText(p, '#registrations-body');
  check('Equipos', 'Mi cuenta dice que espera a su capitán', /Equipo UI/.test(espera || '') && /capitán te acepte/.test(espera || ''), (espera || 'sin tarjeta').slice(0, 90));

  await capitana.reload({ waitUntil: 'networkidle0' });
  await pause(600);
  const acepto = await capitana.evaluate((titulo) => {
    const card = [...document.querySelectorAll('#registrations-body .reg-card')].find((c) => c.textContent.includes(titulo));
    const boton = card && [...card.querySelectorAll('.team-request button')].find((b) => /aceptar/i.test(b.textContent));
    if (boton) boton.click();
    return Boolean(boton);
  }, evento.title);
  check('Equipos', 'El capitán ve la solicitud y la acepta', acepto);
  await pause(1500);
  const cuenta = await capitana.evaluate((titulo) => {
    const card = [...document.querySelectorAll('#registrations-body .reg-card')].find((c) => c.textContent.includes(titulo));
    return card?.querySelector('.team-room-count')?.textContent || '';
  }, evento.title);
  check('Equipos', 'La sala del capitán ya muestra 2 integrantes', /^2 de/.test(cuenta), cuenta);

  // Despues de inscribirse el equipo no cambia (D50): la sala no ofrece
  // cambiar el nombre ni salirse.
  const botones = await capitana.evaluate((titulo) => {
    const card = [...document.querySelectorAll('#registrations-body .reg-card')].find((c) => c.textContent.includes(titulo));
    return [...card.querySelectorAll('.team-room button')].map((b) => b.textContent.trim());
  }, evento.title);
  check('Equipos', 'La sala no ofrece cambiar el nombre ni salirse del equipo',
    !botones.some((t) => /cambiar|salir/i.test(t)), botones.join(' | '));

  // El organizador elige el equipo en el menu y ve su tabla.
  const org = await newPage(capitana.browser());
  await login(org, 'organizador');
  await org.goto(`${BASE}/panel`, { waitUntil: 'networkidle0' });
  await pause(900);
  const mesa = await org.evaluate(() => ({
    visible: !document.getElementById('mesa').hidden,
    numeros: document.querySelectorAll('#kpis .kpi-value').length,
    hacer: document.querySelectorAll('#mesa-hacer li').length,
  }));
  check('Mesa de control', 'El panel abre con el próximo evento, sus números y qué falta', mesa.visible && mesa.numeros === 4 && mesa.hacer > 0, JSON.stringify(mesa));

  await org.goto(`${BASE}/inscritos/${evento.id}#dia`, { waitUntil: 'networkidle0' });
  await pause(900);
  const dia = await org.evaluate(() => ({
    filas: document.querySelectorAll('#dia-lista .dia-fila').length,
    boton: document.querySelector('#dia-lista .dia-boton')?.textContent || '',
  }));
  check('Día del evento', 'La mesa de entrega lista a quienes tienen algo por recoger', dia.filas >= 2 && /Entregar kit/.test(dia.boton), JSON.stringify(dia));
  await org.click('#dia-lista .dia-boton');
  await pause(800);
  const cuentaDia = await org.$eval('#dia-cuenta', (e) => e.textContent);
  check('Día del evento', 'Al entregar sube la cuenta de kits', /^Kits 1 de/.test(cuentaDia), cuentaDia);

  await org.goto(`${BASE}/inscritos/${evento.id}`, { waitUntil: 'networkidle0' });
  await pause(600);
  await org.click('#tab-equipos');
  const tabla = await org.evaluate(() => {
    const boton = [...document.querySelectorAll('#team-menu button')].find((b) => b.querySelector('.team-menu-name').firstChild.textContent === 'Equipo UI');
    if (!boton) return null;
    boton.click();
    const detalle = document.getElementById('team-detail');
    return {
      visible: !document.getElementById('panel-equipos').hidden && document.getElementById('panel-personas').hidden,
      elegido: boton.getAttribute('aria-current'),
      cuenta: detalle.querySelector('.team-detail-count').textContent,
      filas: detalle.querySelectorAll('.team-table tbody tr').length,
      primero: detalle.querySelector('.team-table tbody tr .cell-sub')?.textContent || '',
      codigo: detalle.querySelector('.cartel-codigo strong')?.textContent || '',
    };
  });
  check('Equipos', 'El organizador ve el equipo en su tabla: dos integrantes, el capitán primero y el código',
    tabla && tabla.visible && tabla.elegido === 'true' && tabla.filas === 2 && /^2 de \d+ pagaron$/.test(tabla.cuenta)
      && /^Capitán/.test(tabla.primero) && tabla.codigo === sala.code,
    JSON.stringify(tabla));
  await org.close();
}

// La poliza opcional del equipo (D71): el capitan la ve con lo que cubre, al
// marcarla sube el total y a quien entra con codigo no le aparece.
async function pruebasPoliza(browser, page) {
  const evento = await crearEvento(browser, { precio: 100000, categorias: true, poliza: true });
  if (!evento) {
    check('Poliza', 'Se pudo crear el evento con póliza', false);
    return;
  }
  await page.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
  await pause(700);
  const nota = await visibleText(page, '#panel-price-poliza');
  check('Poliza', 'La página del evento avisa que la póliza existe y cuánto vale', /50\.000/.test(nota || ''), nota || 'sin nota');
  await page.click('#register-btn');
  await pause(400);
  const leer = () => page.evaluate(() => ({
    visible: !document.getElementById('poliza-field').hidden,
    cubre: document.getElementById('poliza-cubre').textContent,
    total: document.querySelector('#enroll-resumen .boleta-total strong')?.textContent || '',
    boton: document.getElementById('enroll-submit').textContent,
    fila: [...document.querySelectorAll('#enroll-resumen dt')].some((dt) => /Póliza/.test(dt.textContent)),
  }));
  const pesos = (texto) => Number(texto.replace(/\D/g, ''));
  const sin = await leer();
  check('Poliza', 'El capitán la ve con lo que cubre y sin marcar',
    sin.visible && /Cobertura/.test(sin.cubre) && !sin.fila, JSON.stringify(sin));
  await page.click('#poliza');
  await pause(200);
  const con = await leer();
  check('Poliza', 'Al marcarla sale en la boleta y sube el total y el botón',
    con.fila && pesos(con.total) === pesos(sin.total) + 50000 && pesos(con.boton) === pesos(con.total), JSON.stringify(con));
  await page.click('[data-team-mode="unirme"]');
  await pause(200);
  const codigo = await leer();
  check('Poliza', 'Quien entra con código no la ve ni la paga', !codigo.visible && !codigo.fila, JSON.stringify(codigo));
  await pruebasCierre(page, evento);
}

// Pasado el ultimo dia para inscribirse (D73): la pagina lo dice, nadie nuevo
// entra y el boton queda para quien trae el codigo de un equipo ya pago.
async function pruebasCierre(page, evento) {
  const db = require('../server/db');
  db.prepare("UPDATE events SET inscripciones_hasta = '2020-01-01' WHERE id = ?").run(evento.id);
  await page.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
  await pause(700);
  const panel = await page.evaluate(() => ({
    precio: document.getElementById('panel-price').textContent,
    cupos: document.getElementById('panel-spots').hidden,
    boton: document.getElementById('register-btn').textContent,
    aviso: document.getElementById('panel-hint').textContent,
  }));
  check('Cierre', 'La página dice que cerraron, sin precio ni cupos', panel.precio === 'Cerradas' && panel.cupos && /cerraron/.test(panel.aviso), JSON.stringify(panel));
  check('Cierre', 'Con equipos, el botón queda para quien trae el código', /código/i.test(panel.boton), panel.boton);
  await page.click('#register-btn');
  await pause(400);
  const formulario = await page.evaluate(() => ({
    codigo: !document.getElementById('team-join').hidden,
    crear: document.getElementById('team-create').hidden,
    opciones: document.querySelector('#team-field .segmented').hidden,
    categoria: document.getElementById('division-field').hidden,
  }));
  check('Cierre', 'El formulario solo pide el código: no deja crear un equipo',
    formulario.codigo && formulario.crear && formulario.opciones && formulario.categoria, JSON.stringify(formulario));
  await page.goto(`${BASE}/eventos`, { waitUntil: 'networkidle0' });
  await pause(500);
  const tarjeta = await page.evaluate((id) => document.querySelector(`a.event-card[href="/eventos/${id}"]`)?.textContent || '', evento.id);
  check('Cierre', 'La tarjeta del evento dice que cerraron', /inscripciones cerradas/i.test(tarjeta) && !/inscribirme/i.test(tarjeta), tarjeta.slice(0, 120));
  db.prepare('UPDATE events SET inscripciones_hasta = NULL WHERE id = ?').run(evento.id);

  // Sin cupo (D78): el mismo camino. Antes el boton decia "Cupo lleno" y los
  // compañeros de un equipo ya pago se quedaban sin poder entrar.
  const { capacity, organizer_id: organizador } = db.prepare('SELECT capacity, organizer_id FROM events WHERE id = ?').get(evento.id);
  const pagado = db.prepare("INSERT INTO registrations (event_id, user_id, status, spots, emergency_name, emergency_phone) VALUES (?, ?, 'paid', 1, 'X', '3000000000')").run(evento.id, organizador);
  db.prepare('UPDATE events SET capacity = 1 WHERE id = ?').run(evento.id);
  await page.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
  await pause(700);
  const lleno = await page.$eval('#register-btn', (b) => ({ texto: b.textContent, apagado: b.disabled }));
  check('Cierre', 'Con el cupo lleno, el botón sigue para quien trae el código', !lleno.apagado && /código/i.test(lleno.texto), JSON.stringify(lleno));
  await page.click('#register-btn');
  await pause(400);
  check('Cierre', 'Y el formulario solo pide el código', await page.evaluate(() =>
    !document.getElementById('team-join').hidden && document.querySelector('#team-field .segmented').hidden));
  db.prepare('UPDATE events SET capacity = ? WHERE id = ?').run(capacity, evento.id);

  // Cerradas a mano con gente adentro (D78): no es un evento "por abrir".
  db.prepare('UPDATE events SET registration_open = 0 WHERE id = ?').run(evento.id);
  await page.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
  await pause(700);
  const aMano = await page.evaluate(() => ({ precio: document.getElementById('panel-price').textContent, boton: document.getElementById('register-btn').textContent }));
  check('Cierre', 'Cerradas a mano dice «Cerradas» y deja entrar con el código', aMano.precio === 'Cerradas' && /código/i.test(aMano.boton), JSON.stringify(aMano));
  db.prepare('UPDATE events SET registration_open = 1 WHERE id = ?').run(evento.id);
  db.prepare('DELETE FROM registrations WHERE id = ?').run(pagado.lastInsertRowid);
}

async function pruebasParticipante(browser) {
  const page = await newPage(browser);
  await login(page, 'participante');

  const libre = eventoLibre || await crearEvento(browser, { precio: 0 });
  const conCategorias = await crearEvento(browser, { precio: 0, categorias: true });
  if (!libre || !conCategorias) {
    check('Inscripcion', 'Se pudieron crear los eventos de prueba', false, 'el organizador no publico');
    return;
  }

  await page.goto(`${BASE}/eventos/${conCategorias.id}`, { waitUntil: 'networkidle0' });
  await pause(700);
  await page.click('#register-btn');
  await pause(400);
  check('Inscripcion', 'El boton abre el cuestionario', await page.$eval('#enroll-form', (f) => !f.hidden));

  await page.click('#enroll-submit');
  await pause(600);
  check('Inscripcion', 'Cuestionario vacio avisa que falta algo', Boolean(await visibleText(page, '#event-alert')));

  // Una sola categoria (por equipos): ya viene elegida y pide el nombre.
  const categoria = await page.evaluate(() => {
    const sel = document.getElementById('division_id');
    return { visible: !document.getElementById('division-field').hidden, elegida: Boolean(sel.value), equipo: !document.getElementById('team-field').hidden };
  });
  check('Inscripcion', 'El evento ofrece su categoria y, si es la unica, ya viene elegida',
    categoria.visible && categoria.elegida, JSON.stringify(categoria));
  check('Inscripcion', 'Una categoria por equipos pide el nombre del equipo', categoria.equipo);

  await page.type('#team_name', 'Equipo UI');
  check('Inscripcion', 'El cuestionario ya no pregunta la talla (es un dato de Mi cuenta)', !(await page.$('#shirt_size')));
  await escribirContacto(page, 'Contacto Prueba', '+57 310 555 1122');
  await page.click('#enroll-submit');
  await pause(600);
  const errDeslinde = await visibleText(page, '#event-alert');
  check('Inscripcion', 'Sin aceptar el deslinde no deja seguir', /deslinde/i.test(errDeslinde || ''), errDeslinde || 'sin mensaje');

  await page.click('#waiver');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}), page.click('#enroll-submit')]);
  const { registrations: mias } = await api(page, 'api/account/registrations');
  const conEquipo = mias.find((r) => r.event_id === conCategorias.id);
  check('Inscripcion', 'La inscripcion guarda la categoria y el nombre del equipo',
    conEquipo && conEquipo.team_name === 'Equipo UI' && Boolean(conEquipo.division_label),
    JSON.stringify(conEquipo && [conEquipo.division_label, conEquipo.team_name]));

  await pruebasEquipo(page, conCategorias);
  await pruebasPoliza(browser, page);

  if (libre) {
    await page.goto(`${BASE}/eventos/${libre.id}`, { waitUntil: 'networkidle0' });
    await pause(700);
    // Lo que incluye la inscripcion: es la duda que mas frena un pago.
    const incluye = await page.$$eval('#includes-list li', (els) => els.map((e) => e.textContent));
    check('Inscripcion', 'El evento muestra que incluye la inscripcion',
      incluye.length === 2 && incluye[0].includes('Camiseta'), incluye.join(' | ') || 'lista vacia');

    const etiqueta = await page.$eval('#enroll-submit', (b) => b.textContent.trim());
    check('Inscripcion', 'En un evento gratis el boton no habla de pago', !/pago/i.test(etiqueta), etiqueta);

    await page.click('#register-btn');
    await pause(400);
    await escribirContacto(page, 'Contacto Prueba', '+57 310 555 1122');
    await page.click('#waiver');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}), page.click('#enroll-submit')]);
    check('Inscripcion', 'Un evento gratis termina en la pagina de confirmacion',
      page.url().includes('/pago/listo'), page.url().slice(0, 70));
    await page.waitForSelector('#result-boleta .boleta', { timeout: 5000 }).catch(() => {});
    const confirmacion = await page.evaluate(() => ({
      titulo: document.querySelector('#result-boleta .boleta-titulo')?.textContent || '',
      sello: document.querySelector('#result-boleta .boleta-sello')?.textContent || '',
    }));
    check('Inscripcion', 'La confirmación muestra la boleta de la inscripción con su sello',
      confirmacion.titulo === libre.title && /confirmada/i.test(confirmacion.sello), JSON.stringify(confirmacion));
    // La tarjeta para historias (D58): ya dibujada, con su boton.
    await page.waitForSelector('#result-historia:not([hidden])', { timeout: 8000 }).catch(() => {});
    const historia = await page.evaluate(() => ({
      vista: Boolean(document.querySelector('.pago-historia-vista')?.src?.startsWith('data:image')),
      boton: document.querySelector('#result-historia button')?.textContent || '',
    }));
    check('Inscripcion', 'La confirmación ofrece la tarjeta para historias, ya dibujada',
      historia.vista && /historias/i.test(historia.boton), JSON.stringify(historia));

    await page.goto(`${BASE}/eventos/${libre.id}`, { waitUntil: 'networkidle0' });
    await pause(900);
    const estado = await page.$eval('#register-btn', (b) => ({ txt: b.textContent.trim(), dis: b.disabled }));
    check('Inscripcion', 'Al volver dice que ya estas inscrita',
      /ya est[aá]s inscrit/i.test(estado.txt) && estado.dis, `${estado.txt} disabled=${estado.dis}`);

    await page.goto(`${BASE}/mi-cuenta`, { waitUntil: 'networkidle0' });
    await pause(600);
    const filas = await page.$$eval('#registrations-body .reg-card', (rs) => rs.map((r) => r.textContent));
    check('Mi cuenta', 'La inscripcion recien hecha aparece en la lista',
      filas.some((t) => t.includes(libre.title)), `${filas.length} filas`);
  }

  // Guardar datos del perfil. Aqui se escapo un fallo real: el servidor pedia
  // la autorizacion de datos tambien al editar el perfil, y no guardaba nada.
  // Mis datos va en su pestana; la direccion #mis-datos la abre directo.
  await page.goto(`${BASE}/mi-cuenta#mis-datos`, { waitUntil: 'networkidle0' });
  await pause(600);
  const pestana = await page.evaluate(() => ({
    datos: !document.getElementById('panel-datos').hidden,
    inscripciones: !document.getElementById('panel-inscripciones').hidden,
  }));
  check('Mi cuenta', 'La dirección #mis-datos abre su pestaña y esconde las demás', pestana.datos && !pestana.inscripciones, JSON.stringify(pestana));
  const ciudadOriginal = await page.$eval('#profile-city', (el) => el.value);
  const ciudad = `Tame ${Date.now() % 1000}`;
  await page.$eval('#profile-city', (el) => { el.value = ''; });
  await page.type('#profile-city', ciudad);
  const tallaOriginal = await page.$eval('#profile-shirt', (el) => el.value);
  await page.select('#profile-shirt', 'M');
  await page.click('#profile-submit-btn');
  await pause(900);
  check('Mi cuenta', 'Guardar datos confirma en pantalla', Boolean(await visibleText(page, '#profile-success')));

  await page.reload({ waitUntil: 'networkidle0' });
  await pause(600);
  const guardada = await page.$eval('#profile-city', (el) => el.value);
  check('Mi cuenta', 'Los datos guardados siguen ahi al recargar', guardada === ciudad, `${guardada} != ${ciudad}`);
  const talla = await page.$eval('#profile-shirt', (el) => el.value);
  check('Mi cuenta', 'La talla es un dato opcional de Mis datos y se guarda', talla === 'M', talla);

  // La cuenta demo vuelve a su ciudad: si no, cada corrida la deja en "Tame 123".
  if (ciudadOriginal) {
    await page.$eval('#profile-city', (el, v) => { el.value = v; }, ciudadOriginal);
    await page.select('#profile-shirt', tallaOriginal);
    await page.click('#profile-submit-btn');
    await pause(700);
  }

  await page.goto(`${BASE}/mi-cuenta#contrasena`, { waitUntil: 'networkidle0' });
  await pause(400);
  check('Mi cuenta', 'El enlace viejo #contrasena abre Ajustes', await page.$eval('#panel-ajustes', (p) => !p.hidden));

  // Los recordatorios se guardan solos y siguen asi al volver (D77).
  const tocarRecordatorios = async () => {
    await page.$eval('#ajuste-recordatorios', (c) => c.click());
    await page.waitForFunction(() => document.getElementById('recordatorios-estado').textContent !== '', { timeout: 4000 }).catch(() => {});
  };
  await tocarRecordatorios();
  await page.reload({ waitUntil: 'networkidle0' });
  await pause(500);
  const apagado = await page.$eval('#ajuste-recordatorios', (c) => !c.checked);
  await tocarRecordatorios();
  check('Mi cuenta', 'Apagar los recordatorios se guarda', apagado);
  check('Mi cuenta', 'Ajustes ofrece descargar los datos', (await page.$eval('#datos-btn', (a) => a.getAttribute('href'))) === 'api/account/datos');
  check('Mi cuenta', 'El documento ya no sale en la cabecera', !/\d{6}/.test(await page.$eval('#account-summary', (p) => p.textContent)));

  await page.type('#email-nuevo', 'otro@ui-smoke.test');
  await page.type('#email-password', 'NoEsLaContrasena1');
  await page.click('#email-submit-btn');
  await pause(900);
  check('Mi cuenta', 'Cambiar el correo con la contraseña mala avisa y no cambia nada', Boolean(await visibleText(page, '#email-alert')));

  await page.type('#current-password', 'NoEsLaContrasena1');
  await page.type('#new-password', 'OtraClaveNueva123');
  await page.click('#password-submit-btn');
  await pause(900);
  check('Mi cuenta', 'Contrasena actual incorrecta avisa', Boolean(await visibleText(page, '#password-alert')));

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('#nav-actions a, #nav-actions button')]
      .find((e) => /cerrar sesi[oó]n/i.test(e.textContent));
    if (btn) btn.click();
  });
  await pause(1200);
  const me = await api(page, 'api/auth/me');
  check('Sesion', 'Cerrar sesion deja la cuenta afuera', !me.user);
}

// ------------------------------------------------------------------ tema
async function pruebasTema(browser) {
  const page = await newPage(browser);
  // El navegador headless arranca en oscuro; se fija el punto de partida para
  // medir el boton y no el ajuste del sistema.
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });

  const arranque = await page.evaluate(() => document.documentElement.dataset.theme);
  check('Tema', 'Arranca siguiendo la preferencia del sistema', arranque === 'light', String(arranque));

  const fondoAntes = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.click('#theme-toggle');
  await pause(300);
  const tras = await page.evaluate(() => ({
    tema: document.documentElement.dataset.theme,
    fondo: getComputedStyle(document.body).backgroundColor,
    etiqueta: document.querySelector('.theme-label').textContent,
    pressed: document.getElementById('theme-toggle').getAttribute('aria-pressed'),
  }));
  check('Tema', 'El boton cambia a oscuro', tras.tema === 'dark', tras.tema);
  check('Tema', 'El fondo cambia de verdad', tras.fondo !== fondoAntes, `${fondoAntes} -> ${tras.fondo}`);
  check('Tema', 'El boton dice como volver', /claro/i.test(tras.etiqueta), tras.etiqueta);
  check('Tema', 'El boton informa su estado a lectores de pantalla', tras.pressed === 'true', tras.pressed);

  await page.goto(`${BASE}/eventos`, { waitUntil: 'networkidle0' });
  check('Tema', 'Se recuerda al cambiar de pagina',
    (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');

  // Sin fogonazo: el tema tiene que estar puesto antes del primer pintado.
  // En el MISMO contexto que la anterior: cada contexto tiene su propio
  // almacenamiento, y lo que se prueba es justo que la preferencia persista.
  const p2 = await page.browserContext().newPage();
  await p2.setViewport({ width: 1280, height: 900 });
  await p2.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await p2.evaluateOnNewDocument(() => {
    window.__temaAlPintar = null;
    document.addEventListener('readystatechange', () => {
      window.__temaAlPintar = document.documentElement.dataset.theme || null;
    }, { once: true });
  });
  await p2.goto(`${BASE}/novedades`, { waitUntil: 'networkidle0' });
  const alPintar = await p2.evaluate(() => window.__temaAlPintar);
  check('Tema', 'Esta puesto antes de pintar (sin fogonazo)', alPintar === 'dark', String(alPintar));
  await p2.close();

  // Los graficos no heredan el azul del tema claro, que sobre oscuro se apaga.
  // El tema del equipo se pone a mano: si no, la prueba pasa o falla segun el PC.
  const admin = await newPage(browser);
  await admin.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await login(admin, 'admin');
  await admin.goto(`${BASE}/admin`, { waitUntil: 'networkidle0' });
  await admin.waitForSelector('#chart-timeline svg', { timeout: 10000 }).catch(() => {});
  await pause(500);
  const barra = await admin.evaluate(() => {
    const b = document.querySelector('.chart-bar');
    return b ? getComputedStyle(b).fill : null;
  });
  check('Tema', 'Las barras usan el azul propio del tema oscuro',
    barra === 'rgb(91, 141, 255)', String(barra));
  await admin.close();

  await page.click('#theme-toggle');
  await pause(300);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  check('Tema', 'Volver a claro tambien se recuerda',
    (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
  await page.close();
}

// ---------------------------------------------------- pago sin completar
async function pruebasPago(browser) {
  const page = await newPage(browser);
  await login(page, 'participante');

  const dePago = await crearEvento(browser, { precio: 25000, imagen: true });
  if (!dePago) { check('Pago', 'Se pudo crear el evento de pago de la prueba', false, 'el organizador no publico'); return; }
  check('Panel', 'La imagen subida queda como imagen del evento',
    /^\/eventos\/\d+\/imagen\?v=[0-9a-f]{10}$/.test(dePago.image_url || ''), String(dePago.image_url));

  await page.goto(`${BASE}/eventos/${dePago.id}`, { waitUntil: 'networkidle0' });
  await pause(700);
  await page.click('#register-btn');
  await pause(400);
  // Antes de pagar (D56): la boleta con el total y un boton que dice cuanto.
  const antesDePagar = await page.evaluate(() => ({
    total: document.querySelector('#enroll-resumen .boleta-total strong')?.textContent || '',
    boton: document.getElementById('enroll-submit').textContent.trim(),
    pista: !document.getElementById('enroll-pay-hint').hidden,
  }));
  check('Pago', 'Antes de pagar se ve la boleta con el total y el botón dice cuánto se paga',
    /25\.000/.test(antesDePagar.total) && /^Pagar .*25\.000/.test(antesDePagar.boton) && antesDePagar.pista, JSON.stringify(antesDePagar));
  await escribirContacto(page, 'Contacto Prueba', '+57 310 555 1122');
  await page.click('#waiver');
  await page.click('#enroll-submit');
  await pause(2500);

  // En desarrollo no hay token de Mercado Pago y el cobro no se abre. Lo que
  // se prueba es como se comporta la pagina ante ese fallo.
  const err = await visibleText(page, '#event-alert');
  const boton = await page.$eval('#enroll-submit', (b) => ({ dis: b.disabled, txt: b.textContent.trim() }));
  check('Pago', 'Si el cobro falla, la persona ve un mensaje', Boolean(err), err || 'sin mensaje');
  check('Pago', 'El mensaje no expone detalles tecnicos',
    !/stripe|api key|sqlite|undefined|\[object/i.test(err || ''), (err || '').slice(0, 70));
  check('Pago', 'Tras el fallo se puede volver a intentar',
    !boton.dis && !/procesando/i.test(boton.txt), `${boton.txt} disabled=${boton.dis}`);

  await page.goto(`${BASE}/mi-cuenta`, { waitUntil: 'networkidle0' });
  await pause(700);
  const pendiente = await page.evaluate(() => {
    const fila = [...document.querySelectorAll('#registrations-body .reg-card')].find((r) => /pendiente/i.test(r.textContent));
    return fila ? { cancelar: Boolean([...fila.querySelectorAll('button')].find((b) => /cancelar/i.test(b.textContent))) } : null;
  });
  check('Mi cuenta', 'Una inscripcion sin pagar aparece como pendiente', Boolean(pendiente));
  check('Mi cuenta', 'La pendiente ofrece cancelar', pendiente && pendiente.cancelar);

  if (pendiente) {
    await page.evaluate(() => {
      const fila = [...document.querySelectorAll('#registrations-body .reg-card')].find((r) => /pendiente/i.test(r.textContent));
      [...fila.querySelectorAll('button')].find((b) => /cancelar/i.test(b.textContent)).click();
    });
    await pause(2000);
    const quedan = await page.evaluate(() =>
      [...document.querySelectorAll('#registrations-body .reg-card')].filter((r) => /pendiente/i.test(r.textContent)).length);
    check('Mi cuenta', 'Al cancelar, la pendiente desaparece de la lista', quedan === 0, `${quedan} pendientes`);
  }

  // En desarrollo no hay cobro real: se hace lo que haria Mercado Pago al
  // aprobar el pago de esos $25.000.
  const db = require('../server/db');
  db.prepare(
    `UPDATE registrations SET status = 'paid', paid_at = datetime('now')
     WHERE event_id = ? AND user_id = (SELECT id FROM users WHERE email = ?)`
  ).run(dePago.id, USERS.participante[0]);
  await page.reload({ waitUntil: 'networkidle0' });
  await pause(700);

  const tarjetaPagada = await page.evaluate((titulo) => {
    const fila = [...document.querySelectorAll('#registrations-body .reg-card')].find((r) => r.textContent.includes(titulo));
    return fila ? { texto: fila.textContent, archivo: Boolean(fila.querySelector('input[type=file]')) } : null;
  }, dePago.title);
  check('Mi cuenta', 'Una inscripción pagada dice cuánto se pagó y ya no pide comprobante',
    /pagado/i.test(tarjetaPagada?.texto || '') && /Pagaste\s+\$/.test(tarjetaPagada?.texto || '') && !tarjetaPagada?.archivo, tarjetaPagada?.texto?.slice(0, 120));

  // El contacto de emergencia se corrige ahi mismo (D77).
  await page.evaluate((titulo) => {
    const fila = [...document.querySelectorAll('#registrations-body .reg-card')].find((r) => r.textContent.includes(titulo));
    const box = fila.querySelector('.reg-emergencia');
    box.open = true;
    box.querySelector('input[name="emergency_phone"]').value = '+57 300 111 2222';
    box.querySelector('button[type="submit"]').click();
  }, dePago.title);
  await pause(900);
  const corregido = db.prepare(
    `SELECT emergency_phone FROM registrations WHERE event_id = ? AND user_id = (SELECT id FROM users WHERE email = ?)`
  ).get(dePago.id, USERS.participante[0]);
  check('Mi cuenta', 'Corregir el contacto de emergencia se guarda', corregido?.emergency_phone === '+57 300 111 2222', JSON.stringify(corregido));
}

// ------------------------------------------------------------------ movil
async function pruebasMovil(browser) {
  const page = await newPage(browser, 390);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });

  const antes = await page.$eval('#nav-toggle', (b) => b.getAttribute('aria-expanded'));
  await page.click('#nav-toggle');
  await pause(350);
  const despues = await page.$eval('#nav-toggle', (b) => b.getAttribute('aria-expanded'));
  const visible = await page.$eval('#main-nav', (n) => n.offsetParent !== null && n.getBoundingClientRect().height > 40);
  check('Movil', 'El boton del menu lo abre', antes === 'false' && despues === 'true' && visible);

  await page.click('#nav-toggle');
  await pause(350);
  check('Movil', 'El mismo boton lo cierra', (await page.$eval('#nav-toggle', (b) => b.getAttribute('aria-expanded'))) === 'false');

  const conSesion = await newPage(browser, 390);
  await login(conSesion, 'participante');
  await conSesion.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await conSesion.click('#nav-toggle');
  await pause(350);
  const enMenu = await conSesion.$$eval('#main-nav a, #main-nav button', (els) =>
    els.filter((e) => e.offsetParent !== null).map((e) => e.textContent.trim()));
  check('Movil', 'Con sesion el menu incluye Mi cuenta y Cerrar sesion',
    enMenu.some((t) => /mi cuenta/i.test(t)) && enMenu.some((t) => /cerrar sesi[oó]n/i.test(t)), enMenu.join(' | '));

  // Mi cuenta con sesion: las tarjetas de inscripcion y la columna de datos
  // pasan a una sola columna en el celular.
  await conSesion.goto(`${BASE}/mi-cuenta`, { waitUntil: 'networkidle0' });
  await pause(600);
  const cuenta = await conSesion.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
    tarjetas: document.querySelectorAll('#registrations-body .reg-card').length,
  }));
  check('Movil', 'Mi cuenta entra en la pantalla', cuenta.scroll <= cuenta.view && cuenta.tarjetas > 0,
    `${cuenta.scroll} > ${cuenta.view}, ${cuenta.tarjetas} tarjetas`);

  for (const url of ['', 'eventos', 'novedades', 'entrar', 'registro', 'privacidad', 'terminos']) {
    await page.goto(`${BASE}/${url}`, { waitUntil: 'networkidle0' });
    const { scroll, view } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      view: document.documentElement.clientWidth,
    }));
    check('Movil', `${url} entra en la pantalla`, scroll <= view, `${scroll} > ${view}`);
  }
}

// --------------------------------------------------------------- permisos
async function pruebasPermisos(browser) {
  const page = await newPage(browser);
  await login(page, 'participante');
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });

  const enlaces = await page.$$eval('#nav-actions a, #nav-actions button', (els) => els.map((e) => e.textContent.trim()));
  check('Permisos', 'El participante no ve el panel de organizador', !enlaces.some((t) => /^panel$/i.test(t)), enlaces.join(' | '));
  check('Permisos', 'El participante no ve el panel de admin', !enlaces.some((t) => /^admin$/i.test(t)), enlaces.join(' | '));

  const { events } = await api(page, 'api/events');
  const ajeno = events[0];
  for (const url of ['panel', 'admin', `inscritos/${ajeno.id}`]) {
    await page.goto(`${BASE}/${url}`, { waitUntil: 'networkidle0' });
    await pause(900);
    const estado = await page.evaluate(() => ({ ruta: location.pathname, texto: document.body.innerText.trim() }));
    // Sin permiso, el servidor lo manda al inicio (/) o a entrar.
    const ok = estado.ruta === '/' || estado.ruta === '/entrar' || /no tienes acceso|no autorizado|permiso/i.test(estado.texto);
    check('Permisos', `Un participante en ${url.split('?')[0]} es rechazado con claridad`, ok,
      `${estado.ruta} :: ${estado.texto.replace(/\s+/g, ' ').slice(0, 70)}`);
  }
}

// Las horas son las de Colombia con cualquier reloj (D101): se ve igual desde Venezuela y
// desde Japon, y un evento creado alla se guarda a la hora que se escribio.
async function pruebasHoraDeColombia(browser) {
  const db = require('../server/db');
  const evento = db.prepare("SELECT id FROM events WHERE status = 'published' AND time_confirmed = 1 AND ends_at IS NOT NULL LIMIT 1").get();
  const vistos = [];
  for (const zona of ['America/Bogota', 'America/Caracas', 'Asia/Tokyo']) {
    const page = await newPage(browser, 390);
    await page.emulateTimezone(zona);
    await login(page, 'organizador');
    let ficha = '';
    if (evento) {
      await page.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
      ficha = await page.$eval('#event-meta', (m) => m.textContent);
    }
    await page.goto(`${BASE}/panel#nuevo-evento`, { waitUntil: 'networkidle0' });
    vistos.push(ficha + await page.evaluate(() => [
      desdeColombia('2027-05-05T19:00').toISOString(), formatWeekday('2027-05-06T00:00:00Z'), formatTime('2027-05-06T00:00:00Z'),
      formatShortDate('2027-01-01T04:00:00Z'), ageAt('2000-05-06', '2027-05-06T00:00:00Z'),
    ].join('|')));
    await page.close();
  }
  check('D101', 'La hora de un evento es la de Colombia con cualquier reloj', new Set(vistos).size === 1
    && vistos[0].replace(/\s/g, ' ').endsWith('2027-05-06T00:00:00.000Z|Miércoles, 5 de mayo de 2027|7:00 p. m.|31 dic 2026|26'), JSON.stringify(vistos));
}

// El correo de los avisos es obligatorio (D101): sin el, Admin y Panel piden uno y no dejan
// seguir. Va primero y lo deja puesto, porque la ventana taparia las demas pruebas.
async function pruebasCorreoObligatorio(browser) {
  const db = require('../server/db');
  db.prepare("DELETE FROM ajustes WHERE clave = 'avisos:correo'").run();
  const page = await newPage(browser, 390);
  await login(page, 'admin');
  const abierto = () => page.evaluate(() => Boolean(document.getElementById('falta-correo')?.open));
  for (const ruta of ['/panel', '/admin']) {
    await page.goto(BASE + ruta, { waitUntil: 'networkidle0' });
    check('D101', `Sin correo de avisos, ${ruta} lo pide`, await abierto());
  }
  for (let i = 0; i < 3; i += 1) { await page.keyboard.press('Escape'); await pause(150); }
  check('D101', 'Con Esc no se puede saltar', await abierto());
  check('D101', 'La ventana cabe en el celular', await page.evaluate(() => {
    const r = document.getElementById('falta-correo').getBoundingClientRect();
    return r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
  }));
  await page.click('#falta-correo button');
  await pause(500);
  check('D101', 'Vacío no se guarda y lo dice', await page.evaluate(() => !document.querySelector('#falta-correo .alert').hidden));
  await page.type('#falta-correo-campo', 'avisos-ui@test.local');
  await page.click('#falta-correo button');
  await page.waitForFunction(() => document.querySelector('#falta-correo h2').textContent === 'Listo', { timeout: 15000 }).catch(() => {});
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#falta-correo button')]);
  check('D101', 'Con el correo puesto ya no sale', !(await abierto())
    && db.prepare("SELECT valor FROM ajustes WHERE clave = 'avisos:correo'").get()?.valor === 'avisos-ui@test.local');
  await page.close();
}

// ----------------------------------------------------- organizador y admin
async function pruebasOrganizador(browser) {
  const page = await newPage(browser);
  await login(page, 'organizador');
  await page.goto(`${BASE}/panel`, { waitUntil: 'networkidle0' });
  await pause(500);

  // Cada formulario del panel vive en su pestana; hay que abrirla como lo
  // haria una persona.
  await page.click('#tab-nuevo');
  await pause(300);

  // Paso a paso: un bloque a la vez y "Publicar" solo en el ultimo.
  const alAbrir = await page.evaluate(() => ({
    visibles: [...document.querySelectorAll('#event-form .paso')].filter((p) => p.offsetParent !== null).map((p) => p.dataset.paso),
    publicar: document.getElementById('submit-btn').offsetParent !== null,
  }));
  check('Organizador', 'Nuevo evento va por pasos: se ve un bloque a la vez',
    alAbrir.visibles.join() === 'basico' && !alAbrir.publicar, JSON.stringify(alAbrir));

  await page.click('#paso-siguiente');
  await pause(300);
  check('Organizador', '«Siguiente» sin título no avanza y dice qué falta',
    await pasoActual(page) === 'basico' && /título/i.test(await visibleText(page, '#form-alert') || ''));

  await irAPaso(page, 'imagen');
  await page.click('#submit-btn');
  await pause(800);
  check('Organizador', 'Publicar un evento vacio avisa y vuelve al bloque que falta',
    Boolean(await visibleText(page, '#form-alert')) && await pasoActual(page) === 'basico');

  const titulo = `${TAG} evento ${Date.now()}`;
  await page.type('#title', titulo);
  await page.keyboard.press('Enter');
  await pause(300);
  check('Organizador', 'Enter en un campo pasa al bloque siguiente, no publica', await pasoActual(page) === 'fecha');
  await page.type('#location', 'Cancha de prueba');
  await page.$eval('#starts_at', (el) => { el.value = '2030-05-05T10:00'; });
  await irAPaso(page, 'inscripcion');
  await page.$eval('#price', (el) => { el.value = '25000'; });
  await irAPaso(page, 'imagen');
  await page.click('#submit-btn');
  await pause(1500);
  await cortarSiEsRateLimit(page);
  check('Organizador', 'Publicar un evento valido confirma', Boolean(await visibleText(page, '#form-success')));
  check('Organizador', 'Tras publicar, el formulario vuelve al primer bloque', await pasoActual(page) === 'basico');

  const tabla = await page.$$eval('#events-body tr', (rs) => rs.map((r) => r.textContent));
  const fila = tabla.find((t) => t.includes(titulo)) || '';
  check('Organizador', 'El evento nuevo aparece en la tabla sin recargar', Boolean(fila), `${tabla.length} filas`);
  check('Organizador', 'El precio se muestra en pesos, no en centavos', /25\.000/.test(fila), fila.slice(0, 80));

  // Editar: el mismo formulario, lleno con el evento; guardar cambia la fila.
  await page.click('#tab-eventos');
  await pause(300);
  await page.evaluate((t) => {
    const fila = [...document.querySelectorAll('#events-body tr')].find((r) => r.textContent.includes(t));
    [...fila.querySelectorAll('button')].find((b) => /^editar evento$/i.test(b.textContent.trim())).click();
  }, titulo);
  await pause(500);
  const enEdicion = await page.evaluate(() => ({
    banner: !document.getElementById('edit-banner').hidden,
    titulo: document.getElementById('title').value,
    precio: document.getElementById('price').value,
    boton: document.getElementById('submit-btn').textContent.trim(),
    guardarALaMano: document.getElementById('submit-btn').offsetParent !== null,
    pasos: [...document.querySelectorAll('#pasos-nav li:not([hidden]) [data-paso]')].map((b) => b.dataset.paso),
  }));
  check('Organizador', 'Editar abre el formulario con los datos del evento',
    enEdicion.banner && enEdicion.titulo === titulo && enEdicion.precio === '25000' && /guardar/i.test(enEdicion.boton), JSON.stringify(enEdicion));
  check('Organizador', 'Al editar, «Guardar cambios» está desde el primer bloque y sin el de categorías',
    enEdicion.guardarALaMano && !enEdicion.pasos.includes('categorias') && enEdicion.pasos.length === 4, JSON.stringify(enEdicion));
  await irAPaso(page, 'fecha');
  await page.$eval('#location', (el) => { el.value = ''; });
  await page.type('#location', 'Cancha editada');
  await irAPaso(page, 'imagen');
  await page.type('#photos_url', 'https://photos.example.com/album/ui');
  await page.click('#submit-btn');
  await pause(1500);
  const tablaEditada = await page.$$eval('#events-body tr', (rs) => rs.map((r) => r.textContent));
  check('Organizador', 'Guardar los cambios actualiza el evento',
    /cambios guardados/i.test(await visibleText(page, '#form-success') || '') && tablaEditada.some((t) => t.includes(titulo) && t.includes('Cancha editada')));

  // Con album, al volver a editarlo aparece el QR de las fotos (servido por
  // la API, en SVG).
  await page.click('#tab-eventos');
  await pause(300);
  await page.evaluate((t) => {
    const fila = [...document.querySelectorAll('#events-body tr')].find((r) => r.textContent.includes(t));
    [...fila.querySelectorAll('button')].find((b) => /^editar evento$/i.test(b.textContent.trim())).click();
  }, titulo);
  await pause(300);
  await irAPaso(page, 'imagen');
  await page.waitForFunction(() => {
    const img = document.getElementById('photos-qr-img');
    return img && img.complete && img.naturalWidth > 0;
  }, { timeout: 5000 }).catch(() => {});
  const qrFotos = await page.evaluate(() => ({
    visible: document.getElementById('photos-qr').offsetParent !== null,
    cargado: document.getElementById('photos-qr-img').naturalWidth > 0,
    enlace: document.getElementById('photos-qr-link').textContent,
  }));
  check('Organizador', 'Un evento con álbum muestra su QR de fotos al editarlo',
    qrFotos.visible && qrFotos.cargado && /\/fotos\/\d+$/.test(qrFotos.enlace), JSON.stringify(qrFotos));
  await page.click('#edit-cancel');
  await pause(300);

  // Y la pagina del evento ofrece las fotos, con el enlace al album.
  const { events: publicados } = await api(page, 'api/events');
  const conFotos = publicados.find((e) => e.title === titulo);
  if (conFotos) {
    await page.goto(`${BASE}/eventos/${conFotos.id}`, { waitUntil: 'networkidle0' });
    await pause(500);
    const boton = await page.$eval('#photos-btn', (a) => ({ visible: !a.hidden, href: a.getAttribute('href') }));
    check('Organizador', 'La página del evento ofrece «Ver y descargar fotos»',
      boton.visible && boton.href === 'https://photos.example.com/album/ui', JSON.stringify(boton));
    await page.goto(`${BASE}/panel`, { waitUntil: 'networkidle0' });
    await pause(400);
  }

  await page.click('#tab-novedades');
  await pause(300);
  const tituloPost = `${TAG} novedad ${Date.now()}`;
  await page.type('#post-title', tituloPost);
  await page.type('#post-body', 'Contenido de prueba de la suite de interfaz.');
  await page.click('#post-submit-btn');
  // Espera a que el panel responda (confirmacion o error) en vez de una pausa
  // fija: con el panel todavia cargando sus eventos, 1,5 s a veces no alcanzaba.
  await page.waitForFunction(() => !document.getElementById('post-success').hidden || !document.getElementById('post-alert').hidden,
    { timeout: 6000 }).catch(() => {});
  await pause(300);
  await cortarSiEsRateLimit(page, '#post-alert');
  check('Organizador', 'Publicar una novedad confirma', Boolean(await visibleText(page, '#post-success')));
  check('Organizador', 'La novedad aparece en la tabla',
    (await page.$$eval('#posts-body tr', (rs) => rs.map((r) => r.textContent))).some((t) => t.includes(tituloPost)));

  await page.goto(`${BASE}/novedades`, { waitUntil: 'networkidle0' });
  await pause(800);
  // textContent y no innerText: el titulo esta en la tarjeta escondida hasta
  // pasar el cursor, y en la portada va en mayusculas.
  check('Novedades', 'La novedad recien publicada sale en la pagina publica',
    await page.evaluate((t) => document.getElementById('galeria').textContent.includes(t), tituloPost));

  // Aviso ocasional (js/avisos.js). Si un dia no hay ninguno vigente, no
  // aparece y eso tambien esta bien.
  const aviso = await page.evaluate(() => {
    const img = document.querySelector('.nov-tile--aviso img');
    return { avisos: document.querySelectorAll('.nov-tile--aviso').length, afiche: Boolean(img && img.complete && img.naturalWidth > 0) };
  });
  check('Novedades', 'El aviso ocasional se ve con su afiche cargado',
    aviso.avisos === 0 || aviso.afiche, JSON.stringify(aviso));

  // Un aviso de un evento que existe lleva a la pagina del evento, no al
  // afiche suelto.
  const { events: proximosNov } = await api(page, 'api/events');
  const conEvento = await page.evaluate((titulos) => [...document.querySelectorAll('.nov-tile--aviso')]
    .map((t) => ({ href: t.matches('a') ? t.getAttribute('href') : t.querySelector('a.nov-media')?.getAttribute('href'), boton: Boolean(t.querySelector('.nov-more')), titulo: t.querySelector('.nov-title').textContent }))
    .filter((t) => titulos.some((x) => t.titulo.toLowerCase().startsWith(x.toLowerCase()))), proximosNov.map((e) => e.title));
  if (conEvento.length) {
    check('Novedades', 'El aviso de un evento es todo un enlace a la página del evento, sin botón',
      conEvento.every((t) => /^\/eventos\/\d+$/.test(t.href) && !t.boton), JSON.stringify(conEvento));
  }

  // Fichas: el texto de cada novedad se lee sin pasar el cursor, debajo de
  // su imagen o su video y sin taparlos.
  const fichas = await page.$$eval('#galeria .nov-tile', (tiles) => tiles.map((t) => {
    const info = t.querySelector('.nov-info');
    const imagen = t.querySelector('.nov-img, .nov-video, .nov-cover');
    const cs = getComputedStyle(info);
    const a = info.getBoundingClientRect();
    const b = imagen.getBoundingClientRect();
    const tapa = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return { visible: cs.visibility === 'visible' && Number(cs.opacity) > 0.9 && info.innerText.trim().length > 0, tapa };
  }));
  check('Novedades', 'Cada ficha muestra su texto sin pasar el cursor y sin tapar la imagen',
    fichas.length > 0 && fichas.every((f) => f.visible && !f.tapa), JSON.stringify(fichas));

  const primer = await page.$eval('#galeria a.nov-tile:not(.nov-tile--aviso)', (a) => a.getAttribute('href'));
  await page.goto(`${BASE}${primer}`, { waitUntil: 'networkidle0' });
  await pause(600);
  check('Novedades', 'La tarjeta abre la novedad completa', Boolean(await visibleText(page, '#post-title')));
  check('Novedades', 'La novedad muestra su contenido', Boolean(await visibleText(page, '#post-body')));

  // Corregir y borrar desde el panel.
  await page.goto(`${BASE}/panel`, { waitUntil: 'networkidle0' });
  await pause(400);
  await page.click('#tab-novedades');
  await pause(300);
  const filaPost = async (t) => page.$$eval('#posts-body tr', (rs, x) => rs.findIndex((r) => r.textContent.includes(x)), t);
  const tocarEnFila = (i, boton) => page.$$eval('#posts-body tr', (rs, n, b) => rs[n].querySelector(`button[aria-label^="${b}"]`).click(), i, boton);
  let filaNov = await filaPost(tituloPost);

  // Poner primero (D73): pasa adelante de todas en el tablero.
  await tocarEnFila(filaNov, 'Poner primero');
  await pause(800);
  filaNov = await filaPost(tituloPost);
  check('Novedades', '«Poner primero» la marca en la tabla',
    await page.$$eval('#posts-body tr', (rs, i) => /Va primero/.test(rs[i].textContent), filaNov));
  await page.goto(`${BASE}/novedades`, { waitUntil: 'networkidle0' });
  await pause(500);
  const primeraFicha = await page.$eval('#galeria .nov-title', (t) => t.textContent);
  check('Novedades', 'En el tablero queda de primera, arriba a la izquierda', primeraFicha === tituloPost, primeraFicha);
  await page.goto(`${BASE}/panel`, { waitUntil: 'networkidle0' });
  await pause(400);
  await page.click('#tab-novedades');
  await pause(300);
  filaNov = await filaPost(tituloPost);

  await tocarEnFila(filaNov, 'Editar');
  await pause(400);
  const enEdicionPost = await page.evaluate(() => ({
    banner: !document.getElementById('post-edit-banner').hidden,
    titulo: document.getElementById('post-title').value,
    cuerpo: document.getElementById('post-body').value,
    boton: document.getElementById('post-submit-btn').textContent,
  }));
  check('Novedades', 'Editar una novedad llena el formulario con lo publicado',
    enEdicionPost.banner && enEdicionPost.titulo === tituloPost && enEdicionPost.cuerpo.length > 0 && /guardar/i.test(enEdicionPost.boton),
    JSON.stringify(enEdicionPost));
  const corregido = `${tituloPost} corregida`;
  await page.$eval('#post-title', (i, v) => { i.value = v; }, corregido);
  await page.click('#post-submit-btn');
  await pause(1200);
  check('Novedades', 'Guardar la correccion cambia el titulo en la tabla y sale de la edicion',
    (await filaPost(corregido)) >= 0 && await page.$eval('#post-edit-banner', (b) => b.hidden));
  filaNov = await filaPost(corregido);
  await tocarEnFila(filaNov, 'Borrar');
  await pause(1200);
  check('Novedades', 'Borrar una novedad la quita de la tabla', (await filaPost(corregido)) < 0);

  // El evento se elige en el mismo formulario, y etiqueta y fecha quedan al editar.
  const opciones = await page.$$eval('#post-evento option', (o) => o.length);
  check('Novedades', 'El formulario ofrece los eventos de la cuenta', opciones > 1, String(opciones));

  // Un video de TikTok (D61): su ficha abre encima el reproductor oficial y al
  // cerrarlo se quita, para que deje de sonar.
  const video = await page.evaluate((titulo) => apiRequest('api/posts', {
    method: 'POST', body: { title: titulo, link_url: 'https://www.tiktok.com/@championsportevents/video/7702171816592248085' },
  }), `${TAG} video`);
  await page.goto(`${BASE}/novedades`, { waitUntil: 'networkidle0' });
  await pause(500);
  await page.click('.nov-tile--video .nov-play-media').catch(() => {});
  await pause(500);
  const reproductor = await page.evaluate(() => {
    const d = document.querySelector('dialog.reproductor');
    return { abierto: Boolean(d?.open), src: d?.querySelector('iframe')?.src || '' };
  });
  await page.click('.reproductor-cerrar').catch(() => {});
  await pause(200);
  const quedan = await page.$$eval('dialog.reproductor iframe', (f) => f.length);
  check('Novedades', 'Un video de TikTok abre su reproductor oficial y al cerrarlo deja de sonar',
    reproductor.abierto && reproductor.src.startsWith('https://www.tiktok.com/player/v1/7702171816592248085') && quedan === 0,
    JSON.stringify(reproductor));
  await page.evaluate((id) => apiRequest(`api/posts/${id}`, { method: 'DELETE' }), video.post.id);

  const { events } = await api(page, 'api/events');
  const conGente = events.find((e) => e.registered_count > 0) || events[0];
  await page.goto(`${BASE}/inscritos/${conGente.id}`, { waitUntil: 'networkidle0' });
  await pause(900);
  check('Inscritos', 'La pagina de inscritos trae indicadores',
    (await page.$$eval('#kpis .kpi-value', (e) => e.length)) >= 4);
  check('Inscritos', 'Lista las inscripciones del evento', (await page.$$eval('#reg-body tr', (r) => r.length)) > 0);

  // Mesa de entrega de kits: buscar a la persona y marcar que lo recogio.
  const nombreKit = await page.$eval('#reg-body tr', (f) => (f.querySelector('.kit-btn') ? f.querySelector('.cell-main').textContent : ''))
    .catch(() => '');
  check('Kits', 'Cada inscripción pagada tiene su botón de entregar kit', Boolean(nombreKit));
  if (nombreKit) {
    const kitsAntes = await page.$eval('#reg-kits', (p) => p.textContent);
    await page.type('#reg-search', nombreKit.split(' ')[0].toUpperCase());
    await pause(200);
    const busqueda = await page.$$eval('#reg-body tr', (fs, n) => fs.filter((f) => !f.hidden).map((f) => f.querySelector('.cell-main').textContent.includes(n.split(' ')[0])), nombreKit);
    check('Kits', 'El buscador deja solo a quien coincide, sin importar mayúsculas',
      busqueda.length > 0 && busqueda.every(Boolean), JSON.stringify(busqueda));
    await page.evaluate((n) => {
      const fila = [...document.querySelectorAll('#reg-body tr')].find((f) => f.querySelector('.cell-main').textContent === n);
      fila.querySelector('.kit-btn').click();
    }, nombreKit);
    await pause(800);
    const tras = await page.evaluate((n) => {
      const fila = [...document.querySelectorAll('#reg-body tr')].find((f) => f.querySelector('.cell-main').textContent === n);
      return { hecho: fila.querySelector('.kit-done')?.textContent || '', contador: document.getElementById('reg-kits').textContent, busqueda: document.getElementById('reg-search').value };
    }, nombreKit);
    check('Kits', 'Entregar marca la fila con la hora, suma al contador y limpia el buscador',
      /Entregado/.test(tras.hecho) && tras.contador !== kitsAntes && tras.busqueda === '', JSON.stringify(tras));
    await page.reload({ waitUntil: 'networkidle0' });
    await pause(800);
    const guardado = await page.evaluate((n) => {
      const fila = [...document.querySelectorAll('#reg-body tr')].find((f) => f.querySelector('.cell-main').textContent === n);
      const deshacer = fila.querySelector('.kit-undo');
      if (deshacer) deshacer.click();
      return Boolean(deshacer);
    }, nombreKit);
    await pause(800);
    check('Kits', 'La entrega queda guardada al recargar y se puede deshacer',
      guardado && (await page.$eval('#reg-kits', (p) => p.textContent)) === kitsAntes);
  }
  const csv = await page.$eval('#csv-link', (a) => a.getAttribute('href'));
  check('Inscritos', 'El boton de CSV apunta al evento correcto', csv.includes(`${conGente.id}/registrations.csv`), csv);

  const antes = await page.$eval('#status-btn', (b) => b.textContent.trim());
  await page.click('#status-btn');
  await pause(1800);
  const despues = await page.$eval('#status-btn', (b) => b.textContent.trim());
  check('Inscritos', 'El boton de estado cambia al cancelar el evento', antes !== despues, `${antes} -> ${despues}`);

  await page.goto(`${BASE}/eventos/${conGente.id}`, { waitUntil: 'networkidle0' });
  await pause(800);
  check('Inscritos', 'Un evento cancelado ya no deja inscribirse',
    /cancelado/i.test(await page.$eval('#register-btn', (b) => b.textContent)));

  // Se deja como estaba.
  await page.goto(`${BASE}/inscritos/${conGente.id}`, { waitUntil: 'networkidle0' });
  await pause(900);
  await page.click('#status-btn');
  await pause(1500);
}

// ------------------------------------------------------------- categorias
// Viven en el servidor, una copia por organizador. La prueba usa un
// organizador propio, creado por el admin: el demo ya tiene las suyas y asi
// arranca en blanco. Su correo termina en MAIL y la limpieza lo borra con
// todo lo suyo.
async function pruebasCategorias(browser) {
  const admin = await newPage(browser);
  await login(admin, 'admin');
  USERS.orgPrueba = [`org-${Date.now()}${MAIL}`, 'OrgPrueba12345'];
  await admin.evaluate(async ([email, password]) => fetch('/api/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Organizador UI', email, password, role: 'empresa', cobro: 'champion' }),
  }), USERS.orgPrueba);
  await admin.close();

  const page = await newPage(browser);
  await login(page, 'orgPrueba');
  // Un evento suyo, para asignarle categorias desde la tabla.
  await page.evaluate(async (title) => fetch('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, location: 'Cancha de prueba', starts_at: '2030-07-07T12:00:00Z', price_cents: 0, category: 'running' }),
  }), `${TAG} categorias ${Date.now()}`);
  await page.goto(`${BASE}/panel#categorias`, { waitUntil: 'networkidle0' });
  await pause(500);

  check('Categorias', 'La direccion #categorias abre esa pestana', await page.$eval('#panel-categorias', (p) => !p.hidden));
  check('Categorias', 'Sin categorias se ofrecen plantillas',
    (await page.$$eval('#cat-plantillas-inicio .plantilla-card', (c) => c.length)) >= 4);

  // Desde cero: nombre y dos subcategorias escritas de corrido con Enter.
  await page.click('#cat-nueva-btn');
  await pause(300);
  await page.type('#cat-nombre', 'Carrera 10K UI');
  await page.type('#sub-nueva', 'Libre femenina');
  await page.keyboard.press('Enter');
  await page.type('#sub-nueva', 'Libre masculina');
  await page.keyboard.press('Enter');
  await pause(300);
  const filas = '.sub-row:not(.sub-row--head)';
  const nombres = await page.$$eval(`${filas} .sub-nombre`, (els) => els.map((e) => e.value));
  check('Categorias', 'Enter agrega subcategorias de corrido', nombres.length === 2, nombres.join(' | '));
  const ramas = await page.$$eval(`${filas} .sub-rama`, (els) => els.map((e) => e.value).join());
  check('Categorias', 'La rama se deduce del nombre', ramas === 'femenina,masculina', ramas);

  // Generador: las dos ramas marcadas por tres grupos de edad son seis.
  await page.click('.sub-gen summary');
  await page.type('#gen-grupos', '18-29, 30-39, 40+');
  await pause(200);
  await page.click('.gen-preview .btn');
  await pause(300);
  const total = await page.$$eval(filas, (r) => r.length);
  check('Categorias', 'El generador cruza ramas con edades', total === 8, `${total} filas`);

  await page.click(`${filas} .icon-btn--danger`);
  await pause(200);
  const trasBorrar = await page.$$eval(filas, (r) => r.length);
  await page.click('#toast-accion');
  await pause(300);
  const trasDeshacer = await page.$$eval(filas, (r) => r.length);
  check('Categorias', 'Borrar una subcategoria se puede deshacer',
    trasBorrar === 7 && trasDeshacer === 8, `${trasBorrar} -> ${trasDeshacer}`);

  // Se guarda solo; la linea de estado dice cuando el servidor lo confirmo.
  const guardo = await page.waitForSelector('#cat-guardado[data-estado="guardado"]', { timeout: 8000 }).then(() => true).catch(() => false);
  check('Categorias', 'Los cambios se guardan solos en el servidor', guardo);
  await page.reload({ waitUntil: 'networkidle0' });
  await pause(600);
  const nombre = await page.$eval('#cat-nombre', (i) => i.value).catch(() => null);
  const despues = await page.$$eval(filas, (r) => r.length);
  check('Categorias', 'Lo armado sigue ahi al recargar', nombre === 'Carrera 10K UI' && despues === 8, `${nombre} / ${despues}`);

  await page.click('#tab-eventos');
  await pause(300);
  const abrio = await page.evaluate(() => {
    const btn = document.querySelector('#events-body .cell-cats .link-btn');
    if (btn) btn.click();
    return Boolean(btn);
  });
  await pause(300);
  await page.click('#asignar-lista input');
  await page.click('#asignar-guardar');
  await pause(500);
  const enTabla = await page.$$eval('#events-body .cat-chip', (cs) => cs.some((c) => c.textContent.includes('Carrera 10K UI')));
  check('Categorias', 'Asignar desde la tabla pone la categoria en la fila', abrio && enTabla);

  // El tablero: se quita con la x de la caja del evento y se vuelve a poner
  // arrastrando la categoria desde su agarre, como lo haria una persona.
  await page.click('#tab-categorias');
  await pause(400);
  const enCaja = () => page.$$eval('.cat-drop .cat-drop-chip', (cs) => cs.some((c) => c.textContent.includes('Carrera 10K UI')));
  const antesDeQuitar = await enCaja();
  await page.evaluate(() => {
    const chip = [...document.querySelectorAll('.cat-drop .cat-drop-chip')].find((c) => c.textContent.includes('Carrera 10K UI'));
    if (chip) chip.querySelector('.cat-drop-quitar').click();
  });
  await pause(400);
  const quitada = !(await enCaja());
  await page.evaluate(() => document.getElementById('cat-tablero').scrollIntoView({ block: 'start' }));
  await pause(300);
  const agarre = await page.evaluateHandle(() => [...document.querySelectorAll('.cat-item[data-id]')]
    .find((b) => b.textContent.includes('Carrera 10K UI')).querySelector('.cat-item-grip'));
  const desde = await agarre.asElement().boundingBox();
  const hacia = await (await page.$('.cat-drop')).boundingBox();
  await page.mouse.move(desde.x + desde.width / 2, desde.y + desde.height / 2);
  await page.mouse.down();
  await page.mouse.move(desde.x + 30, desde.y - 20, { steps: 4 });
  await page.mouse.move(hacia.x + hacia.width / 2, hacia.y + hacia.height / 2, { steps: 10 });
  await page.mouse.up();
  await pause(500);
  const arrastrada = await enCaja();
  check('Categorias', 'En el tablero se quita con la x y se asigna arrastrando la categoria al evento',
    antesDeQuitar && quitada && arrastrada, JSON.stringify({ antesDeQuitar, quitada, arrastrada }));
  await page.waitForSelector('#cat-guardado[data-estado="guardado"]', { timeout: 8000 }).catch(() => {});
  await page.close();

  // El editor en celular: la tira de categorias no puede desbordar la pagina.
  // Es otro navegador con la misma cuenta: las categorias de arriba ya
  // tienen que estar aqui.
  const movil = await newPage(browser, 390);
  await login(movil, 'orgPrueba');
  await movil.goto(`${BASE}/panel#categorias`, { waitUntil: 'networkidle0' });
  await pause(400);
  const enOtroNavegador = await movil.$eval('#cat-nombre', (i) => i.value).catch(() => null);
  check('Categorias', 'Las categorias se ven desde otro navegador', enOtroNavegador === 'Carrera 10K UI', String(enOtroNavegador));
  await movil.click('#cat-nueva-btn');
  await pause(300);
  const { scroll, view } = await movil.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
  }));
  check('Categorias', 'El editor entra en la pantalla del celular', scroll <= view, `${scroll} > ${view}`);
  await movil.close();
}

async function pruebasAdmin(browser) {
  const page = await newPage(browser);
  await login(page, 'admin');
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#chart-timeline svg', { timeout: 10000 }).catch(() => {});

  const kpis = await page.$$eval('.kpi-value', (els) => els.map((e) => e.textContent.trim()));
  check('Admin', 'Los indicadores traen numeros', kpis.length >= 4 && kpis.every(Boolean), kpis.join(' | '));
  // Sin depender del orden: si manana se reordenan los indicadores, la prueba
  // sigue valiendo.
  check('Admin', 'Los ingresos salen en pesos', kpis.some((k) => k.includes('$')), kpis.join(' | '));
  // La serie por dia es un SVG; los repartos, listas con su barra.
  const graficos = await page.evaluate(() => ({
    dibujados: document.querySelectorAll('.chart-svg, .reparto').length,
    vacios: [...document.querySelectorAll('.chart-empty')].map((e) => e.parentElement.id),
  }));
  check('Admin', 'Los graficos se dibujan', graficos.dibujados >= 4,
    `${graficos.dibujados} dibujados; sin datos: ${graficos.vacios.join(', ') || 'ninguno'}`);

  await page.click('#tab-eventos');
  await pause(500);
  check('Admin', 'La pestana Eventos cambia el panel',
    (await page.$eval('#panel-eventos', (p) => !p.hidden)) && (await page.$eval('#panel-resumen', (p) => p.hidden)));
  check('Admin', 'Los números generales van solo en Resumen', await page.$eval('#kpis', (k) => k.hidden));

  await page.click('#tab-cuentas');
  await pause(700);
  check('Admin', 'La pestana Cuentas lista usuarios', (await page.$$eval('#users-body tr', (r) => r.length)) > 0);

  const email = `admin-${Date.now()}${MAIL}`;
  await page.type('#name', 'Cuenta UI');
  await page.type('#email', email);
  await page.click('#submit-btn');
  await pause(1500);
  const confirmacion = await visibleText(page, '#form-success');
  const errorCrear = await visibleText(page, '#form-alert');
  check('Admin', 'Crear una cuenta confirma', Boolean(confirmacion), errorCrear || 'sin mensaje de exito ni de error');
  check('Admin', 'Al crearla sale el enlace para que ponga su contraseña',
    await page.$eval('#form-success input', (i) => /recuperar\?token=/.test(i.value)).catch(() => false));
  check('Admin', 'La cuenta nueva aparece en la tabla sin recargar',
    await page.evaluate((m) => document.getElementById('users-body').textContent.includes(m), email));

  await page.click('#tab-ajustes');
  await pause(400);
  check('Admin', 'Ajustes trae los datos de la organización', (await page.$$eval('#ajustes-campos .field', (c) => c.length)) === 7);
  await page.click('#ajustes-guardar');
  await pause(900);
  check('Admin', 'Guardar los ajustes confirma', Boolean(await visibleText(page, '#ajustes-ok')));
  check('Admin', 'Ajustes trae las redes, con el enlace de siempre a la vista',
    await page.$$eval('#redes-campos input', (c) => c.length === 3 && c.every((i) => i.placeholder.startsWith('https://'))));
  // Al centro: en el borde de arriba, el clic cae sobre el encabezado fijo.
  await page.$eval('#redes-guardar', (b) => b.scrollIntoView({ block: 'center' }));
  await page.click('#redes-guardar');
  await pause(900);
  check('Admin', 'Guardar las redes confirma', Boolean(await visibleText(page, '#redes-ok')));
  await page.click('#tab-cuentas');
  await pause(300);

  const pulsar = (texto) => page.evaluate((m, t) => {
    const fila = [...document.querySelectorAll('#users-body tr')].find((r) => r.textContent.includes(m));
    const btn = fila && [...fila.querySelectorAll('button')].find((b) => new RegExp(t, 'i').test(b.textContent));
    if (!btn) return false;
    btn.click();
    return true;
  }, email, texto);
  const filaDice = (re) => page.evaluate((m, r) => {
    const fila = [...document.querySelectorAll('#users-body tr')].find((x) => x.textContent.includes(m));
    return fila ? new RegExp(r, 'i').test(fila.textContent) : null;
  }, email, re);

  const suspendio = await pulsar('suspender');
  await pause(1800);
  check('Admin', 'Suspender marca la cuenta en la tabla', suspendio && (await filaDice('suspendida')) === true);

  const reactivo = await pulsar('reactivar');
  await pause(1800);
  check('Admin', 'Reactivar quita la marca', reactivo && (await filaDice('suspendida')) === false);

  const pidio = await pulsar('enlace');
  await pause(1800);
  const enlace = await page.evaluate((m) => {
    const fila = [...document.querySelectorAll('#users-body tr')].find((r) => r.textContent.includes(m));
    const input = fila && fila.querySelector('.reset-link-box input');
    return input ? input.value : null;
  }, email);
  check('Admin', 'El boton entrega un enlace de recuperacion usable',
    pidio && enlace && enlace.includes('/recuperar?token='), enlace ? enlace.slice(0, 60) : 'sin enlace');

  if (enlace) {
    const anon = await newPage(browser);
    await anon.goto(enlace, { waitUntil: 'networkidle0' });
    await anon.type('#password', 'ClaveRecuperada123');
    await anon.type('#password2', 'ClaveRecuperada123');
    await anon.click('#submit-btn');
    await pause(1800);
    check('Admin', 'Con el enlace se pone una contrasena nueva', Boolean(await visibleText(anon, '#form-success')));

    await anon.goto(`${BASE}/entrar`, { waitUntil: 'networkidle0' });
    await anon.type('#email', email);
    await anon.type('#password', 'ClaveRecuperada123');
    await Promise.all([anon.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}), anon.click('#submit-btn')]);
    check('Admin', 'Y se entra con esa contrasena nueva', !anon.url().includes('/entrar'), anon.url().slice(0, 60));
  }
}

// ------------------------------------------------------- el admin en el panel
// Entra como la organizacion (D76): antes le salia un panel vacio.
async function pruebasAdminEnElPanel(browser) {
  const page = await newPage(browser);
  await login(page, 'admin');
  await page.goto(`${BASE}/panel`, { waitUntil: 'networkidle0' });
  await pause(700);
  const vista = await page.evaluate(() => ({
    filas: document.querySelectorAll('#events-body tr:not(.table-group)').length,
    vacio: !document.getElementById('events-empty').hidden,
    sub: document.getElementById('panel-sub').textContent,
  }));
  check('Admin', 'En el Panel ve los eventos de la organización y lo dice', vista.filas > 0 && !vista.vacio && /admin/i.test(vista.sub), JSON.stringify(vista));

  await page.setViewport({ width: 390, height: 844 });
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle0' });
  await pause(500);
  await page.click('#tab-ajustes');
  await pause(400);
  check('Admin', 'En el celular Ajustes va en una columna, sin encimarse ni desbordar', await page.evaluate(() =>
    getComputedStyle(document.getElementById('panel-ajustes')).gridTemplateColumns.trim().split(/\s+/).length === 1
      && document.documentElement.scrollWidth <= window.innerWidth));
}

// ------------------------------------------------------------------ camiseta
// Lo que rodea a la vitrina en la pagina del evento (D75). En desarrollo el
// evento de la camiseta esta anunciado: se abre mientras dura la prueba.
async function pruebasCamiseta(browser) {
  const db = require('../server/db');
  const evento = db.prepare("SELECT id, registration_open, price_cents, includes FROM events WHERE title = '12 Horas Running' AND status = 'published'").get();
  if (!evento) return;
  db.prepare('UPDATE events SET registration_open = 1, price_cents = 16000000, includes = ? WHERE id = ?').run('Cronometraje electrónico\nChip\nDorsal\nMedalla\nParamédicos\nUna experiencia inolvidable', evento.id);
  try {
    const page = await newPage(browser, 390);
    await login(page, 'participante');
    await page.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
    await pause(700);
    const textos = await page.evaluate(() => ({
      pista: document.querySelector('.camiseta-pista').textContent,
      entrega: document.querySelector('.camiseta-entrega')?.textContent,
      modelos: document.getElementById('camiseta-modelos').textContent,
      incluye: document.getElementById('event-includes').textContent,
    }));
    check('Camiseta', 'Junto al pago dice la entrega y quién la compra', /compra aparte/.test(textos.pista) && textos.entrega === 'El día del evento', JSON.stringify(textos));
    check('Camiseta', 'El modelo dice Corta, sin «mujer»', /Corta/.test(textos.modelos) && !/mujer/i.test(textos.modelos), textos.modelos);
    check('Camiseta', 'Lo que incluye el evento no habla de la camiseta', !/camiseta/i.test(textos.incluye), textos.incluye);

    const barra = () => page.$eval('#sticky-cta', (b) => !b.hidden);
    // Justo debajo de la ficha: ya no se ve y la camiseta apenas asoma o no llega.
    await page.evaluate(() => {
      const ficha = document.querySelector('.detail-panel').getBoundingClientRect();
      window.scrollTo(0, ficha.bottom + window.scrollY + 8);
    });
    await pause(500);
    check('Camiseta', 'Fuera de la vitrina la barra de inscripción sigue a la mano', await barra());
    await page.$eval('#camiseta-pagar', (s) => s.scrollIntoView({ block: 'end' }));
    await pause(500);
    check('Camiseta', 'Con la camiseta en pantalla la barra no tapa el botón de pagar', !(await barra()));

    // Desde el correo o la pagina de pago se llega ya abajo, con el titulo a la vista.
    await page.goto(`${BASE}/eventos/${evento.id}#camiseta`, { waitUntil: 'networkidle0' });
    await pause(800);
    const llegada = await page.$eval('#camiseta-titulo', (t) => Math.round(t.getBoundingClientRect().top));
    check('Camiseta', 'El enlace con #camiseta baja hasta la vitrina, sin tapar el título', llegada > 80 && llegada < 240, String(llegada));

    await page.goto(`${BASE}/pago/listo?evento=${evento.id}`, { waitUntil: 'networkidle0' });
    await pause(600);
    const boton = await page.$eval('#result-camiseta', (a) => (a.hidden ? null : a.getAttribute('href')));
    check('Camiseta', 'Al terminar la inscripción un botón lleva a la camiseta', boton === `/eventos/${evento.id}#camiseta`, String(boton));
    const otro = eventoLibre || (await api(page, 'api/events')).events.find((e) => e.id !== evento.id);
    if (otro) {
      await page.goto(`${BASE}/pago/listo?evento=${otro.id}`, { waitUntil: 'networkidle0' });
      await pause(600);
      check('Camiseta', 'En un evento sin camiseta ese botón no sale', await page.$eval('#result-camiseta', (a) => a.hidden));
    }

    // En celular, Ajustes va en una sola columna (D77).
    await page.goto(`${BASE}/mi-cuenta#ajustes`, { waitUntil: 'networkidle0' });
    await pause(500);
    check('Mi cuenta', 'En el celular Ajustes va en una columna, sin encimarse ni desbordar', await page.evaluate(() =>
      getComputedStyle(document.getElementById('panel-ajustes')).gridTemplateColumns.trim().split(/\s+/).length === 1
        && document.documentElement.scrollWidth <= window.innerWidth));

    // Lo que ya dijo la persona no se le vuelve a pedir (D77).
    await page.goto(`${BASE}/eventos/${evento.id}`, { waitUntil: 'networkidle0' });
    await pause(600);
    await page.click('#register-btn');
    await pause(600);
    check('Mi cuenta', 'Al inscribirse otra vez el contacto de emergencia ya viene escrito', Boolean(await page.$eval('#emergency_name', (i) => i.value)));
  } finally {
    db.prepare('UPDATE events SET registration_open = ?, price_cents = ?, includes = ? WHERE id = ?').run(evento.registration_open, evento.price_cents, evento.includes, evento.id);
  }
}

// ------------------------------------------------------------ patrocinadores
// De punta a punta, como lo haria la organizacion: sube el logo en el panel, sale
// en la web, se oculta y se borra (D73).
async function pruebasPatrocinadores(browser) {
  const page = await newPage(browser);
  await login(page, 'organizador');
  await page.goto(`${BASE}/panel#patrocinadores`, { waitUntil: 'networkidle0' });
  await pause(500);
  check('Patrocinadores', 'La pestaña abre con su dirección', await page.$eval('#panel-patrocinadores', (p) => !p.hidden));

  await page.click('#patro-submit-btn');
  await pause(200);
  check('Patrocinadores', 'Sin logo avisa antes de enviar', /logo/i.test(await visibleText(page, '#patro-alert') || ''));

  const nombre = `${TAG} Marca ${Date.now()}`;
  const archivo = await page.$('#patro-logo');
  await archivo.uploadFile(path.join(__dirname, '..', 'public', 'images', 'icono-512.png'));
  await page.waitForFunction(() => !document.getElementById('patro-logo-preview').hidden, { timeout: 5000 }).catch(() => {});
  check('Patrocinadores', 'Al elegir el logo se ve antes de guardar', await page.$eval('#patro-logo-preview', (i) => !i.hidden && i.src.startsWith('data:image/jpeg')));
  await page.type('#patro-nombre', nombre);
  await page.type('#patro-enlace', 'https://example.com/marca');
  await page.click('#patro-submit-btn');
  await page.waitForFunction(() => !document.getElementById('patro-success').hidden || !document.getElementById('patro-alert').hidden, { timeout: 6000 }).catch(() => {});
  await pause(300);
  await cortarSiEsRateLimit(page, '#patro-alert');
  check('Patrocinadores', 'Agregarlo confirma y limpia el formulario',
    Boolean(await visibleText(page, '#patro-success')) && await page.$eval('#patro-nombre', (i) => i.value === ''));
  const fila = await page.$$eval('#patro-lista li', (fs, n) => fs.find((f) => f.textContent.includes(n))?.textContent || '', nombre);
  check('Patrocinadores', 'Sale en la lista con sus clics', /0 clics/.test(fila), fila);

  // Como un visitante, en la portada.
  const visitante = await newPage(browser);
  // Los logos cargan al acercarse: hay que bajar hasta la franja.
  const irAFranja = async (ruta) => {
    await visitante.goto(`${BASE}${ruta}`, { waitUntil: 'networkidle0' });
    await pause(400);
    await visitante.evaluate(() => document.getElementById('patrocinan').scrollIntoView());
    await pause(500);
  };
  await irAFranja('/');
  const franja = () => visitante.evaluate((n) => {
    const img = document.querySelector(`#patrocinan img[alt="${n}"]`);
    const marco = img?.closest('.patrocinan-logo');
    return {
      existe: Boolean(img),
      seccion: !document.getElementById('patrocinan').hidden,
      cargo: Boolean(img?.complete && img.naturalWidth > 0),
      href: marco?.getAttribute('href') || '',
      fondo: marco ? getComputedStyle(marco).backgroundColor : '',
    };
  }, nombre);
  const portada = await franja();
  check('Patrocinadores', 'El logo sale en la portada y lleva por el contador de clics',
    portada.seccion && portada.cargo && /^\/patrocinadores\/\d+\/ir$/.test(portada.href), JSON.stringify(portada));
  await visitante.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  check('Patrocinadores', 'El logo va sobre blanco también en el tema oscuro', (await franja()).fondo === 'rgb(255, 255, 255)');

  // Son de la web, no de un evento (D78).
  const { events } = await api(visitante, 'api/events');
  await visitante.goto(`${BASE}/eventos/${events[0].id}`, { waitUntil: 'networkidle0' });
  await pause(400);
  check('Patrocinadores', 'No sale en la página de un evento', await visitante.evaluate(() => !document.getElementById('patrocinan')));

  const celular = await newPage(browser, 320);
  await celular.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await pause(400);
  check('Patrocinadores', 'En un celular de 320 px la franja no desborda la pantalla',
    await celular.evaluate(() => !document.getElementById('patrocinan').hidden && document.documentElement.scrollWidth <= window.innerWidth));
  const panelCelular = await newPage(browser, 320);
  await login(panelCelular, 'organizador');
  await panelCelular.goto(`${BASE}/panel#patrocinadores`, { waitUntil: 'networkidle0' });
  await pause(500);
  check('Patrocinadores', 'En el celular el panel tampoco desborda', await panelCelular.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  const tocar = (accion) => page.evaluate((n, a) => {
    const f = [...document.querySelectorAll('#patro-lista li')].find((x) => x.textContent.includes(n));
    const b = f && [...f.querySelectorAll('button')].find((x) => x.textContent === a);
    if (b) b.click();
    return Boolean(b);
  }, nombre, accion);

  await tocar('Ocultar');
  await pause(800);
  await irAFranja('/');
  check('Patrocinadores', 'Oculto deja de salir en la web', !(await franja()).existe);
  await tocar('Mostrar');
  await pause(600);

  await tocar('Editar');
  await pause(300);
  check('Patrocinadores', 'Editar llena el formulario con lo guardado',
    await page.evaluate((n) => document.getElementById('patro-nombre').value === n && !document.getElementById('patro-edit-banner').hidden, nombre));
  await page.click('#patro-edit-cancel');
  await pause(200);

  const borro = await tocar('Borrar');
  await pause(800);
  check('Patrocinadores', 'Borrarlo lo quita de la lista',
    borro && await page.evaluate((n) => !document.getElementById('patro-lista').textContent.includes(n), nombre));
}

// ----------------------------------------------------------- unidades y plata
// Un evento por equipos se cuenta en equipos en todas partes, y lo recaudado es el
// mismo numero en la mesa de control, en Inscritos y en el Admin (D78).
async function pruebasUnidades(browser) {
  const page = await newPage(browser);
  await login(page, 'organizador');
  await page.goto(`${BASE}/panel`, { waitUntil: 'networkidle0' });
  await pause(600);
  const { events } = await page.evaluate(() => apiRequest('api/events/mine'));
  const carrera = events.find((e) => e.team_size && e.capacity);
  if (!carrera) return;
  // En desarrollo 12 Horas esta anunciado, sin abrir: la tarjeta no diria el precio.
  const db = require('../server/db');
  const antes = db.prepare('SELECT registration_open, price_cents FROM events WHERE id = ?').get(carrera.id);
  db.prepare('UPDATE events SET registration_open = 1, price_cents = 16000000 WHERE id = ?').run(carrera.id);
  await page.reload({ waitUntil: 'networkidle0' });
  await pause(600);

  const fila = await page.$$eval('#events-body tr', (fs, t) => {
    const f = fs.find((x) => x.textContent.includes(t));
    const botones = [...f.querySelectorAll('.cell-actions .btn')].map((b) => b.getBoundingClientRect());
    return { texto: f.textContent, alineados: botones.length === 2 && botones[0].left === botones[1].left && botones[0].width === botones[1].width };
  }, carrera.title);
  check('Unidades', 'La tabla del panel cuenta equipos', /\/ \d+ (equipos|parejas)/.test(fila.texto), fila.texto);
  check('Unidades', 'Los dos botones de la fila quedan alineados', fila.alineados);

  await page.$eval(`#events-body button[aria-label="Editar ${carrera.title}"]`, (b) => b.click());
  await pause(500);
  const vista = await page.$eval('#event-preview', (p) => p.textContent);
  check('Unidades', 'La vista previa muestra el precio y los cupos del equipo', /equipo/i.test(vista), vista);
  await page.click('#edit-cancel');
  await pause(200);

  await page.goto(`${BASE}/inscritos/${carrera.id}`, { waitUntil: 'networkidle0' });
  await pause(600);
  const inscritos = await page.evaluate(() => ({
    kpis: document.getElementById('kpis').textContent,
    tallas: document.getElementById('sizes-line').hidden,
    columna: document.getElementById('th-talla').hidden,
  }));
  check('Unidades', 'Inscritos cuenta equipos y dice Recaudado', /(Equipos|Parejas) pagad/.test(inscritos.kpis) && /Recaudado/.test(inscritos.kpis) && !/Ingresos/.test(inscritos.kpis), inscritos.kpis);
  check('Unidades', 'Con la camiseta aparte no sale el resumen de tallas de las cuentas', inscritos.tallas && inscritos.columna, JSON.stringify(inscritos));
  db.prepare('UPDATE events SET registration_open = ?, price_cents = ? WHERE id = ?').run(antes.registration_open, antes.price_cents, carrera.id);
}

// ----------------------------------------------------------- organizadores
// La pagina para quien organiza (D89): el recorrido, la cuenta y el
// formulario, que llega a Panel > Interesados.
async function pruebasOrganizadores(browser) {
  const db = require('../server/db');
  const p = await newPage(browser);
  await p.goto(`${BASE}/organizadores`, { waitUntil: 'networkidle0' });
  const texto = (sel) => p.$eval(sel, (n) => n.textContent.trim());
  const numero = async (sel) => Number((await texto(sel)).replace(/\D/g, ''));
  const comision = await numero('.plata-comision');
  await p.$eval('#cuenta-atletas', (r) => { r.value = 100; r.dispatchEvent(new Event('input')); });
  await p.$eval('#cuenta-precio', (r) => { r.value = 50000; r.dispatchEvent(new Event('input')); });
  check('Organizadores', 'La calculadora resta la comisión por atleta',
    await numero('#cuenta-total') === 5000000 && await numero('#cuenta-champion') === 100 * comision && await numero('#cuenta-tuyo') === 5000000 - 100 * comision,
    `${await texto('#cuenta-total')} ${await texto('#cuenta-champion')} ${await texto('#cuenta-tuyo')}`);
  const pantallas = await p.$$eval('.tramo-pantalla img', async (is) => Promise.all(is.map(async (i) => { i.loading = 'eager'; await i.decode().catch(() => {}); return i.naturalWidth > 0 && i.alt.length > 0; })));
  check('Organizadores', 'El recorrido trae cinco pasos, cada uno con su pantalla', pantallas.length === 5 && pantallas.every(Boolean), pantallas.join());

  await p.click('#interes-enviar');
  await pause(300);
  check('Organizadores', 'Sin decir qué evento es, avisa y no envía', /qué evento/.test(await texto('#interes-alert')), await texto('#interes-alert'));
  const evento = `${TAG} carrera ${Date.now()}`;
  await p.type('#interes-evento', evento);
  await p.type('#interes-nombre', 'Persona UI');
  await p.type('#interes-telefono', '3001234567');
  await p.click('#interes-enviar');
  await pause(500);
  check('Organizadores', 'Al enviarlo dice que llegó', await p.$eval('#interes-listo', (n) => !n.hidden) && await p.$eval('#interes-form', (n) => n.hidden));
  const celular = await newPage(browser, 320);
  for (const ruta of ['/', '/organizadores']) {
    await celular.goto(`${BASE}${ruta}`, { waitUntil: 'networkidle0' });
    check('Organizadores', `En un celular de 320 px ${ruta} no desborda`, await celular.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }

  const org = await newPage(browser);
  await login(org, 'organizador');
  await org.goto(`${BASE}/panel#interesados`, { waitUntil: 'networkidle0' });
  await pause(400);
  const tarjeta = () => org.$$eval('#interesados-lista > li', (ls, e) => {
    const l = ls.find((x) => x.textContent.includes(e));
    return l ? { texto: l.textContent, whatsapp: l.querySelector('a').href } : null;
  }, evento);
  const nueva = await tarjeta();
  check('Organizadores', 'Le llega a la organización con su WhatsApp', /Falta escribirle/.test(nueva?.texto) && nueva.whatsapp.startsWith('https://wa.me/573001234567'), JSON.stringify(nueva));
  await org.$$eval('#interesados-lista > li', (ls, e) => ls.find((x) => x.textContent.includes(e)).querySelector('button').click(), evento);
  await pause(500);
  check('Organizadores', '"Ya le escribí" lo deja atendido', /Ya le escribiste/.test((await tarjeta())?.texto));

  // El admin le abre la cuenta ahi mismo y el organizador nuevo ve sus primeros pasos (D102).
  const raiz = await newPage(browser, 390);
  await login(raiz, 'admin');
  await raiz.goto(`${BASE}/panel#interesados`, { waitUntil: 'networkidle0' });
  await pause(400);
  const enSu = (fn, ...a) => raiz.$$eval('#interesados-lista > li', fn, evento, ...a);
  await enSu((ls, e) => [...ls.find((x) => x.textContent.includes(e)).querySelectorAll('button')].find((b) => b.textContent === 'Crearle la cuenta').click());
  const correo = `nuevo-org-${Date.now()}${MAIL}`;
  await raiz.type('.interesado-cuenta input', correo);
  await raiz.click('.interesado-cuenta button');
  await raiz.waitForSelector('.interesado-cuenta a', { timeout: 10000 }).catch(() => {});
  const mensaje = await raiz.$eval('.interesado-cuenta a', (a) => decodeURIComponent(a.href)).catch(() => '');
  const enlace = mensaje.match(/https?:\/\/\S+\/recuperar\?token=[a-f0-9]+/)?.[0];
  check('D102', 'Crearle la cuenta deja el WhatsApp listo con su enlace', mensaje.startsWith('https://wa.me/573001234567') && Boolean(enlace));
  check('D102', 'Abajo dice en qué va', /Persona UI\s*Falta que ponga su contraseña/.test(await raiz.$eval('#organizadores-lista', (l) => l.textContent)));
  check('D102', 'Interesados no desborda en el celular', await raiz.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  const suyo = await newPage(browser, 360);
  await suyo.goto(enlace, { waitUntil: 'networkidle0' });
  await suyo.type('#password', 'Carrera-llano-88');
  await suyo.type('#password2', 'Carrera-llano-88');
  await suyo.click('#submit-btn');
  await suyo.waitForSelector('#form-success:not([hidden])', { timeout: 10000 }).catch(() => {});
  await suyo.goto(`${BASE}/entrar`, { waitUntil: 'networkidle0' });
  await suyo.type('#email', correo);
  await suyo.type('#password', 'Carrera-llano-88');
  await Promise.all([suyo.waitForNavigation({ waitUntil: 'networkidle0' }), suyo.click('#submit-btn')]);
  await pause(600);
  const pasos = await suyo.evaluate(() => ({
    ruta: location.pathname,
    visible: !document.getElementById('primeros-pasos').hidden && Boolean(document.getElementById('primeros-pasos').offsetParent),
    cuantos: document.querySelectorAll('#primeros-pasos-lista li').length,
    botones: [...document.querySelectorAll('#primeros-pasos-lista button')].map((b) => b.textContent).join(),
    repite: !document.getElementById('events-empty').hidden,
    desborda: document.documentElement.scrollWidth > window.innerWidth,
  }));
  check('D102', 'El organizador nuevo cae en sus primeros pasos, con un solo botón',
    pasos.ruta === '/panel' && pasos.visible && pasos.cuantos === 4 && pasos.botones === 'Publicar' && !pasos.repite && !pasos.desborda, JSON.stringify(pasos));
  await suyo.click('#primeros-pasos-lista button');
  await pause(300);
  check('D102', 'El botón lleva a crear el evento', await suyo.$eval('#panel-nuevo', (n) => !n.hidden));
  if (process.env.FOTOS) {
    await raiz.screenshot({ path: `${process.env.FOTOS}/s-interesados.png`, fullPage: true });
    await suyo.click('#tab-eventos');
    await pause(400);
    await suyo.screenshot({ path: `${process.env.FOTOS}/s-pasos.png` });
  }
  db.prepare('DELETE FROM interesados WHERE evento = ?').run(evento);
}

// -------------------------------------------------------- quejas y reclamos
// De punta a punta (D79): alguien radica desde el pie, la organizacion responde en el
// panel y la persona lee la respuesta con su radicado.
async function pruebasQuejas(browser) {
  const p = await newPage(browser);
  await p.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await pause(300);
  const pie = await p.evaluate(() => [...document.querySelectorAll('.footer-links a')].map((a) => a.getAttribute('href')));
  check('Quejas', 'El pie lleva a Quejas y a la Superintendencia', pie.includes('/quejas') && pie.some((h) => h.includes('sic.gov.co')), pie.join(' '));

  await p.goto(`${BASE}/quejas`, { waitUntil: 'networkidle0' });
  await pause(400);
  await p.click('#queja-enviar');
  await pause(400);
  check('Quejas', 'Sin datos avisa', Boolean(await visibleText(p, '#queja-alert')));
  const correo = `queja${MAIL}`;
  await p.type('#queja-nombre', `${TAG} Persona`);
  await p.type('#queja-correo', correo);
  await p.type('#queja-mensaje', 'El comprobante no me llegó.');
  await p.click('#queja-enviar');
  await p.waitForFunction(() => !document.getElementById('queja-radicado').hidden || !document.getElementById('queja-alert').hidden, { timeout: 6000 }).catch(() => {});
  await pause(200);
  await cortarSiEsRateLimit(p, '#queja-alert');
  const radicado = await p.$eval('#queja-numero', (n) => n.textContent);
  check('Quejas', 'Da un número de radicado con fecha y hora', /^PQR-\d{4}-\d+$/.test(radicado) && /Recibida el/.test(await p.$eval('#queja-fecha', (n) => n.textContent)), radicado);

  const celular = await newPage(browser, 320);
  await celular.goto(`${BASE}/quejas`, { waitUntil: 'networkidle0' });
  await pause(300);
  check('Quejas', 'En un celular de 320 px no desborda', await celular.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await celular.goto(`${BASE}/quejas?tipo=retracto`, { waitUntil: 'networkidle0' });
  await pause(300);
  check('Quejas', 'Desde los términos llega con Retracto o devolución marcado', await celular.$eval('input[name="tipo"][value="retracto"]', (r) => r.checked));

  const org = await newPage(browser);
  await login(org, 'organizador');
  await org.goto(`${BASE}/panel#quejas`, { waitUntil: 'networkidle0' });
  await pause(600);
  const tarjeta = await org.$$eval('#quejas-lista > li', (ls, r) => ls.find((l) => l.textContent.includes(r))?.textContent || '', radicado);
  check('Quejas', 'Le llega a la organización con su plazo', /Responder antes del/.test(tarjeta) && Boolean(await org.$eval('#count-quejas', (c) => c.textContent)), tarjeta.slice(0, 100));
  await org.$$eval('#quejas-lista > li', (ls, r) => {
    const l = ls.find((x) => x.textContent.includes(r));
    l.querySelector('textarea').value = 'Ya te lo reenviamos.';
    l.querySelector('button[type="submit"]').click();
  }, radicado);
  await pause(1000);
  const respondida = await org.$$eval('#quejas-lista > li', (ls, r) => ls.find((l) => l.textContent.includes(r))?.textContent || '', radicado);
  check('Quejas', 'Responder la deja respondida', /Respondida/.test(respondida) && !/Responder antes/.test(respondida), respondida.slice(0, 120));

  await p.click('#consulta-enviar');
  await pause(700);
  const resultado = await p.$eval('#consulta-resultado', (r) => r.textContent);
  check('Quejas', 'La persona lee la respuesta con su radicado', /Ya te lo reenviamos/.test(resultado), resultado.slice(0, 120));
}

// ---------------------------------------------------------------- resultados
// La tabla del cronometraje (D98): se pega en el panel y sale en la pagina del evento.
async function pruebasResultados(browser) {
  const page = await newPage(browser);
  await login(page, 'organizador');
  const { events } = await page.evaluate(() => apiRequest('api/events/mine'));
  const pasado = events.find((e) => e.status === 'published' && new Date(e.starts_at) < new Date());
  if (!pasado) return check('Resultados', 'Hay un evento realizado para probar', false);
  await page.goto(`${BASE}/inscritos/${pasado.id}#resultados`, { waitUntil: 'networkidle0' });
  await pause(500);
  const pegar = async (texto) => {
    await page.$eval('#res-pegado', (t, v) => { t.value = v; }, texto);
    await page.click('#res-leer');
    await pause(300);
  };
  await pegar('hola\nmundo');
  check('Resultados', 'Sin títulos explica qué falta', /Puesto, Nombre/.test(await visibleText(page, '#res-alerta') || ''));
  const filas = Array.from({ length: 25 }, (_, i) => `${i + 1}\t10${i}\tJosé ${TAG} ${i + 1}\t${i % 2 ? 'Élite' : 'Abierta'}\t4${i % 10}:10`);
  await pegar(['Puesto\tCédula\tNombre\tCategoría\tTiempo', ...filas].join('\n'));
  const previa = await page.$eval('#res-previa', (p) => (p.hidden ? '' : p.textContent.replace(/\s+/g, ' ')));
  check('Resultados', 'Antes de publicar muestra cuántos van y que la cédula queda fuera', /25 resultados/.test(previa) && /No se publican estas columnas: Cédula/.test(previa), previa.slice(0, 160));
  await page.click('#res-publicar');
  await pause(1000);
  check('Resultados', 'Al publicar lo dice', /25 resultados publicados/.test(await page.$eval('#res-publicado', (p) => (p.hidden ? '' : p.textContent))));

  const cel = await newPage(browser, 320);
  await cel.goto(`${BASE}/eventos/${pasado.id}`, { waitUntil: 'networkidle0' });
  await pause(400);
  const cuantas = () => cel.$$eval('#resultados-lista li', (l) => l.length);
  const alInicio = await cuantas();
  await cel.click('#resultados-mas');
  const todas = await cuantas();
  await cel.select('#resultados-categoria', 'Élite');
  const elite = await cuantas();
  await cel.type('#resultados-buscar', 'jose');
  const jose = await cuantas();
  check('Resultados', 'En la página se ven 20, luego todos, y se busca sin tilde y por categoría', [alInicio, todas, elite, jose].join() === '20,25,12,12', [alInicio, todas, elite, jose].join());
  check('Resultados', 'En un celular de 320 px no desborda', await cel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  await page.click('#res-quitar');
  await pause(800);
  await cel.goto(`${BASE}/eventos/${pasado.id}`, { waitUntil: 'networkidle0' });
  check('Resultados', 'Al quitarlos la sección no sale', await cel.$eval('#resultados', (s) => s.hidden));
}

// ----------------------------------------------------------- inscripcion a mano
// Como lo haria la organizacion con alguien que paga en efectivo (D79).
async function pruebasInscripcionManual(browser) {
  const db = require('../server/db');
  const page = await newPage(browser);
  await login(page, 'organizador');
  const { events } = await page.evaluate(() => apiRequest('api/events/mine'));
  const carrera = events.find((e) => e.team_size && e.capacity);
  if (!carrera) return;
  const antes = db.prepare('SELECT registration_open, price_cents FROM events WHERE id = ?').get(carrera.id);
  db.prepare('UPDATE events SET registration_open = 1, price_cents = 16000000 WHERE id = ?').run(carrera.id);
  try {
    await page.goto(`${BASE}/inscritos/${carrera.id}`, { waitUntil: 'networkidle0' });
    await pause(600);
    await page.click('#agregar-btn');
    await pause(300);
    const abierto = await page.evaluate(() => ({
      dialogo: document.getElementById('agregar-dialog').open,
      valor: document.getElementById('ag-valor').value,
      equipo: !document.getElementById('ag-equipo').hidden,
    }));
    check('Inscripción manual', 'Abre con la categoría y el valor del equipo ya puestos', abierto.dialogo && abierto.valor === '800000' && abierto.equipo, JSON.stringify(abierto));

    const correo = `efectivo${MAIL}`;
    await page.type('#ag-correo', correo);
    await page.type('#ag-nombre', `${TAG} Efectivo`);
    await page.select('#ag-doc-tipo', 'CC');
    await page.type('#ag-doc-numero', '1098765432');
    await page.type('#ag-telefono', '3101234567');
    await page.$eval('#ag-nacimiento', (i) => { i.value = '1990-05-01'; });
    await page.select('#ag-genero', 'masculino');
    await page.type('#ag-ciudad', 'Saravena');
    await page.type('#ag-emergencia', 'Contacto');
    await page.type('#ag-emergencia-tel', '3109876543');
    await page.type('#ag-equipo-nombre', `${TAG} Efectivo`);
    await page.$eval('input[name="autorizo"]', (c) => c.click());
    await page.click('#agregar-enviar');
    await pause(1500);
    const lista = await page.evaluate(() => ({
      fila: [...document.querySelectorAll('#reg-body tr')].find((f) => f.textContent.includes('Efectivo'))?.textContent || '',
      fuera: document.getElementById('manual-values').textContent,
      alerta: document.getElementById('agregar-alert').hidden ? '' : document.getElementById('agregar-alert').textContent,
    }));
    check('Inscripción manual', 'Sale en la lista con su forma de pago y cuenta fuera de Mercado Pago', /Efectivo/.test(lista.fila) && /800\.000/.test(lista.fuera), JSON.stringify(lista));

    await page.$$eval('#reg-body .reg-cambiar', (bs) => bs.find((b) => b.closest('tr').textContent.includes('Efectivo')).click());
    await pause(300);
    const cambio = await page.evaluate(() => ({
      abierto: document.getElementById('cambio-dialog').open,
      equipo: document.getElementById('cambio-equipo-form').hidden,
      anular: document.getElementById('cambio-anular').hidden,
      nota: document.getElementById('cambio-anular-nota').textContent,
    }));
    check('Inscripción manual', 'Al capitán no se le ofrece cambiar de equipo, y anularlo avisa que cae su equipo', cambio.abierto && cambio.equipo && !cambio.anular && /capitán/.test(cambio.nota), JSON.stringify(cambio));
  } finally {
    db.prepare('UPDATE events SET registration_open = ?, price_cents = ? WHERE id = ?').run(antes.registration_open, antes.price_cents, carrera.id);
  }
}

// ---------------------------------------------------------------------- D81
// Lo nuevo del panel: los modelos de la camiseta, escribirles a los inscritos, la hora
// de fin en la pagina del evento y los ajustes de la portada y los avisos.
async function pruebasD81(browser) {
  const db = require('../server/db');
  const evento = db.prepare("SELECT id, starts_at, ends_at FROM events WHERE title = '12 Horas Running' AND status = 'published'").get();
  if (!evento) return;
  const fin = new Date(Date.parse(evento.starts_at) + 12 * 3600000).toISOString();
  db.prepare('UPDATE events SET ends_at = ? WHERE id = ?').run(fin, evento.id);
  try {
    const anon = await newPage(browser, 390);
    await anon.goto(BASE + '/eventos/' + evento.id, { waitUntil: 'networkidle0' });
    await pause(500);
    const cuando = await anon.$eval('#event-meta', (m) => m.textContent);
    check('D81', 'La página del evento dice hasta qué hora va', /a\s7:00\sa\.\sm\.\sdel\s/.test(cuando.replace(/ /g, ' ')), cuando);
    await anon.close();

    for (const ancho of [360, 1280]) {
      const page = await newPage(browser, ancho);
      await login(page, 'admin');
      await page.goto(BASE + '/inscritos/' + evento.id, { waitUntil: 'networkidle0' });
      await pause(900);
      const fichas = await page.$$eval('#camisetas-fichas .camisetas-ficha', (f) => f.map((x) => x.querySelector('strong').textContent));
      check('D81', 'Inscritos muestra los modelos de la camiseta (' + ancho + ' px)', fichas.join() === 'Larga,Corta', fichas.join());
      await page.$eval('#camisetas-agregar', (b) => b.scrollIntoView({ block: 'center' }));
      await page.click('#camisetas-agregar');
      await pause(300);
      const nuevo = await page.evaluate(() => ({
        abierto: document.getElementById('modelo-dialog').open,
        tallas: document.querySelectorAll('#modelo-tallas input').length,
        agotadas: document.getElementById('modelo-agotadas-campo').hidden,
        quitar: document.getElementById('modelo-quitar').hidden,
        desborde: document.documentElement.scrollWidth > window.innerWidth,
      }));
      check('D81', 'Agregar modelo abre el formulario con las 6 tallas, sin agotadas ni quitar (' + ancho + ' px)',
        nuevo.abierto && nuevo.tallas === 6 && nuevo.agotadas && nuevo.quitar && !nuevo.desborde, JSON.stringify(nuevo));
      await page.click('#modelo-guardar');
      await pause(300);
      check('D81', 'Sin fotos no se guarda y lo dice', /dos fotos/.test(await visibleText(page, '#modelo-alert') || ''));
      await page.$eval('#modelo-dialog [data-cerrar]', (b) => b.click());
      await page.evaluate(() => [...document.querySelectorAll('#camisetas-fichas button')].find((b) => /Larga/.test(b.getAttribute('aria-label'))).click());
      await pause(300);
      const editar = await page.evaluate(() => ({
        nombre: document.getElementById('modelo-nombre').value,
        foto: !document.getElementById('modelo-frente-vista').hidden,
        agotadas: !document.getElementById('modelo-agotadas-campo').hidden,
      }));
      check('D81', 'Editar trae el modelo con su foto y sus agotadas', editar.nombre === 'Larga' && editar.foto && editar.agotadas, JSON.stringify(editar));
      await page.$eval('#modelo-dialog [data-cerrar]', (b) => b.click());

      const escribir = await page.evaluate(() => {
        const b = document.getElementById('escribir-btn');
        if (!b || b.hidden) return null;
        b.click();
        return { abierto: document.getElementById('escribir-dialog').open, cuantos: document.getElementById('escribir-cuantos').textContent };
      });
      check('D81', 'Escribir a los inscritos abre su formulario y dice a cuántos les llega (' + ancho + ' px)',
        escribir?.abierto && /inscrit/.test(escribir.cuantos), JSON.stringify(escribir));
      check('D81', 'Con los diálogos la página no se desborda (' + ancho + ' px)', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await page.close();
    }

    const admin = await newPage(browser, 1280);
    await login(admin, 'admin');
    await admin.goto(BASE + '/admin', { waitUntil: 'networkidle0' });
    await admin.click('#tab-ajustes');
    await pause(500);
    const ajustes = await admin.evaluate(() => ({
      portada: document.querySelectorAll('#portada-campos .field').length,
      titulo: document.getElementById('ajuste-titulo')?.value,
      avisos: document.querySelectorAll('#avisos-campos input').length,
    }));
    check('D81', 'Ajustes trae los textos de la portada, con lo que dice hoy, y el correo de avisos',
      ajustes.portada === 11 && ajustes.titulo === 'Tu próximo evento empieza aquí' && ajustes.avisos === 1, JSON.stringify(ajustes));
    await admin.close();
  } finally {
    db.prepare('UPDATE events SET ends_at = ? WHERE id = ?').run(evento.ends_at, evento.id);
  }
}

// ---------------------------------------------------------------------- D82
// Los numeros en la mesa de control y en "Cómo va", y el enlace marcado de una red.
async function pruebasD82(browser) {
  const db = require('../server/db');
  const evento = db.prepare("SELECT id, registration_open FROM events WHERE title = '12 Horas Running' AND status = 'published'").get();
  if (!evento) return;
  // El camino a la meta sale con inscripciones abiertas; sembrado viene cerrado.
  db.prepare('UPDATE events SET registration_open = 1 WHERE id = ?').run(evento.id);
  const contar = () => db.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM visitas WHERE ruta = ? AND origen = 'Instagram'").get('/eventos/' + evento.id).n;
  const antes = contar();
  const anon = await newPage(browser, 390);
  await anon.goto(BASE + '/eventos/' + evento.id + '?origen=instagram', { waitUntil: 'networkidle0' });
  await pause(600);
  check('D82', 'Un enlace marcado cuenta su red y se limpia de la barra', contar() === antes + 1 && !(await anon.evaluate(() => window.location.search.includes('origen'))), String(contar() - antes));
  await anon.close();

  for (const ancho of [360, 1280]) {
    const page = await newPage(browser, ancho);
    await login(page, 'admin');
    await page.goto(BASE + '/panel', { waitUntil: 'networkidle0' });
    await pause(1200);
    const mesa = await page.evaluate(() => ({
      nuevo: !document.getElementById('mesa-nuevo').hidden && document.getElementById('mesa-nuevo').textContent.length > 10,
      camino: document.querySelector('#mesa-camino-grafica svg')?.getAttribute('width'),
      compartir: document.querySelectorAll('#mesa-compartir .compartir-botones > *').length,
      desborde: document.documentElement.scrollWidth > window.innerWidth,
    }));
    check('D82', 'La mesa dice lo nuevo, el camino a la meta y los enlaces para compartir (' + ancho + ' px)',
      mesa.nuevo && Number(mesa.camino) > 200 && mesa.compartir === 5 && !mesa.desborde, JSON.stringify(mesa));

    await page.goto(BASE + '/inscritos/' + evento.id + '#numeros', { waitUntil: 'networkidle0' });
    await pause(1500);
    const comoVa = await page.evaluate(() => ({
      visible: !document.getElementById('vista-numeros').hidden,
      camino: Number(document.querySelector('#chart-camino svg')?.getAttribute('width')),
      ancho: document.getElementById('chart-camino').clientWidth,
      embudo: document.querySelectorAll('#chart-embudo .reparto-fila').length,
      pagos: document.getElementById('pagos-csv').getAttribute('href'),
      desborde: document.documentElement.scrollWidth > window.innerWidth,
    }));
    check('D82', '«Cómo va» dibuja el camino a todo lo ancho, el embudo y la descarga de pagos (' + ancho + ' px)',
      comoVa.visible && Math.abs(comoVa.camino - comoVa.ancho) < 4 && comoVa.embudo === 3 && /pagos\.csv$/.test(comoVa.pagos) && !comoVa.desborde, JSON.stringify(comoVa));
    await page.close();
  }
  db.prepare('UPDATE events SET registration_open = ? WHERE id = ?').run(evento.registration_open, evento.id);
}

// ------------------------------------------------------------------ limpieza
// El evento sembrado ya paso (12 dic 2026) y varias pruebas necesitan uno por venir: se
// corre unos años adelante, a la misma hora, mientras dura la suite y limpiar() lo devuelve.
let fechasDelEvento = null;
function eventoPorVenir() {
  const db = require('../server/db');
  const e = db.prepare("SELECT id, starts_at, ends_at FROM events WHERE title = '12 Horas Running' AND status = 'published'").get();
  if (!e || new Date(e.starts_at) > new Date()) return;
  fechasDelEvento = e;
  const inicio = new Date(e.starts_at);
  while (inicio < new Date()) inicio.setUTCFullYear(inicio.getUTCFullYear() + 1);
  db.prepare('UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?')
    .run(inicio.toISOString(), new Date(inicio.getTime() + 12 * 3_600_000).toISOString(), e.id);
}

function limpiar() {
  try {
    const db = require('../server/db');
    if (fechasDelEvento) db.prepare('UPDATE events SET starts_at = @starts_at, ends_at = @ends_at WHERE id = @id').run(fechasDelEvento);
    const users = db.prepare('DELETE FROM users WHERE email LIKE ?').run(`%${MAIL}`);
    const eventos = db.prepare('DELETE FROM events WHERE title LIKE ?').run(`${TAG}%`);
    const posts = db.prepare('DELETE FROM posts WHERE title LIKE ?').run(`${TAG}%`);
    db.prepare('DELETE FROM patrocinadores WHERE nombre LIKE ?').run(`${TAG}%`);
    db.prepare("DELETE FROM ajustes WHERE clave = 'avisos:correo' AND valor = 'avisos-ui@test.local'").run();
    db.prepare('DELETE FROM quejas WHERE nombre LIKE ?').run(`${TAG}%`);
    db.prepare('DELETE FROM teams WHERE name LIKE ?').run(`${TAG}%`);

    // Las categorias que la suite creo en el organizador demo ("[UI] Open...").
    // Las del organizador de prueba se van solas con su cuenta.
    let categorias = 0;
    const actualizar = db.prepare('UPDATE organizer_categories SET data = ? WHERE organizer_id = ?');
    for (const { organizer_id: id, data } of db.prepare('SELECT organizer_id, data FROM organizer_categories').all()) {
      const doc = JSON.parse(data);
      const fuera = new Set(doc.categories.filter((c) => String(c.name || '').startsWith(TAG)).map((c) => c.id));
      if (!fuera.size) continue;
      doc.categories = doc.categories.filter((c) => !fuera.has(c.id));
      for (const [evento, lista] of Object.entries(doc.assignments || {})) {
        const quedan = lista.filter((c) => !fuera.has(c));
        if (quedan.length) doc.assignments[evento] = quedan;
        else delete doc.assignments[evento];
      }
      actualizar.run(JSON.stringify(doc), id);
      categorias += fuera.size;
    }
    return users.changes + eventos.changes + posts.changes + categorias;
  } catch (err) {
    console.log(`(no pude limpiar los datos de prueba: ${err.message})`);
    return 0;
  }
}

function reportar() {
  let area = null;
  for (const r of results) {
    if (r.area !== area) { area = r.area; console.log(`\n${area}`); }
    console.log(`  ${r.pass ? 'PASA ' : 'FALLA'}  ${r.name}${r.pass || !r.detail ? '' : `   (${r.detail})`}`);
  }
  const fallan = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - fallan}/${results.length} pruebas pasan.`);
  if (consoleErrors.length) {
    const unicos = [...new Set(consoleErrors)];
    console.log(`\nErrores de consola del navegador: ${unicos.length}`);
    for (const e of unicos.slice(0, 10)) console.log(`  ${e.slice(0, 140)}`);
    console.log('  (los 4xx y 5xx esperados de las pruebas de error tambien salen aqui)');
  }
  return fallan;
}

(async () => {
  const navegador = NAVEGADORES.find((p) => fs.existsSync(p));
  if (!navegador) {
    console.error('No encontre Edge ni Chrome. Pasa la ruta con EDGE_PATH=...');
    process.exit(1);
  }

  try {
    const r = await fetch(`${BASE}/`);
    if (!r.ok) throw new Error(String(r.status));
  } catch {
    console.error(`No hay nadie escuchando en ${BASE}. Levanta el servidor con "npm start".`);
    process.exit(1);
  }

  // Navegador descartable, con su propio perfil, contra localhost. --no-sandbox
  // porque el sandbox interno choca con entornos restringidos de CI.
  const proc = spawn(navegador, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run',
    `--user-data-dir=${PERFIL}`, `--remote-debugging-port=${PORT}`, 'about:blank',
  ], { stdio: 'ignore' });

  let browser;
  for (let i = 0; i < 40 && !browser; i += 1) {
    try { browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null, protocolTimeout: 120000 }); }
    catch { await pause(250); }
  }
  if (!browser) { proc.kill(); throw new Error('No pude conectar con el navegador'); }

  try {
    eventoPorVenir();
    await pruebasCorreoObligatorio(browser);
    await pruebasHoraDeColombia(browser);
    await pruebasAnonimo(browser);
    await pruebasParticipante(browser);
    await pruebasPago(browser);
    await pruebasMovil(browser);
    await pruebasTema(browser);
    await pruebasPermisos(browser);
    await pruebasOrganizador(browser);
    await pruebasCamiseta(browser);
    await pruebasD81(browser);
    await pruebasD82(browser);
    await pruebasPatrocinadores(browser);
    await pruebasUnidades(browser);
    await pruebasOrganizadores(browser);
    await pruebasQuejas(browser);
    await pruebasResultados(browser);
    await pruebasInscripcionManual(browser);
    await pruebasCategorias(browser);
    await pruebasAdmin(browser);
    await pruebasAdminEnElPanel(browser);
  } catch (err) {
    if (err.rateLimited) {
      await browser.close().catch(() => {});
      proc.kill();
      limpiar();
      console.error(
        '\nPrueba INCONCLUSA: el servidor respondio 429 por el rate limit.\n' +
        'No es un fallo del sitio (es la proteccion funcionando): pasa al correr la suite\n' +
        'varias veces seguidas. Espera un minuto, o reinicia el servidor, y vuelve a correrla.'
      );
      process.exit(2);
    }
    console.log(`\nLA SUITE SE CORTO: ${err.message.split('\n')[0]}`);
    console.log(err.stack.split('\n').slice(1, 4).join('\n'));
    results.push({ area: 'Suite', name: 'La suite termino entera', pass: false, detail: err.message.slice(0, 60) });
  } finally {
    await browser.close().catch(() => {});
    proc.kill();
  }

  const borrados = limpiar();
  const fallan = reportar();
  console.log(`\nDatos de prueba borrados: ${borrados}`);
  process.exit(fallan > 0 ? 1 : 0);
})();
