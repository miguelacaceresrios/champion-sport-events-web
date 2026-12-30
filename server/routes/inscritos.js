// Lo que la organizacion hace a mano con una inscripcion (D79): agregar a quien pago
// en efectivo o por transferencia, o una cortesia; pasar a alguien de equipo o de
// categoria y anular. Quien se inscribe sigue sin poder cambiarse (D50, Art. 12 del
// reglamento de 12 Horas): esto es para corregir errores y solo lo hace quien organiza.
const crypto = require('node:crypto');
const db = require('../db');
const { hashPassword } = require('../utils/hash');
const { sendJson, readJsonBody } = require('../utils/http');
const { isValidEmail, isNonEmptyString, parseProfile, parseRegistrationForm } = require('../utils/validate');
const { requireAuth } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const { eventDivisions, resolveDivision, cleanTeamName, MAX_EQUIPO, MP_EN_PROCESO } = require('../utils/categories');
const teams = require('../utils/teams');
const avisos = require('../utils/avisos');
const config = require('../config');
const mp = require('../utils/mercadopago');
const { loadManagedEvent } = require('./events');
const { verificarCupo, checkDivisionCapacity, checkEdad } = require('./payments');

const METODOS = new Set(['efectivo', 'transferencia', 'cortesia']);
const MONTO_MAX = 1_000_000;

const personaPorCorreo = db.prepare('SELECT id, name, document_number FROM users WHERE email = ?');
const crearCuenta = db.prepare(
  `INSERT INTO users (name, email, password_hash, role, document_type, document_number, phone, birth_date, gender, city,
                      privacy_accepted_at, terms_accepted_at)
   VALUES (@name, @email, @password_hash, 'cliente', @document_type, @document_number, @phone, @birth_date, @gender, @city,
           datetime('now'), datetime('now'))`
);
const inscripcionDe = db.prepare('SELECT * FROM registrations WHERE event_id = ? AND user_id = ?');
const inscripcionPorId = db.prepare('SELECT * FROM registrations WHERE id = ? AND event_id = ?');
const quitarSolicitud = db.prepare('DELETE FROM team_requests WHERE event_id = ? AND user_id = ?');
const quitarSolicitudesDelEquipo = db.prepare('DELETE FROM team_requests WHERE team_id = ?');
// Una fila puede existir ya: un pago que quedo a medias o una inscripcion cancelada.
const inscribir = db.prepare(
  `INSERT INTO registrations
     (event_id, user_id, status, amount_cents, poliza_cents, currency, spots, emergency_name, emergency_phone, medical_notes,
      division_id, division_label, team_name, team_id, waiver_accepted_at, paid_at, metodo_pago, registrado_por)
   VALUES
     (@event_id, @user_id, 'paid', @amount_cents, @poliza_cents, @currency, @spots, @emergency_name, @emergency_phone, @medical_notes,
      @division_id, @division_label, @team_name, @team_id, datetime('now'), datetime('now'), @metodo_pago, @registrado_por)
   ON CONFLICT(event_id, user_id) DO UPDATE SET
     status = 'paid', amount_cents = excluded.amount_cents, poliza_cents = excluded.poliza_cents, currency = excluded.currency,
     spots = excluded.spots, emergency_name = excluded.emergency_name, emergency_phone = excluded.emergency_phone,
     medical_notes = excluded.medical_notes, division_id = excluded.division_id, division_label = excluded.division_label,
     team_name = excluded.team_name, team_id = excluded.team_id, waiver_accepted_at = excluded.waiver_accepted_at,
     paid_at = excluded.paid_at, created_at = datetime('now'), metodo_pago = excluded.metodo_pago,
     registrado_por = excluded.registrado_por, mp_preference_id = NULL, mp_payment_id = NULL, mp_status = NULL,
     mp_cuenta_id = NULL, comision_cents = 0`
);
const cancelar = db.prepare("UPDATE registrations SET status = 'cancelled' WHERE id = ?");
const cancelarCompaneros = db.prepare(
  "UPDATE registrations SET status = 'cancelled', mp_status = 'refunded' WHERE team_id = ? AND user_id != ? AND status = 'paid'"
);
const pasarAEquipo = db.prepare(
  `UPDATE registrations SET team_id = @team_id, team_name = @team_name, division_id = @division_id,
     division_label = @division_label, spots = 0 WHERE id = @id`
);
const cambiarCategoria = db.prepare('UPDATE registrations SET division_id = ?, division_label = ? WHERE id = ?');
const cambiarCategoriaDelEquipo = db.prepare('UPDATE teams SET division_id = ?, division_label = ? WHERE id = ?');
const cambiarCategoriaDeIntegrantes = db.prepare(
  "UPDATE registrations SET division_id = ?, division_label = ? WHERE team_id = ? AND status != 'cancelled'"
);
const integrantesDelEquipo = db.prepare("SELECT user_id FROM registrations WHERE team_id = ? AND status = 'paid'");
const anotarCambio = db.prepare('INSERT INTO team_changes (event_id, team_id, user_id, kind, detail) VALUES (?, ?, ?, ?, ?)');

