// Cobro en linea con Mercado Pago, Checkout Pro (D49).
//
// Los eventos de Champion se cobran en su cuenta. Los de un organizador de afuera, en la
// de el, y Mercado Pago le separa a Champion la comision (D88, utils/cobros.js).
//
// El camino de un pago:
// 1. Al inscribirse se crea una "preferencia" (el cobro) y el atleta va a la
//    pagina de Mercado Pago: tarjeta, PSE o Efecty, sin necesitar cuenta.
// 2. Mercado Pago avisa al webhook. El aviso nunca se cree: con su id se le
//    pregunta el pago a la API de Mercado Pago, y solo si esta aprobado, en
//    pesos y por el precio, la inscripcion queda pagada (aplicarPago).
// 3. Al volver al sitio (/pago/listo) se hace la misma consulta, por si el
//    aviso tarda o no llega.
// 4. Si tampoco vuelve, cada 5 minutos se revisan los cobros abiertos
//    (revisarCobrosAbiertos), asi el pago nunca depende de un solo camino.
const crypto = require('node:crypto');
const db = require('../db');
const avisos = require('./avisos');
const config = require('../config');
const alertas = require('./alertas');
const { AppError } = require('./errors');
const cobros = require('./cobros');

// Quien paga. Mientras mas sepa Mercado Pago, mejor decide su antifraude: a un
// vendedor nuevo, un cobro alto de alguien anonimo le puede salir rejected_high_risk
// (D70). Con credenciales de prueba no se manda: rechaza mezclar una cuenta real
// con una de prueba. Sus tipos de documento en Colombia son CC, CE, NIT y Otro.
const compradorDe = db.prepare('SELECT name, email, phone, document_type, document_number FROM users WHERE id = ?');
const DOCUMENTOS_MP = new Set(['CC', 'CE']);

function pagador(userId) {
  const u = userId && !config.mercadopago.prueba ? compradorDe.get(userId) : null;
  if (!u) return {};
  const [nombre, ...apellidos] = u.name.trim().split(/\s+/);
  return {
    payer: {
      name: nombre,
      surname: apellidos.join(' '),
      email: u.email,
      ...(u.phone ? { phone: { area_code: '57', number: u.phone.replace(/\D/g, '').replace(/^57(?=\d{10}$)/, '') } } : {}),
      ...(u.document_number ? { identification: { type: DOCUMENTOS_MP.has(u.document_type) ? u.document_type : 'Otro', number: u.document_number } } : {}),
    },
  };
}

// Abre un cobro. Devuelve la direccion de la pagina de pago.
async function abrirCobro({ items, referencia, metadata, listo, cancelado, compradorId, cuentaId = null, comision = 0 }) {
  const base = config.appUrl.replace(/\/+$/, '');
  // Mercado Pago solo avisa y vuelve solo a direcciones https publicas: en
  // desarrollo (localhost) se vuelve con el boton "Volver al sitio".
  const publica = base.startsWith('https://');
  const cuerpo = {
    items,
    ...pagador(compradorId),
    external_reference: referencia,
    metadata,
    // Lo que le queda a Champion, en pesos por todo el cobro y no por atleta.
    ...(comision ? { marketplace_fee: comision / 100 } : {}),
    // Como sale en el extracto de la tarjeta. Un cobro que la persona no
    // reconoce termina en contracargo.
    statement_descriptor: 'CHAMPIONSPORT',
    // Sin efectivo (Efecty): ese pago queda esperando dias y el cupo no puede
    // quedar en el aire (D52). Tarjeta, PSE y transferencia se resuelven al
    // momento o en minutos.
    payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
    back_urls: {
      success: `${base}${listo}`,
      pending: `${base}${listo}`,
      failure: `${base}${cancelado}`,
    },
    ...(publica ? { auto_return: 'approved', notification_url: `${base}/api/webhooks/mercadopago${cuentaId ? `?cuenta=${cuentaId}` : ''}` } : {}),
  };
  const pref = await cobros.llamarComo(cuentaId, 'POST', '/checkout/preferences', cuerpo);
  return { id: pref.id, url: (config.mercadopago.prueba && pref.sandbox_init_point) || pref.init_point };
}

