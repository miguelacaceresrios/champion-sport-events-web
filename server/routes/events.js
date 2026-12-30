const db = require('../db');
const { IMAGEN_MAX_BYTES, tipoDeImagen, huellaDe } = require('../utils/imagenes');
const config = require('../config');
const { sendJson, sendError, readJsonBody } = require('../utils/http');
const { isNonEmptyString, isValidImageUrl, CATEGORIES } = require('../utils/validate');
const { requireAuth, requireEmpresa } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const { toCsv } = require('../utils/csv');
const { eventDivisions, tamanoDeEquipo, EN_PROCESO_SQL } = require('../utils/categories');
const { modelosDe } = require('../utils/camisetas');
const { diaEnColombia, esDiaReal } = require('../utils/fechas');
const { organizacionDe } = require('../utils/organizacion');
const cobros = require('../utils/cobros');
const teams = require('../utils/teams');
const avisos = require('../utils/avisos');
const { visitasDelEvento } = require('./visitas');
const qrcode = require('qrcode-generator');

// registered_count son cupos pagados: el capitan que paga el equipo ocupa
// todos sus puestos y sus compañeros no suman (D67).
const PAID_COUNT = `(SELECT COALESCE(SUM(spots), 0) FROM registrations
                     WHERE registrations.event_id = events.id AND registrations.status = 'paid') AS registered_count,
                    EXISTS (SELECT 1 FROM event_rules WHERE event_rules.event_id = events.id) AS has_rules`;

// starts_at se guarda siempre como ISO (toISOString), asi que comparar contra
// otro ISO ordena bien de forma lexicografica. No usar datetime('now'): ese
// formato usa espacio en vez de 'T' y la comparacion saldria mal.
const listUpcoming = db.prepare(
  `SELECT events.*, users.name AS organizer_name, ${PAID_COUNT}
   FROM events JOIN users ON users.id = events.organizer_id
   WHERE events.status = 'published' AND events.starts_at >= ?
   ORDER BY events.starts_at ASC`
);
const listPast = db.prepare(
  `SELECT events.*, users.name AS organizer_name, ${PAID_COUNT}
   FROM events JOIN users ON users.id = events.organizer_id
   WHERE events.status = 'published' AND events.starts_at < ?
   ORDER BY events.starts_at DESC`
);
const getById = db.prepare(
  `SELECT events.*, users.name AS organizer_name, ${PAID_COUNT}
   FROM events JOIN users ON users.id = events.organizer_id
   WHERE events.id = ?`
);
const listMine = db.prepare(
  `SELECT events.*, ${PAID_COUNT}
   FROM events WHERE organizer_id = ? ORDER BY starts_at DESC`
);
const insertEvent = db.prepare(
  `INSERT INTO events (organizer_id, title, description, location, starts_at, ends_at, price_cents, currency, capacity, category, includes, recordatorio_nota, status, image_url,
                       registration_open, time_confirmed, photos_url, poliza_cents, poliza_cubre, inscripciones_hasta, recordatorios)
   VALUES (@organizer_id, @title, @description, @location, @starts_at, @ends_at, @price_cents, @currency, @capacity, @category, @includes, @recordatorio_nota, @status, @image_url,
           @registration_open, @time_confirmed, @photos_url, @poliza_cents, @poliza_cubre, @inscripciones_hasta, @recordatorios)`
);
const updateEventRow = db.prepare(
  `UPDATE events SET title = @title, description = @description, location = @location, starts_at = @starts_at, ends_at = @ends_at,
     price_cents = @price_cents, capacity = @capacity, category = @category, includes = @includes, recordatorio_nota = @recordatorio_nota, image_url = @image_url,
     registration_open = @registration_open, time_confirmed = @time_confirmed, photos_url = @photos_url,
     poliza_cents = @poliza_cents, poliza_cubre = @poliza_cubre,
     inscripciones_hasta = @inscripciones_hasta, recordatorios = @recordatorios
   WHERE id = @id`
);
const updateStatus = db.prepare('UPDATE events SET status = ? WHERE id = ?');
const registrationOfEvent = db.prepare('SELECT id, status FROM registrations WHERE id = ? AND event_id = ?');
const setKit = db.prepare(
  "UPDATE registrations SET kit_delivered_at = CASE WHEN @entregado THEN datetime('now') ELSE NULL END WHERE id = @id"
);
const kitOf = db.prepare('SELECT kit_delivered_at FROM registrations WHERE id = ?');
const listRegistrants = db.prepare(
  `SELECT registrations.id, registrations.user_id, registrations.status, registrations.mp_status, registrations.amount_cents, registrations.poliza_cents,
          registrations.metodo_pago, registrations.registrado_por, users.shirt_size,
          (registrations.mp_payment_id IS NOT NULL) AS pago_mp,
          registrations.emergency_name, registrations.emergency_phone, registrations.medical_notes,
          registrations.division_id, registrations.division_label, registrations.team_name, registrations.team_id,
          (teams.captain_id = registrations.user_id) AS is_captain, teams.size AS team_size, teams.code AS team_code,
          registrations.paid_at, registrations.created_at, registrations.kit_delivered_at, registrations.rules_accepted_at,
          users.name, users.email, users.phone, users.city, users.gender, users.birth_date,
          users.document_type, users.document_number
   FROM registrations JOIN users ON users.id = registrations.user_id
   LEFT JOIN teams ON teams.id = registrations.team_id
   WHERE registrations.event_id = ?
   ORDER BY registrations.status = 'paid' DESC, users.name COLLATE NOCASE ASC`
);

