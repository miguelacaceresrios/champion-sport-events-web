// Avisos por correo de una inscripcion: "inscripcion confirmada" cuando el
// pago se aprueba o al inscribirse en un evento gratis (D53), y los
// recordatorios una semana antes y la vispera (D63). Salen en segundo plano:
// si un correo falla, la inscripcion no cambia y queda una linea en el
// registro de errores.
const db = require('../db');
const config = require('../config');
const {
  enviarCorreo, correoDeInscripcion, correoDeRecordatorio, correoDeSolicitud, correoDeRechazo, correoDeCamiseta,
  correoDeQueja, correoDeQuejaNueva, correoDeInteresado, correoDeRespuesta, correoDeCuentaCreada, correoDeCambioDeInscripcion, correoDeAnulacion,
  correoDeEventoCancelado, correoDeDevolucion, correoDeEquipoDevuelto, correoDePagoPendiente, correoDeMensaje, correoDeVenta,
} = require('./correo');
const { EN_PROCESO_SQL, tamanoDeEquipo } = require('./categories');
const { inscripcionesCerradas } = require('./fechas');
const { datoLegal } = require('./ajustes');
const { nombreDeModelo, camisetaAbierta } = require('./camisetas');
const { registrarError } = require('./errorLog');
const { avisar, falloDeCorreo, correoDeAvisos } = require('./alertas');
const { ZONA, diaEnColombia } = require('./fechas');

const datosDe = db.prepare(
  `SELECT r.id, r.event_id, r.amount_cents, r.poliza_cents, r.currency, r.division_label,
          u.name, u.email,
          e.title, e.starts_at, e.ends_at, e.time_confirmed, e.location,
          t.name AS team_name, t.code AS team_code, (t.captain_id = r.user_id) AS is_captain,
          (SELECT c.poliza_cents FROM registrations c WHERE c.team_id = r.team_id AND c.user_id = t.captain_id AND c.status = 'paid') AS equipo_poliza_cents
   FROM registrations r
   JOIN users u ON u.id = r.user_id
   JOIN events e ON e.id = r.event_id
   LEFT JOIN teams t ON t.id = r.team_id
   WHERE r.id = ? AND r.status = 'paid'`
);

function inscripcionConfirmada(registroId) {
  const datos = datosDe.get(registroId);
  if (!datos?.email) return;
  const conCamiseta = camisetaAbierta({ id: datos.event_id, title: datos.title, starts_at: datos.starts_at });
  const correo = correoDeInscripcion({ ...datos, con_camiseta: conCamiseta }, config.appUrl);
  enviarCorreo({ para: datos.email, nombre: datos.name, ...correo })
    .catch(falloDeCorreo(`confirmación de la inscripción ${registroId}`));
}

// "Se inscribio Marta, van 12" (D102): a quien organiza, cuando un pago se aprueba. El
// primero sale al momento; los de la hora siguiente van juntos en uno solo, para no
// llenarle el correo ni gastar el cupo diario de envios. Los eventos de Champion avisan al
// correo de Admin > Ajustes. aviso_venta_at marca lo ya avisado.
const ventaDe = db.prepare('SELECT event_id FROM registrations WHERE id = ?');
const ventasSinAvisar = db.prepare(
  `SELECT r.id, u.name, t.name AS equipo FROM registrations r
   JOIN users u ON u.id = r.user_id LEFT JOIN teams t ON t.id = r.team_id
   WHERE r.event_id = ? AND r.status = 'paid' AND r.amount_cents > 0 AND r.mp_payment_id IS NOT NULL AND r.aviso_venta_at IS NULL
   ORDER BY r.paid_at, r.id`
);
const eventosConVentas = db.prepare(
  `SELECT DISTINCT event_id FROM registrations
   WHERE status = 'paid' AND amount_cents > 0 AND mp_payment_id IS NOT NULL AND aviso_venta_at IS NULL`
);
const eventoVendido = db.prepare(
  `SELECT e.id, e.title, e.organizer_id, e.capacity, e.currency, u.email, u.name, u.cobro_propio,
          (SELECT MAX(aviso_venta_at) FROM registrations WHERE event_id = e.id) AS ultimo,
          (SELECT COUNT(*) FROM registrations WHERE event_id = e.id AND status = 'paid' AND spots > 0) AS lugares,
          (SELECT COALESCE(SUM(amount_cents + poliza_cents), 0) FROM registrations WHERE event_id = e.id AND status = 'paid') AS recaudado
   FROM events e JOIN users u ON u.id = e.organizer_id WHERE e.id = ?`
);
const marcarVenta = db.prepare('UPDATE registrations SET aviso_venta_at = ? WHERE id = ?');