// La poliza va como otra linea del cobro y en la metadata: Mercado Pago la
// devuelve con el pago y asi se sabe si ese cobro la traia (D71).
function crearPreferencia({ registro, evento, titulo, cuentaId, comision = 0 }) {
  const moneda = evento.currency.toUpperCase();
  const poliza = registro.poliza_cents || 0;
  return abrirCobro({
    items: [{
      id: `evento-${evento.id}`,
      title: titulo.slice(0, 250),
      description: 'Inscripción a un evento deportivo',
      category_id: 'tickets',
      quantity: 1,
      currency_id: moneda,
      unit_price: registro.amount_cents / 100,
    }, ...(poliza ? [{
      id: `poliza-${evento.id}`,
      title: 'Póliza deportista',
      description: 'Póliza deportista del equipo',
      category_id: 'services',
      quantity: 1,
      currency_id: moneda,
      unit_price: poliza / 100,
    }] : [])],
    referencia: String(registro.id),
    compradorId: registro.user_id,
    metadata: { registro_id: registro.id, evento_id: evento.id, poliza_cents: poliza, comision_cents: comision },
    cuentaId,
    comision,
    listo: '/pago/listo',
    cancelado: '/pago/cancelado',
  });
}

// El cobro de la camiseta oficial (D66). La referencia "camiseta-N" la separa de
// las inscripciones y la vuelta cae en la pagina del evento.
function crearPreferenciaCamiseta({ pedido, evento, titulo, cuentaId }) {
  return abrirCobro({
    items: [{
      id: `camiseta-${evento.id}-${pedido.model}`,
      title: titulo.slice(0, 250),
      description: 'Camiseta oficial del evento',
      category_id: 'fashion',
      quantity: pedido.quantity,
      currency_id: pedido.currency.toUpperCase(),
      unit_price: pedido.amount_cents / pedido.quantity / 100,
    }],
    referencia: `camiseta-${pedido.id}`,
    compradorId: pedido.user_id,
    metadata: { camiseta_id: pedido.id, evento_id: evento.id },
    cuentaId,
    listo: `/eventos/${evento.id}?camiseta=listo`,
    cancelado: `/eventos/${evento.id}?camiseta=cancelada`,
  });
}

// Para "Estado de la web" (D69): a que cuenta cobra la web y como llego el
// ultimo aviso. Sirve para saber que la clave secreta quedo bien copiada. Los
// avisos se recuerdan desde el ultimo reinicio.
let ultimoAviso = null;
function notarAviso(firmaOk) {
  ultimoAviso = { en: new Date().toISOString(), firma_ok: firmaOk };
}
const ultimoAvisoDePago = () => ultimoAviso;

let cuentaGuardada = null;
async function cuentaConectada() {
  if (!config.mercadopago.activo) return { activo: false };
  if (cuentaGuardada && Date.now() - cuentaGuardada.en < 10 * 60_000) return cuentaGuardada.datos;
  let datos;
  try {
    const yo = await cobros.llamarComo(null, 'GET', '/users/me');
    datos = { activo: true, cuenta: [yo.first_name, yo.last_name].filter(Boolean).join(' ') || yo.nickname };
  } catch (err) {
    console.error(`[pagos] no se pudo leer la cuenta: ${err.message}`);
    datos = { activo: true, cuenta: null };
  }
  cuentaGuardada = { en: Date.now(), datos };
  return datos;
}

function obtenerPago(id, cuentaId = null) {
  return cobros.llamarComo(cuentaId, 'GET', `/v1/payments/${encodeURIComponent(id)}`);
}

// Al volver de pagar solo se sabe el numero del pago: se busca en las cuentas donde esa
// persona ha abierto cobros, empezando por el mas nuevo.
const cuentasDePersona = db.prepare(
  `SELECT cuenta FROM (
     SELECT mp_cuenta_id AS cuenta, created_at FROM registrations WHERE user_id = @id AND mp_preference_id IS NOT NULL
     UNION ALL
     SELECT mp_cuenta_id, created_at FROM shirt_orders WHERE user_id = @id AND mp_preference_id IS NOT NULL)
   GROUP BY cuenta ORDER BY MAX(created_at) DESC LIMIT 5`
);

