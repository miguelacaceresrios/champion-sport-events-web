// Abre una copia cifrada y deja una base normal. No toca la base del sitio.
//
//   npm run abrir-copia -- "<copia.sqlite.cifrada>" "<destino.sqlite>"
//
// La clave sale de BACKUP_CLAVE (.env). En un PC nuevo se pone ahi la que se guardo.
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { descifrar } = require('../utils/cifrado-copias');

const [origen, destino] = process.argv.slice(2);
try {
  if (!origen || !destino) throw new Error('Uso: npm run abrir-copia -- "<copia.sqlite.cifrada>" "<destino.sqlite>"');
  // wx: si el destino ya existe, falla en vez de escribir encima.
  fs.writeFileSync(destino, descifrar(fs.readFileSync(origen), process.env.BACKUP_CLAVE), { flag: 'wx' });
  const base = new Database(destino, { readonly: true });
  const integridad = base.pragma('integrity_check', { simple: true });
  const { n } = base.prepare('SELECT COUNT(*) AS n FROM users').get();
  base.close();
  if (integridad !== 'ok') throw new Error(`La base quedó mal (integrity_check: ${integridad}).`);
  console.log(`Lista: ${destino} (${n} usuarios, integridad ok)`);
} catch (err) {
  console.error(err.code === 'EEXIST' ? `Ya existe ${destino}: escoge otro nombre.` : err.message);
  process.exitCode = 1;
}
