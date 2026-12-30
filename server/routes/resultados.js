// Los resultados de un evento (D98): la tabla del cronometraje, que quien organiza sube
// desde Inscritos y cualquiera consulta en la pagina del evento. El navegador lee el
// Excel (js/resultados-panel.js) y manda solo estas columnas: ni documentos ni telefonos.
const db = require('../db');
const { sendJson, readJsonBody } = require('../utils/http');
const { requireAuth } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const { loadManagedEvent } = require('./events');

const MAX_FILAS = 3000;
const MAX_CUERPO = 2 * 1024 * 1024;
const CAMPOS = { puesto: 12, nombre: 120, equipo: 80, categoria: 80, marca: 40 };

const eventoPorId = db.prepare('SELECT id, status, organizer_id FROM events WHERE id = ?');
const leerHoja = db.prepare('SELECT nombre_marca, updated_at FROM resultados_hojas WHERE event_id = ?');
const leerFilas = db.prepare('SELECT puesto, nombre, equipo, categoria, marca FROM resultados WHERE event_id = ? ORDER BY orden');
const guardarHoja = db.prepare(
  `INSERT INTO resultados_hojas (event_id, nombre_marca, updated_at) VALUES (?, ?, datetime('now'))
   ON CONFLICT(event_id) DO UPDATE SET nombre_marca = excluded.nombre_marca, updated_at = excluded.updated_at`
);
const borrarHoja = db.prepare('DELETE FROM resultados_hojas WHERE event_id = ?');
const borrarFilas = db.prepare('DELETE FROM resultados WHERE event_id = ?');
const ponerFila = db.prepare(
  `INSERT INTO resultados (event_id, orden, puesto, nombre, equipo, categoria, marca)
   VALUES (@event_id, @orden, @puesto, @nombre, @equipo, @categoria, @marca)`
);

function ver(req, res, ctx) {
  const id = Number(ctx.params.id);
  const event = Number.isInteger(id) ? eventoPorId.get(id) : null;
  const suyo = event && ctx.user && (ctx.user.role === 'root' || ctx.user.id === event.organizer_id);
  if (!event || (event.status !== 'published' && !suyo)) throw new AppError(404, 'Evento no encontrado.');
  const hoja = leerHoja.get(id);
  sendJson(res, 200, { nombre_marca: hoja?.nombre_marca || null, updated_at: hoja?.updated_at || null, filas: hoja ? leerFilas.all(id) : [] });
}

function limpiarFila(fila, i) {
  if (!fila || typeof fila !== 'object') throw new AppError(400, `La fila ${i + 1} no se entiende.`);
  const limpia = {};
  for (const [campo, largo] of Object.entries(CAMPOS)) {
    const valor = fila[campo] ?? '';
    if (typeof valor !== 'string') throw new AppError(400, `La fila ${i + 1} no se entiende.`);
    const texto = valor.replace(/\s+/g, ' ').trim();
    if (texto.length > largo) throw new AppError(400, `En la fila ${i + 1}, "${texto.slice(0, 20)}…" es demasiado largo.`);
    limpia[campo] = texto || null;
  }
  if (!limpia.nombre) throw new AppError(400, `A la fila ${i + 1} le falta el nombre.`);
  return limpia;
}

const reemplazar = db.transaction((id, nombreMarca, filas) => {
  borrarFilas.run(id);
  guardarHoja.run(id, nombreMarca);
  filas.forEach((fila, orden) => ponerFila.run({ ...fila, event_id: id, orden }));
});

async function guardar(req, res, ctx) {
  const event = loadManagedEvent(ctx);
  if (new Date(event.starts_at) > new Date()) throw new AppError(409, 'El evento todavía no empieza: los resultados se suben después.');
  const { filas, nombre_marca: nombreMarca } = await readJsonBody(req, MAX_CUERPO);
  if (!Array.isArray(filas) || !filas.length) throw new AppError(400, 'La tabla no trae resultados.');
  if (filas.length > MAX_FILAS) throw new AppError(400, `Son demasiadas filas: el máximo es ${MAX_FILAS}.`);
  if (typeof nombreMarca !== 'string' || nombreMarca.trim().length > 30) throw new AppError(400, 'Falta decir qué se midió.');
  reemplazar(event.id, nombreMarca.trim() || 'Tiempo', filas.map(limpiarFila));
  sendJson(res, 200, { total: filas.length });
}

const quitarTodo = db.transaction((id) => {
  borrarFilas.run(id);
  borrarHoja.run(id);
});
function quitar(req, res, ctx) {
  quitarTodo(loadManagedEvent(ctx).id);
  sendJson(res, 200, { ok: true });
}

function registerRoutes(router) {
  const cambiar = (handler) => rateLimit('resultados', { max: 60, windowMs: 60 * 60_000 }, requireAuth(handler));
  router.get('/api/events/:id/resultados', ver);
  router.put('/api/events/:id/resultados', cambiar(guardar));
  router.delete('/api/events/:id/resultados', cambiar(quitar));
}

module.exports = { registerRoutes };
