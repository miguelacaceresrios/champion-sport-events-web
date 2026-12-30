// Los patrocinadores (D73, D78) son de la web, no de un evento: su logo sale en la
// portada. Cada uno lo maneja quien lo agrego, y el admin todos. El logo va dentro
// de la base, como las fotos de los eventos (D47), y llega achicado por el navegador
// junto con los datos: nunca queda uno sin logo.
const db = require('../db');
const { sendJson, readJsonBody } = require('../utils/http');
const { isNonEmptyString } = require('../utils/validate');
const { requireEmpresa, requireChampion } = require('../middleware/requireAuth');
const { rateLimit, isRateLimited, clientIp } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const { IMAGEN_MAX_BYTES, tipoDeImagen, huellaDe } = require('../utils/imagenes');
const { organizacionDe } = require('../utils/organizacion');
const enlaces = require('../utils/enlaces');

const CAMPOS = 'id, author_id, nombre, enlace, huella, visible, orden, clics';
const visibles = db.prepare(`SELECT ${CAMPOS} FROM patrocinadores WHERE visible = 1 ORDER BY orden, id`);
const todos = db.prepare(`SELECT ${CAMPOS} FROM patrocinadores ORDER BY orden, id`);
const deAutor = db.prepare(`SELECT ${CAMPOS} FROM patrocinadores WHERE author_id = ? ORDER BY orden, id`);
const porId = db.prepare(`SELECT ${CAMPOS} FROM patrocinadores WHERE id = ?`);
const logoDe = db.prepare('SELECT mime, logo FROM patrocinadores WHERE id = ?');
const siguienteOrden = db.prepare('SELECT COALESCE(MAX(orden), -1) + 1 AS n FROM patrocinadores');
const insertar = db.prepare(
  `INSERT INTO patrocinadores (author_id, nombre, enlace, mime, logo, huella, orden)
   VALUES (@author_id, @nombre, @enlace, @mime, @logo, @huella, @orden)`
);
const actualizar = db.prepare('UPDATE patrocinadores SET nombre = @nombre, enlace = @enlace WHERE id = @id');
const cambiarLogo = db.prepare('UPDATE patrocinadores SET mime = @mime, logo = @logo, huella = @huella WHERE id = @id');
const ponerVisible = db.prepare('UPDATE patrocinadores SET visible = ? WHERE id = ?');
const ponerOrden = db.prepare('UPDATE patrocinadores SET orden = ? WHERE id = ?');
const borrar = db.prepare('DELETE FROM patrocinadores WHERE id = ?');
const sumarClic = db.prepare('UPDATE patrocinadores SET clics = clics + 1 WHERE id = ?');

const esAdmin = (user) => user.role === 'root';
const direccionDelLogo = (p) => `/patrocinadores/${p.id}/logo?v=${p.huella}`;
const listaDe = (user) => (esAdmin(user) ? todos.all() : deAutor.all(user.id));
const paraElPanel = (p) => ({ ...p, logo: direccionDelLogo(p) });

// El enlace no sale al publico: el logo pasa por /patrocinadores/<id>/ir, que
// cuenta el clic.
function listar(req, res) {
  sendJson(res, 200, {
    patrocinadores: visibles.all().map((p) => ({ id: p.id, nombre: p.nombre, logo: direccionDelLogo(p), con_enlace: Boolean(p.enlace) })),
  });
}

function mios(req, res, ctx) {
  sendJson(res, 200, { patrocinadores: listaDe(ctx.user).map(paraElPanel) });
}

function parseDatos(body) {
  if (!isNonEmptyString(body.nombre, 120)) throw new AppError(400, 'Escribe el nombre del patrocinador.');
  return {
    nombre: body.nombre.trim(),
    enlace: isNonEmptyString(body.enlace, 500) ? enlaces.enlaceValido(body.enlace) : null,
  };
}

// Se mira el contenido, no lo que dice el nombre: un SVG o un HTML no entran.
function parseLogo(data) {
  if (typeof data !== 'string' || !data) return null;
  const archivo = Buffer.from(data, 'base64');
  if (archivo.length > IMAGEN_MAX_BYTES) throw new AppError(400, 'El logo puede pesar hasta 3 MB.');
  const mime = tipoDeImagen(archivo);
  if (!mime) throw new AppError(400, 'El logo tiene que ser una imagen JPG, PNG o WebP.');
  return { mime, logo: archivo, huella: huellaDe(archivo) };
}