const esCapitan = (reg) => Boolean(reg.team_id) && teams.equipoPorId.get(reg.team_id)?.captain_id === reg.user_id;

// Si ya tiene cuenta con ese correo el formulario no le pide sus datos otra vez.
function buscarPersona(req, res, ctx) {
  loadManagedEvent(ctx);
  const correo = String(ctx.url.searchParams.get('correo') || '').trim().toLowerCase();
  const persona = isValidEmail(correo) ? personaPorCorreo.get(correo) : null;
  sendJson(res, 200, { persona: persona ? { name: persona.name, con_documento: Boolean(persona.document_number) } : null });
}

// Lo que cuenta el recaudo es lo que se recibio de verdad, no el precio.
function parsePago(body, event) {
  if (!METODOS.has(body.metodo)) throw new AppError(400, 'Elige cómo pagó: efectivo, transferencia o cortesía.');
  if (body.metodo === 'cortesia') return { metodo: body.metodo, recibido: 0 };
  const pesos = Number(body.monto);
  if (!Number.isInteger(pesos) || pesos < 0 || pesos > MONTO_MAX * 100) throw new AppError(400, 'Escribe cuánto recibieron, en pesos y sin puntos.');
  if (!pesos && event.price_cents > 0) throw new AppError(400, 'Escribe cuánto recibieron. Si no pagó nada, es una cortesía.');
  return { metodo: body.metodo, recibido: pesos * 100 };
}

const agregarEnTransaccion = db.transaction((event, organizador, datos) => {
  const { correo, cuenta, form, equipo, division, pago, conPoliza } = datos;
  let persona = personaPorCorreo.get(correo);
  const cuentaNueva = !persona;
  if (cuentaNueva) {
    const { lastInsertRowid: id } = crearCuenta.run({ ...cuenta, email: correo, password_hash: hashPassword(crypto.randomBytes(24).toString('hex')) });
    persona = { id, name: cuenta.name };
  }
  const previa = inscripcionDe.get(event.id, persona.id);
  if (previa?.status === 'paid') throw new AppError(409, `${persona.name} ya está en este evento.`);
  if (previa?.status === 'pending' && MP_EN_PROCESO.includes(previa.mp_status)) {
    throw new AppError(409, `${persona.name} tiene un pago en proceso en Mercado Pago. Espera a que se resuelva.`);
  }

  const fila = {
    ...form,
    event_id: event.id,
    user_id: persona.id,
    currency: event.currency,
    registrado_por: organizador,
    metodo_pago: null,
    amount_cents: 0,
    poliza_cents: 0,
    spots: 1,
    division_id: null,
    division_label: null,
    team_name: null,
    team_id: null,
  };

  if (equipo?.code) {
    // Entra a un equipo ya pago: no paga ni ocupa cupo nuevo (D67).
    const team = teams.equipoPorCodigo.get(event.id, equipo.code);
    if (!team) throw new AppError(404, 'No encontramos ese equipo en este evento.');
    if (!teams.pagado(team)) throw new AppError(409, `${team.name} todavía no tiene el pago de su capitán.`);
    if (teams.integrantesActivos(team.id, persona.id) >= team.size) throw new AppError(409, `${team.name} ya está completo.`);
    if (team.division_id) checkEdad(event, persona.id, team.division_id);
    teams.checkComposicion({
      organizerId: event.organizer_id, divisionId: team.division_id, divisionLabel: team.division_label, size: team.size,
      teamName: team.name, generos: teams.generosDe(team), userId: persona.id, deOtro: true,
    });
    Object.assign(fila, {
      spots: 0, team_id: team.id, team_name: team.name, division_id: team.division_id, division_label: team.division_label,
    });
  } else {
    const puestos = equipo ? equipo.size : 1;
    verificarCupo(event, persona.id, puestos);
    if (division) {
      checkDivisionCapacity(event, persona.id, division.id);
      checkEdad(event, persona.id, division.id);
    }
    const poliza = conPoliza && pago.recibido >= event.poliza_cents ? event.poliza_cents : 0;
    Object.assign(fila, {
      spots: puestos,
      metodo_pago: pago.metodo,
      amount_cents: pago.recibido - poliza,
      poliza_cents: poliza,
      division_id: division?.id ?? null,
      division_label: division?.label ?? null,
    });
    if (equipo) {
      if (teams.nombreEnUso(event.id, persona.id, null, equipo.name)) throw new AppError(409, 'Ya hay un equipo con ese nombre en este evento.');
      teams.checkComposicion({
        organizerId: event.organizer_id, divisionId: division.id, divisionLabel: division.label, size: equipo.size,
        generos: [], userId: persona.id, deOtro: true,
      });
      const team = teams.crearEquipo({
        eventId: event.id, captainId: persona.id, name: equipo.name, divisionId: division.id, divisionLabel: division.label, size: equipo.size,
      });
      Object.assign(fila, { team_id: team.id, team_name: team.name });
    }
  }

  quitarSolicitud.run(event.id, persona.id);
  inscribir.run(fila);
  return { registroId: inscripcionDe.get(event.id, persona.id).id, cuentaNueva, nombre: persona.name };
});

