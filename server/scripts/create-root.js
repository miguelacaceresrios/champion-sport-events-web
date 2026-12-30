// Crea (o actualiza) la cuenta root. No se expone por la web a proposito.
// Uso: npm run create-root -- "Nombre" correo@dominio.com contrasenaSegura
const db = require('../db');
const { hashPassword } = require('../utils/hash');
const { isValidEmail, isNonEmptyString, isValidPassword, esClaveDebil } = require('../utils/validate');

const [name, email, password] = process.argv.slice(2);

if (!isNonEmptyString(name, 120) || !isValidEmail(email) || !isValidPassword(password)) {
  console.error('Uso: npm run create-root -- "Nombre completo" correo@dominio.com contraseña(min 12 caracteres)');
  process.exit(1);
}
// Es la cuenta que puede todo: un minimo mas alto que el de las demas.
if (password.length < 12 || esClaveDebil(password, email)) {
  console.error('La contraseña del admin tiene que tener al menos 12 caracteres y no ser una de las comunes ni repetir el correo.');
  process.exit(1);
}

const normalizedEmail = email.toLowerCase();
const passwordHash = hashPassword(password);

const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);

if (existing) {
  db.prepare('UPDATE users SET name = ?, password_hash = ?, role = ? WHERE id = ?').run(
    name.trim(),
    passwordHash,
    'root',
    existing.id
  );
  // Si se uso para cambiar una clave perdida o filtrada, las sesiones abiertas
  // con la anterior no pueden seguir vivas.
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
  console.log(`Cuenta root actualizada: ${normalizedEmail} (sesiones abiertas cerradas)`);
} else {
  db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
    name.trim(),
    normalizedEmail,
    passwordHash,
    'root'
  );
  console.log(`Cuenta root creada: ${normalizedEmail}`);
}
