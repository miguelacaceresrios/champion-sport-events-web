const db = require('../db');
const { sendJson, sendError, readJsonBody } = require('../utils/http');
const { isNonEmptyString, isValidImageUrl } = require('../utils/validate');
const { requireEmpresa, requireChampion } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');
const { IMAGEN_MAX_BYTES, tipoDeImagen, huellaDe } = require('../utils/imagenes');
const enlaces = require('../utils/enlaces');
const { diaEnColombia, esDiaReal } = require('../utils/fechas');
const { organizacionDe } = require('../utils/organizacion');

// Primero las que se pusieron adelante (la ultima, de primera) y despues de la
// mas nueva a la mas vieja. Lo que paso su fecha se esconde solo (D73). Un
// evento cancelado no se ve: la ficha vuelve a abrir la nota.
const ORDEN = 'ORDER BY posts.destacada_at IS NULL, posts.destacada_at DESC, posts.created_at DESC, posts.id DESC';
const listPublished = db.prepare(
  `SELECT posts.id, posts.title, posts.excerpt, posts.image_url, posts.link_url, posts.created_at,
          posts.etiqueta, posts.destacada_at, events.id AS evento_id,
          users.name AS author_name
   FROM posts JOIN users ON users.id = posts.author_id
   LEFT JOIN events ON events.id = posts.evento_id AND events.status = 'published'
   WHERE posts.status = 'published' AND (posts.hasta IS NULL OR posts.hasta >= ?)
   ${ORDEN}`
);
const getById = db.prepare(
  `SELECT posts.*, users.name AS author_name
   FROM posts JOIN users ON users.id = posts.author_id
   WHERE posts.id = ?`
);
// Con todo el texto: el panel llena el formulario al editar sin otra peticion.
const listMine = db.prepare(
  `SELECT id, title, excerpt, body, image_url, link_url, status, created_at, etiqueta, evento_id, hasta, destacada_at
   FROM posts WHERE author_id = ? ${ORDEN}`
);
const eventoDelPost = db.prepare("SELECT organizer_id FROM events WHERE id = ? AND status = 'published'");
const insertPost = db.prepare(
  `INSERT INTO posts (author_id, title, excerpt, body, image_url, link_url, etiqueta, evento_id, hasta, status)
   VALUES (@author_id, @title, @excerpt, @body, @image_url, @link_url, @etiqueta, @evento_id, @hasta, @status)`
);
const updatePostRow = db.prepare(
  `UPDATE posts SET title = @title, excerpt = @excerpt, body = @body, image_url = @image_url, link_url = @link_url,
     etiqueta = @etiqueta, evento_id = @evento_id, hasta = @hasta WHERE id = @id`
);
const ponerDestacada = db.prepare(
  "UPDATE posts SET destacada_at = CASE WHEN @destacada THEN datetime('now') ELSE NULL END WHERE id = @id"
);
const deletePostRow = db.prepare('DELETE FROM posts WHERE id = ?');

function listPosts(req, res) {
  sendJson(res, 200, { posts: listPublished.all(diaEnColombia()) });
}

function getPost(req, res, ctx) {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) {
    sendError(res, 400, 'Id de entrada inválido.');
    return;
  }
  const post = getById.get(id);
  if (!post || (post.status !== 'published' && ctx.user?.id !== post.author_id)) {
    sendError(res, 404, 'Entrada no encontrada.');
    return;
  }
  sendJson(res, 200, { post });
}

function myPosts(req, res, ctx) {
  sendJson(res, 200, { posts: listMine.all(organizacionDe(ctx.user)) });
}

