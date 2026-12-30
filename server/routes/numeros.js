// Los numeros de un evento para quien lo organiza (D82): como van las inscripciones
// contra la meta, el camino de la visita al pago, de donde llega la gente, la plata
// por forma de pago y por semana, quienes van y lo nuevo desde la ultima entrada al
// panel. Y los pagos en un CSV para el contador.
//
// Todo sale de la base en cada consulta: son pocas filas (un evento lleno son 150
// personas) y asi nunca hay un numero viejo.
const db = require('../db');
const { sendJson } = require('../utils/http');
const { requireAuth, requireRoot } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { toCsv } = require('../utils/csv');
const { tamanoDeEquipo, edadEl, EN_PROCESO_SQL } = require('../utils/categories');
const { diaEnColombia } = require('../utils/fechas');
const { nombreDeModelo } = require('../utils/camisetas');
const { loadManagedEvent } = require('./events');
const { empiezaAContar } = require('./visitas');

const DIA_MS = 86400000;
const COLOMBIA_MS = 5 * 3600000;
// "2026-11-04 15:20:00" (UTC, como guarda SQLite) -> el dia en Colombia.
const instanteDe = (sql) => new Date(`${String(sql).replace(' ', 'T')}Z`);
const diaDe = (sql) => diaEnColombia(instanteDe(sql));
const sumarDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const diasEntre = (desde, hasta) => Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / DIA_MS);
// ISO -> el formato de SQLite, para comparar con datetime('now').
const comoSqlite = (fecha) => fecha.toISOString().replace('T', ' ').slice(0, 19);

// --- Camino a la meta ----------------------------------------------------------------
// Por equipos (todo el evento es de equipos del mismo tamaño) cuenta equipos pagados:
// la inscripcion del capitan, que ocupa los puestos. Si no, personas. Acumulado por dia
// desde que se creo el evento (como mucho 120 dias), y la meta sale del cupo.
const pagosDelEvento = db.prepare(
  "SELECT paid_at, spots FROM registrations WHERE event_id = ? AND status = 'paid' AND paid_at IS NOT NULL"
);
const MAX_DIAS_CAMINO = 120;

function camino(evento) {
  const tamano = tamanoDeEquipo(evento);
  const hoy = diaEnColombia();
  const diaEvento = diaEnColombia(new Date(evento.starts_at));
  const cierre = evento.inscripciones_hasta && evento.inscripciones_hasta < diaEvento ? evento.inscripciones_hasta : diaEvento;
  const porDia = new Map();
  let primerPago = null;
  for (const p of pagosDelEvento.all(evento.id)) {
    const cuenta = tamano ? (p.spots > 0 ? 1 : 0) : p.spots;
    if (!cuenta) continue;
    const dia = diaDe(p.paid_at);
    porDia.set(dia, (porDia.get(dia) || 0) + cuenta);
    if (!primerPago || dia < primerPago) primerPago = dia;
  }
  const fin = hoy < diaEvento ? hoy : diaEvento;
  let inicio = diaDe(evento.created_at);
  if (primerPago && primerPago < inicio) inicio = primerPago;
  if (diasEntre(inicio, fin) > MAX_DIAS_CAMINO - 1) inicio = sumarDias(fin, -(MAX_DIAS_CAMINO - 1));
  if (inicio > fin) inicio = fin;
  let acumulado = [...porDia].filter(([dia]) => dia < inicio).reduce((suma, [, n]) => suma + n, 0);
  const serie = [];
  for (let dia = inicio; dia <= fin; dia = sumarDias(dia, 1)) {
    acumulado += porDia.get(dia) || 0;
    serie.push({ dia, n: acumulado });
  }
  return {
    unidad: tamano ? 'equipos' : 'personas',
    meta: evento.capacity ? (tamano ? Math.floor(evento.capacity / tamano) : evento.capacity) : null,
    total: acumulado,
    hoy,
    cierre,
    dias_para_cierre: Math.max(diasEntre(hoy, cierre), 0),
    serie,
  };
}