async function obtenerPagoDe(userId, pagoId) {
  const cuentas = cuentasDePersona.all({ id: userId }).map((c) => c.cuenta);
  let falla = null;
  for (const cuentaId of cuentas.length ? cuentas : [null]) {
    try {
      const pago = await obtenerPago(pagoId, cuentaId);
      // Quien pago tambien puede leer su pago: solo sirve desde la cuenta que lo recibio.
      if (!cuentaId || cobros.cuentaDeCollector(pago.collector_id)?.id === cuentaId) return { pago, cuentaId };
    } catch (err) {
      falla = err;
    }
  }
  throw falla || new Error(`el pago ${pagoId} no esta en las cuentas de esa persona`);
}

// La firma del aviso (cabecera x-signature: "ts=...,v1=..."), con la clave
// secreta de las notificaciones de la aplicacion. dataId es el data.id de la
// direccion del aviso: si no viene, el manifiesto va sin id. Solo dice si la clave
// cuadra (Estado de la web): el pago igual se consulta a la API antes de creerle
// nada al aviso, asi que una firma mala no frena un pago (D70).
function firmaValida({ firma, requestId, dataId, secreto }) {
  if (!firma || !secreto) return false;
  const partes = Object.fromEntries(String(firma).split(',').map((p) => p.trim().split('=')));
  if (!partes.ts || !/^[0-9a-f]{64}$/i.test(partes.v1 || '')) return false;
  const id = /^[a-z0-9]+$/i.test(dataId || '') ? String(dataId).toLowerCase() : dataId;
  let manifiesto = '';
  if (id) manifiesto += `id:${id};`;
  if (requestId) manifiesto += `request-id:${requestId};`;
  manifiesto += `ts:${partes.ts};`;
  const esperada = crypto.createHmac('sha256', secreto).update(manifiesto).digest();
  return crypto.timingSafeEqual(esperada, Buffer.from(partes.v1, 'hex'));
}

const registroDe = db.prepare(
  `SELECT r.id, r.user_id, r.event_id, r.status, r.amount_cents, r.currency, r.team_id,
          (teams.captain_id = r.user_id) AS es_capitan, r.comision_cents, events.organizer_id
   FROM registrations r JOIN events ON events.id = r.event_id LEFT JOIN teams ON teams.id = r.team_id WHERE r.id = ?`
);
// Solo mientras no este pagada: un aviso tardio de un intento rechazado no le
// cambia el pago con que quedo pagada (de ese depende la devolucion). Y manda
// el pago mas nuevo (los ids de Mercado Pago crecen): el aviso viejo de un
// intento rechazado no pisa el estado de uno que esta en proceso.
const guardarPago = db.prepare(
  `UPDATE registrations SET mp_payment_id = @pago, mp_status = @estado, mp_cuenta_id = @cuenta
   WHERE id = @id AND status != 'paid'
     AND (mp_payment_id IS NULL OR CAST(mp_payment_id AS INTEGER) <= @numero)`
);
// "status != paid": un aviso repetido no le cambia la fecha a un pago ya
// registrado. Tambien vale si la persona cancelo la pendiente y despues el
// pago (un Efecty, por ejemplo) se aprobo: pago, asi que queda inscrita.
const marcarPagada = db.prepare(
  "UPDATE registrations SET status = 'paid', paid_at = datetime('now'), mp_payment_id = ?, mp_status = 'approved', poliza_cents = ?, mp_cuenta_id = ?, comision_cents = ? WHERE id = ? AND status != 'paid'"
);

// Una devolucion o un contracargo hechos en Mercado Pago cancelan la
// inscripcion, pero solo si ese es el pago con que quedo pagada. Asi libera
// el cupo y deja de contar en su equipo. Una devolucion parcial deja el pago
// aprobado y no cambia nada. El capitan paga la plaza completa (D67): si se le
// devuelve, se cae el equipo entero, y sus compañeros tienen que poder verlo en Mi
// cuenta (D78).
const DEVUELTO = new Set(['refunded', 'charged_back']);
const cancelarIntegrantes = db.prepare(
  "UPDATE registrations SET status = 'cancelled', mp_status = ? WHERE team_id = ? AND user_id != ? AND status = 'paid'"
);
const borrarSolicitudes = db.prepare('DELETE FROM team_requests WHERE team_id = ?');
const cancelarPorDevolucion = db.prepare(
  "UPDATE registrations SET status = 'cancelled', mp_status = ? WHERE id = ? AND status = 'paid' AND mp_payment_id = ?"
);

