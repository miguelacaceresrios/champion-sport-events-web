// Datos de arranque para desarrollo: npm run seed
//
// Solo contenido real de Champion (contenido-real.js, el mismo que carga
// npm run contenido en produccion), y nada inventado. Antes este script
// llenaba la web de eventos, noticias y 64 participantes ficticios que se
// veian como reales.
//
// Ademas crea las tres cuentas de prueba para entrar a cada panel. Se puede
// correr las veces que quieras: borra y vuelve a crear solo esas cuentas y lo
// que cuelga de ellas.
const db = require('../db');
const { hashPassword } = require('../utils/hash');
const { cargarContenidoReal, sqlDate, EVENTS, POSTS } = require('./contenido-real');

if (process.env.NODE_ENV === 'production') {
  console.error('Este script crea credenciales conocidas: no se ejecuta con NODE_ENV=production.');
  process.exit(1);
}

const DEMO_ACCOUNTS = {
  admin: {
    name: 'Admin Champion', email: 'admin@demo.test', password: 'AdminDemo123!', role: 'root',
  },
  organizador: {
    name: 'Organización Champion', email: 'organizador@demo.test', password: 'OrganizadorDemo123!', role: 'empresa',
  },
  participante: {
    name: 'Camila Rojas', email: 'participante@demo.test', password: 'ParticipanteDemo123!', role: 'cliente',
    phone: '+57 310 555 4321', birth_date: '1994-06-18', gender: 'femenino', city: 'Saravena',
    document_type: 'CC', document_number: '1098765432',
  },
};
// Cuentas de versiones anteriores del seed (y sus participantes ficticios):
// se retiran.
const LEGACY_EMAILS = ['root@championevents.test', 'empresa@championevents.test', 'cliente@championevents.test'];
const LEGACY_DOMAIN = '@demo.championsport.test';

const findByEmail = db.prepare('SELECT id FROM users WHERE email = ?');
const upsertUser = db.prepare(
  `INSERT INTO users (name, email, password_hash, role, document_type, document_number, phone, birth_date, gender, city,
                      created_at, privacy_accepted_at, terms_accepted_at)
   VALUES (@name, @email, @password_hash, @role, @document_type, @document_number, @phone, @birth_date, @gender, @city,
           @created_at, @created_at, @created_at)
   ON CONFLICT(email) DO UPDATE SET
     name = excluded.name, password_hash = excluded.password_hash, role = excluded.role,
     document_type = excluded.document_type, document_number = excluded.document_number,
     phone = excluded.phone, birth_date = excluded.birth_date, gender = excluded.gender,
     city = excluded.city, disabled_at = NULL`
);

const run = db.transaction(() => {
  // 1. Limpieza: las cuentas de prueba (con sus eventos, inscripciones y
  //    noticias, que caen en cascada) y lo ficticio de versiones anteriores.
  const removed = db.prepare(
    `DELETE FROM users WHERE email LIKE ? OR email IN (${LEGACY_EMAILS.map(() => '?').join(',')})
       OR email IN (?, ?, ?)`
  ).run(
    `%${LEGACY_DOMAIN}`, ...LEGACY_EMAILS,
    DEMO_ACCOUNTS.admin.email, DEMO_ACCOUNTS.organizador.email, DEMO_ACCOUNTS.participante.email
  );

  // 2. Las tres cuentas de prueba.
  const ids = {};
  for (const [key, acc] of Object.entries(DEMO_ACCOUNTS)) {
    upsertUser.run({
      name: acc.name, email: acc.email, password_hash: hashPassword(acc.password), role: acc.role,
      phone: acc.phone || null, birth_date: acc.birth_date || null, gender: acc.gender || null,
      city: acc.city || null, created_at: sqlDate('2026-08-01T15:00:00.000Z'),
      document_type: acc.document_type || null, document_number: acc.document_number || null,
    });
    ids[key] = findByEmail.get(acc.email).id;
  }

  // 3. El contenido real (eventos, categoria Open y la nota del festival), a
  //    nombre de la organizacion de prueba.
  cargarContenidoReal(ids.organizador);

  return { removed: removed.changes };
});

const summary = run();
console.log(`Cuentas de prueba y datos anteriores retirados: ${summary.removed}`);
console.log(`Creados: ${EVENTS.length} eventos reales y ${POSTS.length} novedad.\n`);
console.log('Perfiles de prueba:');
for (const acc of Object.values(DEMO_ACCOUNTS)) {
  console.log(`  ${acc.role.padEnd(8)} ${acc.email.padEnd(34)} ${acc.password}`);
}
