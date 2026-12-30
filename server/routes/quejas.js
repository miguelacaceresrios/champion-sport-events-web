// Peticiones, quejas y reclamos (D79). La ley pide atenderlos en el mismo medio en que
// se vende y dejar rastro: cada uno recibe un radicado con fecha y hora, con el que la
// persona consulta como va (Ley 1480, art. 50, literal g). La organizacion los recibe
// en Panel > Quejas y responde desde ahi: la respuesta llega por correo.
const crypto = require('node:crypto');
const db = require('../db');
const { sendJson, readJsonBody } = require('../utils/http');
const { isValidEmail, isNonEmptyString, isValidPhone } = require('../utils/validate');
const { requireEmpresa } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const { organizacionDe } = require('../utils/organizacion');
const { diaEnColombia } = require('../utils/fechas');
const avisos = require('../utils/avisos');

const TIPOS = new Set(['peticion', 'queja', 'reclamo', 'retracto']);
const MENSAJE_MAX = 2000;

const insertar = db.prepare(
  `INSERT INTO quejas (radicado, tipo, nombre, correo, telefono, user_id, evento_id, mensaje)
   VALUES (@radicado, @tipo, @nombre, @correo, @telefono, @user_id, @evento_id, @mensaje)`
);
const ponerRadicado = db.prepare('UPDATE quejas SET radicado = ? WHERE id = ?');
const eventoPublico = db.prepare("SELECT 1 FROM events WHERE id = ? AND status = 'published'");
const porId = db.prepare(
  `SELECT q.*, e.title AS evento, e.organizer_id
   FROM quejas q LEFT JOIN events e ON e.id = q.evento_id WHERE q.id = ?`
);
const porRadicado = db.prepare(
  `SELECT q.radicado, q.tipo, q.estado, q.respuesta, q.respondida_at, q.created_at, e.title AS evento
   FROM quejas q LEFT JOIN events e ON e.id = q.evento_id
   WHERE q.radicado = ? AND q.correo = ?`
);
const ORDEN = "ORDER BY q.estado = 'abierta' DESC, q.created_at DESC, q.id DESC";
const CAMPOS = `q.id, q.radicado, q.tipo, q.nombre, q.correo, q.telefono, q.mensaje, q.estado, q.respuesta,
                q.respondida_at, q.created_at, e.title AS evento, q.user_id, q.evento_id`;
const todas = db.prepare(`SELECT ${CAMPOS} FROM quejas q LEFT JOIN events e ON e.id = q.evento_id ${ORDEN}`);
const deOrganizacion = db.prepare(
  `SELECT ${CAMPOS} FROM quejas q LEFT JOIN events e ON e.id = q.evento_id
   WHERE e.organizer_id = @organizador OR (q.evento_id IS NULL AND @principal = 1)
   ${ORDEN}`
);
const responderla = db.prepare(
  `UPDATE quejas SET estado = 'respondida', respuesta = ?, respondida_at = datetime('now'), respondida_por = ?
   WHERE id = ? AND estado = 'abierta'`
);

// El numero sale del id para que se pueda decir por telefono: "la 12".
const radicar = db.transaction((datos) => {
  const { lastInsertRowid: id } = insertar.run({ ...datos, radicado: `pendiente-${crypto.randomUUID()}` });
  const radicado = `PQR-${diaEnColombia().slice(0, 4)}-${String(id).padStart(4, '0')}`;
  ponerRadicado.run(radicado, id);
  return { id, radicado };
});

function parseQueja(body) {
  if (!TIPOS.has(body.tipo)) throw new AppError(400, 'Elige qué quieres hacer.');
  if (!isNonEmptyString(body.nombre, 120)) throw new AppError(400, 'Escribe tu nombre.');
  if (!isValidEmail(body.correo)) throw new AppError(400, 'Escribe un correo válido: ahí te respondemos.');
  const telefono = typeof body.telefono === 'string' ? body.telefono.trim() : '';
  if (telefono && !isValidPhone(telefono)) throw new AppError(400, 'Ese teléfono no es válido. Déjalo vacío si prefieres.');
  if (!isNonEmptyString(body.mensaje, MENSAJE_MAX)) throw new AppError(400, `Cuéntanos qué pasó, en máximo ${MENSAJE_MAX} caracteres.`);
  const evento = Number(body.evento_id);
  return {
    tipo: body.tipo,
    nombre: body.nombre.trim(),
    correo: body.correo.trim().toLowerCase(),
    telefono: telefono || null,
    evento_id: Number.isInteger(evento) && eventoPublico.get(evento) ? evento : null,
    mensaje: body.mensaje.trim(),
  };
}

async function crear(req, res, ctx) {
  const datos = parseQueja(await readJsonBody(req));
  const { id, radicado } = radicar({ ...datos, user_id: ctx.user?.id ?? null });
  avisos.quejaRecibida(id);
  sendJson(res, 201, { radicado, creada: new Date().toISOString() });
}