function cargarPropio(ctx) {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'Id de patrocinador inválido.');
  const patrocinador = porId.get(id);
  if (!patrocinador) throw new AppError(404, 'Patrocinador no encontrado.');
  if (!esAdmin(ctx.user) && patrocinador.author_id !== ctx.user.id) throw new AppError(403, 'Solo quien lo agregó puede cambiarlo.');
  return patrocinador;
}

const respuesta = (id) => ({ patrocinador: paraElPanel(porId.get(id)) });

async function crear(req, res, ctx) {
  const body = await readJsonBody(req, IMAGEN_MAX_BYTES * 1.4);
  const datos = parseDatos(body);
  const logo = parseLogo(body.data);
  if (!logo) throw new AppError(400, 'Sube el logo del patrocinador.');
  const { lastInsertRowid: id } = insertar.run({ ...datos, ...logo, author_id: organizacionDe(ctx.user), orden: siguienteOrden.get().n });
  sendJson(res, 201, respuesta(id));
}

// Sin logo nuevo se queda el que tiene.
async function editar(req, res, ctx) {
  const { id } = cargarPropio(ctx);
  const body = await readJsonBody(req, IMAGEN_MAX_BYTES * 1.4);
  const datos = parseDatos(body);
  const logo = parseLogo(body.data);
  actualizar.run({ ...datos, id });
  if (logo) cambiarLogo.run({ ...logo, id });
  sendJson(res, 200, respuesta(id));
}

// Oculto no sale en la web, y conserva sus datos y sus clics.
async function cambiarVisible(req, res, ctx) {
  const { id } = cargarPropio(ctx);
  const { visible } = await readJsonBody(req);
  if (typeof visible !== 'boolean') throw new AppError(400, 'Falta indicar si se ve.');
  ponerVisible.run(visible ? 1 : 0, id);
  sendJson(res, 200, respuesta(id));
}

const guardarOrden = db.transaction((ids) => ids.forEach((id, i) => ponerOrden.run(i, id)));

async function ordenar(req, res, ctx) {
  const { ids } = await readJsonBody(req);
  const propios = new Set(listaDe(ctx.user).map((p) => p.id));
  if (!Array.isArray(ids) || !ids.length || !ids.every((id) => propios.has(id))) {
    throw new AppError(400, 'Esa lista de patrocinadores no sirve.');
  }
  guardarOrden(ids);
  sendJson(res, 200, { ok: true });
}

function eliminar(req, res, ctx) {
  borrar.run(cargarPropio(ctx).id);
  sendJson(res, 200, { ok: true });
}

function servirLogo(res, id) {
  const img = logoDe.get(id);
  if (!img) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Logo no encontrado');
    return;
  }
  res.writeHead(200, { 'Content-Type': img.mime, 'Content-Length': img.logo.length, 'Cache-Control': 'public, max-age=31536000, immutable' });
  res.end(img.logo);
}

// El clic en un logo: cuenta y lleva a su enlace. Cada persona suma uno por
// hora: recargar o tocar varias veces no infla lo que se le muestra al
// patrocinador.
function irAlEnlace(req, res, id) {
  const p = porId.get(id);
  if (!p?.enlace || !p.visible) {
    res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }).end();
    return;
  }
  if (req.method === 'GET' && !isRateLimited(`clic-patrocinador:${clientIp(req)}:${id}`, { max: 1, windowMs: 60 * 60_000 })) {
    sumarClic.run(id);
  }
  res.writeHead(302, { Location: p.enlace, 'Cache-Control': 'no-store' }).end();
}

function registerRoutes(router) {
  const cambiar = (handler) => rateLimit('editar-patrocinador', { max: 120, windowMs: 60 * 60_000 }, requireChampion(handler));
  router.get('/api/patrocinadores', listar);
  router.get('/api/patrocinadores/mine', requireEmpresa(mios));
  router.post('/api/patrocinadores', rateLimit('crear-patrocinador', { max: 30, windowMs: 60 * 60_000 }, requireChampion(crear)));
  // Antes de /:id: si no, el patron con parametro se la come.
  router.put('/api/patrocinadores/orden', cambiar(ordenar));
  router.put('/api/patrocinadores/:id', cambiar(editar));
  router.post('/api/patrocinadores/:id/visible', cambiar(cambiarVisible));
  router.delete('/api/patrocinadores/:id', cambiar(eliminar));
}

module.exports = { registerRoutes, servirLogo, irAlEnlace };
