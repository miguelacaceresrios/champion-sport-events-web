const crypto = require('crypto');
const db = require('../db');
const { hashPassword, verifyPassword } = require('../utils/hash');
const { createSession, destroySession, destroyOtherSessions, destroyAllSessions } = require('../utils/session');
const { sendJson, sendError, readJsonBody } = require('../utils/http');
const { isValidEmail, isNonEmptyString, isValidPassword, esClaveDebil, parseProfile, parseShirtSize } = require('../utils/validate');
const { isRateLimited, rateLimit, clientIp, fallosVigentes, sumarFallo, olvidarFallos } = require('../utils/rateLimit');
const { requireAuth } = require('../middleware/requireAuth');
const { AppError } = require('../utils/errors');
const config = require('../config');
const { crearEnlace } = require('../utils/recuperacion');
const { enviarCorreo, correoDeRecuperacion, correoDeCambioDeCorreo } = require('../utils/correo');
const { registrarError } = require('../utils/errorLog');
const { falloDeCorreo } = require('../utils/alertas');

// Registro minimo de eventos de seguridad. Sin esto no hay forma de notar un
// ataque de fuerza bruta ni de reconstruir quien entro y cuando.
function logSecurityEvent(req, event, detail) {
  console.log(
    `[auth] ${new Date().toISOString()} ip=${clientIp(req)} evento=${event}${detail ? ` ${detail}` : ''}`
  );
}

const insertUser = db.prepare(
  `INSERT INTO users (name, email, password_hash, role, document_type, document_number, phone, birth_date, gender, city,
                      privacy_accepted_at, terms_accepted_at)
   VALUES (@name, @email, @password_hash, @role, @document_type, @document_number, @phone, @birth_date, @gender, @city,
           datetime('now'), datetime('now'))`
);
const findByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const findById = db.prepare('SELECT * FROM users WHERE id = ?');
const updatePasswordHash = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
const updateEmail = db.prepare('UPDATE users SET email = ? WHERE id = ?');
const updateRecordatorios = db.prepare('UPDATE users SET recordatorios = ? WHERE id = ?');
// El ultimo contacto de emergencia, para no volverlo a escribir en otro evento.
// Las indicaciones medicas no: son de cada inscripcion y cada evento las pide.
const ultimoContacto = db.prepare(
  `SELECT emergency_name, emergency_phone FROM registrations
   WHERE user_id = ? AND emergency_name IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1`
);
const inscripcionesParaDescargar = db.prepare(
  `SELECT e.title AS evento, e.starts_at AS fecha, r.status AS estado, r.amount_cents, r.poliza_cents, r.currency,
          r.division_label AS categoria, r.team_name AS equipo, r.emergency_name, r.emergency_phone, r.medical_notes,
          r.waiver_accepted_at, r.rules_accepted_at, r.paid_at, r.created_at
   FROM registrations r JOIN events e ON e.id = r.event_id WHERE r.user_id = ? ORDER BY r.created_at DESC`
);
const camisetasParaDescargar = db.prepare(
  `SELECT e.title AS evento, o.model AS modelo, o.size AS talla, o.quantity AS cantidad, o.amount_cents, o.currency,
          o.status AS estado, o.paid_at, o.delivered_at
   FROM shirt_orders o JOIN events e ON e.id = o.event_id WHERE o.user_id = ? ORDER BY o.created_at DESC`
);
const quejasParaDescargar = db.prepare(
  'SELECT radicado, tipo, mensaje, estado, respuesta, respondida_at, created_at FROM quejas WHERE user_id = ? ORDER BY created_at DESC'
);
const updateProfile = db.prepare(
  `UPDATE users SET name = @name, document_type = @document_type, document_number = @document_number,
     phone = @phone, birth_date = @birth_date, gender = @gender, city = @city, shirt_size = @shirt_size
   WHERE id = @id`
);

const CLAVE_DEBIL = 'Esa contraseña es muy fácil de adivinar. Usa una más larga o menos común.';

// Con un correo que no existe, el login respondia en 1 ms y con uno que si, en
// unos 60 (lo que tarda scrypt): midiendo se sabia que cuentas existen. Ahora
// siempre se calcula un hash, contra este si la cuenta no existe.
const HASH_DE_RELLENO = hashPassword(crypto.randomBytes(16).toString('hex'));

// Fallos por cuenta, ademas del tope por IP: 10 en 15 minutos y la cuenta deja
// de aceptar intentos hasta que pase la ventana.
const MAX_FALLOS_CUENTA = 10;
const VENTANA_FALLOS_MS = 15 * 60_000;

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

function profileOf(user) {
  return {
    name: user.name,
    email: user.email,
    document_type: user.document_type,
    document_number: user.document_number,
    phone: user.phone,
    birth_date: user.birth_date,
    gender: user.gender,
    city: user.city,
    shirt_size: user.shirt_size,
    recordatorios: user.recordatorios !== 0,
    ultimo_contacto: ultimoContacto.get(user.id) || null,
  };
}

