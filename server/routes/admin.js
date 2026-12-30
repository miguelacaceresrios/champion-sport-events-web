const db = require('../db');
const { sendJson, readJsonBody } = require('../utils/http');
const { isValidEmail } = require('../utils/validate');
const { requireRoot } = require('../middleware/requireAuth');
const { destroyAllSessions } = require('../utils/session');
const { AppError } = require('../utils/errors');
const { crearEnlace } = require('../utils/recuperacion');
const { crearCuenta } = require('../utils/cuentas');
const config = require('../config');
const mp = require('../utils/mercadopago');
const { ultimaCopia } = require('../utils/copias');
const {
  DATOS_LEGALES, datosLegales, guardarDatosLegales, DATOS_REDES, datosRedes, guardarDatosRedes,
  DATOS_PORTADA, datosPortada, guardarDatosPortada, datosAvisos, guardarDatosAvisos,
} = require('../utils/ajustes');
const alertas = require('../utils/alertas');
const { tamanoDeEquipo } = require('../utils/categories');
const { resumenDeVisitas } = require('./visitas');
const enlaces = require('../utils/enlaces');

const listUsers = db.prepare(
  `SELECT users.id, users.name, users.email, users.role, users.city, users.disabled_at, users.created_at, users.cobro_propio,
          EXISTS (SELECT 1 FROM mp_cuentas c WHERE c.user_id = users.id AND c.activa = 1 AND c.caida_at IS NULL) AS cobro_conectado,
          (SELECT COUNT(*) FROM registrations r WHERE r.user_id = users.id AND r.status = 'paid') AS paid_registrations
   FROM users ORDER BY users.created_at DESC`
);
const findById = db.prepare('SELECT id, name, role, disabled_at FROM users WHERE id = ?');
const setDisabled = db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?');

// --- Metricas -------------------------------------------------------------
// Todo sale de inscripciones PAGADAS: un checkout abandonado no es un
// participante ni un ingreso.

const totals = db.prepare(
  `SELECT
     (SELECT COUNT(*) FROM users WHERE role = 'cliente') AS participants,
     (SELECT COUNT(*) FROM users WHERE role = 'cliente' AND created_at >= datetime('now', '-30 days')) AS new_participants_30d,
     (SELECT COUNT(*) FROM registrations WHERE status = 'paid') AS paid_registrations,
     (SELECT COUNT(*) FROM registrations WHERE status = 'pending') AS pending_registrations,
     (SELECT COUNT(*) FROM registrations r JOIN teams t ON t.id = r.team_id
        WHERE r.status = 'paid' AND t.captain_id = r.user_id) AS paid_teams,
     (SELECT COALESCE(SUM(amount_cents), 0) FROM registrations WHERE status = 'paid') AS revenue_cents,
     (SELECT COALESCE(SUM(comision_cents), 0) FROM registrations WHERE status = 'paid') AS comisiones_cents,
     (SELECT COALESCE(SUM(poliza_cents), 0) FROM registrations WHERE status = 'paid') AS polizas_cents,
     (SELECT COALESCE(SUM(amount_cents), 0) FROM shirt_orders WHERE status = 'paid') AS camisetas_cents,
     (SELECT COUNT(DISTINCT user_id) FROM registrations WHERE status = 'paid') AS paying_participants,
     (SELECT COUNT(*) FROM (SELECT user_id FROM registrations WHERE status = 'paid'
        GROUP BY user_id HAVING COUNT(DISTINCT event_id) >= 2)) AS repeat_participants,
     (SELECT COUNT(*) FROM events WHERE status = 'published' AND starts_at >= @now) AS upcoming_events,
     (SELECT COUNT(*) FROM events WHERE status = 'published' AND starts_at < @now) AS past_events,
     (SELECT COUNT(*) FROM events WHERE status = 'cancelled') AS cancelled_events`
);