// Los numeros de la mesa de control del panel (D68).
const resumenInscripciones = db.prepare(
  `SELECT COUNT(CASE WHEN status = 'paid' THEN 1 END) AS personas,
          COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_cents END), 0) AS ingresos_cents,
          COUNT(CASE WHEN status = 'paid' AND poliza_cents > 0 THEN 1 END) AS polizas,
          COALESCE(SUM(CASE WHEN status = 'paid' THEN poliza_cents END), 0) AS polizas_cents,
          COUNT(CASE WHEN status = 'paid' AND kit_delivered_at IS NOT NULL THEN 1 END) AS kits,
          COUNT(CASE WHEN status = 'pending' AND (mp_status IS NULL OR mp_status NOT IN ${EN_PROCESO_SQL}) THEN 1 END) AS sin_terminar
   FROM registrations WHERE event_id = ?`
);
const solicitudesDelEvento = db.prepare('SELECT COUNT(*) AS n FROM team_requests WHERE event_id = ?');
const equiposPagados = db.prepare(
  `SELECT t.size, (SELECT COUNT(*) FROM registrations x WHERE x.team_id = t.id AND x.status = 'paid') AS dentro
   FROM teams t
   WHERE t.event_id = ? AND EXISTS (
     SELECT 1 FROM registrations r WHERE r.team_id = t.id AND r.user_id = t.captain_id AND r.status = 'paid'
   )`
);
const camisetasDelEvento = db.prepare(
  `SELECT COALESCE(SUM(quantity), 0) AS cantidad, COALESCE(SUM(amount_cents), 0) AS cents,
          COALESCE(SUM(CASE WHEN delivered_at IS NOT NULL THEN quantity END), 0) AS entregadas
   FROM shirt_orders WHERE event_id = ? AND status = 'paid'`
);