function avisarVentas(eventoId, ahora = new Date()) {
  const e = eventoVendido.get(eventoId);
  const para = e?.cobro_propio ? e.email : correoDeAvisos() || datoLegal('correo');
  if (!para || (e.ultimo && e.ultimo > comoSqlite(new Date(ahora.getTime() - 3600_000)))) return 0;
  const ventas = ventasSinAvisar.all(eventoId);
  if (!ventas.length) return 0;
  const equipo = tamanoDeEquipo(e);
  const marcar = db.transaction((valor) => { for (const v of ventas) marcarVenta.run(valor, v.id); });
  marcar(comoSqlite(ahora));
  enviarCorreo({
    para, nombre: e.cobro_propio ? e.name : undefined,
    ...correoDeVenta({ ...e, equipo, quienes: ventas.map((v) => (equipo && v.equipo) || v.name) }, config.appUrl),
  }).catch((err) => {
    marcar(null);
    falloDeCorreo(`aviso de venta del evento ${eventoId}`)(err);
  });
  return 1;
}

// Si algo falla aqui, el pago ya quedo registrado y tiene que seguir su curso.
function ventaNueva(registroId) {
  try { avisarVentas(ventaDe.get(registroId).event_id); } catch (err) { registrarError('aviso de venta', err); }
}
const avisarVentasPendientes = () => eventosConVentas.all().reduce((n, { event_id: id }) => n + avisarVentas(id), 0);

// Las solicitudes para entrar a un equipo (D67): al capitan, que tiene que
// aceptarla, y a quien la pidio si se la rechazan.
const solicitudDe = db.prepare(
  `SELECT tr.id, u.name, u.email, e.title, t.name AS team_name, c.name AS captain_name, c.email AS captain_email
   FROM team_requests tr
   JOIN users u ON u.id = tr.user_id
   JOIN events e ON e.id = tr.event_id
   JOIN teams t ON t.id = tr.team_id
   JOIN users c ON c.id = t.captain_id
   WHERE tr.id = ?`
);

function solicitudDeEquipo(solicitudId) {
  const d = solicitudDe.get(solicitudId);
  if (!d?.captain_email) return;
  enviarCorreo({ para: d.captain_email, nombre: d.captain_name, ...correoDeSolicitud(d, config.appUrl) })
    .catch(falloDeCorreo(`solicitud de equipo ${solicitudId}`));
}

// Se llama antes de borrar la solicitud: lee sus datos de ahi.
function solicitudRechazada(solicitudId) {
  const d = solicitudDe.get(solicitudId);
  if (!d?.email) return;
  enviarCorreo({ para: d.email, nombre: d.name, ...correoDeRechazo(d, config.appUrl) })
    .catch(falloDeCorreo(`rechazo de la solicitud ${solicitudId}`));
}

// La camiseta oficial quedo pagada (D66): una sola vez, al pasar a pagada.
const camisetaDe = db.prepare(
  `SELECT o.event_id, o.model, o.size, o.quantity, o.amount_cents, o.currency, u.name, u.email,
          e.title, e.starts_at, e.ends_at, e.time_confirmed, e.location
   FROM shirt_orders o JOIN users u ON u.id = o.user_id JOIN events e ON e.id = o.event_id
   WHERE o.id = ?`
);

function camisetaPagada(pedidoId) {
  const d = camisetaDe.get(pedidoId);
  if (!d?.email) return;
  const correo = correoDeCamiseta({ ...d, modelo_nombre: nombreDeModelo(d.event_id, d.model) }, config.appUrl);
  enviarCorreo({ para: d.email, nombre: d.name, ...correo })
    .catch(falloDeCorreo(`camiseta ${pedidoId}`));
}