const perEvent = db.prepare(
  `SELECT events.id, events.organizer_id, events.title, events.starts_at, events.time_confirmed, events.capacity, events.category, events.status,
          events.price_cents, events.currency, events.registration_open, events.recordatorios,
          COALESCE(SUM(r.spots), 0) AS paid,
          COALESCE(SUM(r.amount_cents + r.poliza_cents), 0)
            + (SELECT COALESCE(SUM(s.amount_cents), 0) FROM shirt_orders s WHERE s.event_id = events.id AND s.status = 'paid') AS revenue_cents
   FROM events
   LEFT JOIN registrations r ON r.event_id = events.id AND r.status = 'paid'
   GROUP BY events.id
   ORDER BY events.starts_at DESC`
);

// Una persona inscrita a tres eventos cuenta una vez en la demografia.
const participantProfiles = db.prepare(
  `SELECT DISTINCT users.id, users.gender, users.birth_date, users.city
   FROM users JOIN registrations r ON r.user_id = users.id AND r.status = 'paid'`
);

const byCategory = db.prepare(
  `SELECT e.category AS label, COUNT(*) AS value
   FROM registrations r JOIN events e ON e.id = r.event_id
   WHERE r.status = 'paid'
   GROUP BY e.category ORDER BY value DESC`
);

// Las pagadas desde una fecha, para la serie por semana. Por dia casi todo
// salia en cero: las inscripciones llegan en picos (cuando se abre un evento,
// cuando se acerca), asi que la semana es la unidad que se lee.
const paidSince = db.prepare(
  `SELECT COALESCE(paid_at, created_at) AS at
   FROM registrations
   WHERE status = 'paid' AND COALESCE(paid_at, created_at) >= ?`
);
const SEMANAS = 12;