async function register(req, res) {
  const body = await readJsonBody(req);
  const { name, email, password } = body;

  if (!isNonEmptyString(name, 120) || !isValidEmail(email) || !isValidPassword(password)) {
    sendError(res, 400, 'Revisa nombre, email y contraseña (mínimo 8 caracteres).');
    return;
  }
  if (esClaveDebil(password, email)) {
    sendError(res, 400, CLAVE_DEBIL);
    return;
  }
  const profile = parseProfile(body);

  // La autorizacion para tratar datos personales tiene que ser expresa
  // (Ley 1581 de 2012). Sin ella no se crea la cuenta.
  if (body.privacy !== true) {
    sendError(res, 400, 'Debes autorizar el tratamiento de tus datos personales para crear la cuenta.');
    return;
  }
  // Los terminos y condiciones (public/terminos.html) se aceptan aparte: son
  // las reglas del sitio, no la autorizacion de datos.
  if (body.terms !== true) {
    sendError(res, 400, 'Debes aceptar los términos y condiciones para crear la cuenta.');
    return;
  }

  if (findByEmail.get(email.toLowerCase())) {
    sendError(res, 409, 'Ya existe una cuenta con ese email.');
    return;
  }

  // El registro publico solo crea participantes. Las cuentas de organizador las
  // da de alta el admin: antes cualquiera podia registrarse como empresa y
  // publicar eventos que cobraban con la marca del sitio.
  const result = insertUser.run({
    name: name.trim(),
    email: email.toLowerCase(),
    password_hash: hashPassword(password),
    role: 'cliente',
    ...profile,
  });
  const user = { id: result.lastInsertRowid, name: name.trim(), email: email.toLowerCase(), role: 'cliente' };

  createSession(res, user.id);
  logSecurityEvent(req, 'registro', `usuario=${user.id}`);
  sendJson(res, 201, { user: publicUser(user) });
}

async function login(req, res) {
  const body = await readJsonBody(req);
  const { email, password } = body;

  if (!isValidEmail(email) || typeof password !== 'string' || password.length === 0) {
    sendError(res, 400, 'Credenciales inválidas.');
    return;
  }

  const cuenta = `login-cuenta:${email.toLowerCase()}`;
  if (fallosVigentes(cuenta, VENTANA_FALLOS_MS) >= MAX_FALLOS_CUENTA) {
    logSecurityEvent(req, 'login_bloqueado', `email=${email.toLowerCase()}`);
    throw new AppError(429, 'Demasiados intentos fallidos con esta cuenta. Espera 15 minutos e inténtalo de nuevo.');
  }

  const user = findByEmail.get(email.toLowerCase());
  const claveOk = verifyPassword(password, user ? user.password_hash : HASH_DE_RELLENO);
  if (!user || !claveOk) {
    sumarFallo(cuenta, VENTANA_FALLOS_MS);
    logSecurityEvent(req, 'login_fallido', `email=${email.toLowerCase()}`);
    sendError(res, 401, 'Credenciales inválidas.');
    return;
  }
  olvidarFallos(cuenta);

  // Se comprueba despues de la contrasena: asi solo se entera de la suspension
  // quien ya conoce la clave, y no sirve para averiguar que cuentas existen.
  if (user.disabled_at) {
    logSecurityEvent(req, 'login_suspendido', `usuario=${user.id}`);
    sendError(res, 403, 'Esta cuenta está suspendida. Escríbenos si crees que es un error.');
    return;
  }

  createSession(res, user.id);
  logSecurityEvent(req, 'login_ok', `usuario=${user.id} rol=${user.role}`);
  sendJson(res, 200, { user: publicUser(user) });
}

function logout(req, res) {
  destroySession(req, res);
  sendJson(res, 200, { ok: true });
}

function me(req, res, ctx) {
  sendJson(res, 200, { user: ctx.user || null });
}

async function changePassword(req, res, ctx) {
  const body = await readJsonBody(req);
  const { currentPassword, newPassword } = body;

  if (typeof currentPassword !== 'string' || !isValidPassword(newPassword)) {
    sendError(res, 400, 'La nueva contraseña debe tener mínimo 8 caracteres.');
    return;
  }

  const user = findById.get(ctx.user.id);
  if (!verifyPassword(currentPassword, user.password_hash)) {
    sendError(res, 401, 'La contraseña actual no es correcta.');
    return;
  }
  if (esClaveDebil(newPassword, user.email)) {
    sendError(res, 400, CLAVE_DEBIL);
    return;
  }

  updatePasswordHash.run(hashPassword(newPassword), user.id);
  destroyOtherSessions(req, user.id);
  logSecurityEvent(req, 'cambio_contrasena', `usuario=${user.id}`);
  sendJson(res, 200, { ok: true });
}