// --- Quejas (D79) --------------------------------------------------------------
// A quien la radico, con su numero; y a la organizacion, al correo de Admin > Ajustes.
const quejaDe = db.prepare(
  'SELECT q.*, e.title AS evento FROM quejas q LEFT JOIN events e ON e.id = q.evento_id WHERE q.id = ?'
);

function quejaRecibida(id) {
  const d = quejaDe.get(id);
  if (!d) return;
  enviarCorreo({ para: d.correo, nombre: d.nombre, ...correoDeQueja(d, config.appUrl) })
    .catch(falloDeCorreo(`radicado ${d.radicado}`));
  const organizacion = datoLegal('correo');
  if (!organizacion) return;
  enviarCorreo({ para: organizacion, ...correoDeQuejaNueva(d, config.appUrl) })
    .catch(falloDeCorreo(`aviso del radicado ${d.radicado}`));
}

// A la organizacion, cuando alguien quiere montar su evento (D89).
// Sin correo de contacto, al de los avisos de fallas: un cliente no se puede perder.
function interesadoNuevo(datos) {
  const organizacion = datoLegal('correo') || correoDeAvisos();
  if (!organizacion) return;
  enviarCorreo({ para: organizacion, ...correoDeInteresado(datos, config.appUrl) })
    .catch(falloDeCorreo('aviso de un interesado en montar su evento'));
}

function quejaRespondida(id) {
  const d = quejaDe.get(id);
  if (!d) return;
  enviarCorreo({ para: d.correo, nombre: d.nombre, ...correoDeRespuesta(d, config.appUrl) })
    .catch(falloDeCorreo(`respuesta del radicado ${d.radicado}`));
}

// --- Lo que hace la organizacion a mano (D79) ------------------------------------
const personaDe = db.prepare(
  `SELECT u.name, u.email, e.title FROM registrations r
   JOIN users u ON u.id = r.user_id JOIN events e ON e.id = r.event_id WHERE r.id = ?`
);

function avisarPersona(registroId, armar, etiqueta) {
  const d = personaDe.get(registroId);
  if (!d?.email) return;
  enviarCorreo({ para: d.email, nombre: d.name, ...armar(d) })
    .catch(falloDeCorreo(`${etiqueta} de la inscripción ${registroId}`));
}

const cuentaCreadaPorOrganizacion = (id) => avisarPersona(id, (d) => correoDeCuentaCreada(d, config.appUrl), 'cuenta nueva');
const inscripcionCambiada = (id, detalle) => avisarPersona(id, (d) => correoDeCambioDeInscripcion(d, detalle, config.appUrl), 'cambio');
const inscripcionAnulada = (id) => avisarPersona(id, (d) => correoDeAnulacion(d, config.appUrl), 'anulación');

// --- Evento cancelado (D80) ------------------------------------------------------
// A cada persona con una inscripcion o una camiseta pagada. La plata no se devuelve
// sola: se pide en /quejas y la organizacion la devuelve en Mercado Pago.
const afectados = db.prepare(
  `SELECT u.name, u.email, e.title FROM users u JOIN events e ON e.id = @id
   WHERE u.id IN (SELECT user_id FROM registrations WHERE event_id = @id AND status = 'paid'
                  UNION SELECT user_id FROM shirt_orders WHERE event_id = @id AND status = 'paid')`
);

function eventoCancelado(eventoId) {
  for (const d of afectados.all({ id: eventoId })) {
    if (!d.email) continue;
    enviarCorreo({ para: d.email, nombre: d.name, ...correoDeEventoCancelado(d, config.appUrl) })
      .catch(falloDeCorreo(`cancelación del evento ${eventoId}`));
  }
}