// Lo mismo vale para publicar y para editar. Una novedad desde un enlace
// (D55) o que lleva a un evento (D73) no necesita texto: la ficha abre lo otro.
// Sin image_url en el pedido, al editar se queda la imagen que ya tiene (la que
// se subio desde el panel va aparte, por /api/posts/:id/image).
function parsePostBody(body, user) {
  const { title, excerpt, body: text } = body;
  if (!isNonEmptyString(title, 200)) throw new AppError(400, 'El título es obligatorio.');
  const linkUrl = isNonEmptyString(body.link_url, 500) ? enlaces.enlaceValido(body.link_url) : null;
  if (typeof text === 'string' && text.length > 20000) throw new AppError(400, 'El contenido puede tener hasta 20.000 caracteres.');
  const eventoId = body.evento_id === '' || body.evento_id == null ? null : Number(body.evento_id);
  if (eventoId !== null) {
    const evento = Number.isInteger(eventoId) ? eventoDelPost.get(eventoId) : null;
    if (!evento || (user.role !== 'root' && evento.organizer_id !== user.id)) throw new AppError(400, 'Elige uno de tus eventos.');
  }
  if (!isNonEmptyString(text, 20000) && !linkUrl && eventoId === null) {
    throw new AppError(400, 'Escribe el contenido, pega el enlace de la publicación o elige un evento.');
  }
  const hasta = isNonEmptyString(body.hasta, 10) ? body.hasta : null;
  if (body.hasta && !esDiaReal(hasta)) throw new AppError(400, 'La fecha para esconder la novedad no es válida.');

  let imageUrl;
  if (body.image_url !== undefined) {
    imageUrl = isNonEmptyString(body.image_url, 500) ? body.image_url.trim() : null;
    if (imageUrl && !isValidImageUrl(imageUrl)) {
      throw new AppError(400, 'La URL de la imagen debe empezar con https://.');
    }
  }
  return {
    title: title.trim(),
    excerpt: isNonEmptyString(excerpt, 300) ? excerpt.trim() : '',
    body: typeof text === 'string' ? text.trim() : '',
    image_url: imageUrl,
    link_url: linkUrl,
    etiqueta: isNonEmptyString(body.etiqueta, 60) ? body.etiqueta.trim() : null,
    evento_id: eventoId,
    hasta,
  };
}

// Solo quien la escribio la edita o la borra, y el admin, que en el Panel maneja
// lo de la organizacion (D76).
function loadOwnPost(ctx) {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'Id de entrada inválido.');
  const post = getById.get(id);
  if (!post) throw new AppError(404, 'Entrada no encontrada.');
  if (ctx.user.role !== 'root' && post.author_id !== ctx.user.id) throw new AppError(403, 'Solo quien publicó la novedad puede cambiarla.');
  return post;
}

async function createPost(req, res, ctx) {
  const datos = parsePostBody(await readJsonBody(req), ctx.user);
  const result = insertPost.run({ ...datos, image_url: datos.image_url ?? null, author_id: organizacionDe(ctx.user), status: 'published' });
  sendJson(res, 201, { post: getById.get(result.lastInsertRowid) });
}

async function updatePost(req, res, ctx) {
  const post = loadOwnPost(ctx);
  const datos = parsePostBody(await readJsonBody(req), ctx.user);
  updatePostRow.run({ ...datos, image_url: datos.image_url === undefined ? post.image_url : datos.image_url, id: post.id });
  sendJson(res, 200, { post: getById.get(post.id) });
}

// Poner primero (D73): la ultima que se pone va adelante, asi el orden se arma
// con un solo boton, sin flechas. Quitarla la devuelve a su fecha.
async function destacarPost(req, res, ctx) {
  const post = loadOwnPost(ctx);
  const { destacada } = await readJsonBody(req);
  if (typeof destacada !== 'boolean') throw new AppError(400, 'Falta indicar si va primero.');
  ponerDestacada.run({ id: post.id, destacada: destacada ? 1 : 0 });
  sendJson(res, 200, { post: getById.get(post.id) });
}

function deletePost(req, res, ctx) {
  const post = loadOwnPost(ctx);
  deletePostRow.run(post.id);
  sendJson(res, 200, { ok: true });
}