// --- De la visita al pago ---------------------------------------------------------
// Quien empezo es quien lleno el formulario por su cuenta (no lo agrego la
// organizacion) y no es un integrante: el capitan o quien va solo. Una fila por
// persona y evento, asi que reintentar el pago no la cuenta dos veces.
const embudoDe = db.prepare(
  `SELECT COUNT(*) AS empezaron,
          COALESCE(SUM(r.status = 'paid'), 0) AS pagaron,
          COALESCE(SUM(r.status = 'pending' AND r.mp_status IN ${EN_PROCESO_SQL}), 0) AS en_proceso,
          COALESCE(SUM(r.status != 'paid' AND r.mp_status = 'rejected'), 0) AS rechazados
   FROM registrations r LEFT JOIN teams t ON t.id = r.team_id
   WHERE r.event_id = ? AND r.registrado_por IS NULL AND (r.team_id IS NULL OR t.captain_id = r.user_id)`
);
const aManoDe = db.prepare(
  `SELECT COUNT(*) AS n FROM registrations r LEFT JOIN teams t ON t.id = r.team_id
   WHERE r.event_id = ? AND r.status = 'paid' AND r.registrado_por IS NOT NULL AND (r.team_id IS NULL OR t.captain_id = r.user_id)`
);
const visitasDe = db.prepare('SELECT COALESCE(SUM(n), 0) AS n, MIN(dia) AS desde FROM visitas WHERE ruta = ?');

function embudo(evento) {
  const e = embudoDe.get(evento.id);
  const v = visitasDe.get(`/eventos/${evento.id}`);
  return {
    visitas: v.n,
    visitas_desde: empiezaAContar(),
    empezaron: e.empezaron,
    pagaron: e.pagaron,
    en_proceso: e.en_proceso,
    rechazados: e.rechazados,
    a_medias: Math.max(e.empezaron - e.pagaron - e.en_proceso - e.rechazados, 0),
    a_mano: aManoDe.get(evento.id).n,
  };
}

// --- Visitas de la pagina del evento ----------------------------------------------
const visitasPorDia = db.prepare('SELECT dia, SUM(n) AS n FROM visitas WHERE ruta = ? AND dia >= ? GROUP BY dia');
const visitasPorOrigen = db.prepare(
  'SELECT origen AS label, SUM(n) AS value FROM visitas WHERE ruta = ? AND dia >= ? GROUP BY origen ORDER BY value DESC'
);

// Las ultimas dos semanas, o desde que se empezo a contar si es mas reciente (D84).
// Con la portada al lado: "nadie abrio el evento" se entiende distinto si la portada
// tuvo visitas.
const totalDesde = db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM visitas WHERE ruta = ? AND dia >= ?');

function visitas(evento) {
  const ruta = `/eventos/${evento.id}`;
  const hoy = diaEnColombia();
  const contando = empiezaAContar();
  if (!contando) return { desde: null, total: 0, portada: 0, serie: [], origenes: [] };
  const hace14 = sumarDias(hoy, -13);
  const inicio = contando > hace14 ? contando : hace14;
  const porDia = new Map(visitasPorDia.all(ruta, inicio).map((r) => [r.dia, r.n]));
  return {
    desde: contando,
    total: totalDesde.get(ruta, contando).n,
    portada: totalDesde.get('/', contando).n,
    serie: Array.from({ length: diasEntre(inicio, hoy) + 1 }, (_, i) => {
      const dia = sumarDias(inicio, i);
      return { label: dia, value: porDia.get(dia) || 0 };
    }),
    origenes: visitasPorOrigen.all(ruta, sumarDias(hoy, -29)),
  };
}