function ageFrom(birthDate) {
  if (!birthDate) return null;
  const birth = new Date(`${birthDate}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday =
    now.getUTCMonth() < birth.getUTCMonth() ||
    (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

function parseEventId(ctx) {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'Id de evento inválido.');
  return id;
}

// La lista de inscritos trae telefonos, contactos de emergencia y datos
// medicos: solo la ve quien organiza ese evento, o el admin.
function loadManagedEvent(ctx) {
  const event = getById.get(parseEventId(ctx));
  if (!event) throw new AppError(404, 'Evento no encontrado.');
  if (ctx.user.role !== 'root' && event.organizer_id !== ctx.user.id) {
    throw new AppError(403, 'No tienes permisos sobre este evento.');
  }
  return event;
}

function listEvents(req, res) {
  const events = listUpcoming.all(new Date().toISOString()).map((e) => ({ ...e, team_size: tamanoDeEquipo(e) }));
  sendJson(res, 200, { events });
}

function listPastEvents(req, res) {
  sendJson(res, 200, { events: listPast.all(new Date().toISOString()) });
}

function getEvent(req, res, ctx) {
  const event = getById.get(parseEventId(ctx));
  const canSeeHidden = ctx.user && (ctx.user.role === 'root' || ctx.user.id === event?.organizer_id);
  if (!event || (event.status !== 'published' && !canSeeHidden)) {
    sendError(res, 404, 'Evento no encontrado.');
    return;
  }
  // Con sus categorias: el formulario de inscripcion las ofrece para elegir.
  sendJson(res, 200, { event: { ...event, divisions: eventDivisions(event), team_size: tamanoDeEquipo(event) } });
}

function myEvents(req, res, ctx) {
  sendJson(res, 200, { events: listMine.all(organizacionDe(ctx.user)).map((e) => ({ ...e, team_size: tamanoDeEquipo(e) })) });
}

// Lo mismo para crear y para editar. registration_open y time_confirmed
// vienen marcados salvo que se diga lo contrario: un evento puede anunciarse
// con su fecha antes de tener hora, precio o inscripciones (12 Horas Running), y la web
// dice "Hora por confirmar" e "Inscripciones muy pronto" en vez de inventar.
function parseEventBody(body) {
  const { title, description, location, starts_at: startsAt } = body;
  const priceCents = Number(body.price_cents);
  const capacity = body.capacity === '' || body.capacity == null ? null : Number(body.capacity);
  const category = body.category === undefined || body.category === '' ? 'otro' : body.category;

  if (!isNonEmptyString(title, 200) || !isNonEmptyString(location, 200)) {
    throw new AppError(400, 'Título y ubicación son obligatorios.');
  }
  const parsedDate = new Date(startsAt);
  if (Number.isNaN(parsedDate.getTime())) throw new AppError(400, 'Fecha de inicio inválida.');
  // La hora de fin es opcional (D81). Un evento de mas de una semana seria un error de fecha.
  let endsAt = null;
  if (isNonEmptyString(body.ends_at, 40)) {
    const fin = new Date(body.ends_at);
    if (Number.isNaN(fin.getTime())) throw new AppError(400, 'La fecha de fin no es válida.');
    if (fin <= parsedDate) throw new AppError(400, 'El evento tiene que terminar después de empezar.');
    if (fin - parsedDate > 7 * 86400000) throw new AppError(400, 'El evento no puede durar más de una semana. Revisa la fecha de fin.');
    endsAt = fin.toISOString();
  }
  if (!Number.isInteger(priceCents) || priceCents < 0) {
    throw new AppError(400, 'El precio debe ser un entero (en centavos) mayor o igual a 0.');
  }
  // Tope de cordura: en centavos de peso es facil equivocarse de ceros.
  if (priceCents > 100_000_000) throw new AppError(400, 'El precio es demasiado alto. Revisa los ceros.');
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) {
    throw new AppError(400, 'La capacidad debe ser un entero positivo.');
  }
  if (!CATEGORIES.includes(category)) throw new AppError(400, 'Selecciona una disciplina válida.');
  const imageUrl = isNonEmptyString(body.image_url, 500) ? body.image_url.trim() : '';
  // La imagen subida desde el panel vive en /eventos/<id>/imagen (D47).
  if (imageUrl && !isValidImageUrl(imageUrl) && !IMAGEN_PROPIA.test(imageUrl)) {
    throw new AppError(400, 'La URL de la imagen debe empezar con https://.');
  }
  // El album lo abre cualquiera que escanee el QR: solo https.
  const photosUrl = isNonEmptyString(body.photos_url, 500) ? body.photos_url.trim() : '';
  if (photosUrl && !isValidImageUrl(photosUrl)) throw new AppError(400, 'El enlace del álbum de fotos debe empezar con https://.');
  // Sin valor el evento no ofrece poliza (D71). Con valor, siempre dice que
  // cubre: nadie paga un seguro sin saber que trae.
  const polizaCents = body.poliza_cents === '' || body.poliza_cents == null ? 0 : Number(body.poliza_cents);
  if (!Number.isInteger(polizaCents) || polizaCents < 0) throw new AppError(400, 'El valor de la póliza debe ser un número entero.');
  if (polizaCents > 100_000_000) throw new AppError(400, 'El valor de la póliza es demasiado alto. Revisa los ceros.');
  const polizaCubre = isNonEmptyString(body.poliza_cubre, 300) ? body.poliza_cubre.trim() : null;
  if (polizaCents > 0 && !polizaCubre) throw new AppError(400, 'Escribe qué cubre la póliza.');
  // El ultimo dia para inscribirse (D73). Despues del evento no significaria nada.
  const inscripcionesHasta = isNonEmptyString(body.inscripciones_hasta, 10) ? body.inscripciones_hasta : null;
  if (body.inscripciones_hasta && !esDiaReal(inscripcionesHasta)) throw new AppError(400, 'La fecha de cierre de las inscripciones no es válida.');
  if (inscripcionesHasta && inscripcionesHasta > diaEnColombia(parsedDate)) {
    throw new AppError(400, 'Las inscripciones no pueden cerrar después del día del evento.');
  }

  return {
    title: title.trim(),
    description: isNonEmptyString(description, 5000) ? description.trim() : '',
    location: location.trim(),
    starts_at: parsedDate.toISOString(),
    ends_at: endsAt,
    price_cents: priceCents,
    capacity,
    category,
    // Una linea por cosa incluida. Se guarda tal cual y el cliente la parte.
    includes: isNonEmptyString(body.includes, 1000) ? body.includes.trim() : null,
    recordatorio_nota: isNonEmptyString(body.recordatorio_nota, 500) ? body.recordatorio_nota.trim() : null,
    image_url: imageUrl || null,
    photos_url: photosUrl || null,
    registration_open: body.registration_open === false ? 0 : 1,
    time_confirmed: body.time_confirmed === false ? 0 : 1,
    poliza_cents: polizaCents,
    poliza_cubre: polizaCents > 0 ? polizaCubre : null,
    inscripciones_hasta: inscripcionesHasta,
    recordatorios: body.recordatorios === false ? 0 : 1,
  };
}

async function createEvent(req, res, ctx) {
  const body = await readJsonBody(req);
  const datos = parseEventBody(body);
  const organizadorId = organizacionDe(ctx.user);
  const abiertas = datos.registration_open === 1 && new Date(datos.starts_at) > new Date();
  cobros.revisarEvento({ organizadorId, precioCents: datos.price_cents, abiertas, abriendo: true });
  const result = insertEvent.run({
    ...datos,
    organizer_id: organizadorId,
    currency: config.currency,
    status: 'published',
  });

  sendJson(res, 201, { event: getById.get(result.lastInsertRowid) });
}

// Editar: completar lo que faltaba al anunciarlo (hora, precio, lugar) y abrir
// las inscripciones. Solo quien lo organiza, o el admin.
async function updateEvent(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const datos = parseEventBody(await readJsonBody(req));
  if (datos.capacity !== null && datos.capacity < event.registered_count) {
    throw new AppError(400, `Ya hay ${event.registered_count} inscritos pagados: el cupo no puede ser menor.`);
  }
  cobros.revisarEvento({
    organizadorId: event.organizer_id,
    precioCents: datos.price_cents,
    abiertas: datos.registration_open === 1 && new Date(datos.starts_at) > new Date(),
    abriendo: event.registration_open === 0,
  });
  updateEventRow.run({ ...datos, id: event.id });
  sendJson(res, 200, { event: getById.get(event.id) });
}

function mesaDelEvento(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const equipos = equiposPagados.all(event.id);
  sendJson(res, 200, {
    ...resumenInscripciones.get(event.id),
    solicitudes: solicitudesDelEvento.get(event.id).n,
    equipos_pagados: equipos.length,
    equipos_incompletos: equipos.filter((e) => e.dentro < e.size).length,
    camisetas: modelosDe(event) ? camisetasDelEvento.get(event.id) : null,
    visitas: visitasDelEvento(event.id),
  });
}

function registrants(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const rows = listRegistrants.all(event.id).map((r) => ({ ...r, age: ageFrom(r.birth_date) }));
  // Los equipos con alguien dentro, con lo que les ha pasado despues de
  // armarlos (nombre, salidas, entradas, capitania): los ultimos seis.
  const cambios = teams.cambiosPorEquipo(event.id);
  const numeros = teams.numerosDelEvento(event.id);
  const conGente = new Set(rows.filter((r) => r.team_id && r.status !== 'cancelled').map((r) => r.team_id));
  const equipos = [...conGente].map((id) => teams.equipoPorId.get(id)).filter(Boolean).map((t) => ({
    id: t.id, numero: numeros.get(t.id) || null, name: t.name, code: t.code, size: t.size, division_label: t.division_label,
    created_at: t.created_at, name_changed_at: t.name_changed_at, changes: (cambios.get(t.id) || []).slice(0, 6),
  }));
  const { ingresos_cents: inscripciones, polizas_cents: polizas } = resumenInscripciones.get(event.id);
  const vendeCamisetas = Boolean(modelosDe(event));
  // Con las categorias del evento la lista compara rama, edad y composicion
  // de cada equipo con lo que pide su categoria (solo para avisar).
  sendJson(res, 200, {
    event: { ...event, team_size: tamanoDeEquipo(event) },
    registrations: rows,
    divisions: eventDivisions(event),
    teams: equipos,
    vende_camisetas: vendeCamisetas,
    recaudo: { inscripciones, polizas, camisetas: vendeCamisetas ? camisetasDelEvento.get(event.id).cents : 0 },
  });
}

const FORMA_DE_PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia', cortesia: 'Cortesía' };

// Solo inscripciones pagadas: es la lista para la puerta, y los checkouts
// abandonados no pintan nada ahi.
function registrantsCsv(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const pagados = listRegistrants.all(event.id).filter((r) => r.status === 'paid');
  // La poliza es del equipo (D71): sale en cada integrante, que es la lista que
  // se le pasa a la aseguradora.
  const conPoliza = new Set(pagados.filter((r) => r.is_captain && r.poliza_cents > 0).map((r) => r.team_id));
  const rows = pagados
    .map((r) => [
      r.name, r.document_type, r.document_number, r.email, r.phone, r.city, ageFrom(r.birth_date), r.gender, r.shirt_size,
      r.division_label, r.team_name, r.team_id ? (r.is_captain ? 'Capitán' : 'Integrante') : '', conPoliza.has(r.team_id) ? 'Sí' : '',
      r.emergency_name, r.emergency_phone, r.medical_notes, r.paid_at, r.kit_delivered_at || '', r.rules_accepted_at || '',
      FORMA_DE_PAGO[r.metodo_pago] || (r.amount_cents > 0 ? 'Mercado Pago' : ''),
    ]);

  const csv = toCsv(
    ['Nombre', 'Tipo de documento', 'Documento', 'Email', 'Teléfono', 'Ciudad', 'Edad', 'Género', 'Talla', 'Categoría', 'Equipo', 'Rol en el equipo', 'Póliza',
      'Contacto emergencia', 'Teléfono emergencia', 'Indicaciones médicas', 'Pagado el', 'Kit entregado el', 'Aceptó el reglamento el', 'Forma de pago'],
    rows
  );
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="inscritos-evento-${event.id}.csv"`,
    'Cache-Control': 'no-store',
  });
  res.end(csv);
}