// La camiseta sigue las mismas reglas que una inscripcion: solo cuenta un pago
// aprobado, en pesos y por el precio; un aviso repetido no cambia nada, y la
// devolucion del pago con que quedo pagada la cancela.
const pedidoDe = db.prepare(
  `SELECT o.id, o.user_id, o.event_id, o.status, o.amount_cents, o.currency, events.organizer_id
   FROM shirt_orders o JOIN events ON events.id = o.event_id WHERE o.id = ?`
);
const guardarPagoCamiseta = db.prepare(
  `UPDATE shirt_orders SET mp_payment_id = @pago, mp_status = @estado, mp_cuenta_id = @cuenta
   WHERE id = @id AND status != 'paid'
     AND (mp_payment_id IS NULL OR CAST(mp_payment_id AS INTEGER) <= @numero)`
);
const marcarCamisetaPagada = db.prepare(
  "UPDATE shirt_orders SET status = 'paid', paid_at = datetime('now'), mp_payment_id = ?, mp_status = 'approved', mp_cuenta_id = ? WHERE id = ? AND status != 'paid'"
);
const cancelarCamisetaDevuelta = db.prepare(
  "UPDATE shirt_orders SET status = 'cancelled', mp_status = ? WHERE id = ? AND status = 'paid' AND mp_payment_id = ?"
);

// En que cuenta entro un pago: lo dice Mercado Pago (collector_id), no el aviso ni quien
// lo consulto. Un organizador puede armar en su propia cuenta un pago con la referencia
// de una inscripcion ajena: el suyo solo vale para sus eventos.
function cuentaDelPago(pago, consultadoCon) {
  const cuenta = cobros.cuentaDeCollector(pago?.collector_id);
  if (consultadoCon && cuenta?.id !== consultadoCon) return { rechazado: true };
  return { cuenta: cuenta || null };
}
const valePara = (cuenta, fila) => !cuenta || cuenta.user_id === fila.organizer_id;

// La comision que de verdad se separo. Mercado Pago la detalla en el pago; si no viene,
// queda la que se pidio al abrir ese cobro.
function comisionDelPago(pago) {
  const separada = (pago.fee_details || []).filter((f) => f.type === 'application_fee');
  if (separada.length) return Math.round(separada.reduce((suma, f) => suma + Number(f.amount), 0) * 100);
  return Number(pago.metadata?.comision_cents) || 0;
}

function aplicarPagoCamiseta(pago, id, cuenta) {
  const pedido = pedidoDe.get(id);
  if (!pedido || !valePara(cuenta, pedido)) return { estado: 'sin-pedido', pedido: null };
  if (DEVUELTO.has(pago.status)) {
    const cancelado = cancelarCamisetaDevuelta.run(pago.status, pedido.id, String(pago.id)).changes > 0;
    if (cancelado) console.log(`[pagos] pago ${pago.id} ${pago.status}: camiseta ${pedido.id} cancelada`);
    // Un contracargo lo pidio la persona en su banco: no se le escribe "te devolvimos".
    if (cancelado && pago.status === 'refunded') avisos.camisetaDevuelta(pedido.id);
    return { estado: cancelado ? 'devuelta' : pago.status, pedido };
  }
  if (pago.id) guardarPagoCamiseta.run({ pago: String(pago.id), estado: pago.status || null, cuenta: cuenta?.id ?? null, id: pedido.id, numero: Number(pago.id) || 0 });
  if (pago.status !== 'approved') return { estado: pago.status || 'desconocido', pedido };
  const centavos = Math.round(Number(pago.transaction_amount) * 100);
  if (String(pago.currency_id).toLowerCase() !== pedido.currency || !(centavos >= pedido.amount_cents)) {
    console.error(`[pagos] pago ${pago.id} no cuadra con la camiseta ${pedido.id}: ${pago.currency_id} ${pago.transaction_amount}`);
    alertas.avisar('pagos', `El pago ${pago.id} de Mercado Pago no cuadra con la camiseta ${pedido.id}`, `${pago.currency_id} ${pago.transaction_amount}`);
    return { estado: 'monto-distinto', pedido };
  }
  if (marcarCamisetaPagada.run(String(pago.id), cuenta?.id ?? null, pedido.id).changes) avisos.camisetaPagada(pedido.id);
  return { estado: 'pagada', pedido };
}

