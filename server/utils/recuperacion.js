// Enlaces para poner una contrasena nueva. Los pide la propia persona con
// "Olvide mi contrasena" (le llegan por correo) o los genera el admin desde
// Cuentas, de respaldo. Sirven una vez y vencen en una hora, salvo el de una cuenta
// recien creada, que viaja por WhatsApp y dura tres dias (D102). En la base queda solo el hash del token, igual que con las sesiones.
const crypto = require('node:crypto');
const db = require('../db');
const config = require('../config');

const VIGENCIA_MS = 60 * 60_000;
const INVITACION_MS = 3 * 24 * 60 * 60_000;

const insertar = db.prepare(
  'INSERT INTO password_resets (user_id, token_hash, expires_at, created_by) VALUES (?, ?, ?, ?)'
);
const borrarAnteriores = db.prepare('DELETE FROM password_resets WHERE user_id = ? AND token_hash != ?');

// creadoPor: el admin que lo genero, o null si lo pidio la persona.
function crearEnlace(userId, creadoPor = null, vigencia = VIGENCIA_MS) {
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const vence = new Date(Date.now() + vigencia).toISOString();
  insertar.run(userId, hash, vence, creadoPor);
  // Un enlace nuevo invalida los anteriores de esa persona.
  borrarAnteriores.run(userId, hash);
  return { url: `${config.appUrl}/recuperar?token=${token}`, vence };
}

module.exports = { crearEnlace, INVITACION_MS };
