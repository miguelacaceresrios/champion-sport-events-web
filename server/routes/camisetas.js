// La camiseta oficial de un evento (D66): se pide aparte de la inscripcion, la
// puede comprar cualquiera con cuenta, se paga con Mercado Pago y se entrega el
// dia del evento. El pago entra por el mismo webhook que las inscripciones: la
// referencia "camiseta-N" los separa (utils/mercadopago.js).
const db = require('../db');
const config = require('../config');
const mp = require('../utils/mercadopago');
const cobros = require('../utils/cobros');
const alertas = require('../utils/alertas');
const { sendJson, readJsonBody } = require('../utils/http');
const { requireAuth } = require('../middleware/requireAuth');
const { AppError } = require('../utils/errors');
const { rateLimit } = require('../utils/rateLimit');
const { MP_EN_PROCESO, EN_PROCESO_SQL } = require('../utils/categories');
const {
  modelosDe, nombreDeModelo, camisetaAbierta, insertarModelo, guardarFoto, MAX_POR_PEDIDO, MAX_MODELOS, TALLAS, COLOR_DEFECTO,
} = require('../utils/camisetas');
const { ajustesDeCamiseta, guardarAjustesDeCamiseta } = require('../utils/ajustes');
const { IMAGEN_MAX_BYTES, tipoDeImagen, huellaDe } = require('../utils/imagenes');
const { loadManagedEvent } = require('./events');

const getEvent = db.prepare("SELECT * FROM events WHERE id = ? AND status = 'published'");
const cualquierEvento = db.prepare('SELECT * FROM events WHERE id = ?');
const insertarPedido = db.prepare(
  `INSERT INTO shirt_orders (event_id, user_id, model, size, quantity, amount_cents, currency)
   VALUES (@event_id, @user_id, @model, @size, @quantity, @amount_cents, @currency)`
);
const guardarPreferencia = db.prepare('UPDATE shirt_orders SET mp_preference_id = ?, mp_cuenta_id = ? WHERE id = ?');
// Lo que cuenta: pagado, o con el pago en proceso. Un pedido que se abandono en
// Mercado Pago no le sirve a nadie.
const VIVO = `(o.status = 'paid' OR (o.status = 'pending' AND o.mp_status IN ${EN_PROCESO_SQL}))`;
const COLUMNAS = `o.id, o.event_id, o.model, o.size, o.quantity, o.amount_cents, o.currency, o.status, o.mp_status,
                  o.paid_at, o.delivered_at, o.created_at`;
const pedidosDeUsuario = db.prepare(
  `SELECT ${COLUMNAS}, e.title, e.starts_at, e.location
   FROM shirt_orders o JOIN events e ON e.id = o.event_id
   WHERE o.user_id = ? AND ${VIVO}
   ORDER BY o.created_at DESC`
);
const pedidoPorId = db.prepare(
  `SELECT ${COLUMNAS}, o.user_id, e.title, e.starts_at, e.location, e.time_confirmed, e.organizer_id
   FROM shirt_orders o JOIN events e ON e.id = o.event_id WHERE o.id = ?`
);
const pedidosDelEvento = db.prepare(
  `SELECT ${COLUMNAS}, o.user_id, u.name, u.phone, u.document_type, u.document_number,
          (o.mp_payment_id IS NOT NULL) AS pago_mp
   FROM shirt_orders o JOIN users u ON u.id = o.user_id
   WHERE o.event_id = ? AND ${VIVO}
   ORDER BY u.name COLLATE NOCASE ASC, o.id`
);
const marcarEntrega = db.prepare(
  "UPDATE shirt_orders SET delivered_at = CASE WHEN @entregada THEN datetime('now') ELSE NULL END WHERE id = @id AND status = 'paid'"
);

function eventoConCamiseta(ctx) {
  const evento = getEvent.get(Number(ctx.params.id));
  const modelos = modelosDe(evento);
  if (!modelos) throw new AppError(404, 'Este evento no tiene camiseta.');
  return { evento, modelos };
}

// Lo que se ve en la vitrina, sin sesion.
// Un evento sin camiseta no es un error: la pagina de cada evento lo pregunta.
function catalogo(req, res, ctx) {
  const evento = getEvent.get(Number(ctx.params.id));
  sendJson(res, 200, {
    modelos: modelosDe(evento) || [],
    max: MAX_POR_PEDIDO,
    abiertas: camisetaAbierta(evento),
  });
}