// Con el radicado y el correo: el numero solo no deja leer lo de otra persona.
async function consultar(req, res) {
  const { radicado, correo } = await readJsonBody(req);
  const fila = typeof radicado === 'string' && typeof correo === 'string'
    ? porRadicado.get(radicado.trim().toUpperCase(), correo.trim().toLowerCase())
    : null;
  if (!fila) throw new AppError(404, 'No encontramos ese radicado con ese correo. Revísalos.');
  sendJson(res, 200, { queja: fila });
}

// Un retracto o una devolucion (D81): lo que esa persona pago por Mercado Pago y sigue
// activo, para devolverlo desde la misma tarjeta. Se busca por su cuenta o por el
// correo con que radico; si nombro un evento, solo lo de ese evento. Quien organiza
// ve solo lo de sus eventos.
const cuentaPorCorreo = db.prepare('SELECT id FROM users WHERE email = ?');
const pagosDePersona = db.prepare(
  `SELECT 'inscripcion' AS tipo, r.id, r.event_id, e.title AS evento, r.amount_cents + r.poliza_cents AS monto_cents,
          COALESCE(t.captain_id = r.user_id, 0) AS es_capitan, r.team_name AS detalle
   FROM registrations r JOIN events e ON e.id = r.event_id LEFT JOIN teams t ON t.id = r.team_id
   WHERE r.user_id = @usuario AND r.status = 'paid' AND r.mp_payment_id IS NOT NULL AND r.registrado_por IS NULL
     AND r.amount_cents + r.poliza_cents > 0
     AND (@evento IS NULL OR r.event_id = @evento) AND (@organizador IS NULL OR e.organizer_id = @organizador)
   UNION ALL
   SELECT 'camiseta', o.id, o.event_id, e.title, o.amount_cents, 0, COALESCE(cm.nombre, o.model) || ' talla ' || o.size
   FROM shirt_orders o JOIN events e ON e.id = o.event_id
   LEFT JOIN camiseta_modelos cm ON cm.event_id = o.event_id AND cm.clave = o.model
   WHERE o.user_id = @usuario AND o.status = 'paid' AND o.mp_payment_id IS NOT NULL
     AND (@evento IS NULL OR o.event_id = @evento) AND (@organizador IS NULL OR e.organizer_id = @organizador)`
);

function conPagos(q, organizador) {
  if (q.tipo !== 'retracto') return q;
  const usuario = q.user_id ?? cuentaPorCorreo.get(q.correo)?.id;
  const pagos = usuario ? pagosDePersona.all({ usuario, evento: q.evento_id, organizador }) : [];
  return { ...q, pagos };
}

// La organizacion principal ve tambien las que no son de un evento.
const esPrincipal = (user) => organizacionDe({ role: 'root', id: user.id }) === user.id;

function listar(req, res, ctx) {
  const lista = ctx.user.role === 'root'
    ? todas.all()
    : deOrganizacion.all({ organizador: ctx.user.id, principal: esPrincipal(ctx.user) ? 1 : 0 });
  const organizador = ctx.user.role === 'root' ? null : ctx.user.id;
  sendJson(res, 200, { quejas: lista.map((q) => conPagos(q, organizador)) });
}

function cargarPropia(ctx) {
  const id = Number(ctx.params.id);
  const queja = Number.isInteger(id) ? porId.get(id) : null;
  if (!queja) throw new AppError(404, 'No encontramos esa solicitud.');
  const puede = ctx.user.role === 'root'
    || queja.organizer_id === ctx.user.id
    || (queja.evento_id === null && esPrincipal(ctx.user));
  if (!puede) throw new AppError(404, 'No encontramos esa solicitud.');
  return queja;
}

async function responder(req, res, ctx) {
  const queja = cargarPropia(ctx);
  const { respuesta } = await readJsonBody(req);
  if (!isNonEmptyString(respuesta, MENSAJE_MAX)) throw new AppError(400, `Escribe la respuesta, en máximo ${MENSAJE_MAX} caracteres.`);
  if (!responderla.run(respuesta.trim(), ctx.user.id, queja.id).changes) throw new AppError(409, 'Esta solicitud ya tiene respuesta.');
  avisos.quejaRespondida(queja.id);
  sendJson(res, 200, { ok: true });
}

function registerRoutes(router) {
  router.post('/api/quejas', rateLimit('radicar-queja', { max: 5, windowMs: 60 * 60_000 }, crear));
  router.post('/api/quejas/consultar', rateLimit('consultar-queja', { max: 20, windowMs: 10 * 60_000 }, consultar));
  router.get('/api/quejas', requireEmpresa(listar));
  router.post('/api/quejas/:id/responder', rateLimit('responder-queja', { max: 60, windowMs: 60 * 60_000 }, requireEmpresa(responder)));
}

module.exports = { registerRoutes };