// QR de las fotos, para imprimir o compartir. Lleva al enlace corto
// /fotos/<id> y no al album directo: asi el album se puede cambiar despues sin
// reimprimir, y el codigo sale mas simple (se lee mejor de lejos).
function photosQrSvg(texto) {
  const qr = qrcode(0, 'M');
  qr.addData(texto);
  qr.make();
  const n = qr.getModuleCount();
  const margen = 4;
  const total = n + margen * 2;
  let d = '';
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (qr.isDark(y, x)) d += `M${x + margen},${y + margen}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total * 12}" height="${total * 12}" shape-rendering="crispEdges">`
    + `<rect width="100%" height="100%" fill="#ffffff"/><path d="${d}" fill="#111111"/></svg>`;
}

function photosQr(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const svg = photosQrSvg(`${config.appUrl}/fotos/${event.id}`);
  res.writeHead(200, {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Content-Disposition': `inline; filename="qr-fotos-evento-${event.id}.svg"`,
    'Cache-Control': 'no-store',
  });
  res.end(svg);
}

// El QR del afiche (D82): lleva a la pagina del evento y esas visitas cuentan como
// "Afiche".
function aficheQr(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const svg = photosQrSvg(`${config.appUrl}/eventos/${event.id}?origen=afiche`);
  res.writeHead(200, {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Content-Disposition': `attachment; filename="qr-afiche-evento-${event.id}.svg"`,
    'Cache-Control': 'no-store',
  });
  res.end(svg);
}