// --- Devoluciones (D81) ----------------------------------------------------------
// Las llama mercadopago.js cuando un pago queda devuelto, se haya devuelto desde el
// panel o desde Mercado Pago.
const devueltaDe = db.prepare(
  `SELECT r.amount_cents + r.poliza_cents AS monto_cents, r.currency, u.name, u.email, e.title,
          CASE WHEN t.captain_id = r.user_id THEN t.name END AS team_name
   FROM registrations r JOIN users u ON u.id = r.user_id JOIN events e ON e.id = r.event_id
   LEFT JOIN teams t ON t.id = r.team_id WHERE r.id = ?`
);
const camisetaDevueltaDe = db.prepare(
  `SELECT o.amount_cents AS monto_cents, o.currency, u.name, u.email, e.title
   FROM shirt_orders o JOIN users u ON u.id = o.user_id JOIN events e ON e.id = o.event_id WHERE o.id = ?`
);
const integrantesDevueltos = db.prepare(
  `SELECT u.name, u.email, e.id AS event_id, e.title, t.name AS team_name, c.name AS captain_name
   FROM registrations r JOIN users u ON u.id = r.user_id JOIN events e ON e.id = r.event_id
   JOIN teams t ON t.id = r.team_id JOIN users c ON c.id = t.captain_id
   WHERE r.team_id = ? AND r.user_id != ? AND r.status = 'cancelled' AND r.mp_status = 'refunded'`
);

function inscripcionDevuelta(registroId) {
  const d = devueltaDe.get(registroId);
  if (!d?.email || !d.monto_cents) return;
  enviarCorreo({ para: d.email, nombre: d.name, ...correoDeDevolucion(d, config.appUrl) })
    .catch(falloDeCorreo(`devolución de la inscripción ${registroId}`));
}

function camisetaDevuelta(pedidoId) {
  const d = camisetaDevueltaDe.get(pedidoId);
  if (!d?.email) return;
  enviarCorreo({ para: d.email, nombre: d.name, ...correoDeDevolucion({ ...d, camiseta: true }, config.appUrl) })
    .catch(falloDeCorreo(`devolución de la camiseta ${pedidoId}`));
}

function equipoDevuelto(teamId, capitanId) {
  for (const d of integrantesDevueltos.all(teamId, capitanId)) {
    if (!d.email) continue;
    enviarCorreo({ para: d.email, nombre: d.name, ...correoDeEquipoDevuelto(d, config.appUrl) })
      .catch(falloDeCorreo(`equipo ${teamId} devuelto`));
  }
}

// --- Pagos que quedaron a medias (D81) -------------------------------------------
// Quien abrio el cobro de Mercado Pago y no lo termino, o a quien se lo rechazaron,
// recibe un solo correo para terminar: una hora despues y de dia (8 a. m. a 9 p. m. en
// Colombia). Solo si el evento todavia recibe inscripciones (o pedidos de la
// camiseta) y tiene cupo, si no hay un pago en proceso y si la persona no apago los
// avisos en Mi cuenta. A las cuentas de la organizacion no: son sus pruebas. Se miran
// los de la ultima semana: los de antes ya decidieron.
const COLUMNAS_EVENTO = 'e.title, e.starts_at, e.ends_at, e.time_confirmed, e.location, e.registration_open, e.inscripciones_hasta, e.capacity';
const inscripcionesAMedias = db.prepare(
  `SELECT r.id, r.event_id, r.mp_status, r.spots, u.name, u.email, ${COLUMNAS_EVENTO},
          (SELECT COALESCE(SUM(x.spots), 0) FROM registrations x WHERE x.event_id = e.id AND x.status = 'paid') AS ocupados
   FROM registrations r JOIN users u ON u.id = r.user_id JOIN events e ON e.id = r.event_id
   WHERE r.status = 'pending' AND r.mp_preference_id IS NOT NULL AND r.aviso_pago_at IS NULL
     AND r.created_at <= datetime('now', '-1 hour') AND r.created_at > datetime('now', '-7 days')
     AND (r.mp_status IS NULL OR r.mp_status NOT IN ${EN_PROCESO_SQL})
     AND e.status = 'published' AND e.registration_open = 1 AND e.starts_at > @ahora
     AND u.recordatorios = 1 AND u.role = 'cliente'`
);
// De cada persona, solo su pedido mas nuevo: si despues pidio otra vez, ese manda.
const camisetasAMedias = db.prepare(
  `SELECT o.id, o.event_id, o.mp_status, u.name, u.email, ${COLUMNAS_EVENTO}
   FROM shirt_orders o JOIN users u ON u.id = o.user_id JOIN events e ON e.id = o.event_id
   WHERE o.status = 'pending' AND o.mp_preference_id IS NOT NULL AND o.aviso_pago_at IS NULL
     AND o.created_at <= datetime('now', '-1 hour') AND o.created_at > datetime('now', '-7 days')
     AND (o.mp_status IS NULL OR o.mp_status NOT IN ${EN_PROCESO_SQL})
     AND e.status = 'published' AND u.recordatorios = 1 AND u.role = 'cliente'
     AND NOT EXISTS (SELECT 1 FROM shirt_orders x WHERE x.user_id = o.user_id AND x.event_id = o.event_id
                     AND x.id > o.id AND x.status != 'cancelled')`
);
const marcarAvisoInscripcion = db.prepare('UPDATE registrations SET aviso_pago_at = ? WHERE id = ?');
const marcarAvisoCamiseta = db.prepare('UPDATE shirt_orders SET aviso_pago_at = ? WHERE id = ?');