async function agregar(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  if (event.status === 'cancelled') throw new AppError(409, 'Este evento está cancelado.');
  const body = await readJsonBody(req);
  if (body.autorizo !== true) throw new AppError(400, 'Confirma que firmó el deslinde y autorizó el uso de sus datos.');
  const correo = typeof body.correo === 'string' ? body.correo.trim().toLowerCase() : '';
  if (!isValidEmail(correo)) throw new AppError(400, 'Escribe un correo válido: ahí le llega su inscripción.');
  const form = parseRegistrationForm({ ...body, waiver: true });

  let cuenta = null;
  if (!personaPorCorreo.get(correo)) {
    if (!isNonEmptyString(body.nombre, 120)) throw new AppError(400, 'Escribe el nombre de la persona.');
    cuenta = { name: body.nombre.trim(), ...parseProfile(body) };
  }

  const divisions = eventDivisions(event);
  let equipo = null;
  let division = null;
  if (divisions.length && body.team_code) {
    const code = teams.normalizarCodigo(body.team_code);
    if (!code) throw new AppError(400, 'Elige el equipo.');
    equipo = { code };
  } else if (divisions.length) {
    division = resolveDivision(divisions, body.division_id);
    if (!division) throw new AppError(400, 'Elige la categoría.');
    if (division.mode !== 'individual') {
      const nombre = cleanTeamName(body.team_name);
      if (!nombre) throw new AppError(400, 'Escribe el nombre del equipo.');
      if (nombre.length > MAX_EQUIPO) throw new AppError(400, `El nombre del equipo puede tener hasta ${MAX_EQUIPO} caracteres.`);
      equipo = { name: nombre, size: division.mode === 'parejas' ? 2 : division.team_size };
    }
  }

  const pago = equipo?.code ? null : parsePago(body, event);
  const resultado = agregarEnTransaccion(event, ctx.user.id, {
    correo, cuenta, form, equipo, division, pago, conPoliza: body.poliza === true && Boolean(equipo?.name),
  });
  avisos.inscripcionConfirmada(resultado.registroId);
  if (resultado.cuentaNueva) avisos.cuentaCreadaPorOrganizacion(resultado.registroId);
  sendJson(res, 201, { ok: true, cuenta_nueva: resultado.cuentaNueva });
}

function cargarInscripcion(ctx) {
  const event = loadManagedEvent(ctx);
  const id = Number(ctx.params.rid);
  const reg = Number.isInteger(id) ? inscripcionPorId.get(id, event.id) : null;
  if (!reg) throw new AppError(404, 'No encontramos esa inscripción.');
  if (reg.status !== 'paid') throw new AppError(409, 'Esa inscripción no está activa.');
  return { event, reg };
}

const anularEnTransaccion = db.transaction((reg, capitan) => {
  cancelar.run(reg.id);
  if (capitan) {
    cancelarCompaneros.run(reg.team_id, reg.user_id);
    quitarSolicitudesDelEquipo.run(reg.team_id);
  }
});