// Un pago ya leido de la API de Mercado Pago (nunca del aviso). Devuelve que
// paso: 'pagada', 'devuelta', 'sin-inscripcion', 'monto-distinto' o el estado
// del pago cuando todavia no esta aprobado ('pending', 'in_process',
// 'rejected'...). Los de una camiseta llevan la referencia "camiseta-N".
// consultadoCon es la cuenta de organizador con que se leyo, si no fue la de Champion.
function aplicarPago(pago, consultadoCon = null) {
  const { cuenta, rechazado } = cuentaDelPago(pago, consultadoCon);
  if (rechazado) return { estado: 'otra-cuenta', registro: null, pedido: null };
  const camiseta = /^camiseta-(\d+)$/.exec(String(pago?.external_reference || ''));
  if (camiseta) return aplicarPagoCamiseta(pago, Number(camiseta[1]), cuenta);
  const id = Number(pago?.external_reference);
  const registro = Number.isInteger(id) && id > 0 ? registroDe.get(id) : null;
  if (!registro) return { estado: 'sin-inscripcion', registro: null };
  if (!valePara(cuenta, registro)) {
    console.error(`[pagos] pago ${pago.id}: la cuenta ${cuenta.id} no organiza el evento de la inscripcion ${registro.id}`);
    return { estado: 'sin-inscripcion', registro: null };
  }
  if (DEVUELTO.has(pago.status)) {
    const cancelada = cancelarPorDevolucion.run(pago.status, registro.id, String(pago.id)).changes > 0;
    if (cancelada) console.log(`[pagos] pago ${pago.id} ${pago.status}: inscripcion ${registro.id} cancelada`);
    if (cancelada && pago.status === 'refunded') avisos.inscripcionDevuelta(registro.id);
    if (cancelada && registro.es_capitan) {
      cancelarIntegrantes.run(pago.status, registro.team_id, registro.user_id);
      borrarSolicitudes.run(registro.team_id);
      if (pago.status === 'refunded') avisos.equipoDevuelto(registro.team_id, registro.user_id);
    }
    return { estado: cancelada ? 'devuelta' : pago.status, registro };
  }
  if (pago.id) guardarPago.run({ pago: String(pago.id), estado: pago.status || null, cuenta: cuenta?.id ?? null, id: registro.id, numero: Number(pago.id) || 0 });
  if (pago.status !== 'approved') return { estado: pago.status || 'desconocido', registro };
  // La poliza la dice el cobro que se pago, no el ultimo que se abrio: quien abrio
  // uno con poliza y otro sin ella queda con lo que pago de verdad (D71).
  const poliza = Number(pago.metadata?.poliza_cents) || 0;
  const centavos = Math.round(Number(pago.transaction_amount) * 100);
  if (String(pago.currency_id).toLowerCase() !== registro.currency || !(centavos >= registro.amount_cents + poliza)) {
    console.error(`[pagos] pago ${pago.id} no cuadra con la inscripcion ${registro.id}: ${pago.currency_id} ${pago.transaction_amount}`);
    alertas.avisar('pagos', `El pago ${pago.id} de Mercado Pago no cuadra con la inscripción ${registro.id}`, `${pago.currency_id} ${pago.transaction_amount}`);
    return { estado: 'monto-distinto', registro };
  }
  // El correo sale una sola vez: cuando la inscripcion pasa a pagada.
  const comision = cuenta ? comisionDelPago(pago) : 0;
  if (marcarPagada.run(String(pago.id), poliza, cuenta?.id ?? null, comision, registro.id).changes) {
    avisos.inscripcionConfirmada(registro.id);
    avisos.ventaNueva(registro.id);
    // La persona pago y queda inscrita; lo que falto es entre Champion y el organizador.
    if (cuenta && comision < registro.comision_cents) {
      alertas.avisar('pagos', `El pago ${pago.id} llegó con menos comisión de la acordada`,
        `Inscripción ${registro.id}: se esperaban $${registro.comision_cents / 100} y llegaron $${comision / 100}.`);
    }
  }
  return { estado: 'pagada', registro };
}

// --- Devolver desde el panel (D81) -----------------------------------------------
// La organizacion devuelve todo un pago desde Inscritos o Quejas, sin entrar a Mercado
// Pago (retracto, evento cancelado, un error). Despues se lee el pago y aplicarPago
// hace lo mismo que si se hubiera devuelto alla: cancela la inscripcion (si era el
// capitan, el equipo entero) o la camiseta, y le avisa a cada uno. Mientras una
// devolucion esta en camino, otro toque al boton no manda otra.
const devolviendo = new Set();