// Devuelve cuantos correos salieron. `ahora` se puede pasar para probar.
function enviarAvisosDePago(ahora = new Date()) {
  const hora = horaEnColombia(ahora);
  if (hora < 8 || hora >= 21) return 0;
  const cuando = comoSqlite(ahora);
  let enviados = 0;
  const mandar = (d, tipo, marcar) => {
    if (!d.email) return;
    marcar.run(cuando, d.id);
    const correo = correoDePagoPendiente({ ...d, tipo, rechazado: d.mp_status === 'rejected' }, config.appUrl);
    enviarCorreo({ para: d.email, nombre: d.name, ...correo }).catch((err) => {
      marcar.run(null, d.id);
      falloDeCorreo(`pago a medias (${tipo} ${d.id})`)(err);
    });
    enviados += 1;
  };
  for (const d of inscripcionesAMedias.all({ ahora: ahora.toISOString() })) {
    const lleno = d.capacity !== null && d.ocupados + d.spots > d.capacity;
    if (!lleno && !inscripcionesCerradas(d, ahora)) mandar(d, 'inscripcion', marcarAvisoInscripcion);
  }
  for (const d of camisetasAMedias.all()) {
    if (camisetaAbierta({ id: d.event_id, starts_at: d.starts_at })) mandar(d, 'camiseta', marcarAvisoCamiseta);
  }
  return enviados;
}

// --- Escribirles a los inscritos (D81) -------------------------------------------
// Uno por uno y en segundo plano: un evento lleno son 150 correos.
const mensajeDe = db.prepare(
  `SELECT m.asunto, m.mensaje, e.id AS event_id, e.title, e.starts_at, e.ends_at, e.time_confirmed, e.location
   FROM mensajes m JOIN events e ON e.id = m.event_id WHERE m.id = ?`
);

async function mensajeAInscritos(mensajeId, personas) {
  const d = mensajeDe.get(mensajeId);
  if (!d) return;
  for (const p of personas) {
    if (!p.email) continue;
    await enviarCorreo({ para: p.email, nombre: p.name, ...correoDeMensaje({ ...d, name: p.name }, config.appUrl) })
      .catch(falloDeCorreo(`mensaje ${mensajeId} a los inscritos`));
  }
}

// --- Recordatorios (D63) -------------------------------------------------------
// Una semana antes y la vispera, a partir de las 9 de la mañana en Colombia,
// a cada inscrito pagado. Cada uno sale una sola vez (queda marcado en la
// inscripcion); si el correo falla, se desmarca y se intenta en la siguiente
// revision. Quien pago en las ultimas 24 horas no lo recibe: acaba de llegarle
// la confirmacion con los mismos datos. Si el servidor estuvo apagado todo ese
// dia, ese recordatorio no sale tarde. La organizacion los apaga por evento (D73)
// y cada persona en Mi cuenta (D77).
const horaEnColombia = (fecha) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', hourCycle: 'h23' }).format(fecha));
const diasEntre = (desde, hasta) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000);
const comoSqlite = (fecha) => fecha.toISOString().replace('T', ' ').slice(0, 19);