// Lo que entro por Mercado Pago se devuelve alla, y eso cancela la inscripcion: si se
// anulara aqui, la plata quedaria cobrada. Un integrante no pago nada.
function anular(req, res, ctx) {
  const { reg } = cargarInscripcion(ctx);
  const capitan = esCapitan(reg);
  const integrante = Boolean(reg.team_id) && !capitan;
  if (!reg.registrado_por && !integrante) {
    throw new AppError(409, 'Esta inscripción se pagó por Mercado Pago: la devolución se hace allá y se cancela sola.');
  }
  anularEnTransaccion(reg, capitan);
  avisos.inscripcionAnulada(reg.id);
  sendJson(res, 200, { ok: true });
}

// Devolver lo pagado por Mercado Pago (D81), sin entrar alla. Se devuelve todo; al
// quedar devuelto, la inscripcion se cancela sola (y el equipo, si es el capitan).
async function devolver(req, res, ctx) {
  const { reg } = cargarInscripcion(ctx);
  if (reg.registrado_por || !reg.mp_payment_id || reg.amount_cents + reg.poliza_cents <= 0) {
    throw new AppError(409, 'Esta inscripción no se pagó por Mercado Pago: no hay nada que devolver allá.');
  }
  if (!config.mercadopago.activo) throw new AppError(503, 'Mercado Pago no está conectado.');
  const { estado } = await mp.devolverPago(reg.mp_payment_id, reg.mp_cuenta_id);
  console.log(`[pagos] ${new Date().toISOString()} usuario=${ctx.user.id} devolvio la inscripcion ${reg.id}: ${estado}`);
  sendJson(res, 200, { estado: estado === 'devuelta' ? 'devuelta' : 'en-proceso' });
}

// --- Escribirles a los inscritos (D81) -------------------------------------------
// Un cambio de hora o de lugar, algo que tienen que traer. Le llega a cada persona con
// una inscripcion pagada, aunque haya apagado los recordatorios: es del evento al que
// va. Queda anotado que se dijo, quien lo mando y a cuantas personas les llego.
const inscritosPagados = db.prepare(
  "SELECT DISTINCT u.name, u.email FROM registrations r JOIN users u ON u.id = r.user_id WHERE r.event_id = ? AND r.status = 'paid'"
);
const anotarMensaje = db.prepare(
  'INSERT INTO mensajes (event_id, autor_id, asunto, mensaje, personas) VALUES (?, ?, ?, ?, ?)'
);
const mensajesDelEvento = db.prepare(
  `SELECT m.id, m.asunto, m.mensaje, m.personas, m.created_at, u.name AS autor
   FROM mensajes m LEFT JOIN users u ON u.id = m.autor_id WHERE m.event_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 20`
);

function verMensajes(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  sendJson(res, 200, {
    personas: inscritosPagados.all(event.id).filter((p) => p.email).length,
    se_puede: event.status !== 'cancelled',
    mensajes: mensajesDelEvento.all(event.id),
  });
}

async function escribirAInscritos(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  if (event.status === 'cancelled') throw new AppError(409, 'Este evento está cancelado: a los inscritos ya les llegó el aviso.');
  const body = await readJsonBody(req);
  const asunto = typeof body.asunto === 'string' ? body.asunto.replace(/\s+/g, ' ').trim() : '';
  const mensaje = typeof body.mensaje === 'string' ? body.mensaje.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  if (!asunto || asunto.length > 120) throw new AppError(400, 'Escribe el asunto, en máximo 120 caracteres.');
  if (!mensaje || mensaje.length > 2000) throw new AppError(400, 'Escribe el mensaje, en máximo 2000 caracteres.');
  const personas = inscritosPagados.all(event.id).filter((p) => p.email);
  if (!personas.length) throw new AppError(409, 'Todavía no hay inscritos pagados a quienes escribirles.');
  const { lastInsertRowid: id } = anotarMensaje.run(event.id, ctx.user.id, asunto, mensaje, personas.length);
  avisos.mensajeAInscritos(id, personas);
  sendJson(res, 201, { personas: personas.length });
}