// --- La plata --------------------------------------------------------------------
// Por forma de pago lo que esta pagado hoy; aparte, lo devuelto. Por semana, todo lo
// cobrado (inscripcion, poliza y camisetas) segun el dia en que se pago.
const plataInscripciones = db.prepare(
  `SELECT COALESCE(metodo_pago, 'mercadopago') AS forma, COUNT(*) AS n, COALESCE(SUM(amount_cents + poliza_cents), 0) AS cents
   FROM registrations WHERE event_id = ? AND status = 'paid' AND (metodo_pago IS NOT NULL OR amount_cents + poliza_cents > 0)
   GROUP BY forma`
);
const plataCamisetas = db.prepare(
  "SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM shirt_orders WHERE event_id = ? AND status = 'paid'"
);
const devueltoDe = db.prepare(
  `SELECT COUNT(*) AS n, COALESCE(SUM(cents), 0) AS cents FROM (
     SELECT amount_cents + poliza_cents AS cents FROM registrations
     WHERE event_id = @id AND status = 'cancelled' AND mp_status = 'refunded' AND amount_cents + poliza_cents > 0
     UNION ALL
     SELECT amount_cents FROM shirt_orders WHERE event_id = @id AND status = 'cancelled' AND mp_status = 'refunded')`
);
const cobrosConFecha = db.prepare(
  `SELECT paid_at, amount_cents + poliza_cents AS cents FROM registrations
   WHERE event_id = @id AND status = 'paid' AND paid_at IS NOT NULL AND amount_cents + poliza_cents > 0
   UNION ALL
   SELECT paid_at, amount_cents FROM shirt_orders WHERE event_id = @id AND status = 'paid' AND paid_at IS NOT NULL`
);
const FORMAS = { mercadopago: 'Mercado Pago', efectivo: 'Efectivo', transferencia: 'Transferencia', cortesia: 'Cortesías' };
const MAX_SEMANAS = 16;

// El lunes (AAAA-MM-DD) de la semana de un dia de Colombia.
function lunesDe(dia) {
  const fecha = new Date(`${dia}T12:00:00Z`);
  return sumarDias(dia, -((fecha.getUTCDay() + 6) % 7));
}

function plata(evento) {
  const porForma = plataInscripciones.all(evento.id).map((f) => ({
    label: FORMAS[f.forma] || f.forma, n: f.n, value: f.cents, forma: f.forma,
  }));
  const camisetas = plataCamisetas.get(evento.id);
  if (camisetas.n) porForma.push({ label: 'Camisetas', n: camisetas.n, value: camisetas.cents, forma: 'camisetas' });
  porForma.sort((a, b) => b.value - a.value);

  const ultimo = lunesDe(diaEnColombia());
  let primero = lunesDe(diaDe(evento.created_at));
  const porSemana = new Map();
  for (const c of cobrosConFecha.all({ id: evento.id })) {
    const lunes = lunesDe(diaDe(c.paid_at));
    porSemana.set(lunes, (porSemana.get(lunes) || 0) + c.cents);
    if (lunes < primero) primero = lunes;
  }
  if (diasEntre(primero, ultimo) / 7 > MAX_SEMANAS - 1) primero = sumarDias(ultimo, -(MAX_SEMANAS - 1) * 7);
  const semanas = [];
  for (let lunes = primero; lunes <= ultimo; lunes = sumarDias(lunes, 7)) semanas.push({ label: lunes, value: porSemana.get(lunes) || 0 });
  const devuelto = devueltoDe.get({ id: evento.id });
  return {
    por_forma: porForma,
    total: porForma.reduce((suma, f) => suma + f.value, 0),
    devuelto: devuelto.cents,
    devoluciones: devuelto.n,
    por_semana: semanas,
  };
}

// --- Quienes van -------------------------------------------------------------------
// Las personas con inscripcion pagada, integrantes incluidos. La edad es la del dia
// del evento.
const personasDe = db.prepare(
  `SELECT u.gender, u.birth_date, u.city FROM registrations r JOIN users u ON u.id = r.user_id
   WHERE r.event_id = ? AND r.status = 'paid'`
);
const GENEROS = { masculino: 'Hombres', femenino: 'Mujeres', otro: 'Otro', prefiero_no_decir: 'Prefiere no decir' };
const EDADES = [['Menos de 18', 0, 17], ['18 a 24', 18, 24], ['25 a 34', 25, 34], ['35 a 44', 35, 44], ['45 a 54', 45, 54], ['55 o más', 55, 200]];

function contar(lista, clave) {
  const cuenta = new Map();
  for (const x of lista) {
    const k = clave(x);
    cuenta.set(k, (cuenta.get(k) || 0) + 1);
  }
  return cuenta;
}

