const db = require('../db');
const { sendJson, readJsonBody } = require('../utils/http');
const { requireEmpresa } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const { normalizar, loadDoc, saveDoc } = require('../utils/categories');
const { organizacionDe } = require('../utils/organizacion');

const ownEventIds = db.prepare('SELECT id FROM events WHERE organizer_id = ?');

// Cada organizador ve y edita solo las suyas: el documento va por su id de
// usuario, no por un parametro de la URL. El admin, las de la organizacion (D76).
// Las asignaciones a eventos que ya no son suyos (o que se borraron) no se
// devuelven: el editor contaria "1 evento" de un evento que no existe.
function getCategories(req, res, ctx) {
  const duena = organizacionDe(ctx.user);
  const eventosPropios = new Set(ownEventIds.all(duena).map((r) => String(r.id)));
  sendJson(res, 200, { categories: normalizar(loadDoc(duena), { eventosPropios }) });
}

// El editor manda el documento entero en cada cambio. Sin "categories" se
// rechaza: un cuerpo vacio no puede borrar todo lo que el organizador armo.
async function saveCategories(req, res, ctx) {
  const body = await readJsonBody(req);
  const datos = body.categories;
  if (!datos || typeof datos !== 'object' || !Array.isArray(datos.categories)) {
    throw new AppError(400, 'Faltan las categorías.');
  }
  const duena = organizacionDe(ctx.user);
  const eventosPropios = new Set(ownEventIds.all(duena).map((r) => String(r.id)));
  const doc = normalizar({ ...datos, updated_at: new Date().toISOString() }, { eventosPropios });
  saveDoc(duena, doc);
  sendJson(res, 200, { categories: doc });
}

function registerRoutes(router) {
  router.get('/api/organizer/categories', requireEmpresa(getCategories));
  // El editor guarda solo, medio segundo despues de cada cambio: el tope es
  // holgado para escribir tranquilo y aun asi corta un bucle.
  router.put(
    '/api/organizer/categories',
    rateLimit('categorias', { max: 600, windowMs: 10 * 60_000 }, requireEmpresa(saveCategories))
  );
}

module.exports = { registerRoutes };
