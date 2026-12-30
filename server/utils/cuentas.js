// Las cuentas que crea Champion a mano (Admin > Cuentas y Panel > Interesados) y en que va
// cada organizador de afuera hasta que vende (D102).
const crypto = require('node:crypto');
const db = require('../db');
const { hashPassword } = require('./hash');
const { isValidEmail, isNonEmptyString, isValidPassword, esClaveDebil } = require('./validate');
const { AppError } = require('./errors');
const { crearEnlace, INVITACION_MS } = require('./recuperacion');

const porCorreo = db.prepare('SELECT id FROM users WHERE email = ?');
const insertar = db.prepare(
  `INSERT INTO users (name, email, password_hash, role, cobro_propio, phone, clave_puesta_at)
   VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? THEN datetime('now') END)`
);

// Sin contraseña, la persona pone la suya con el enlace que se devuelve.
function crearCuenta({ name, email, password: escrita, role: rol, cobro, phone = null }, creadaPor) {
  const conClave = Boolean(escrita);
  const password = conClave ? escrita : crypto.randomBytes(24).toString('base64url');
  const role = rol === 'empresa' ? 'empresa' : 'cliente';

  if (!isNonEmptyString(name, 120) || !isValidEmail(email) || !isValidPassword(password)) {
    throw new AppError(400, 'Revisa nombre, email y contraseña (mínimo 8 caracteres).');
  }
  if (esClaveDebil(password, email)) {
    throw new AppError(400, 'Esa contraseña es muy fácil de adivinar. Usa una más larga o menos común.');
  }
  const correo = email.toLowerCase();
  if (porCorreo.get(correo)) throw new AppError(409, 'Ya existe una cuenta con ese email.');

  // Un organizador nuevo es de afuera salvo que se diga lo contrario (D88): si alguien se
  // equivoca, el evento no abre hasta conectar su cuenta, en vez de cobrar plata ajena.
  const cobroPropio = role === 'empresa' && cobro !== 'champion' ? 1 : 0;
  const id = Number(insertar.run(name.trim(), correo, hashPassword(password), role, cobroPropio, phone, conClave ? 1 : 0).lastInsertRowid);
  return {
    user: { id, name: name.trim(), email: correo, role },
    url: conClave ? null : crearEnlace(id, creadaPor, INVITACION_MS).url,
  };
}

// Lo primero que le falta a cada organizador de afuera. Sin correos: esto lo ve Champion
// en el Panel para saber a quien ayudar.
const organizadores = db.prepare(
  `SELECT u.id, u.name AS nombre, u.phone AS telefono, u.created_at,
          (u.clave_puesta_at IS NOT NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)) AS con_clave,
          EXISTS (SELECT 1 FROM mp_cuentas c WHERE c.user_id = u.id AND c.activa = 1 AND c.caida_at IS NULL) AS conectado,
          (SELECT COUNT(*) FROM events e WHERE e.organizer_id = u.id AND e.status = 'published' AND COALESCE(e.ends_at, e.starts_at) > @ahora) AS eventos,
          (SELECT COUNT(*) FROM events e WHERE e.organizer_id = u.id AND e.status = 'published' AND COALESCE(e.ends_at, e.starts_at) > @ahora AND e.registration_open = 1) AS abiertos,
          (SELECT COUNT(*) FROM registrations r JOIN events e ON e.id = r.event_id
            WHERE e.organizer_id = u.id AND e.status = 'published' AND COALESCE(e.ends_at, e.starts_at) > @ahora AND r.status = 'paid') AS inscritos
   FROM users u WHERE u.role = 'empresa' AND u.cobro_propio = 1 AND u.disabled_at IS NULL
   ORDER BY u.created_at DESC, u.id DESC`
);

function etapaDe(o) {
  // Con eventos ya entro, aunque su clave sea de antes de que se anotara.
  if (!o.con_clave && !o.eventos) return 'clave';
  if (!o.eventos) return 'evento';
  if (!o.conectado) return 'cobros';
  if (!o.abiertos) return 'abrir';
  return o.inscritos ? 'vendiendo' : 'compartir';
}

function etapasDeOrganizadores() {
  return organizadores.all({ ahora: new Date().toISOString() }).map((o) => ({
    id: o.id, nombre: o.nombre, telefono: o.telefono, inscritos: o.inscritos, etapa: etapaDe(o),
  }));
}

module.exports = { crearCuenta, etapasDeOrganizadores };
