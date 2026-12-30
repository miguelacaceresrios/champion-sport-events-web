// Copias de seguridad de la base (D57). Usa la copia en caliente de SQLite: se
// puede hacer con el servidor andando y gente inscribiendose, sin cortar nada
// ni arriesgar un archivo a medio escribir. Copiar el .sqlite con el explorador
// mientras el servidor escribe puede dejarlo corrupto; esto no.
//
// La usan `npm run backup` y el servidor, que en produccion hace una sola cada
// dia. Guarda en data/backups/ y conserva las ultimas BACKUP_KEEP. Con
// BACKUP_COPIA_DIR (la carpeta de Google Drive) cada copia va tambien alli,
// cifrada con BACKUP_CLAVE (D94): si el PC se daña o se lo roban, esta en la nube.
// Se abre con `npm run abrir-copia`.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const db = require('../db');
const config = require('../config');
const { registrarError } = require('./errorLog');
const { cifrar, descifrar } = require('./cifrado-copias');

// COPIAS_DIR es solo para las pruebas.
const DESTINO = process.env.COPIAS_DIR || path.join(__dirname, '..', '..', 'data', 'backups');
const UN_DIA = 24 * 60 * 60 * 1000;
const esCopia = (f) => /^champion-.+\.sqlite$/.test(f);
const esCifrada = (f) => /^champion-.+\.sqlite\.cifrada$/.test(f);

function sello() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

// Se queda con las mas nuevas; de las que sobran borra tambien los -wal y
// -shm que dejaban las copias de antes.
function rotar(dir, cuales = esCopia) {
  const copias = fs.readdirSync(dir).filter(cuales).sort().reverse();
  const sobran = copias.slice(config.copias.guardar);
  for (const vieja of sobran) {
    for (const f of [vieja, `${vieja}-wal`, `${vieja}-shm`]) fs.rmSync(path.join(dir, f), { force: true });
  }
  return { quedan: Math.min(copias.length, config.copias.guardar), borradas: sobran.length };
}

// La copia de afuera nunca sale sin cifrar: sin clave falla, y la de aqui ya quedo.
// Se escribe con otro nombre y se comprueba antes de darla por buena.
function copiaDeAfuera(archivo) {
  const datos = fs.readFileSync(archivo);
  const cifrada = cifrar(datos, config.copias.clave);
  fs.mkdirSync(config.copias.fuera, { recursive: true });
  const destino = path.join(config.copias.fuera, `${path.basename(archivo)}.cifrada`);
  const parcial = `${destino}.parcial`;
  try {
    fs.writeFileSync(parcial, cifrada);
    if (!descifrar(fs.readFileSync(parcial), config.copias.clave).equals(datos)) throw new Error('La copia de afuera no quedó igual a la de aquí.');
    fs.renameSync(parcial, destino);
  } finally {
    fs.rmSync(parcial, { force: true });
  }
  rotar(config.copias.fuera, esCifrada);
  return destino;
}

async function hacerCopia() {
  fs.mkdirSync(DESTINO, { recursive: true });
  const nombre = `champion-${sello()}.sqlite`;
  const archivo = path.join(DESTINO, nombre);
  await db.backup(archivo);

  // La copia queda sola, sin -wal ni -shm al lado, y se comprueba: una copia
  // que no se puede abrir no es una copia.
  const copia = new Database(archivo);
  copia.pragma('journal_mode = DELETE');
  const { n } = copia.prepare('SELECT COUNT(*) AS n FROM users').get();
  const integridad = copia.pragma('integrity_check', { simple: true });
  copia.close();
  if (integridad !== 'ok') throw new Error(`La copia quedo corrupta (integrity_check: ${integridad}). No se borro ninguna anterior.`);

  const resultado = { archivo, bytes: fs.statSync(archivo).size, usuarios: n, ...rotar(DESTINO), fuera: null };
  if (config.copias.fuera) {
    resultado.fuera = copiaDeAfuera(archivo);
  }
  return resultado;
}

function ultimaCopia() {
  if (!fs.existsSync(DESTINO)) return 0;
  return Math.max(0, ...fs.readdirSync(DESTINO).filter(esCopia).map((f) => fs.statSync(path.join(DESTINO, f)).mtimeMs));
}

// Una copia cuando se cumple un dia desde la ultima (enseguida, si ya paso), y
// despues una cada 24 horas. Que falle no tumba el servidor: queda en el
// registro de errores.
function programarCopias() {
  const hacer = () => hacerCopia()
    .then((r) => console.log(`[copias] ${path.basename(r.archivo)}: ${r.usuarios} usuarios${r.fuera ? ', también en la carpeta de afuera' : ''}`))
    .catch((err) => registrarError('copia diaria', err));
  const espera = Math.max(0, ultimaCopia() + UN_DIA - Date.now());
  setTimeout(() => {
    hacer();
    setInterval(hacer, UN_DIA).unref();
  }, espera).unref();
}

module.exports = { hacerCopia, programarCopias, ultimaCopia, DESTINO };