async function crearPedido(req, res, ctx) {
  const { evento, modelos } = eventoConCamiseta(ctx);
  if (!camisetaAbierta(evento)) throw new AppError(409, 'Los pedidos de esta camiseta ya cerraron.');

  const body = await readJsonBody(req);
  const modelo = modelos.find((m) => m.id === body.modelo);
  if (!modelo) throw new AppError(400, 'Elige un modelo.');
  if (!modelo.tallas.includes(body.talla)) throw new AppError(400, 'Elige tu talla.');
  if (modelo.agotadas.includes(body.talla)) throw new AppError(409, 'Esa talla se agotó. Elige otra.');
  const cantidad = Number(body.cantidad);
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_POR_PEDIDO) {
    throw new AppError(400, `Puedes pedir de 1 a ${MAX_POR_PEDIDO} por vez.`);
  }
  if (!config.mercadopago.activo) throw new AppError(503, 'Los pagos en línea todavía no están habilitados.');

  // En la cuenta de quien organiza. La comision es por atleta: la camiseta no lleva.
  const { cuentaId } = cobros.destinoDe(evento);

  const pedido = {
    event_id: evento.id,
    user_id: ctx.user.id,
    model: modelo.id,
    size: body.talla,
    quantity: cantidad,
    amount_cents: modelo.precio_cents * cantidad,
    currency: evento.currency,
  };
  pedido.id = insertarPedido.run(pedido).lastInsertRowid;

  let preferencia;
  try {
    preferencia = await mp.crearPreferenciaCamiseta({
      pedido,
      evento,
      titulo: `Camiseta ${modelo.nombre} talla ${pedido.size} · ${evento.title}`,
      cuentaId,
    });
  } catch (err) {
    console.error(`[pagos] no se pudo abrir el cobro de la camiseta ${pedido.id}: ${err.message}`);
    alertas.avisar('pagos', 'Abrir el cobro de una camiseta', err.message);
    throw new AppError(502, 'No pudimos abrir el pago con Mercado Pago. Intenta de nuevo en un momento.');
  }
  guardarPreferencia.run(preferencia.id, cuentaId, pedido.id);
  sendJson(res, 200, { url: preferencia.url });
}

const conNombre = (p) => ({ ...p, modelo_nombre: nombreDeModelo(p.event_id, p.model) });

// Al volver de Mercado Pago: se consulta el pago por si el aviso todavia no
// llego. Solo lo pide quien compro.
async function confirmarPedido(req, res, ctx) {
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
  const { estado, pedido } = mp.aplicarPago(pago, cuentaId);
  if (!pedido || pedido.user_id !== ctx.user.id) throw new AppError(404, 'No encontramos ese pago entre tus pedidos.');
  const fila = pedidoPorId.get(pedido.id);
  const resultado = estado === 'pagada' || fila.status === 'paid' ? 'pagada'
    : estado === 'monto-distinto' ? 'revisar'
      : MP_EN_PROCESO.includes(estado) ? 'pendiente' : 'rechazada';
  sendJson(res, 200, { estado: resultado, pedido: conNombre(fila) });
}

function misPedidos(req, res, ctx) {
  sendJson(res, 200, { pedidos: pedidosDeUsuario.all(ctx.user.id).map(conNombre) });
}

// La lista del evento trae telefonos y documentos: solo quien lo organiza o el
// admin.
function puedeVer(ctx, organizadorId) {
  if (ctx.user.role !== 'root' && ctx.user.id !== organizadorId) {
    throw new AppError(403, 'No tienes permisos sobre este evento.');
  }
}