// /fotos/<id>: el enlace del QR. Lleva al album si el evento tiene uno y, si
// no, a la pagina del evento.
function redirectToPhotos(res, eventId) {
  const event = getById.get(eventId);
  let destino = '/eventos';
  if (event && event.status !== 'cancelled') destino = event.photos_url || `/eventos/${event.id}`;
  res.writeHead(302, { Location: destino, 'Cache-Control': 'no-store' });
  res.end();
}

// --- Reglamento del evento -----------------------------------------------------
// Un PDF por evento que sube el organizador (o el admin). La pagina del evento
// lo muestra y, si existe, inscribirse pide aceptarlo (routes/payments.js).
// Va dentro de la base, como los comprobantes. Se lee en /eventos/<id>/reglamento.
const REGLAMENTO_MAX_BYTES = 10 * 1024 * 1024;
const reglamentoDe = db.prepare(
  `SELECT r.filename, r.data, r.uploaded_at, e.title, e.status
   FROM event_rules r JOIN events e ON e.id = r.event_id WHERE r.event_id = ?`
);
const guardarReglamento = db.prepare(
  `INSERT INTO event_rules (event_id, filename, data, uploaded_at) VALUES (?, ?, ?, datetime('now'))
   ON CONFLICT(event_id) DO UPDATE SET filename = excluded.filename, data = excluded.data, uploaded_at = excluded.uploaded_at`
);
const borrarReglamento = db.prepare('DELETE FROM event_rules WHERE event_id = ?');

