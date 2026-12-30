const db = require('../db');
const config = require('../config');
const mp = require('../utils/mercadopago');
const cobros = require('../utils/cobros');
const alertas = require('../utils/alertas');
const avisos = require('../utils/avisos');
const { sendJson, sendError, readRawBody, readJsonBody } = require('../utils/http');
const { requireAuth } = require('../middleware/requireAuth');
const { isNonEmptyString, parseRegistrationForm } = require('../utils/validate');
const { AppError } = require('../utils/errors');
const {
  eventDivisions, resolveDivision, cleanTeamName, edadEl, rangoDeEdad, MAX_EQUIPO, RESERVATION_WINDOW,
  MP_EN_PROCESO, EN_PROCESO_SQL,
} = require('../utils/categories');
const teams = require('../utils/teams');
const { rateLimit } = require('../utils/rateLimit');
const { inscripcionesCerradas } = require('../utils/fechas');

const PROOF_MAX_BYTES = 5 * 1024 * 1024;
const PROOF_JSON_MAX_BYTES = 7 * 1024 * 1024;
// El tipo que declara el cliente no se cree: se comprueba contra los primeros
// bytes del archivo. Si no, cualquier cosa (un HTML, un ejecutable) entraba
// con solo decir "image/png".
const PROOF_SIGNATURES = {
  'image/png': (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  'application/pdf': (b) => b.length > 5 && b.toString('ascii', 0, 5) === '%PDF-',
};
const ALLOWED_PROOF_MIME = new Set(Object.keys(PROOF_SIGNATURES));

const getEvent = db.prepare("SELECT * FROM events WHERE id = ? AND status = 'published'");
const userDocument = db.prepare('SELECT document_number FROM users WHERE id = ?');
const userBirth = db.prepare('SELECT birth_date FROM users WHERE id = ?');
const tieneReglamento = db.prepare('SELECT 1 FROM event_rules WHERE event_id = ?');
const findRegistration = db.prepare(
  'SELECT * FROM registrations WHERE event_id = ? AND user_id = ?'
);
const insertRegistration = db.prepare(
  `INSERT INTO registrations
     (event_id, user_id, status, amount_cents, poliza_cents, currency, spots,
      emergency_name, emergency_phone, medical_notes,
      division_id, division_label, team_name, team_id, waiver_accepted_at, rules_accepted_at)
   VALUES
     (@event_id, @user_id, 'pending', @amount_cents, @poliza_cents, @currency, @spots,
      @emergency_name, @emergency_phone, @medical_notes,
      @division_id, @division_label, @team_name, @team_id, datetime('now'), @rules_accepted_at)`
);
// Quien abandono un checkout (o cancelo) y vuelve a intentarlo puede corregir
// sus respuestas. Vuelve a 'pending' con la hora de ahora: la reserva de 30
// minutos corre desde este intento, no desde el primero. Antes una
// inscripcion cancelada volvia a pagarse sin ocupar cupo mientras tanto. Se
// cobra el precio de hoy: si el organizador lo cambio despues del primer
// intento, el reintento cobra (y espera) el nuevo.
const updateRegistrationForm = db.prepare(
  `UPDATE registrations
   SET status = 'pending', created_at = datetime('now'),
       amount_cents = @amount_cents, poliza_cents = @poliza_cents, currency = @currency, spots = @spots,
       emergency_name = @emergency_name,
       emergency_phone = @emergency_phone, medical_notes = @medical_notes,
       division_id = @division_id, division_label = @division_label, team_name = @team_name,
       team_id = @team_id, waiver_accepted_at = datetime('now'), rules_accepted_at = @rules_accepted_at
   WHERE id = @id`
);
const guardarPreferencia = db.prepare(
  'UPDATE registrations SET mp_preference_id = @preferencia, mp_cuenta_id = @cuentaId, comision_cents = @comision WHERE id = @id'
);
// Solo se cancela lo que no se pago: tocar una inscripcion pagada cambiaria
// los ingresos del evento sin que haya habido devolucion.
// Tampoco una con el pago en proceso: si se aprueba, quedaria pagada igual.
const cancelPending = db.prepare(
  `UPDATE registrations SET status = 'cancelled'
   WHERE id = @id AND user_id = @user_id AND status = 'pending'
     AND (mp_status IS NULL OR mp_status NOT IN ${EN_PROCESO_SQL})`
);
// paid_at alimenta las metricas de inscripciones por semana. El "status !=
// paid" evita que un reintento le cambie la fecha a una ya pagada.
const markPaidById = db.prepare(
  "UPDATE registrations SET status = 'paid', paid_at = datetime('now') WHERE id = ? AND status != 'paid'"
);
// Un checkout a medias tambien ocupa lugar, pero solo por un rato: si contaramos
// todos los 'pending' para siempre, un carrito abandonado bloquearia el cupo
// indefinidamente. RESERVATION_WINDOW viene de utils/categories.js, que cuenta
// el cupo de cada categoria con la misma regla.

const countOccupiedByOthers = db.prepare(
  `SELECT COALESCE(SUM(spots), 0) AS n FROM registrations
   WHERE event_id = ? AND user_id != ?
     AND (status = 'paid' OR (status = 'pending' AND (created_at > datetime('now', ?) OR mp_status IN ${EN_PROCESO_SQL})))`
);
const listMyRegistrations = db.prepare(
  `SELECT registrations.id, registrations.event_id, registrations.status,
          registrations.amount_cents, registrations.poliza_cents, registrations.currency,
          registrations.proof_filename, registrations.proof_uploaded_at, registrations.created_at,
          registrations.division_id, registrations.division_label, registrations.team_name, registrations.team_id,
          registrations.emergency_name, registrations.emergency_phone, registrations.medical_notes,
          registrations.mp_status, registrations.mp_payment_id, registrations.metodo_pago, events.status AS event_status,
          events.title, events.starts_at, events.location, events.time_confirmed,
          events.registration_open, events.inscripciones_hasta, events.price_cents AS event_price_cents,
          events.image_url AS event_image_url,
          (registrations.proof_data IS NOT NULL) AS has_proof
   FROM registrations JOIN events ON events.id = registrations.event_id
   WHERE registrations.user_id = ?
   ORDER BY registrations.created_at DESC`
);
const getRegistrationById = db.prepare(
  'SELECT * FROM registrations WHERE id = ?'
);
const fechaDelEvento = db.prepare('SELECT starts_at FROM events WHERE id = ?');
const guardarEmergencia = db.prepare(
  `UPDATE registrations SET emergency_name = @emergency_name, emergency_phone = @emergency_phone,
     medical_notes = @medical_notes WHERE id = @id`
);
const saveProof = db.prepare(
  `UPDATE registrations
   SET proof_filename = ?, proof_mime = ?, proof_data = ?, proof_uploaded_at = datetime('now')
   WHERE id = ?`
);

// Comprobar el cupo y crear la inscripcion tienen que ocurrir juntos. Antes
// eran dos pasos sueltos: varias personas podian pasar el mismo control por el
// ultimo lugar y el evento terminaba sobrevendido. El cupo de la categoria
// elegida se cuenta aqui dentro por la misma razon.
function checkDivisionCapacity(event, userId, divisionId) {
  const division = resolveDivision(eventDivisions(event, { excludeUserId: userId }), divisionId);
  if (division?.capacity && division.taken >= division.capacity) {
    throw new AppError(409, division.mode === 'individual'
      ? 'Esa categoría ya no tiene cupo. Elige otra.'
      : 'Esa categoría ya no tiene cupo para más equipos.');
  }
}

// Las edades de la subcategoria se cumplen (D46): cuenta la que la persona
// tiene el dia del evento. La rama y la composicion del equipo siguen solo
// avisando (D13): quien marco "otro" en genero no debe quedar por fuera.
function checkEdad(event, userId, divisionId) {
  const division = resolveDivision(eventDivisions(event), divisionId);
  if (!division || (division.age_min == null && division.age_max == null)) return;
  const nacimiento = userBirth.get(userId)?.birth_date;
  if (!nacimiento) {
    throw new AppError(409, `«${division.label}» pide una edad: agrega tu fecha de nacimiento en Mi cuenta para inscribirte.`);
  }
  const edad = edadEl(nacimiento, event.starts_at);
  if ((division.age_min != null && edad < division.age_min) || (division.age_max != null && edad > division.age_max)) {
    throw new AppError(409, `«${division.label}» es ${rangoDeEdad(division)} y el día del evento vas a tener ${edad}. Elige la que te corresponde.`);
  }
}

// Los que ya ocupan el evento, sin contar a esta persona: un intento suyo no le
// quita su propio lugar.
function verificarCupo(event, userId, puestos) {
  if (event.capacity === null) return;
  const { n } = countOccupiedByOthers.get(event.id, userId, RESERVATION_WINDOW);
  if (n + puestos > event.capacity) throw new AppError(409, 'El evento ya no tiene cupo disponible.');
}

// equipo: null (individual) o { accion: 'crear', size, poliza }. Quien crea el
// equipo es el capitan: paga la plaza completa y ocupa todos sus puestos (D67).
// La poliza es opcional, una por equipo, y se suma a su pago (D71).
const reserveSpot = db.transaction((event, userId, form, equipo) => {
  const existing = findRegistration.get(event.id, userId);
  if (existing?.status === 'paid') {
    throw new AppError(409, 'Ya estás inscrito en este evento.');
  }

  const puestos = equipo?.accion === 'crear' ? equipo.size : 1;
  verificarCupo(event, userId, puestos);
  const poliza = equipo?.accion === 'crear' && equipo.poliza && event.price_cents > 0 ? event.poliza_cents : 0;
  Object.assign(form, { spots: puestos, amount_cents: event.price_cents * puestos, poliza_cents: poliza, currency: event.currency });

  // Si se inscribe por su cuenta, deja de esperar a otro capitan.
  borrarMiSolicitud.run(event.id, userId);

  form.team_id = null;
  if (equipo?.accion === 'crear') {
    // Quien ya creo su equipo y vuelve a intentar el pago sigue con el mismo.
    const previo = existing?.team_id ? teams.equipoPorId.get(existing.team_id) : null;
    const propio = previo && previo.captain_id === userId ? previo : null;
    // El cupo de la categoria cuenta equipos.
    checkDivisionCapacity(event, userId, form.division_id);
    // Dos equipos con el mismo nombre confunden la lista y la premiacion.
    if (teams.nombreEnUso(event.id, userId, propio?.id, form.team_name)) {
      throw new AppError(409, 'Ya hay un equipo con ese nombre en este evento. Elige otro.');
    }
    // El capitan tambien cuenta en la composicion (D81).
    teams.checkComposicion({
      organizerId: event.organizer_id, divisionId: form.division_id, divisionLabel: form.division_label,
      size: equipo.size, generos: [], userId,
    });
    const datos = { name: form.team_name, divisionId: form.division_id, divisionLabel: form.division_label, size: equipo.size };
    if (propio) {
      teams.actualizarDatosEquipo(propio, datos);
      form.team_id = propio.id;
    } else {
      form.team_id = teams.crearEquipo({ eventId: event.id, captainId: userId, ...datos }).id;
    }
  } else if (form.division_id) {
    checkDivisionCapacity(event, userId, form.division_id);
  }
  if (form.division_id) checkEdad(event, userId, form.division_id);

  if (existing) {
    updateRegistrationForm.run({ id: existing.id, ...form });
    return existing;
  }

  const result = insertRegistration.run({ event_id: event.id, user_id: userId, ...form });
  return { id: result.lastInsertRowid };
});

// --- Entrar a un equipo (D67) ---------------------------------------------------
// El capitan ya pago la plaza, asi que aqui no hay cobro. Quien trae el codigo
// llena sus datos y queda esperando a que el capitan lo acepte en Mi cuenta.
const borrarMiSolicitud = db.prepare('DELETE FROM team_requests WHERE event_id = ? AND user_id = ?');
const guardarSolicitud = db.prepare(
  `INSERT INTO team_requests (team_id, event_id, user_id, emergency_name, emergency_phone, medical_notes, rules_accepted_at)
   VALUES (@team_id, @event_id, @user_id, @emergency_name, @emergency_phone, @medical_notes, @rules_accepted_at)
   ON CONFLICT(event_id, user_id) DO UPDATE SET
     team_id = excluded.team_id, emergency_name = excluded.emergency_name,
     emergency_phone = excluded.emergency_phone, medical_notes = excluded.medical_notes,
     rules_accepted_at = excluded.rules_accepted_at,
     waiver_accepted_at = datetime('now'), created_at = datetime('now')`
);
const miSolicitud = db.prepare('SELECT id FROM team_requests WHERE event_id = ? AND user_id = ?');
const misSolicitudes = db.prepare(
  `SELECT tr.id, tr.event_id, teams.name AS team_name, events.title, events.starts_at, events.location,
          events.status AS event_status
   FROM team_requests tr
   JOIN teams ON teams.id = tr.team_id
   JOIN events ON events.id = tr.event_id
   WHERE tr.user_id = ? ORDER BY tr.created_at DESC`
);
const solicitudConEquipo = db.prepare(
  `SELECT tr.*, teams.captain_id, teams.name AS team_name, teams.division_id, teams.division_label,
          teams.size AS team_size, events.currency, events.organizer_id
   FROM team_requests tr
   JOIN teams ON teams.id = tr.team_id
   JOIN events ON events.id = tr.event_id
   WHERE tr.id = ?`
);
const borrarSolicitud = db.prepare('DELETE FROM team_requests WHERE id = ?');
// Una fila puede existir ya: un pago que soltó o una inscripcion cancelada.
const inscribirIntegrante = db.prepare(
  `INSERT INTO registrations
     (event_id, user_id, status, amount_cents, currency, spots,
      emergency_name, emergency_phone, medical_notes,
      division_id, division_label, team_name, team_id, waiver_accepted_at, rules_accepted_at, paid_at)
   VALUES
     (@event_id, @user_id, 'paid', 0, @currency, 0,
      @emergency_name, @emergency_phone, @medical_notes,
      @division_id, @division_label, @team_name, @team_id, @waiver_accepted_at, @rules_accepted_at, datetime('now'))
   ON CONFLICT(event_id, user_id) DO UPDATE SET
     status = 'paid', amount_cents = 0, poliza_cents = 0, currency = excluded.currency, spots = 0,
     emergency_name = excluded.emergency_name, emergency_phone = excluded.emergency_phone,
     medical_notes = excluded.medical_notes, division_id = excluded.division_id,
     division_label = excluded.division_label, team_name = excluded.team_name, team_id = excluded.team_id,
     waiver_accepted_at = excluded.waiver_accepted_at, rules_accepted_at = excluded.rules_accepted_at,
     paid_at = datetime('now'), created_at = datetime('now'),
     mp_preference_id = NULL, mp_payment_id = NULL, mp_status = NULL, mp_cuenta_id = NULL, comision_cents = 0`
);

const pedirEntrada = db.transaction((event, userId, form, code) => {
  if (findRegistration.get(event.id, userId)?.status === 'paid') {
    throw new AppError(409, 'Ya estás inscrito en este evento.');
  }
  const team = teams.equipoPorCodigo.get(event.id, code);
  if (!team) throw new AppError(404, 'No hay ningún equipo con ese código en este evento. Revísalo con tu capitán.');
  if (!teams.pagado(team)) throw new AppError(409, `El equipo ${team.name} todavía no está activo: su capitán tiene que pagar la inscripción primero.`);
  if (teams.integrantesActivos(team.id) >= team.size) throw new AppError(409, `El equipo ${team.name} ya está completo.`);
  if (team.division_id) checkEdad(event, userId, team.division_id);
  teams.checkComposicion({
    organizerId: event.organizer_id, divisionId: team.division_id, divisionLabel: team.division_label,
    size: team.size, teamName: team.name, generos: teams.generosDe(team), userId,
  });
  guardarSolicitud.run({
    team_id: team.id,
    event_id: event.id,
    user_id: userId,
    emergency_name: form.emergency_name,
    emergency_phone: form.emergency_phone,
    medical_notes: form.medical_notes,
    rules_accepted_at: form.rules_accepted_at,
  });
  return miSolicitud.get(event.id, userId);
});

// Devuelve la inscripcion creada, o null si la persona ya estaba inscrita.
const aceptarSolicitud = db.transaction((s) => {
  const yaInscrita = findRegistration.get(s.event_id, s.user_id)?.status === 'paid';
  if (!yaInscrita) {
    if (teams.integrantesActivos(s.team_id) >= s.team_size) throw new AppError(409, 'Tu equipo ya está completo.');
    // Desde que la pidio pudo entrar otro: se mira de nuevo (D81).
    teams.checkComposicion({
      organizerId: s.organizer_id, divisionId: s.division_id, divisionLabel: s.division_label, size: s.team_size,
      teamName: s.team_name, generos: teams.generosDe(teams.equipoPorId.get(s.team_id)), userId: s.user_id, deOtro: true,
    });
    inscribirIntegrante.run(s);
  }
  borrarSolicitud.run(s.id);
  return yaInscrita ? null : findRegistration.get(s.event_id, s.user_id);
});

// Solo el capitan de ese equipo: para cualquier otro, la solicitud no existe.
function solicitudDeMiEquipo(ctx) {
  const id = Number(ctx.params.id);
  const solicitud = Number.isInteger(id) ? solicitudConEquipo.get(id) : null;
  if (!solicitud || solicitud.captain_id !== ctx.user.id) throw new AppError(404, 'No encontramos esa solicitud.');
  return solicitud;
}

function aceptarEntrada(req, res, ctx) {
  const registro = aceptarSolicitud(solicitudDeMiEquipo(ctx));
  if (registro) avisos.inscripcionConfirmada(registro.id);
  sendJson(res, 200, { ok: true });
}

function rechazarEntrada(req, res, ctx) {
  const solicitud = solicitudDeMiEquipo(ctx);
  avisos.solicitudRechazada(solicitud.id);
  borrarSolicitud.run(solicitud.id);
  sendJson(res, 200, { ok: true });
}

// Quien la pidio tambien la puede retirar.
function retirarEntrada(req, res, ctx) {
  const id = Number(ctx.params.id);
  const solicitud = Number.isInteger(id) ? solicitudConEquipo.get(id) : null;
  if (!solicitud || solicitud.user_id !== ctx.user.id) throw new AppError(404, 'No encontramos esa solicitud.');
  borrarSolicitud.run(solicitud.id);
  sendJson(res, 200, { ok: true });
}

async function createCheckout(req, res, ctx) {
  const eventId = Number(ctx.params.id);
  if (!Number.isInteger(eventId)) {
    sendError(res, 400, 'Id de evento inválido.');
    return;
  }

  const event = getEvent.get(eventId);
  if (!event) {
    sendError(res, 404, 'Evento no encontrado.');
    return;
  }

  // Los eventos pasados siguen accesibles desde Eventos; sin esto se podia
  // pagar la inscripcion a algo que ya ocurrio.
  if (new Date(event.starts_at) <= new Date()) {
    throw new AppError(409, 'Este evento ya se realizó y no admite inscripciones.');
  }

  // El documento va en la lista de inscritos (seguro, cronometraje, entrega
  // del kit). Las cuentas de antes de pedirlo lo completan en Mi cuenta.
  if (!userDocument.get(ctx.user.id)?.document_number) {
    throw new AppError(409, 'Para inscribirte necesitamos tu documento de identidad. Complétalo en Mi cuenta.');
  }

  // Las categorias que el organizador asigno al evento.
  const body = await readJsonBody(req);
  const divisions = eventDivisions(event);
  const form = parseRegistrationForm(body);
  // Si el evento tiene reglamento, se acepta antes de inscribirse y queda la
  // fecha: es la prueba de que la persona lo acepto.
  const conReglamento = Boolean(tieneReglamento.get(event.id));
  if (conReglamento && body.rules !== true) {
    throw new AppError(400, 'Lee y acepta el reglamento del evento para inscribirte.');
  }
  form.rules_accepted_at = conReglamento ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;
  form.division_id = null;
  form.division_label = null;
  form.team_name = null;

  let equipo = null;
  if (divisions.length && body.team_action === 'unirme') {
    const code = teams.normalizarCodigo(body.team_code);
    if (!code) throw new AppError(400, `Escribe el código de ${teams.LARGO_CODIGO} caracteres que te pasó tu capitán.`);
    equipo = { accion: 'unirme', code };
  } else if (divisions.length) {
    const division = resolveDivision(divisions, body.division_id);
    if (!division) throw new AppError(400, 'Elige la categoría en la que vas a competir.');
    form.division_id = division.id;
    form.division_label = division.label;

    // En equipos y parejas, quien crea el equipo es el capitan, le pone el
    // nombre y paga la plaza completa. Sus compañeros entran despues con el
    // codigo.
    if (division.mode !== 'individual') {
      const team = cleanTeamName(body.team_name);
      const que = division.mode === 'parejas' ? 'tu pareja' : 'tu equipo';
      if (!team) throw new AppError(400, `Escribe el nombre de ${que}.`);
      if (team.length > MAX_EQUIPO) throw new AppError(400, `El nombre de ${que} puede tener hasta ${MAX_EQUIPO} caracteres.`);
      form.team_name = team;
      equipo = { accion: 'crear', size: division.mode === 'parejas' ? 2 : division.team_size, poliza: body.poliza === true };
    }
  }

  // Anunciado sin abrir (falta precio, hora o lugar), cerrado a mano (D78) o pasado
  // el dia de cierre (D73): no entra nadie nuevo, pero el capitan ya pago su plaza y
  // sus compañeros siguen entrando con el codigo. Aqui y no antes: en un evento sin
  // equipos, decir que se trae un codigo no abre nada.
  if (equipo?.accion !== 'unirme') {
    if (event.registration_open === 0) throw new AppError(409, 'Las inscripciones para este evento todavía no están abiertas.');
    if (inscripcionesCerradas(event)) throw new AppError(409, 'Las inscripciones para este evento ya cerraron.');
  }

  await sinPagoEnProceso(event.id, ctx.user.id);
  if (equipo?.accion === 'unirme') {
    const solicitud = pedirEntrada(event, ctx.user.id, form, equipo.code);
    avisos.solicitudDeEquipo(solicitud.id);
    sendJson(res, 200, { solicitud: true });
    return;
  }
  // Antes de apartar el cupo: si el organizador no puede cobrar, no queda nada a medias.
  const destino = cobros.destinoDe(event);
  // Un evento de afuera siempre tiene precio (D29): sin esto quedaria inscrita gratis.
  if (destino.cuentaId && event.price_cents === 0) throw new AppError(409, 'Este evento todavía no tiene precio. Escríbele a la organización.');
  const registration = reserveSpot(event, ctx.user.id, form, equipo);

  if (event.price_cents === 0) {
    if (markPaidById.run(registration.id).changes) avisos.inscripcionConfirmada(registration.id);
    sendJson(res, 200, { free: true });
    return;
  }

  // Sin el Access Token de Mercado Pago no hay cobro en linea (docs/pagos.md).
  // La inscripcion queda pendiente, como cuando un pago falla, y la persona la
  // puede cancelar.
  if (!config.mercadopago.activo) {
    throw new AppError(503, 'Los pagos en línea todavía no están habilitados para este evento. Escríbele a la organización.');
  }

  // Por cada atleta: el capitan paga la plaza completa y la comision va por todos.
  const comision = destino.comisionPorAtleta * form.spots;
  let preferencia;
  try {
    preferencia = await mp.crearPreferencia({
      registro: { id: registration.id, user_id: ctx.user.id, amount_cents: form.amount_cents, poliza_cents: form.poliza_cents },
      evento: event,
      // En el comprobante de Mercado Pago tambien se ven la categoria y el equipo.
      titulo: [event.title, form.division_label, form.team_name].filter(Boolean).join(' · '),
      cuentaId: destino.cuentaId,
      comision,
    });
  } catch (err) {
    console.error(`[pagos] no se pudo abrir el cobro de la inscripcion ${registration.id}: ${err.message}`);
    alertas.avisar('pagos', 'Abrir el cobro de una inscripción', err.message);
    throw new AppError(502, 'No pudimos abrir el pago con Mercado Pago. Intenta de nuevo en un momento.');
  }
  guardarPreferencia.run({ preferencia: preferencia.id, cuentaId: destino.cuentaId, comision, id: registration.id });
  sendJson(res, 200, { url: preferencia.url });
}

// Las de equipo traen la sala: quienes estan y, para el capitan, el codigo y
// las solicitudes. Despues de inscribirse el equipo no cambia (D50).
function myRegistrations(req, res, ctx) {
  const registrations = listMyRegistrations.all(ctx.user.id).map((r) => ({
    ...r,
    team: r.team_id ? teams.salaDe(r.team_id, ctx.user.id) : null,
  }));
  sendJson(res, 200, { registrations, solicitudes: misSolicitudes.all(ctx.user.id) });
}

// La invitacion: quien abre el enlace del capitan ve a que equipo entra antes
// de inscribirse. Con tope por IP: el codigo es lo unico que protege la sala.
function teamPreview(req, res, ctx) {
  const eventId = Number(ctx.params.id);
  const code = teams.normalizarCodigo(ctx.params.code);
  const event = Number.isInteger(eventId) && code ? getEvent.get(eventId) : null;
  const team = event ? teams.equipoPorCodigo.get(event.id, code) : null;
  if (!team) {
    sendError(res, 404, 'No hay ningún equipo con ese código en este evento.');
    return;
  }
  sendJson(res, 200, { team: teams.vistaPrevia(team) });
}

// Con un pago en proceso en Mercado Pago no se abre otro cobro: se pagaria dos
// veces (D52). Antes se le pregunta a Mercado Pago, por si el aviso de que ese
// pago ya se resolvio no llego.
async function sinPagoEnProceso(eventId, userId) {
  const previa = findRegistration.get(eventId, userId);
  if (previa?.status !== 'pending' || !MP_EN_PROCESO.includes(previa.mp_status)) return;
  let estado = previa.mp_status;
  if (config.mercadopago.activo && previa.mp_payment_id) {
    try {
      estado = mp.aplicarPago(await mp.obtenerPago(previa.mp_payment_id, previa.mp_cuenta_id), previa.mp_cuenta_id).estado;
    } catch (err) {
      console.error(`[pagos] revisar el pago ${previa.mp_payment_id}: ${err.message}`);
    }
  }
  if (estado === 'pagada') throw new AppError(409, 'Ya estás inscrito en este evento.');
  if (MP_EN_PROCESO.includes(estado)) {
    throw new AppError(409, 'Tu pago está en proceso en Mercado Pago. Apenas se apruebe, tu inscripción queda confirmada: no lo pagues de nuevo.');
  }
}

// Corregir el contacto de emergencia o las indicaciones medicas de una
// inscripcion (D77): cambian el telefono o se les paso una alergia, y la
// organizacion tiene que ver lo correcto. Hasta que empiece el evento.
async function editarEmergencia(req, res, ctx) {
  const id = Number(ctx.params.id);
  const reg = Number.isInteger(id) ? getRegistrationById.get(id) : null;
  if (!reg || reg.user_id !== ctx.user.id) throw new AppError(404, 'No encontramos esa inscripción.');
  if (reg.status === 'cancelled') throw new AppError(409, 'Esa inscripción ya no está activa.');
  if (new Date(fechaDelEvento.get(reg.event_id).starts_at) <= new Date()) throw new AppError(409, 'Este evento ya se realizó.');
  // Las mismas reglas de inscribirse. El deslinde ya se acepto al inscribirse.
  const form = parseRegistrationForm({ ...(await readJsonBody(req)), waiver: true });
  guardarEmergencia.run({ ...form, id: reg.id });
  sendJson(res, 200, { ok: true });
}

// Soltar un checkout a medias: libera el cupo y limpia "Mis inscripciones".
function cancelMyRegistration(req, res, ctx) {
  const registrationId = Number(ctx.params.id);
  if (!Number.isInteger(registrationId)) {
    sendError(res, 400, 'Inscripción inválida.');
    return;
  }

  const result = cancelPending.run({ id: registrationId, user_id: ctx.user.id });
  if (result.changes === 0) {
    const propia = getRegistrationById.get(registrationId);
    const enProceso = propia?.user_id === ctx.user.id && MP_EN_PROCESO.includes(propia.mp_status);
    sendError(res, 409, enProceso
      ? 'Tu pago está en proceso en Mercado Pago: no se puede cancelar hasta que se resuelva.'
      : 'Solo puedes cancelar una inscripción que aún no está pagada.');
    return;
  }
  sendJson(res, 200, { ok: true });
}

async function uploadProof(req, res, ctx) {
  const registrationId = Number(ctx.params.id);
  if (!Number.isInteger(registrationId)) {
    sendError(res, 400, 'Id de inscripción inválido.');
    return;
  }
  const registration = getRegistrationById.get(registrationId);
  if (!registration || registration.user_id !== ctx.user.id) {
    sendError(res, 404, 'Inscripción no encontrada.');
    return;
  }
  if (registration.status !== 'paid') {
    sendError(res, 409, 'Solo puedes adjuntar un comprobante en inscripciones ya pagadas.');
    return;
  }

  const body = await readJsonBody(req, PROOF_JSON_MAX_BYTES);
  const { filename, mime } = body;
  let { data } = body;

  if (!isNonEmptyString(filename, 200) || typeof mime !== 'string' || !ALLOWED_PROOF_MIME.has(mime)) {
    sendError(res, 400, 'Adjunta una imagen (JPG, PNG o WEBP) o un PDF válido.');
    return;
  }
  if (typeof data !== 'string' || data.length === 0) {
    sendError(res, 400, 'Falta el archivo.');
    return;
  }
  if (data.startsWith('data:') && data.includes(',')) {
    data = data.slice(data.indexOf(',') + 1);
  }

  let buffer;
  try {
    buffer = Buffer.from(data, 'base64');
  } catch {
    buffer = null;
  }
  if (!buffer || buffer.length === 0 || buffer.length > PROOF_MAX_BYTES) {
    sendError(res, 413, 'El archivo debe pesar 5 MB o menos.');
    return;
  }
  if (!PROOF_SIGNATURES[mime](buffer)) {
    sendError(res, 400, 'El archivo no es una imagen (JPG, PNG o WEBP) ni un PDF válido.');
    return;
  }

  saveProof.run(filename.trim(), mime, buffer, registrationId);
  sendJson(res, 200, { ok: true });
}

function downloadProof(req, res, ctx) {
  const registrationId = Number(ctx.params.id);
  if (!Number.isInteger(registrationId)) {
    sendError(res, 400, 'Id de inscripción inválido.');
    return;
  }
  const registration = getRegistrationById.get(registrationId);
  const isOwner = registration && registration.user_id === ctx.user.id;
  if (!registration || !(isOwner || ctx.user.role === 'root')) {
    sendError(res, 404, 'Inscripción no encontrada.');
    return;
  }
  if (!registration.proof_data) {
    sendError(res, 404, 'No hay comprobante adjunto.');
    return;
  }
  // Es un archivo que subio una persona: no se guarda en ninguna cache, y si es
  // una imagen se abre en una zona aislada (sandbox) que no puede correr nada
  // con la sesion del sitio. Al PDF no se le pone: el visor de Chrome no abre
  // dentro de un sandbox.
  const cabeceras = {
    'Content-Type': registration.proof_mime,
    'Content-Length': registration.proof_data.length,
    'Content-Disposition': `inline; filename="${encodeURIComponent(registration.proof_filename)}"`,
    'Cache-Control': 'private, no-store',
  };
  if (registration.proof_mime !== 'application/pdf') {
    cabeceras['Content-Security-Policy'] = "default-src 'none'; img-src 'self'; sandbox";
  }
  res.writeHead(200, cabeceras);
  res.end(registration.proof_data);
}

// Aviso de Mercado Pago (Webhooks): trae el id de un pago. Lo unico que
// cuenta es lo que responde la API de Mercado Pago sobre ese pago
// (mp.aplicarPago); el aviso no se cree. Por eso una firma que no cuadra no lo
// frena (D70): queda en Estado de la web y en el registro, y el pago se consulta
// igual. Frenarlo no protege nada y dejaba sin confirmar a quien ya pago. Sin un
// 200, Mercado Pago reintenta.
async function webhookMercadoPago(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let cuerpo = {};
  try {
    cuerpo = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
  } catch {
    cuerpo = {};
  }
  const tipo = cuerpo.type || url.searchParams.get('type') || url.searchParams.get('topic');
  const pagoId = String(cuerpo.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id') ?? '');

  const firma = req.headers['x-signature'];
  const secreto = config.mercadopago.webhookSecret;
  if (firma && secreto) {
    const requestId = req.headers['x-request-id'];
    const firmaOk = mp.firmaValida({ firma, requestId, dataId: url.searchParams.get('data.id'), secreto });
    mp.notarAviso(firmaOk);
    if (!firmaOk) console.warn(`[pagos] firma que no cuadra: ${url.search || 'sin datos en la direccion'}, request-id ${requestId ? 'si' : 'no'}`);
  }
  if (!config.mercadopago.activo || tipo !== 'payment' || !/^\d{1,20}$/.test(pagoId)) {
    sendJson(res, 200, { ok: true, ignorado: true });
    return;
  }
  // Los cobros de un organizador avisan con ?cuenta=N, y los de la aplicacion traen el
  // user_id de quien vendio. Solo dice con que cuenta preguntar: vale lo que responda la API.
  const cuenta = cobros.cuentaPorId(Number(url.searchParams.get('cuenta')) || 0) || cobros.cuentaDeCollector(cuerpo.user_id);
  const cuentaId = cuenta?.id ?? null;
  try {
    const { estado } = mp.aplicarPago(await mp.obtenerPago(pagoId, cuentaId), cuentaId);
    // Como quedo va solo al registro: esta puerta es publica.
    console.log(`[pagos] aviso del pago ${pagoId}: ${estado}`);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    // Lo que no existe no aparece con reintentos: es el boton de simular del
    // panel de Mercado Pago, que manda un pago inventado.
    if (err.status === 404) {
      sendJson(res, 200, { ok: true, ignorado: true });
      return;
    }
    console.error(`[pagos] aviso del pago ${pagoId}: ${err.message}`);
    alertas.avisar('pagos', `Consultar el pago ${pagoId} que avisó Mercado Pago`, err.message);
    sendError(res, 502, 'No se pudo consultar el pago.');
  }
}

// Al volver de Mercado Pago (/pago/listo?payment_id=...): se consulta el pago
// por si el aviso todavia no llego, y la pagina dice como quedo. Solo lo pide
// quien se inscribio.
const PAGO_EN_PROCESO = new Set(['pending', 'in_process', 'authorized', 'in_mediation']);
async function confirmarPago(req, res, ctx) {
  const { payment_id: pagoId } = await readJsonBody(req);
  if (!/^\d{1,20}$/.test(String(pagoId ?? ''))) throw new AppError(400, 'Ese pago no es válido.');
  if (!config.mercadopago.activo) throw new AppError(503, 'Los pagos en línea todavía no están habilitados.');
  let pago;
  let cuentaId;
  try {
    ({ pago, cuentaId } = await mp.obtenerPagoDe(ctx.user.id, String(pagoId)));
  } catch (err) {
    console.error(`[pagos] confirmar el pago ${pagoId}: ${err.message}`);
    throw new AppError(502, 'No pudimos consultar el pago con Mercado Pago. Revisa Mi cuenta en unos minutos.');
  }
  const { estado, registro } = mp.aplicarPago(pago, cuentaId);
  if (!registro || registro.user_id !== ctx.user.id) throw new AppError(404, 'No encontramos ese pago entre tus inscripciones.');
  const resultado = estado === 'pagada' || registro.status === 'paid' ? 'pagada'
    : estado === 'monto-distinto' ? 'revisar'
      : PAGO_EN_PROCESO.has(estado) ? 'pendiente' : 'rechazada';
  sendJson(res, 200, { estado: resultado, event_id: registro.event_id });
}

function registerRoutes(router) {
  // Con tope: ademas de abrir un checkout, la inscripcion con "unirme" prueba
  // un codigo de equipo, y sin limite se podian adivinar codigos por aqui
  // aunque la vista previa del equipo si lo tuviera.
  router.post('/api/events/:id/register', rateLimit('inscripcion', { max: 60, windowMs: 10 * 60_000 }, requireAuth(createCheckout)));
  router.get('/api/events/:id/teams/:code', rateLimit('codigo-equipo', { max: 60, windowMs: 10 * 60_000 }, teamPreview));
  router.get('/api/account/registrations', requireAuth(myRegistrations));
  router.post('/api/account/registrations/:id/cancel', requireAuth(cancelMyRegistration));
  router.put('/api/account/registrations/:id/emergencia', rateLimit('emergencia', { max: 30, windowMs: 60 * 60_000 }, requireAuth(editarEmergencia)));
  router.post('/api/account/solicitudes/:id/aceptar', requireAuth(aceptarEntrada));
  router.post('/api/account/solicitudes/:id/rechazar', requireAuth(rechazarEntrada));
  router.post('/api/account/solicitudes/:id/retirar', requireAuth(retirarEntrada));
  router.post('/api/account/registrations/:id/proof', rateLimit('comprobante', { max: 20, windowMs: 60 * 60_000 }, requireAuth(uploadProof)));
  router.get('/api/account/registrations/:id/proof', requireAuth(downloadProof));
  // Con tope generoso: Mercado Pago avisa varias veces por pago (creado,
  // actualizado) y reintenta.
  router.post('/api/webhooks/mercadopago', rateLimit('webhook-mp', { max: 600, windowMs: 10 * 60_000 }, webhookMercadoPago));
  router.post('/api/pagos/confirmar', rateLimit('pago-confirmar', { max: 30, windowMs: 10 * 60_000 }, requireAuth(confirmarPago)));
}

module.exports = { registerRoutes, verificarCupo, checkDivisionCapacity, checkEdad };