// La lista y las cuentas para mandarlas a hacer: cuantas van de cada modelo y
// talla.
function pedidosParaOrganizador(req, res, ctx) {
  const evento = cualquierEvento.get(Number(ctx.params.id));
  if (!evento) throw new AppError(404, 'Evento no encontrado.');
  puedeVer(ctx, evento.organizer_id);
  // Todos los modelos, tambien los que todavia no tienen sus dos fotos: el catalogo
  // se arma aqui (D81).
  const modelos = modelosDe(evento, { todos: true }) || [];
  const pedidos = pedidosDelEvento.all(evento.id).map((p) => ({ ...p, modelo_nombre: nombreDeModelo(evento.id, p.model) }));
  const pagados = pedidos.filter((p) => p.status === 'paid');
  const resumen = modelos.map((m) => ({
    id: m.id,
    nombre: m.nombre,
    tallas: m.tallas.map((talla) => ({
      talla,
      cantidad: pagados.filter((p) => p.model === m.id && p.size === talla).reduce((n, p) => n + p.quantity, 0),
    })),
  }));
  sendJson(res, 200, {
    modelos: modelos.map((m) => ({ ...m, pedidos: pedidosDelModelo.get(evento.id, m.id).n })),
    tallas: TALLAS,
    se_puede_vender: evento.status !== 'cancelled' && new Date(evento.starts_at) > new Date(),
    recibe_pedidos: !ajustesDeCamiseta(evento.id).cerrada,
    pedidos,
    resumen,
    total_cents: pagados.reduce((n, p) => n + p.amount_cents, 0),
    camisetas: pagados.reduce((n, p) => n + p.quantity, 0),
    entregadas: pagados.filter((p) => p.delivered_at).reduce((n, p) => n + p.quantity, 0),
  });
}

// Si recibe pedidos (D69). El precio y las tallas agotadas son de cada modelo.
async function guardarAjustes(req, res, ctx) {
  const evento = loadManagedEvent(ctx);
  const body = await readJsonBody(req);
  if (typeof body.recibe_pedidos !== 'boolean') throw new AppError(400, 'Falta decir si recibe pedidos.');
  guardarAjustesDeCamiseta(evento.id, { ...ajustesDeCamiseta(evento.id), cerrada: !body.recibe_pedidos });
  sendJson(res, 200, { ok: true });
}

// --- El catalogo, desde Inscritos (D81) --------------------------------------------
// Cada modelo con su nombre, un detalle ("Camiseta azul cian"), el precio, las tallas
// que se ofrecen, las agotadas, el color del fondo de la vitrina y sus dos fotos.
// Llegan achicadas por el navegador, en WebP o PNG para no perder el fondo
// transparente. Un modelo con pedidos no se borra: sus pedidos lo nombran.
const pedidosDelModelo = db.prepare("SELECT COUNT(*) AS n FROM shirt_orders WHERE event_id = ? AND model = ? AND status != 'cancelled'");
const modeloDelEvento = db.prepare('SELECT * FROM camiseta_modelos WHERE id = ? AND event_id = ?');
const clavesDelEvento = db.prepare('SELECT clave FROM camiseta_modelos WHERE event_id = ?');
const contarModelos = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(orden), -1) AS ultimo FROM camiseta_modelos WHERE event_id = ?');
const actualizarModelo = db.prepare(
  `UPDATE camiseta_modelos SET nombre = @nombre, detalle = @detalle, color = @color, precio_cents = @precio_cents, tallas = @tallas
   WHERE id = @id`
);
const borrarModelo = db.prepare('DELETE FROM camiseta_modelos WHERE id = ?');
const fotoDe = db.prepare('SELECT mime, data FROM camiseta_fotos WHERE modelo_id = ? AND lado = ?');
const LADOS = ['frente', 'espalda'];

function servirFoto(res, modeloId, lado) {
  const foto = fotoDe.get(modeloId, lado);
  if (!foto) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Foto no encontrada');
    return;
  }
  res.writeHead(200, { 'Content-Type': foto.mime, 'Content-Length': foto.data.length, 'Cache-Control': 'public, max-age=31536000, immutable' });
  res.end(foto.data);
}

// "Manga larga" -> "manga-larga". Es lo que guarda cada pedido: unica en el evento.
function claveNueva(eventoId, nombre) {
  const base = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'modelo';
  const usadas = new Set(clavesDelEvento.all(eventoId).map((c) => c.clave));
  let clave = base;
  for (let n = 2; usadas.has(clave); n += 1) clave = `${base}-${n}`;
  return clave;
}

function leerFoto(foto, lado) {
  if (!foto || typeof foto.data !== 'string' || !foto.data) return null;
  const data = Buffer.from(foto.data, 'base64');
  if (data.length > IMAGEN_MAX_BYTES) throw new AppError(400, `La foto de ${lado} puede pesar hasta 3 MB.`);
  const mime = tipoDeImagen(data);
  if (!mime) throw new AppError(400, `La foto de ${lado} tiene que ser JPG, PNG o WebP.`);
  const ancho = Number(foto.ancho);
  const alto = Number(foto.alto);
  if (![ancho, alto].every((n) => Number.isInteger(n) && n >= 50 && n <= 4000)) throw new AppError(400, `La foto de ${lado} no se pudo leer.`);
  return { lado, mime, data, ancho, alto, huella: huellaDe(data) };
}