function getProfile(req, res, ctx) {
  sendJson(res, 200, { profile: profileOf(findById.get(ctx.user.id)) });
}

async function saveProfile(req, res, ctx) {
  const body = await readJsonBody(req);
  if (!isNonEmptyString(body.name, 120)) throw new AppError(400, 'Ingresa tu nombre.');
  const profile = parseProfile(body);
  // La talla es opcional: un dato extra que cada uno agrega si quiere.
  updateProfile.run({ id: ctx.user.id, name: body.name.trim(), ...profile, shirt_size: parseShirtSize(body.shirt_size) });
  sendJson(res, 200, { profile: profileOf(findById.get(ctx.user.id)) });
}

// --- Ajustes de Mi cuenta (D77) ---------------------------------------------------
// Cambiar el correo pide la contraseña: quien encuentra una sesion abierta no se
// queda con la cuenta. La contraseña va antes que todo lo demas, para no decirle
// a nadie que correos existen. Al correo de antes le llega el aviso.
async function changeEmail(req, res, ctx) {
  const { email, password } = await readJsonBody(req);
  const nuevo = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const user = findById.get(ctx.user.id);
  if (typeof password !== 'string' || !verifyPassword(password, user.password_hash)) {
    sendError(res, 401, 'La contraseña no es correcta.');
    return;
  }
  if (!isValidEmail(nuevo)) throw new AppError(400, 'Escribe un correo válido.');
  if (nuevo === user.email) throw new AppError(400, 'Ese ya es tu correo.');
  if (findByEmail.get(nuevo)) throw new AppError(409, 'Ya existe una cuenta con ese correo.');

  updateEmail.run(nuevo, user.id);
  destroyOtherSessions(req, user.id);
  logSecurityEvent(req, 'cambio_correo', `usuario=${user.id}`);
  enviarCorreo({ para: user.email, nombre: user.name, ...correoDeCambioDeCorreo(user.name, config.appUrl) })
    .catch(falloDeCorreo('cambio de correo'));
  sendJson(res, 200, { profile: profileOf(findById.get(user.id)) });
}

async function saveAjustes(req, res, ctx) {
  const { recordatorios } = await readJsonBody(req);
  if (typeof recordatorios !== 'boolean') throw new AppError(400, 'Falta indicar si quieres los recordatorios.');
  updateRecordatorios.run(recordatorios ? 1 : 0, ctx.user.id);
  sendJson(res, 200, { profile: profileOf(findById.get(ctx.user.id)) });
}

function closeOtherSessions(req, res, ctx) {
  destroyOtherSessions(req, ctx.user.id);
  logSecurityEvent(req, 'cierre_sesiones', `usuario=${ctx.user.id}`);
  sendJson(res, 200, { ok: true });
}

// Conocer que datos tenemos es un derecho (privacidad.html, seccion 6). Va todo lo
// de la persona, sin la contraseña ni nada de otras cuentas.
function downloadMyData(req, res, ctx) {
  const user = findById.get(ctx.user.id);
  const { ultimo_contacto: _, ...cuenta } = profileOf(user);
  const datos = {
    generado: new Date().toISOString(),
    cuenta: { ...cuenta, creada: user.created_at, privacidad_aceptada: user.privacy_accepted_at, terminos_aceptados: user.terms_accepted_at },
    inscripciones: inscripcionesParaDescargar.all(user.id),
    camisetas: camisetasParaDescargar.all(user.id),
    quejas: quejasParaDescargar.all(user.id),
  };
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': 'attachment; filename="mis-datos-champion.json"',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(datos, null, 2));
}

// El token viaja en la URL; en la base queda su hash, igual que las sesiones.
const findReset = db.prepare(
  `SELECT password_resets.*, users.email, users.disabled_at
   FROM password_resets JOIN users ON users.id = password_resets.user_id
   WHERE password_resets.token_hash = ?`
);
const claveCreada = db.prepare("UPDATE users SET clave_puesta_at = COALESCE(clave_puesta_at, datetime('now')) WHERE id = ?");
const markResetUsed = db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?");
const dropOtherResets = db.prepare('DELETE FROM password_resets WHERE user_id = ? AND id != ?');
const setPassword = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');

// "Olvide mi contrasena": la persona escribe su correo y, si tiene cuenta, le
// llega un enlace para poner una contrasena nueva (utils/recuperacion.js y
// utils/correo.js). La respuesta es la misma exista o no la cuenta, y llega
// sin esperar el envio, asi que no sirve para averiguar que correos estan
// registrados. Ademas del tope por IP, uno por correo: nadie le llena la
// bandeja a otra persona.
const MENSAJE_OLVIDO = 'Listo: si ese correo tiene una cuenta, te llegará un enlace para crear una contraseña nueva. Si no lo ves, revisa Spam y Promociones.';