const RECORDATORIOS = [
  { cuando: 'semana', dias: 7, campo: 'recordatorio_semana_at' },
  { cuando: 'manana', dias: 1, campo: 'recordatorio_manana_at' },
];

const eventosCercanos = db.prepare(
  `SELECT id, title, starts_at, ends_at, time_confirmed, location, includes, recordatorio_nota FROM events
   WHERE status = 'published' AND recordatorios = 1 AND starts_at > ? AND starts_at <= ?`
);
const porRecordar = Object.fromEntries(RECORDATORIOS.map(({ campo }) => [campo, db.prepare(
  `SELECT r.id, r.division_label, u.name, u.email,
          t.name AS team_name, t.code AS team_code, t.size AS team_size,
          (t.captain_id = r.user_id) AS is_captain,
          (SELECT COUNT(*) FROM registrations x WHERE x.team_id = r.team_id AND x.status = 'paid') AS team_pagados
   FROM registrations r
   JOIN users u ON u.id = r.user_id
   LEFT JOIN teams t ON t.id = r.team_id
   WHERE r.event_id = ? AND r.status = 'paid' AND r.${campo} IS NULL AND COALESCE(r.paid_at, r.created_at) < ?
     AND u.recordatorios = 1`
)]));
const marcar = Object.fromEntries(RECORDATORIOS.map(({ campo }) => [campo, db.prepare(`UPDATE registrations SET ${campo} = ? WHERE id = ?`)]));

// Devuelve cuantos correos salieron. `ahora` se puede pasar para probar.
function enviarRecordatorios(ahora = new Date()) {
  if (horaEnColombia(ahora) < 9) return 0;
  const hoy = diaEnColombia(ahora);
  const yaPago = comoSqlite(new Date(ahora.getTime() - 24 * 3600 * 1000));
  let enviados = 0;
  for (const evento of eventosCercanos.all(ahora.toISOString(), new Date(ahora.getTime() + 8 * 86400000).toISOString())) {
    const turno = RECORDATORIOS.find((r) => r.dias === diasEntre(hoy, diaEnColombia(new Date(evento.starts_at))));
    if (!turno) continue;
    for (const reg of porRecordar[turno.campo].all(evento.id, yaPago)) {
      if (!reg.email) continue;
      marcar[turno.campo].run(comoSqlite(ahora), reg.id);
      const correo = correoDeRecordatorio({ ...evento, ...reg }, turno.cuando, config.appUrl);
      enviarCorreo({ para: reg.email, nombre: reg.name, ...correo }).catch((err) => {
        marcar[turno.campo].run(null, reg.id);
        console.error(`[correo] recordatorio de la inscripción ${reg.id}: ${err.message}`);
        avisar('correo', `Correo: recordatorio de la inscripción ${reg.id}`, err.message);
      });
      enviados += 1;
    }
  }
  return enviados;
}

// En produccion: un minuto despues de arrancar y despues cada hora.
function programarRecordatorios() {
  const revisar = () => {
    try {
      const n = enviarRecordatorios();
      if (n) console.log(`[recordatorios] ${n} correos`);
    } catch (err) {
      registrarError('recordatorios', err);
    }
    try {
      const n = enviarAvisosDePago();
      if (n) console.log(`[pagos a medias] ${n} correos`);
    } catch (err) {
      registrarError('pagos a medias', err);
    }
  };
  setTimeout(revisar, 60_000).unref();
  setInterval(revisar, 60 * 60_000).unref();
  setInterval(() => {
    try { avisarVentasPendientes(); } catch (err) { registrarError('avisos de venta', err); }
  }, 10 * 60_000).unref();
}

module.exports = {
  inscripcionConfirmada, ventaNueva, avisarVentas, solicitudDeEquipo, solicitudRechazada, camisetaPagada, enviarRecordatorios, programarRecordatorios,
  quejaRecibida, quejaRespondida, interesadoNuevo, cuentaCreadaPorOrganizacion, inscripcionCambiada, inscripcionAnulada, eventoCancelado,
  inscripcionDevuelta, camisetaDevuelta, equipoDevuelto, enviarAvisosDePago, mensajeAInscritos,
};