function leerModelo(body) {
  const nombre = typeof body.nombre === 'string' ? body.nombre.replace(/\s+/g, ' ').trim() : '';
  if (!nombre || nombre.length > 40) throw new AppError(400, 'Escribe el nombre del modelo, hasta 40 caracteres. Por ejemplo: Manga larga.');
  const detalle = typeof body.detalle === 'string' ? body.detalle.replace(/\s+/g, ' ').trim() : '';
  if (detalle.length > 80) throw new AppError(400, 'El detalle puede tener hasta 80 caracteres.');
  const pesos = Number(body.precio);
  if (!Number.isInteger(pesos) || pesos < 1000 || pesos > 1_000_000) {
    throw new AppError(400, 'El precio va en pesos, sin puntos, entre 1.000 y 1.000.000.');
  }
  const elegidas = Array.isArray(body.tallas) ? body.tallas : [];
  const tallas = TALLAS.filter((t) => elegidas.includes(t));
  if (!tallas.length) throw new AppError(400, 'Marca al menos una talla.');
  const color = /^#[0-9a-f]{6}$/i.test(body.color || '') ? body.color.toLowerCase() : COLOR_DEFECTO;
  const agotadas = (Array.isArray(body.agotadas) ? body.agotadas : []).filter((t) => tallas.includes(t));
  return { nombre, detalle, precio_cents: pesos * 100, tallas: JSON.stringify(tallas), color, agotadas };
}

function guardarAgotadas(eventoId, clave, agotadas) {
  const ajustes = ajustesDeCamiseta(eventoId);
  guardarAjustesDeCamiseta(eventoId, { ...ajustes, agotadas: { ...ajustes.agotadas, [clave]: agotadas } });
}

const LIMITE_MODELO = IMAGEN_MAX_BYTES * 2 * 1.4 + 20_000;

async function crearModelo(req, res, ctx) {
  const evento = loadManagedEvent(ctx);
  if (evento.status === 'cancelled') throw new AppError(409, 'Este evento está cancelado.');
  const body = await readJsonBody(req, LIMITE_MODELO);
  const datos = leerModelo(body);
  const fotos = LADOS.map((lado) => leerFoto(body[lado], lado === 'frente' ? 'frente' : 'espalda'));
  if (fotos.some((f) => !f)) throw new AppError(400, 'Sube las dos fotos: de frente y de espalda.');
  const { n, ultimo } = contarModelos.get(evento.id);
  if (n >= MAX_MODELOS) throw new AppError(409, `Un evento puede tener hasta ${MAX_MODELOS} modelos.`);
  const clave = claveNueva(evento.id, datos.nombre);
  db.transaction(() => {
    const { lastInsertRowid: modeloId } = insertarModelo.run({ ...datos, event_id: evento.id, clave, orden: ultimo + 1 });
    for (const foto of fotos) guardarFoto.run({ ...foto, modelo_id: modeloId });
    guardarAgotadas(evento.id, clave, []);
  })();
  sendJson(res, 201, { ok: true });
}

function cargarModelo(ctx) {
  const evento = loadManagedEvent(ctx);
  const modelo = modeloDelEvento.get(Number(ctx.params.mid), evento.id);
  if (!modelo) throw new AppError(404, 'No encontramos ese modelo.');
  return { evento, modelo };
}

// Las fotos son opcionales al editar: la que no llega se queda como esta. Las tallas
// que ya tienen pedidos no se pueden quitar.
async function editarModelo(req, res, ctx) {
  const { evento, modelo } = cargarModelo(ctx);
  const body = await readJsonBody(req, LIMITE_MODELO);
  const datos = leerModelo(body);
  const pedidas = db.prepare("SELECT DISTINCT size FROM shirt_orders WHERE event_id = ? AND model = ? AND status != 'cancelled'")
    .all(evento.id, modelo.clave).map((p) => p.size);
  const quitadas = pedidas.filter((t) => !JSON.parse(datos.tallas).includes(t));
  if (quitadas.length) throw new AppError(409, `La talla ${quitadas.join(', ')} ya tiene pedidos: no se puede quitar. Márcala como agotada.`);
  const fotos = LADOS.map((lado) => leerFoto(body[lado], lado)).filter(Boolean);
  db.transaction(() => {
    actualizarModelo.run({ ...datos, id: modelo.id });
    for (const foto of fotos) guardarFoto.run({ ...foto, modelo_id: modelo.id });
    guardarAgotadas(evento.id, modelo.clave, datos.agotadas);
  })();
  sendJson(res, 200, { ok: true });
}