async function pedirRecuperacion(req, res) {
  const { email } = await readJsonBody(req);
  if (!isValidEmail(email)) throw new AppError(400, 'Escribe el correo con el que te registraste.');
  if (config.isProd && !config.correo.activo) {
    throw new AppError(503, 'La recuperación por correo todavía no está activa. Escríbenos por Instagram y te ayudamos.');
  }
  const correo = email.trim().toLowerCase();
  const user = findByEmail.get(correo);
  if (user && !user.disabled_at && !isRateLimited(`olvido-correo:${correo}`, { max: 3, windowMs: 60 * 60_000 })) {
    const { url } = crearEnlace(user.id);
    const { asunto, html, texto } = correoDeRecuperacion(user.name, url);
    enviarCorreo({ para: user.email, nombre: user.name, asunto, html, texto })
      .catch((err) => registrarError(`correo de recuperacion usuario=${user.id}`, err));
    logSecurityEvent(req, 'recuperación-pedida', `usuario=${user.id}`);
  }
  sendJson(res, 200, { ok: true, mensaje: MENSAJE_OLVIDO });
}

// Poner la contrasena nueva con el enlace (del correo o del admin). Sirve una
// sola vez.
async function resetPassword(req, res) {
  const body = await readJsonBody(req);
  const { token, password } = body;

  if (typeof token !== 'string' || token.length < 20 || !/^[a-f0-9]+$/i.test(token)) {
    sendError(res, 400, 'El enlace no es válido o ya venció.');
    return;
  }
  if (!isValidPassword(password)) {
    sendError(res, 400, 'La contraseña nueva debe tener al menos 8 caracteres.');
    return;
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const reset = findReset.get(tokenHash);

  // Un solo mensaje para todos los casos (no existe, vencido, ya usado): no
  // hay nada que aprender probando tokens.
  if (!reset || reset.used_at || reset.expires_at <= new Date().toISOString() || reset.disabled_at) {
    logSecurityEvent(req, 'recuperación-rechazada');
    sendError(res, 400, 'El enlace no es válido o ya venció.');
    return;
  }
  // Despues de validar el enlace: con uno falso no se aprende nada de la clave.
  if (esClaveDebil(password, reset.email)) {
    sendError(res, 400, CLAVE_DEBIL);
    return;
  }

  setPassword.run(hashPassword(password), reset.user_id);
  claveCreada.run(reset.user_id);
  markResetUsed.run(reset.id);
  dropOtherResets.run(reset.user_id, reset.id);
  // Quien tuviera la cuenta abierta queda fuera: si la contrasena se perdio,
  // puede que la sesion abierta no sea la del dueno.
  destroyAllSessions(reset.user_id);

  logSecurityEvent(req, 'recuperación-usada', `usuario=${reset.user_id}`);
  sendJson(res, 200, { ok: true });
}

function registerRoutes(router) {
  // Los topes tienen margen porque en un evento mucha gente comparte el mismo
  // wifi, y por lo tanto la misma IP.
  router.post('/api/auth/register', rateLimit('registro', { max: 15, windowMs: 60 * 60_000 }, register));
  router.post('/api/auth/login', rateLimit('login', { max: 20, windowMs: 60_000 }, login));
  router.post('/api/auth/logout', logout);
  router.get('/api/auth/me', me);
  router.post(
    '/api/auth/change-password',
    rateLimit('cambio-pass', { max: 10, windowMs: 60 * 60_000 }, requireAuth(changePassword))
  );
  router.post(
    '/api/auth/forgot-password',
    rateLimit('olvido', { max: 10, windowMs: 60 * 60_000 }, pedirRecuperacion)
  );
  router.post(
    '/api/auth/reset-password',
    rateLimit('recuperación', { max: 10, windowMs: 60 * 60_000 }, resetPassword)
  );
  router.get('/api/account/profile', requireAuth(getProfile));
  router.post('/api/account/email', rateLimit('cambio-correo', { max: 10, windowMs: 60 * 60_000 }, requireAuth(changeEmail)));
  router.put('/api/account/ajustes', rateLimit('ajustes-cuenta', { max: 30, windowMs: 60 * 60_000 }, requireAuth(saveAjustes)));
  router.post('/api/account/sesiones/cerrar', rateLimit('cerrar-sesiones', { max: 10, windowMs: 60 * 60_000 }, requireAuth(closeOtherSessions)));
  router.get('/api/account/datos', rateLimit('descargar-datos', { max: 20, windowMs: 60 * 60_000 }, requireAuth(downloadMyData)));
  router.put(
    '/api/account/profile',
    rateLimit('perfil', { max: 30, windowMs: 60 * 60_000 }, requireAuth(saveProfile))
  );
}

module.exports = { registerRoutes };
