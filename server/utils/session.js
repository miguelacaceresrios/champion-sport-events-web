const crypto = require('node:crypto');
const db = require('../db');
const config = require('../config');
const { parseCookies, serializeCookie } = require('./cookies');
const { registrarError } = require('./errorLog');

const COOKIE_NAME = config.sessionCookieName;
const SESSION_DURATION_MS = config.sessionDurationMs;

const insertSession = db.prepare(
  'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)'
);
// Una cuenta suspendida deja de tener sesion en la siguiente peticion, sin
// esperar a que venza la cookie.
const findSession = db.prepare(
  `SELECT sessions.token, sessions.expires_at, users.id as user_id, users.name, users.email, users.role
   FROM sessions JOIN users ON users.id = sessions.user_id
   WHERE sessions.token = ? AND users.disabled_at IS NULL`
);
const deleteSession = db.prepare('DELETE FROM sessions WHERE token = ?');
const deleteUserSessions = db.prepare('DELETE FROM sessions WHERE user_id = ?');
const deleteOtherUserSessions = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?');
const deleteExpired = db.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')");

// En la tabla se guarda solo el hash. El token en claro vive unicamente en la
// cookie del usuario, asi una copia de la base no alcanza para suplantar a nadie.
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// La limpieza de sesiones vencidas corria en cada request autenticada. Ahora va
// en un temporizador, para no pagar un DELETE por cada llamada a la API.
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
setInterval(() => {
  try {
    deleteExpired.run();
  } catch (err) {
    registrarError('limpieza de sesiones vencidas', err);
  }
}, CLEANUP_INTERVAL_MS).unref();

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
  insertSession.run(hashToken(token), userId, expiresAt.toISOString());
  res.setHeader(
    'Set-Cookie',
    serializeCookie(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.isProd,
      expires: expiresAt,
      maxAge: Math.floor(SESSION_DURATION_MS / 1000),
    })
  );
}

function destroySession(req, res) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (token) deleteSession.run(hashToken(token));
  res.setHeader(
    'Set-Cookie',
    serializeCookie(COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.isProd,
      expires: new Date(0),
      maxAge: 0,
    })
  );
}

function getUserFromRequest(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const row = findSession.get(hashToken(token));
  if (!row) return null;

  if (new Date(row.expires_at) < new Date()) {
    deleteSession.run(row.token);
    return null;
  }
  return { id: row.user_id, name: row.name, email: row.email, role: row.role };
}

// Tras cambiar la contrasena: si alguien tenia la cuenta abierta en otro
// dispositivo (justo el caso por el que se cambia), queda afuera. La sesion
// desde la que se hizo el cambio sigue viva.
function destroyOtherSessions(req, userId) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) deleteOtherUserSessions.run(userId, hashToken(token));
  else deleteUserSessions.run(userId);
}

function destroyAllSessions(userId) {
  deleteUserSessions.run(userId);
}

module.exports = {
  createSession,
  destroySession,
  destroyOtherSessions,
  destroyAllSessions,
  getUserFromRequest,
};
