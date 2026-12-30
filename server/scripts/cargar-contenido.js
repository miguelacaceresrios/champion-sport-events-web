// Carga el contenido real de Champion (contenido-real.js) en una base nueva:
// 12 Horas Running, el Champion Fitness Festival 2026, la categoria Open y la
// nota del festival, a nombre de una cuenta de organizador que ya exista.
// Uso: npm run contenido -- organizador@dominio.com
//
// Se puede correr en produccion: no crea cuentas ni contraseñas. Correrlo dos
// veces no duplica nada, y lo que el organizador ya edito no se pisa.
const db = require('../db');
const { isValidEmail } = require('../utils/validate');
const { cargarContenidoReal } = require('./contenido-real');

const [email] = process.argv.slice(2);

if (!isValidEmail(email)) {
  console.error('Uso: npm run contenido -- correo-del-organizador@dominio.com');
  process.exit(1);
}

const user = db.prepare('SELECT id, name, role FROM users WHERE email = ?').get(email.toLowerCase());
if (!user) {
  console.error(`No hay ninguna cuenta con ${email}. Créala primero en el sitio: Administración → Cuentas → Nueva cuenta, tipo organizador.`);
  process.exit(1);
}
if (user.role !== 'empresa' && user.role !== 'root') {
  console.error(`${email} es una cuenta de participante: los eventos tienen que ir a nombre de un organizador.`);
  process.exit(1);
}

const { creados, yaEstaban } = cargarContenidoReal(user.id);
console.log(`Contenido a nombre de ${user.name} (${email.toLowerCase()}):`);
for (const c of creados) console.log(`  creado     ${c}`);
for (const c of yaEstaban) console.log(`  ya estaba  ${c}`);
