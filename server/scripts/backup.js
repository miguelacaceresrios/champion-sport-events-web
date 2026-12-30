// Copia de seguridad de la base, a mano.
//
//   npm run backup
//
// La misma que el servidor hace sola cada dia (server/utils/copias.js, D57):
// en caliente, comprobada y con rotacion. Guarda en data/backups/ y, con
// BACKUP_COPIA_DIR, tambien en esa carpeta.
const path = require('path');
const { hacerCopia } = require('../utils/copias');

hacerCopia().then((r) => {
  console.log(`Copia creada: ${r.archivo}`);
  console.log(`  ${(r.bytes / 1024 / 1024).toFixed(1)} MB, ${r.usuarios} usuarios, integridad ok`);
  console.log(`Copias guardadas: ${r.quedan}${r.borradas ? ` (borradas ${r.borradas} antiguas)` : ''}`);
  if (r.fuera) console.log(`Tambien en: ${path.dirname(r.fuera)}`);
}).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