function participantes(evento) {
  const personas = personasDe.all(evento.id);
  const genero = [...contar(personas, (p) => GENEROS[p.gender] || 'Sin dato')]
    .map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const edades = contar(personas, (p) => {
    if (!p.birth_date) return 'Sin dato';
    const edad = edadEl(p.birth_date, evento.starts_at);
    return EDADES.find(([, min, max]) => edad >= min && edad <= max)?.[0] || 'Sin dato';
  });
  const edad = [...EDADES.map(([label]) => label), 'Sin dato']
    .map((label) => ({ label, value: edades.get(label) || 0 }))
    .filter((r) => r.label !== 'Sin dato' || r.value > 0);
  const ciudades = [...contar(personas, (p) => (p.city || '').trim() || 'Sin dato')]
    .map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const ciudad = ciudades.slice(0, 8);
  const otras = ciudades.slice(8).reduce((suma, c) => suma + c.value, 0);
  if (otras) ciudad.push({ label: 'Otras', value: otras });
  return { personas: personas.length, genero, edad, ciudad };
}

// --- Lo nuevo desde la ultima entrada ----------------------------------------------
// El navegador recuerda cuando entro la persona por ultima vez (y no la cuenta: el
// panel lo pueden usar dos personas con la misma cuenta). Como mucho, la ultima semana.
const nuevoDe = db.prepare(
  `SELECT COALESCE(SUM(status = 'paid' AND paid_at > @desde AND spots > 0), 0) AS lugares,
          COALESCE(SUM(status = 'paid' AND paid_at > @desde), 0) AS personas,
          COALESCE(SUM(status != 'paid' AND mp_preference_id IS NOT NULL AND created_at > @desde
                       AND (mp_status IS NULL OR mp_status NOT IN ${EN_PROCESO_SQL})), 0) AS sin_pagar
   FROM registrations WHERE event_id = @id`
);
const camisetasNuevas = db.prepare(
  "SELECT COALESCE(SUM(quantity), 0) AS n FROM shirt_orders WHERE event_id = @id AND status = 'paid' AND paid_at > @desde"
);
const quejasNuevas = db.prepare(
  'SELECT COUNT(*) AS n FROM quejas WHERE created_at > @desde AND (evento_id = @id OR evento_id IS NULL)'
);

function nuevo(evento, desdeIso) {
  const ahora = Date.now();
  let desde = Date.parse(desdeIso);
  if (!Number.isFinite(desde) || desde > ahora) desde = ahora - DIA_MS;
  desde = Math.max(desde, ahora - 7 * DIA_MS);
  const params = { id: evento.id, desde: comoSqlite(new Date(desde)) };
  const r = nuevoDe.get(params);
  return {
    desde: new Date(desde).toISOString(),
    // Por equipos, cada lugar pagado es un equipo nuevo.
    equipos: tamanoDeEquipo(evento) ? r.lugares : null,
    personas: r.personas,
    sin_pagar: r.sin_pagar,
    camisetas: camisetasNuevas.get(params).n,
    quejas: quejasNuevas.get(params).n,
  };
}

function numeros(req, res, ctx) {
  const evento = loadManagedEvent(ctx);
  sendJson(res, 200, {
    camino: camino(evento),
    embudo: embudo(evento),
    visitas: visitas(evento),
    plata: plata(evento),
    participantes: participantes(evento),
    nuevo: nuevo(evento, ctx.url.searchParams.get('desde')),
  });
}

// --- Los pagos para el contador ---------------------------------------------------
// Una fila por cobro: inscripciones (con su poliza aparte) y camisetas, pagadas o
// devueltas, con el documento de quien pago y el numero del pago en Mercado Pago. Las
// cortesias no llevan plata y no salen. toCsv protege las celdas de formulas.
const cobrosInscripcion = db.prepare(
  `SELECT r.paid_at, e.title, r.team_name, (t.captain_id = r.user_id) AS capitan, u.name, u.document_type, u.document_number,
          u.email, u.phone, r.amount_cents, r.poliza_cents, r.metodo_pago, r.mp_payment_id, r.status, r.mp_status, r.comision_cents
   FROM registrations r JOIN users u ON u.id = r.user_id JOIN events e ON e.id = r.event_id
   LEFT JOIN teams t ON t.id = r.team_id
   WHERE (@evento IS NULL OR r.event_id = @evento) AND (@organizador IS NULL OR e.organizer_id = @organizador)
     AND r.amount_cents + r.poliza_cents > 0
     AND (r.status = 'paid' OR (r.status = 'cancelled' AND r.mp_status IN ('refunded', 'charged_back')))`
);
const cobrosCamiseta = db.prepare(
  `SELECT o.paid_at, o.event_id, e.title, o.model, o.size, o.quantity, u.name, u.document_type, u.document_number, u.email, u.phone,
          o.amount_cents, o.mp_payment_id, o.status, o.mp_status
   FROM shirt_orders o JOIN users u ON u.id = o.user_id JOIN events e ON e.id = o.event_id
   WHERE (@evento IS NULL OR o.event_id = @evento) AND (@organizador IS NULL OR e.organizer_id = @organizador)
     AND (o.status = 'paid' OR (o.status = 'cancelled' AND o.mp_status IN ('refunded', 'charged_back')))`
);
const ESTADO_DEL_COBRO = { refunded: 'Devuelto', charged_back: 'Contracargo' };
const pesos = (cents) => Math.round((cents || 0) / 100);
// En hora de Colombia, como la ven en el panel: "2026-11-04 10:20".
const fechaColombia = (sql) => (sql ? new Date(instanteDe(sql).getTime() - COLOMBIA_MS).toISOString().replace('T', ' ').slice(0, 16) : '');