const moverDeEquipo = db.transaction((event, reg, destino) => {
  if (reg.team_id) anotarCambio.run(event.id, reg.team_id, reg.user_id, 'salida', 'La movió la organización');
  pasarAEquipo.run({
    id: reg.id, team_id: destino.id, team_name: destino.name, division_id: destino.division_id, division_label: destino.division_label,
  });
  anotarCambio.run(event.id, destino.id, reg.user_id, 'entrada', 'La movió la organización');
  quitarSolicitud.run(event.id, reg.user_id);
});

function moverAEquipo(event, reg, valor) {
  const code = teams.normalizarCodigo(valor);
  const destino = code ? teams.equipoPorCodigo.get(event.id, code) : null;
  if (!destino) throw new AppError(404, 'No encontramos ese equipo en este evento.');
  if (destino.id === reg.team_id) throw new AppError(409, 'Ya está en ese equipo.');
  if (esCapitan(reg)) throw new AppError(409, 'Es el capitán: su pago sostiene al equipo y no se puede mover.');
  if (!teams.pagado(destino)) throw new AppError(409, `${destino.name} todavía no tiene el pago de su capitán.`);
  if (teams.integrantesActivos(destino.id) >= destino.size) throw new AppError(409, `${destino.name} ya está completo.`);
  if (destino.division_id) checkEdad(event, reg.user_id, destino.division_id);
  teams.checkComposicion({
    organizerId: event.organizer_id, divisionId: destino.division_id, divisionLabel: destino.division_label, size: destino.size,
    teamName: destino.name, generos: teams.generosDe(destino), userId: reg.user_id, deOtro: true,
  });
  moverDeEquipo(event, reg, destino);
  return `Ahora estás en ${destino.name}.`;
}

const moverEquipoDeCategoria = db.transaction((team, division) => {
  cambiarCategoriaDelEquipo.run(division.id, division.label, team.id);
  cambiarCategoriaDeIntegrantes.run(division.id, division.label, team.id);
});

function moverACategoria(event, reg, id) {
  const division = resolveDivision(eventDivisions(event), id);
  if (!division) throw new AppError(400, 'Elige la categoría.');
  if (division.id === reg.division_id) throw new AppError(409, 'Ya está en esa categoría.');
  checkDivisionCapacity(event, reg.user_id, division.id);

  if (reg.team_id) {
    if (!esCapitan(reg)) throw new AppError(409, 'La categoría es del equipo: cámbiala desde la fila del capitán.');
    const team = teams.equipoPorId.get(reg.team_id);
    const tamano = division.mode === 'parejas' ? 2 : division.team_size;
    if (division.mode === 'individual' || tamano !== team.size) throw new AppError(409, `Esa categoría no es para equipos de ${team.size}.`);
    for (const { user_id: persona } of integrantesDelEquipo.all(team.id)) checkEdad(event, persona, division.id);
    moverEquipoDeCategoria(team, division);
  } else {
    if (division.mode !== 'individual') throw new AppError(409, 'Esa categoría es por equipos.');
    checkEdad(event, reg.user_id, division.id);
    cambiarCategoria.run(division.id, division.label, reg.id);
  }
  return `Ahora compites en ${division.label}.`;
}

async function mover(req, res, ctx) {
  const { event, reg } = cargarInscripcion(ctx);
  const body = await readJsonBody(req);
  const detalle = body.team_code ? moverAEquipo(event, reg, body.team_code) : moverACategoria(event, reg, body.division_id);
  avisos.inscripcionCambiada(reg.id, detalle);
  sendJson(res, 200, { ok: true });
}

function registerRoutes(router) {
  const cambiar = (nombre, handler) => rateLimit(nombre, { max: 200, windowMs: 60 * 60_000 }, requireAuth(handler));
  router.get('/api/events/:id/persona', rateLimit('buscar-persona', { max: 200, windowMs: 60 * 60_000 }, requireAuth(buscarPersona)));
  router.post('/api/events/:id/inscripciones', cambiar('agregar-inscripcion', agregar));
  router.post('/api/events/:id/registrations/:rid/anular', cambiar('anular-inscripcion', anular));
  router.post('/api/events/:id/registrations/:rid/devolver', cambiar('devolver-inscripcion', devolver));
  router.get('/api/events/:id/mensajes', requireAuth(verMensajes));
  router.post('/api/events/:id/mensajes', rateLimit('escribir-inscritos', { max: 10, windowMs: 60 * 60_000 }, requireAuth(escribirAInscritos)));
  router.post('/api/events/:id/registrations/:rid/mover', cambiar('mover-inscripcion', mover));
}

module.exports = { registerRoutes };
