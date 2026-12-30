// Sella el ?v= de las hojas de estilo y los scripts con el hash de su
// contenido.
//
//   npm run assets:stamp
//
// Antes ese numero se subia a mano. El dia que se olvida, en produccion la
// gente se come hasta una hora de CSS viejo (Cache-Control: max-age=3600) y el
// sitio se ve roto sin que nadie sepa por que. Ahora cambia solo cuando el
// archivo cambia de verdad.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PUBLICO = path.join(__dirname, '..', '..', 'public');

// El hash sale del texto con saltos de linea LF. En Windows, con
// core.autocrlf, git baja el mismo archivo con CRLF: sin esto daba otro sello
// que en CI (Linux) y que en el repositorio, y el sellado "cambiaba" archivos
// que nadie toco.
function hash(archivo) {
  const texto = fs.readFileSync(archivo, 'utf8').replace(/\r\n/g, '\n');
  return crypto.createHash('sha1').update(texto).digest('hex').slice(0, 8);
}

// Cada referencia lleva el hash de SU archivo: si solo cambia el CSS, los
// scripts conservan su cache.
const hashes = new Map();
function versionDe(ruta) {
  if (!hashes.has(ruta)) {
    const completa = path.join(PUBLICO, ruta);
    hashes.set(ruta, fs.existsSync(completa) ? hash(completa) : null);
  }
  return hashes.get(ruta);
}

const RE = /(href|src)="((?:css|js)\/[\w.-]+\.(?:css|js))(\?v=[\w.]+)?"/g;

let paginas = 0;
let referencias = 0;
const faltantes = new Set();

// Las paginas y las partes que comparten (public/partes/: ahi estan los CSS).
const PARTES = path.join(PUBLICO, 'partes');
const archivos = [
  ...fs.readdirSync(PUBLICO).filter((f) => f.endsWith('.html')).map((f) => path.join(PUBLICO, f)),
  ...(fs.existsSync(PARTES) ? fs.readdirSync(PARTES).filter((f) => f.endsWith('.html')).map((f) => path.join(PARTES, f)) : []),
];

for (const ruta of archivos) {
  const antes = fs.readFileSync(ruta, 'utf8');

  const despues = antes.replace(RE, (m, attr, recurso) => {
    const v = versionDe(recurso);
    if (!v) { faltantes.add(recurso); return m; }
    referencias += 1;
    return `${attr}="${recurso}?v=${v}"`;
  });

  if (antes !== despues) {
    fs.writeFileSync(ruta, despues);
    paginas += 1;
  }
}

for (const f of faltantes) console.warn(`  aviso: ${f} esta referenciado pero no existe`);
console.log(`Sellados ${referencias} enlaces en ${paginas} paginas que cambiaron.`);
if (paginas === 0) console.log('(nada que hacer: los hashes ya estaban al dia)');