function filasDePagos({ evento = null, organizador = null }) {
  const filas = [];
  for (const r of cobrosInscripcion.all({ evento, organizador })) {
    filas.push([
      r.paid_at, fechaColombia(r.paid_at), r.title, `Inscripción${r.team_name ? ` · equipo ${r.team_name}${r.capitan ? ' (capitán)' : ''}` : ''}`,
      r.name, r.document_type, r.document_number, r.email, r.phone,
      pesos(r.amount_cents), pesos(r.poliza_cents), 0, pesos(r.amount_cents + r.poliza_cents),
      r.metodo_pago === 'efectivo' ? 'Efectivo' : r.metodo_pago === 'transferencia' ? 'Transferencia' : 'Mercado Pago',
      r.mp_payment_id || '', r.status === 'paid' ? 'Pagado' : ESTADO_DEL_COBRO[r.mp_status] || r.mp_status,
      // Al devolver un pago, la comision tambien se devuelve.
      r.status === 'paid' ? pesos(r.comision_cents) : 0,
    ]);
  }
  for (const o of cobrosCamiseta.all({ evento, organizador })) {
    filas.push([
      o.paid_at, fechaColombia(o.paid_at), o.title, `Camiseta ${nombreDeModelo(o.event_id, o.model)} talla ${o.size} x${o.quantity}`,
      o.name, o.document_type, o.document_number, o.email, o.phone,
      0, 0, pesos(o.amount_cents), pesos(o.amount_cents), 'Mercado Pago',
      o.mp_payment_id || '', o.status === 'paid' ? 'Pagado' : ESTADO_DEL_COBRO[o.mp_status] || o.mp_status,
      0,
    ]);
  }
  // Por fecha de pago; la columna de orden no sale en el archivo.
  return filas.sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map((f) => f.slice(1));
}

const COLUMNAS_PAGOS = [
  'Fecha de pago', 'Evento', 'Concepto', 'Nombre', 'Tipo de documento', 'Documento', 'Correo', 'Teléfono',
  'Inscripción', 'Póliza', 'Camiseta', 'Total', 'Forma de pago', 'Pago de Mercado Pago', 'Estado', 'Comisión de Champion',
];

function enviarCsv(res, nombre, filas) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${nombre}"`,
    'Cache-Control': 'no-store',
  });
  res.end(toCsv(COLUMNAS_PAGOS, filas));
}

function pagosDelEventoCsv(req, res, ctx) {
  const evento = loadManagedEvent(ctx);
  enviarCsv(res, `pagos-evento-${evento.id}.csv`, filasDePagos({ evento: evento.id }));
}

function todosLosPagosCsv(req, res) {
  enviarCsv(res, `pagos-${diaEnColombia()}.csv`, filasDePagos({}));
}

function registerRoutes(router) {
  router.get('/api/events/:id/numeros', rateLimit('numeros', { max: 300, windowMs: 60 * 60_000 }, requireAuth(numeros)));
  router.get('/api/events/:id/pagos.csv', rateLimit('pagos-csv', { max: 60, windowMs: 60 * 60_000 }, requireAuth(pagosDelEventoCsv)));
  router.get('/api/admin/pagos.csv', rateLimit('pagos-csv', { max: 60, windowMs: 60 * 60_000 }, requireRoot(todosLosPagosCsv)));
}

module.exports = { registerRoutes, filasDePagos };