// Se devuelve con la cuenta donde entro. La comision la devuelve Mercado Pago de la
// parte de Champion, en proporcion.
async function devolverPago(pagoId, cuentaId = null) {
  const id = String(pagoId);
  if (devolviendo.has(id)) throw new AppError(409, 'Esa devolución ya está en camino.');
  devolviendo.add(id);
  try {
    try {
      await cobros.llamarComo(cuentaId, 'POST', `/v1/payments/${encodeURIComponent(id)}/refunds`, {}, { 'X-Idempotency-Key': crypto.randomUUID() });
    } catch (err) {
      console.error(`[pagos] devolver el pago ${id}: ${err.message}`);
      alertas.avisar('pagos', `Devolver el pago ${id} desde el panel`, err.message);
      throw new AppError(502, err.status >= 400 && err.status < 500
        ? 'Mercado Pago no aceptó la devolución. Puede que la cuenta no tenga saldo disponible o que el pago ya se haya devuelto. Revísalo en Mercado Pago.'
        : 'No pudimos hablar con Mercado Pago. Intenta de nuevo en un momento.');
    }
    // Si la consulta falla, la devolucion ya salio: el aviso de Mercado Pago o la
    // siguiente revision terminan de cancelar.
    const pago = await obtenerPago(id, cuentaId).catch(() => null);
    return pago ? aplicarPago(pago, cuentaId) : { estado: 'en-proceso' };
  } finally {
    devolviendo.delete(id);
  }
}

// Por si el aviso no llega (el computador apagado, la web caida) y la persona
// tampoco vuelve al sitio: sin esto, quien ya pago pierde el cupo a la media hora
// y le provoca pagar otra vez. Se mira tres dias: mas alla ya nadie esta pagando.
const cobrosAbiertos = db.prepare(
  `SELECT CAST(id AS TEXT) AS referencia, mp_cuenta_id AS cuenta FROM registrations
   WHERE status != 'paid' AND mp_preference_id IS NOT NULL AND created_at > datetime('now', '-3 days')
   UNION ALL
   SELECT 'camiseta-' || id, mp_cuenta_id FROM shirt_orders
   WHERE status != 'paid' AND mp_preference_id IS NOT NULL AND created_at > datetime('now', '-3 days')`
);

async function revisarCobrosAbiertos() {
  // Si la cuenta de un organizador falla, las demas se revisan igual.
  const fallas = new Map();
  for (const { referencia, cuenta } of cobrosAbiertos.all()) {
    if (fallas.has(cuenta)) continue;
    let results;
    try {
      ({ results } = await cobros.llamarComo(cuenta, 'GET', `/v1/payments/search?external_reference=${encodeURIComponent(referencia)}&sort=date_created&criteria=asc&limit=20`));
    } catch (err) {
      fallas.set(cuenta, err);
      continue;
    }
    for (const pago of results || []) {
      if (aplicarPago(pago, cuenta).estado === 'pagada') console.log(`[pagos] revision: ${referencia} quedo pagada con el pago ${pago.id}`);
    }
  }
  if (fallas.size) throw new Error([...fallas].map(([c, e]) => `${c ? `cuenta ${c}` : 'Champion'}: ${e.message}`).join(' · '));
}

// En produccion: un minuto despues de arrancar y despues cada 5 minutos.
function programarRevisionDePagos() {
  if (!config.mercadopago.activo) return;
  const revisar = () => cobros.renovarLasQueVencen().then(revisarCobrosAbiertos).catch((err) => {
    console.error(`[pagos] revisar los cobros abiertos: ${err.message}`);
    alertas.avisar('pagos', 'Revisar los cobros abiertos en Mercado Pago', err.message);
  });
  setTimeout(revisar, 60_000).unref();
  setInterval(revisar, 5 * 60_000).unref();
}

module.exports = {
  devolverPago,
  crearPreferencia, crearPreferenciaCamiseta, obtenerPago, obtenerPagoDe, firmaValida, aplicarPago, notarAviso, ultimoAvisoDePago, cuentaConectada,
  revisarCobrosAbiertos, programarRevisionDePagos,
};