// El PDF, para leerlo en el navegador. Un evento en borrador no lo muestra.
function servirReglamento(res, eventId) {
  const r = reglamentoDe.get(eventId);
  if (!r || r.status === 'draft') {
    res.writeHead(302, { Location: `/eventos/${eventId}`, 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  // El nombre de descarga sale del evento, sin caracteres que rompan la cabecera.
  const nombre = `Reglamento - ${r.title}.pdf`.replace(/[\r\n"\\/]/g, ' ');
  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Length': r.data.length,
    'Content-Disposition': `inline; filename="reglamento.pdf"; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    'Cache-Control': 'public, max-age=300',
  });
  res.end(r.data);
}

async function subirReglamento(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const { filename, data } = await readJsonBody(req, REGLAMENTO_MAX_BYTES * 1.4);
  if (!isNonEmptyString(filename, 200) || typeof data !== 'string' || !data) {
    throw new AppError(400, 'Adjunta el reglamento en PDF.');
  }
  const archivo = Buffer.from(data, 'base64');
  if (archivo.length > REGLAMENTO_MAX_BYTES) throw new AppError(400, 'El reglamento puede pesar hasta 10 MB.');
  // Se mira el contenido, no lo que dice el nombre: tiene que ser un PDF.
  if (archivo.subarray(0, 5).toString('ascii') !== '%PDF-') throw new AppError(400, 'El reglamento tiene que ser un archivo PDF.');
  guardarReglamento.run(event.id, filename.trim(), archivo);
  sendJson(res, 200, { ok: true });
}

function quitarReglamento(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  borrarReglamento.run(event.id);
  sendJson(res, 200, { ok: true });
}

// --- Imagen del evento -------------------------------------------------------
// La que sube el organizador desde el celular o el computador (D47): antes
// habia que pegar el enlace de una imagen ya subida en otra parte. Llega ya
// achicada por el navegador; aqui solo se mira que de verdad sea una imagen.
// image_url queda en /eventos/<id>/imagen?v=<huella>: la huella cambia con
// cada imagen, asi que se guarda en cache un año sin servir nunca una vieja.
const IMAGEN_PROPIA = /^\/eventos\/[1-9]\d{0,9}\/imagen\?v=[0-9a-f]{10}$/;
const imagenDe = db.prepare('SELECT mime, data FROM event_images WHERE event_id = ?');
const guardarImagen = db.prepare(
  `INSERT INTO event_images (event_id, mime, data, uploaded_at) VALUES (?, ?, ?, datetime('now'))
   ON CONFLICT(event_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, uploaded_at = excluded.uploaded_at`
);
const borrarImagen = db.prepare('DELETE FROM event_images WHERE event_id = ?');
const ponerImagen = db.prepare('UPDATE events SET image_url = ? WHERE id = ?');

function servirImagen(res, eventId) {
  const img = imagenDe.get(eventId);
  if (!img) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Imagen no encontrada');
    return;
  }
  res.writeHead(200, {
    'Content-Type': img.mime,
    'Content-Length': img.data.length,
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  res.end(img.data);
}

async function subirImagen(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const { data } = await readJsonBody(req, IMAGEN_MAX_BYTES * 1.4);
  if (typeof data !== 'string' || !data) throw new AppError(400, 'Adjunta la imagen del evento.');
  const archivo = Buffer.from(data, 'base64');
  if (archivo.length > IMAGEN_MAX_BYTES) throw new AppError(400, 'La imagen puede pesar hasta 3 MB.');
  const tipo = tipoDeImagen(archivo);
  if (!tipo) throw new AppError(400, 'La imagen tiene que ser una foto JPG, PNG o WebP.');
  guardarImagen.run(event.id, tipo, archivo);
  const url = `/eventos/${event.id}/imagen?v=${huellaDe(archivo)}`;
  ponerImagen.run(url, event.id);
  sendJson(res, 200, { image_url: url });
}

function quitarImagen(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  borrarImagen.run(event.id);
  if (IMAGEN_PROPIA.test(event.image_url || '')) ponerImagen.run(null, event.id);
  sendJson(res, 200, { ok: true });
}

// Cancelar deja el evento fuera de los listados, bloquea nuevas inscripciones y les
// avisa a los inscritos (D80). Lo ya cobrado se devuelve aparte. Esconder uno que ya
// paso no avisa a nadie.
async function changeStatus(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const { status } = await readJsonBody(req);
  if (status !== 'published' && status !== 'cancelled') {
    throw new AppError(400, 'Estado inválido.');
  }
  updateStatus.run(status, event.id);
  if (status === 'cancelled' && event.status !== 'cancelled' && new Date(event.starts_at) > new Date()) avisos.eventoCancelado(event.id);
  sendJson(res, 200, { event: getById.get(event.id) });
}

// Marcar (o desmarcar, si fue un error) que alguien recogio su kit. Solo el
// organizador del evento o el admin, y solo inscripciones pagadas: es lo que
// se cruza en la mesa de entrega.
async function markKit(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  const regId = Number(ctx.params.regId);
  if (!Number.isInteger(regId)) throw new AppError(400, 'Id de inscripción inválido.');
  const reg = registrationOfEvent.get(regId, event.id);
  if (!reg) throw new AppError(404, 'Inscripción no encontrada en este evento.');
  if (reg.status !== 'paid') throw new AppError(409, 'Solo se entrega el kit de una inscripción pagada.');
  const { delivered } = await readJsonBody(req);
  if (typeof delivered !== 'boolean') throw new AppError(400, 'Falta indicar si el kit se entregó.');
  setKit.run({ id: reg.id, entregado: delivered ? 1 : 0 });
  sendJson(res, 200, { kit_delivered_at: kitOf.get(reg.id).kit_delivered_at });
}

function registerRoutes(router) {
  router.get('/api/events', listEvents);
  // Estas dos van antes de /:id, si no el patron con parametro se las come.
  router.get('/api/events/past', listPastEvents);
  router.get('/api/events/mine', requireEmpresa(myEvents));
  router.get('/api/events/:id', getEvent);
  router.get('/api/events/:id/mesa', requireAuth(mesaDelEvento));
  router.get('/api/events/:id/registrations', requireAuth(registrants));
  router.get('/api/events/:id/registrations.csv', requireAuth(registrantsCsv));
  router.get('/api/events/:id/photos-qr.svg', requireAuth(photosQr));
  router.get('/api/events/:id/afiche-qr.svg', requireAuth(aficheQr));
  router.post('/api/events/:id/status', requireAuth(changeStatus));
  router.post('/api/events/:id/rules', rateLimit('reglamento', { max: 20, windowMs: 60 * 60_000 }, requireAuth(subirReglamento)));
  router.delete('/api/events/:id/rules', requireAuth(quitarReglamento));
  router.post('/api/events/:id/image', rateLimit('imagen', { max: 30, windowMs: 60 * 60_000 }, requireAuth(subirImagen)));
  router.delete('/api/events/:id/image', requireAuth(quitarImagen));
  router.post(
    '/api/events/:id/registrations/:regId/kit',
    rateLimit('entregar-kit', { max: 600, windowMs: 60 * 60_000 }, requireAuth(markKit))
  );
  router.put('/api/events/:id', rateLimit('editar-evento', { max: 60, windowMs: 60 * 60_000 }, requireAuth(updateEvent)));
  router.post(
    '/api/events',
    rateLimit('crear-evento', { max: 20, windowMs: 60 * 60_000 }, requireEmpresa(createEvent))
  );
}

module.exports = { registerRoutes, redirectToPhotos, servirReglamento, servirImagen, loadManagedEvent };