function quitarModelo(req, res, ctx) {
  const { evento, modelo } = cargarModelo(ctx);
  if (pedidosDelModelo.get(evento.id, modelo.clave).n) {
    throw new AppError(409, 'Este modelo ya tiene pedidos: no se puede quitar. Si no quieres venderlo más, marca todas sus tallas como agotadas.');
  }
  borrarModelo.run(modelo.id);
  sendJson(res, 200, { ok: true });
}

// Devolver la camiseta pagada por Mercado Pago (D81). Al quedar devuelta se cancela.
async function devolverCamiseta(req, res, ctx) {
  const pedido = pedidoPorId.get(Number(ctx.params.id));
  if (!pedido) throw new AppError(404, 'No encontramos ese pedido.');
  puedeVer(ctx, pedido.organizer_id);
  const pago = db.prepare("SELECT mp_payment_id, mp_cuenta_id FROM shirt_orders WHERE id = ? AND status = 'paid'").get(pedido.id);
  if (!pago?.mp_payment_id) throw new AppError(409, 'Ese pedido no tiene un pago de Mercado Pago para devolver.');
  if (!config.mercadopago.activo) throw new AppError(503, 'Mercado Pago no está conectado.');
  const { estado } = await mp.devolverPago(pago.mp_payment_id, pago.mp_cuenta_id);
  console.log(`[pagos] ${new Date().toISOString()} usuario=${ctx.user.id} devolvio la camiseta ${pedido.id}: ${estado}`);
  sendJson(res, 200, { estado: estado === 'devuelta' ? 'devuelta' : 'en-proceso' });
}

async function marcarEntregada(req, res, ctx) {
  const pedido = pedidoPorId.get(Number(ctx.params.id));
  if (!pedido) throw new AppError(404, 'No encontramos ese pedido.');
  puedeVer(ctx, pedido.organizer_id);
  const { entregada } = await readJsonBody(req);
  if (!marcarEntrega.run({ id: pedido.id, entregada: entregada === false ? 0 : 1 }).changes) {
    throw new AppError(409, 'Ese pedido no está pagado.');
  }
  sendJson(res, 200, { pedido: pedidoPorId.get(pedido.id) });
}

function registerRoutes(router) {
  router.get('/api/events/:id/camisetas', catalogo);
  router.post('/api/events/:id/camisetas', rateLimit('camiseta', { max: 30, windowMs: 10 * 60_000 }, requireAuth(crearPedido)));
  router.get('/api/events/:id/camisetas/pedidos', requireAuth(pedidosParaOrganizador));
  router.put('/api/events/:id/camisetas/ajustes', requireAuth(guardarAjustes));
  const catalogoLimite = (nombre, handler) => rateLimit(nombre, { max: 60, windowMs: 60 * 60_000 }, requireAuth(handler));
  router.post('/api/events/:id/camisetas/modelos', catalogoLimite('camiseta-modelo', crearModelo));
  router.put('/api/events/:id/camisetas/modelos/:mid', catalogoLimite('camiseta-modelo', editarModelo));
  router.delete('/api/events/:id/camisetas/modelos/:mid', catalogoLimite('camiseta-modelo', quitarModelo));
  router.post('/api/camisetas/confirmar', rateLimit('camiseta-confirmar', { max: 30, windowMs: 10 * 60_000 }, requireAuth(confirmarPedido)));
  router.post('/api/camisetas/:id/entrega', requireAuth(marcarEntregada));
  router.post('/api/camisetas/:id/devolver', rateLimit('devolver-camiseta', { max: 200, windowMs: 60 * 60_000 }, requireAuth(devolverCamiseta)));
  router.get('/api/account/camisetas', requireAuth(misPedidos));
}

module.exports = { registerRoutes, servirFoto };