// Colombia no cambia de hora: siempre UTC-5. Las semanas empiezan el lunes,
// en hora de aqui (una inscripcion del domingo a las 9 p. m. es del domingo).
const COLOMBIA_MS = 5 * 3_600_000;
function lunesDe(ms) {
  const d = new Date(ms - COLOMBIA_MS);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

function seriePorSemana() {
  const primera = lunesDe(Date.now());
  primera.setUTCDate(primera.getUTCDate() - (SEMANAS - 1) * 7);
  // Las fechas de la base van en UTC ("2026-10-28 14:05:00").
  const desde = new Date(primera.getTime() + COLOMBIA_MS).toISOString().replace('T', ' ').slice(0, 19);
  const porSemana = new Map();
  for (const { at } of paidSince.all(desde)) {
    const lunes = lunesDe(Date.parse(`${at.replace(' ', 'T')}Z`)).toISOString().slice(0, 10);
    porSemana.set(lunes, (porSemana.get(lunes) || 0) + 1);
  }
  const serie = [];
  for (let i = 0; i < SEMANAS; i += 1) {
    const lunes = new Date(primera);
    lunes.setUTCDate(primera.getUTCDate() + i * 7);
    const label = lunes.toISOString().slice(0, 10);
    serie.push({ label, value: porSemana.get(label) || 0 });
  }
  return serie;
}

const AGE_BUCKETS = [
  ['Menos de 18', 0, 17],
  ['18 a 24', 18, 24],
  ['25 a 34', 25, 34],
  ['35 a 44', 35, 44],
  ['45 a 54', 45, 54],
  ['55 o más', 55, 200],
];

function ageFrom(birthDate) {
  const birth = new Date(`${birthDate}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  if (now.getUTCMonth() < birth.getUTCMonth()
    || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate())) {
    age -= 1;
  }
  return age;
}

function countBy(items, keyFn) {
  const counts = new Map();
  for (const item of items) {
    const key = keyFn(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function getStats(req, res) {
  const now = new Date().toISOString();
  const profiles = participantProfiles.all();

  const ageCounts = countBy(profiles, (p) => {
    if (!p.birth_date) return 'Sin dato';
    const age = ageFrom(p.birth_date);
    return AGE_BUCKETS.find(([, min, max]) => age >= min && age <= max)?.[0] || 'Sin dato';
  });
  const byAge = [...AGE_BUCKETS.map(([label]) => label), 'Sin dato']
    .map((label) => ({ label, value: ageCounts.get(label) || 0 }))
    .filter((row) => row.label !== 'Sin dato' || row.value > 0);

  const byGender = [...countBy(profiles, (p) => p.gender || 'sin_dato')]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);

  // Top 8 ciudades; el resto se suma en "Otras" para que el grafico no se
  // vuelva una lista interminable.
  const cities = [...countBy(profiles, (p) => (p.city || '').trim() || 'Sin dato')]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
  const byCity = cities.slice(0, 8);
  const otherCities = cities.slice(8).reduce((sum, c) => sum + c.value, 0);
  if (otherCities > 0) byCity.push({ label: 'Otras', value: otherCities });

  const events = perEvent.all().map((e) => ({
    ...e,
    occupancy: e.capacity ? Math.round((e.paid / e.capacity) * 100) : null,
    team_size: tamanoDeEquipo(e),
  }));

  sendJson(res, 200, {
    totals: totals.get({ now }),
    events,
    byAge,
    byGender,
    byCity,
    byCategory: byCategory.all(),
    // Doce semanas completas, con ceros: una semana sin ventas tambien es un dato.
    timeline: seriePorSemana(),
    visitas: resumenDeVisitas(),
    generatedAt: now,
  });
}

// --- Cuentas --------------------------------------------------------------

function getUsers(req, res) {
  sendJson(res, 200, { users: listUsers.all() });
}

// La persona pone su contraseña con el enlace de acceso que se le pasa (D69):
// asi nadie mas la conoce y no hay una temporal dando vueltas por un chat.
async function createUser(req, res, ctx) {
  sendJson(res, 201, crearCuenta(await readJsonBody(req), ctx.user.id));
}

function loadTargetUser(ctx) {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'Id de usuario inválido.');
  const target = findById.get(id);
  if (!target) throw new AppError(404, 'Usuario no encontrado.');
  // Ni a si mismo ni a otro root: el admin no puede dejar el sitio sin admin.
  if (target.id === ctx.user.id || target.role === 'root') {
    throw new AppError(403, 'No se puede suspender una cuenta de administrador.');
  }
  return target;
}

function suspendUser(req, res, ctx) {
  const target = loadTargetUser(ctx);
  setDisabled.run(new Date().toISOString(), target.id);
  destroyAllSessions(target.id);
  console.log(`[admin] ${new Date().toISOString()} admin=${ctx.user.id} suspendio usuario=${target.id}`);
  sendJson(res, 200, { ok: true });
}

function reactivateUser(req, res, ctx) {
  const target = loadTargetUser(ctx);
  setDisabled.run(null, target.id);
  console.log(`[admin] ${new Date().toISOString()} admin=${ctx.user.id} reactivo usuario=${target.id}`);
  sendJson(res, 200, { ok: true });
}

// Genera un enlace de un solo uso para que alguien que perdio su contrasena
// pueda ponerse una nueva. Es el respaldo de "Olvide mi contrasena" (que
// llega por correo): el admin se lo pasa por donde ya habla con esa persona.
function createResetLink(req, res, ctx) {
  const target = loadTargetUser(ctx);
  const { url, vence } = crearEnlace(target.id, ctx.user.id);

  console.log(`[admin] ${new Date().toISOString()} admin=${ctx.user.id} genero enlace de recuperación usuario=${target.id}`);
  sendJson(res, 200, {
    url,
    expires_at: vence,
    name: target.name,
  });
}

// Estado de la web (D69): si cada pieza esta funcionando, sin entrar a ningun
// servidor.
async function estadoDeLaWeb(req, res) {
  sendJson(res, 200, {
    pagos: await mp.cuentaConectada(),
    reparto: config.reparto.activo,
    aviso: mp.ultimoAvisoDePago(),
    correo: { activo: config.correo.activo },
    copia: { ultima: ultimaCopia() || null },
    legales_faltan: datosLegales().filter((d) => !d.opcional && !d.valor).map((d) => d.etiqueta),
    avisos_a: alertas.correoDeAvisos() || null,
    produccion: config.isProd,
  });
}

function verAjustes(req, res) {
  sendJson(res, 200, { datos: datosLegales() });
}

async function guardarAjustes(req, res) {
  const body = await readJsonBody(req);
  const valores = {};
  for (const d of DATOS_LEGALES) {
    const valor = typeof body[d.clave] === 'string' ? body[d.clave].trim() : '';
    if (valor.length > d.largo) throw new AppError(400, `${d.etiqueta}: puede tener hasta ${d.largo} caracteres.`);
    valores[d.clave] = valor;
  }
  guardarDatosLegales(valores);
  sendJson(res, 200, { datos: datosLegales() });
}

function verRedes(req, res) {
  sendJson(res, 200, { datos: datosRedes() });
}

// Cada enlace va a la web tal cual: solo https, como todos los demas (D55).
async function guardarRedes(req, res) {
  const body = await readJsonBody(req);
  const valores = {};
  for (const d of DATOS_REDES) {
    const valor = typeof body[d.clave] === 'string' ? body[d.clave].trim() : '';
    valores[d.clave] = valor ? enlaces.enlaceValido(valor) : '';
  }
  guardarDatosRedes(valores);
  sendJson(res, 200, { datos: datosRedes() });
}

function verPortada(req, res) {
  sendJson(res, 200, { datos: datosPortada() });
}

// Texto plano: la pagina lo escapa al ponerlo (paginas.js). Ninguno queda vacio por
// error: vacio vuelve el de siempre.
async function guardarPortada(req, res) {
  const body = await readJsonBody(req);
  const valores = {};
  for (const d of DATOS_PORTADA) {
    const valor = typeof body[d.clave] === 'string' ? body[d.clave].replace(/\s+/g, ' ').trim() : '';
    if (valor.length > d.largo) throw new AppError(400, `${d.etiqueta}: puede tener hasta ${d.largo} caracteres.`);
    valores[d.clave] = valor;
  }
  guardarDatosPortada(valores);
  sendJson(res, 200, { datos: datosPortada() });
}

function verAvisos(req, res) {
  sendJson(res, 200, { datos: datosAvisos() });
}

// Un correo nuevo recibe uno de prueba: asi se sabe que llegan.
async function guardarAvisos(req, res) {
  const body = await readJsonBody(req);
  const correo = typeof body.correo === 'string' ? body.correo.trim().toLowerCase() : '';
  // Obligatorio: sin el nadie se entera de un cliente nuevo ni de una falla.
  if (!isValidEmail(correo)) throw new AppError(400, 'Escribe un correo válido.');
  const antes = alertas.correoDeAvisos();
  guardarDatosAvisos({ correo });
  let prueba = null;
  if (correo !== antes) {
    prueba = await alertas.avisoDePrueba(correo).then(() => true, (err) => {
      console.error(`[alertas] aviso de prueba: ${err.message}`);
      return false;
    });
  }
  sendJson(res, 200, { datos: datosAvisos(), prueba });
}

function registerRoutes(router) {
  router.get('/api/admin/estado', requireRoot(estadoDeLaWeb));
  router.get('/api/admin/portada', requireRoot(verPortada));
  router.put('/api/admin/portada', requireRoot(guardarPortada));
  router.get('/api/admin/avisos', requireRoot(verAvisos));
  router.put('/api/admin/avisos', requireRoot(guardarAvisos));
  router.get('/api/admin/ajustes', requireRoot(verAjustes));
  router.put('/api/admin/ajustes', requireRoot(guardarAjustes));
  router.get('/api/admin/redes', requireRoot(verRedes));
  router.put('/api/admin/redes', requireRoot(guardarRedes));
  router.get('/api/admin/stats', requireRoot(getStats));
  router.get('/api/admin/users', requireRoot(getUsers));
  router.post('/api/admin/users', requireRoot(createUser));
  router.post('/api/admin/users/:id/suspend', requireRoot(suspendUser));
  router.post('/api/admin/users/:id/reactivate', requireRoot(reactivateUser));
  router.post('/api/admin/users/:id/reset-link', requireRoot(createResetLink));
}

module.exports = { registerRoutes };
