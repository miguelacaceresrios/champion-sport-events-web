// Quien quiere montar su evento con Champion (D89): lo escribe en /organizadores y le
// llega a la organizacion en Panel > Interesados y por correo. Un organizador de afuera
// no los ve: son datos de otras personas.
const db = require('../db');
const { sendJson, readJsonBody } = require('../utils/http');
const { isNonEmptyString, isValidPhone, isValidEmail } = require('../utils/validate');
const { requireChampion, requireRoot } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const avisos = require('../utils/avisos');
const { crearCuenta, etapasDeOrganizadores } = require('../utils/cuentas');
const { crearEnlace, INVITACION_MS } = require('../utils/recuperacion');

const insertar = db.prepare(
  `INSERT INTO interesados (nombre, telefono, evento, cuando, personas)
   VALUES (@nombre, @telefono, @evento, @cuando, @personas)`
);
const todos = db.prepare(
  `SELECT id, nombre, telefono, evento, cuando, personas, user_id, atendido_at, created_at FROM interesados
   ORDER BY atendido_at IS NOT NULL, created_at DESC, id DESC`
);
const atender = db.prepare("UPDATE interesados SET atendido_at = CASE WHEN ? THEN datetime('now') END WHERE id = ?");
const borrar = db.prepare('DELETE FROM interesados WHERE id = ?');

function opcional(valor, maximo, que) {
  if (valor === undefined || valor === null || String(valor).trim() === '') return null;
  if (!isNonEmptyString(String(valor), maximo)) throw new AppError(400, `Escribe ${que} más corto.`);
  return String(valor).trim();
}

async function crear(req, res) {
  const body = await readJsonBody(req);
  if (!isNonEmptyString(body.evento, 160)) throw new AppError(400, 'Cuéntanos qué evento es.');
  if (!isNonEmptyString(body.nombre, 120)) throw new AppError(400, 'Escribe tu nombre.');
  if (!isValidPhone(typeof body.telefono === 'string' ? body.telefono.trim() : '')) {
    throw new AppError(400, 'Escribe un WhatsApp válido: ahí te respondemos.');
  }
  const datos = {
    nombre: body.nombre.trim(),
    telefono: body.telefono.trim(),
    evento: body.evento.trim(),
    cuando: opcional(body.cuando, 80, 'cuándo es'),
    personas: opcional(body.personas, 40, 'cuántas personas'),
  };
  insertar.run(datos);
  avisos.interesadoNuevo(datos);
  sendJson(res, 201, { ok: true });
}

function listar(req, res) {
  sendJson(res, 200, { interesados: todos.all(), organizadores: etapasDeOrganizadores() });
}

function idDe(ctx) {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'Id inválido.');
  return id;
}

// De interesado a organizador (D102): la cuenta sale con lo que ya escribio, solo falta su
// correo. Si ya la tiene y no ha puesto su clave, se le hace otro enlace: el de antes deja
// de servir. Solo el admin crea cuentas.
const unoPorId = db.prepare(
  `SELECT i.id, i.nombre, i.telefono, i.user_id, u.clave_puesta_at FROM interesados i LEFT JOIN users u ON u.id = i.user_id WHERE i.id = ?`
);
const enlazarCuenta = db.prepare("UPDATE interesados SET user_id = ?, atendido_at = COALESCE(atendido_at, datetime('now')) WHERE id = ?");
const crearSuCuenta = db.transaction((interesado, correo, adminId) => {
  const cuenta = crearCuenta({ name: interesado.nombre, email: correo, role: 'empresa', phone: interesado.telefono }, adminId);
  enlazarCuenta.run(cuenta.user.id, interesado.id);
  return cuenta.url;
});

async function abrirCuenta(req, res, ctx) {
  const { correo } = await readJsonBody(req);
  const interesado = unoPorId.get(idDe(ctx));
  if (!interesado) throw new AppError(404, 'Ya no está en la lista.');
  if (interesado.user_id) {
    if (interesado.clave_puesta_at) throw new AppError(409, 'Ya puso su contraseña. Si la olvidó, la recupera en Iniciar sesión.');
    sendJson(res, 200, { url: crearEnlace(interesado.user_id, ctx.user.id, INVITACION_MS).url });
    return;
  }
  if (!isValidEmail(correo)) throw new AppError(400, 'Escribe un correo válido.');
  sendJson(res, 201, { url: crearSuCuenta(interesado, correo.trim(), ctx.user.id) });
}

async function marcar(req, res, ctx) {
  const { atendido } = await readJsonBody(req);
  if (typeof atendido !== 'boolean') throw new AppError(400, 'Falta indicar si ya le escribiste.');
  if (!atender.run(atendido ? 1 : 0, idDe(ctx)).changes) throw new AppError(404, 'No encontramos a esa persona.');
  sendJson(res, 200, { ok: true });
}

function eliminar(req, res, ctx) {
  if (!borrar.run(idDe(ctx)).changes) throw new AppError(404, 'No encontramos a esa persona.');
  sendJson(res, 200, { ok: true });
}

function registerRoutes(router) {
  const cambiar = (handler) => rateLimit('editar-interesado', { max: 120, windowMs: 60 * 60_000 }, requireChampion(handler));
  router.post('/api/interesados', rateLimit('crear-interesado', { max: 5, windowMs: 60 * 60_000 }, crear));
  router.get('/api/interesados', requireChampion(listar));
  router.post('/api/interesados/:id/atendido', cambiar(marcar));
  router.post('/api/interesados/:id/cuenta', rateLimit('cuenta-interesado', { max: 60, windowMs: 60 * 60_000 }, requireRoot(abrirCuenta)));
  router.delete('/api/interesados/:id', cambiar(eliminar));
}

module.exports = { registerRoutes };