// --- Desde un enlace y su foto (D55) --------------------------------------------
// Pegar el enlace trae lo que la red deje leer: titulo e imagen.
async function previsualizarEnlace(req, res) {
  const { url } = await readJsonBody(req);
  sendJson(res, 200, await enlaces.vistaPrevia(url));
}

// La foto de la novedad, como la de un evento (D47): llega achicada por el
// navegador y queda en /novedades/<id>/imagen?v=<huella>.
const imagenDe = db.prepare('SELECT mime, data FROM post_images WHERE post_id = ?');
const guardarImagen = db.prepare(
  `INSERT INTO post_images (post_id, mime, data, uploaded_at) VALUES (?, ?, ?, datetime('now'))
   ON CONFLICT(post_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, uploaded_at = excluded.uploaded_at`
);
const borrarImagen = db.prepare('DELETE FROM post_images WHERE post_id = ?');
const ponerImagen = db.prepare('UPDATE posts SET image_url = ? WHERE id = ?');

function servirImagen(res, postId) {
  const img = imagenDe.get(postId);
  if (!img) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Imagen no encontrada');
    return;
  }
  res.writeHead(200, { 'Content-Type': img.mime, 'Content-Length': img.data.length, 'Cache-Control': 'public, max-age=31536000, immutable' });
  res.end(img.data);
}

async function subirImagen(req, res, ctx) {
  const post = loadOwnPost(ctx);
  const { data } = await readJsonBody(req, IMAGEN_MAX_BYTES * 1.4);
  if (typeof data !== 'string' || !data) throw new AppError(400, 'Adjunta la imagen de la novedad.');
  const archivo = Buffer.from(data, 'base64');
  if (archivo.length > IMAGEN_MAX_BYTES) throw new AppError(400, 'La imagen puede pesar hasta 3 MB.');
  const tipo = tipoDeImagen(archivo);
  if (!tipo) throw new AppError(400, 'La imagen tiene que ser una foto JPG, PNG o WebP.');
  guardarImagen.run(post.id, tipo, archivo);
  const url = `/novedades/${post.id}/imagen?v=${huellaDe(archivo)}`;
  ponerImagen.run(url, post.id);
  sendJson(res, 200, { image_url: url });
}

// Quitar deja la novedad sin imagen, venga de donde venga la que tenia.
function quitarImagen(req, res, ctx) {
  const post = loadOwnPost(ctx);
  borrarImagen.run(post.id);
  ponerImagen.run(null, post.id);
  sendJson(res, 200, { ok: true });
}

function registerRoutes(router) {
  router.get('/api/posts', listPosts);
  router.post('/api/posts/enlace', rateLimit('enlace-post', { max: 40, windowMs: 10 * 60_000 }, requireChampion(previsualizarEnlace)));
  router.post('/api/posts/:id/image', rateLimit('imagen-post', { max: 30, windowMs: 60 * 60_000 }, requireChampion(subirImagen)));
  router.delete('/api/posts/:id/image', rateLimit('imagen-post', { max: 30, windowMs: 60 * 60_000 }, requireChampion(quitarImagen)));
  router.post('/api/posts/:id/destacar', rateLimit('editar-post', { max: 60, windowMs: 60 * 60_000 }, requireChampion(destacarPost)));
  router.get('/api/posts/mine', requireEmpresa(myPosts));
  router.get('/api/posts/:id', getPost);
  router.post(
    '/api/posts',
    rateLimit('crear-post', { max: 20, windowMs: 60 * 60_000 }, requireChampion(createPost))
  );
  router.put(
    '/api/posts/:id',
    rateLimit('editar-post', { max: 60, windowMs: 60 * 60_000 }, requireChampion(updatePost))
  );
  router.delete(
    '/api/posts/:id',
    rateLimit('editar-post', { max: 60, windowMs: 60 * 60_000 }, requireChampion(deletePost))
  );
}

module.exports = { registerRoutes, servirImagen };
