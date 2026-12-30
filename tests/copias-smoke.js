// Las copias de la base (D57, D94), en carpetas temporales: no toca las de verdad.
//   npm run copias:smoke
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'champion-copias-'));
const RAIZ = path.join(__dirname, '..');
const CLAVE = 'ab'.repeat(32);
let bien = 0; let total = 0;
const check = (nombre, ok, detalle = '') => { total += 1; if (ok) bien += 1; console.log(`${ok ? 'ok   ' : 'FALLA'} ${nombre}${ok ? '' : ` ${detalle}`}`); };
const correr = (script, args = [], env = {}) => spawnSync(process.execPath, [path.join(RAIZ, 'server/scripts', script), ...args], {
  cwd: RAIZ, encoding: 'utf8',
  env: { ...process.env, NODE_ENV: 'development', DB_ARCHIVO: path.join(T, 'base.sqlite'), COPIAS_DIR: path.join(T, 'aqui'), BACKUP_COPIA_DIR: path.join(T, 'drive'), BACKUP_CLAVE: CLAVE, BACKUP_KEEP: '2', ...env },
});
const lista = (d) => (fs.existsSync(path.join(T, d)) ? fs.readdirSync(path.join(T, d)).sort() : []);

(async () => {
  const origen = new Database(path.join(RAIZ, 'data/champion.sqlite'), { readonly: true });
  await origen.backup(path.join(T, 'base.sqlite'));
  const usuarios = origen.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  origen.close();

  const sinClave = correr('backup.js', [], { BACKUP_CLAVE: '' });
  check('Sin clave, la copia de aquí se hace y afuera no sale nada', sinClave.status === 1 && /BACKUP_CLAVE/.test(sinClave.stderr) && lista('aqui').length === 1 && lista('drive').length === 0, sinClave.stderr);

  fs.mkdirSync(path.join(T, 'drive'), { recursive: true });
  for (const d of ['01', '02', '03']) fs.writeFileSync(path.join(T, 'drive', `champion-2020-01-${d}_0000.sqlite.cifrada`), 'x');
  fs.writeFileSync(path.join(T, 'drive', 'otra-cosa.txt'), 'x');
  const hecha = correr('backup.js');
  const afuera = lista('drive');
  const nueva = afuera.filter((f) => f.endsWith('.cifrada')).at(-1);
  check('Con clave, sale cifrada', hecha.status === 0 && !nueva.includes('2020'), hecha.stderr);
  check('Afuera solo hay copias cifradas y conserva las últimas 2 sin tocar otros archivos', afuera.length === 3 && afuera.includes('otra-cosa.txt') && !afuera.some((f) => /\.(sqlite|parcial)$/.test(f)), afuera.join());
  const crudo = fs.readFileSync(path.join(T, 'drive', nueva));
  check('El archivo no deja leer nada de la base', !crudo.includes('SQLite format') && !crudo.includes('CREATE TABLE'));

  const cifrada = path.join(T, 'drive', nueva); const abierta = path.join(T, 'abierta.sqlite');
  const abre = correr('abrir-copia.js', [cifrada, abierta]);
  check('Se abre con la clave y trae los mismos usuarios', abre.status === 0 && abre.stdout.includes(`${usuarios} usuarios, integridad ok`), abre.stderr);
  check('No escribe encima de un archivo que ya existe', correr('abrir-copia.js', [cifrada, abierta]).status === 1);
  const mala = correr('abrir-copia.js', [cifrada, path.join(T, 'mala.sqlite')], { BACKUP_CLAVE: 'cd'.repeat(32) });
  check('Con otra clave no abre', mala.status === 1 && !fs.existsSync(path.join(T, 'mala.sqlite')));
  crudo[crudo.length - 5] ^= 1; fs.writeFileSync(path.join(T, 'rota.cifrada'), crudo);
  check('Un archivo cambiado se detecta', correr('abrir-copia.js', [path.join(T, 'rota.cifrada'), path.join(T, 'rota.sqlite')]).status === 1);
})().catch((err) => check('Corrió completa', false, err.stack)).finally(() => {
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`${bien}/${total} pruebas pasan.`);
  process.exitCode = bien === total ? 0 : 1;
});
