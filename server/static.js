const fs = require('node:fs');
const path = require('node:path');

const config = require('./config');
const { leerPagina, PUBLIC_ROOT } = require('./paginas');
const { registrarError } = require('./utils/errorLog');
const { getUserFromRequest } = require('./utils/session');

// Solo se sirve lo que tiene su tipo aqui. Un archivo con otra extension que
// caiga en public/ por error (un .bak, un .md, un .sqlite) responde 404.
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  // Los videos cortos de Novedades (public/videos/novedades/, D54).
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

// Paginas y scripts que solo usan las zonas con cuenta. A quien no le tocan no
// se le sirven: la pagina lo manda a entrar (o al inicio, si su rol no entra)
// y el script responde 404. Asi desde afuera no se ve como es el panel por
// dentro. No reemplaza los permisos de la API, que se revisan igual; si se
// agrega un script a una de estas paginas, se agrega aqui.
const CON_CUENTA = null;
const PANEL = ['empresa', 'root'];
const SOLO_ADMIN = ['root'];
const PRIVADOS = new Map([
  ['account.html', CON_CUENTA],
  ['js/account.js', CON_CUENTA],
  ['dashboard.html', PANEL],
  ['inscritos.html', PANEL],
  ['js/dashboard.js', PANEL],
  ['js/pasos-evento.js', PANEL],
  ['js/categorias.js', PANEL],
  ['js/categorias-store.js', PANEL],
  ['js/inscritos.js', PANEL],
  ['js/camisetas-panel.js', PANEL],
  ['js/patrocinadores-panel.js', PANEL],
  ['js/quejas-panel.js', PANEL],
  ['js/cobros-panel.js', PANEL],
  ['js/interesados-panel.js', PANEL],
  ['js/falta-correo.js', PANEL],
  ['js/inscripcion-manual.js', PANEL],
  ['js/mensajes-panel.js', PANEL],
  ['js/numeros-panel.js', PANEL],
  ['js/dia-evento.js', PANEL],
  ['js/leer-tabla.js', PANEL],
  ['js/resultados-panel.js', PANEL],
  ['js/charts.js', PANEL],
  ['admin.html', SOLO_ADMIN],
  ['js/admin.js', SOLO_ADMIN],
]);

function puedeVer(roles, user) {
  return Boolean(user) && (roles === CON_CUENTA || roles.includes(user.role));
}

// Comparar solo con startsWith deja pasar directorios hermanos que empiecen
// igual (public-otro junto a public). Hoy el parser de URL normaliza los ".."
// antes de llegar aqui, pero eso es una casualidad afortunada, no una defensa:
// exigimos que la ruta sea el propio directorio o algo por debajo de el.
function isInsidePublicRoot(resolved) {
  return resolved === PUBLIC_ROOT || resolved.startsWith(PUBLIC_ROOT + path.sep);
}

// El 404 de algo privado lleva no-store: Cloudflare guarda unos minutos los 404
// de un .js, y el admin que pida el mismo archivo despues recibiria ese 404.
function sendNotFound(res, extraHeaders = {}) {
  leerPagina('404.html', (err, html) => {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', ...extraHeaders });
    res.end(err ? 'Not found' : html);
  });
}

// Las paginas salen con sus partes compartidas puestas (server/paginas.js).
function sendPage(res, archivo, privada) {
  leerPagina(archivo, (err, html) => {
    if (err) {
      registrarError(`armar ${archivo}`, err);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Error al armar la página.');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': privada ? 'private, no-cache' : 'no-cache' });
    res.end(html);
  });
}

function serveStatic(req, res, pathname) {
  const requestPath = pathname === '/' ? '/home.html' : pathname;
  // Un byte nulo hace que fs lance antes de llamar al callback.
  if (requestPath.includes('\0')) {
    sendNotFound(res);
    return;
  }
  const resolved = path.normalize(path.join(PUBLIC_ROOT, requestPath));

  if (!isInsidePublicRoot(resolved)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  const relativa = path.relative(PUBLIC_ROOT, resolved).split(path.sep).join('/');
  // Windows no distingue mayusculas y abre un archivo por su nombre corto
  // (DASHBO~1.JS): escrita de otra forma, la misma pieza se saltaba estas listas
  // y salia sin sesion. Se comparan en minusculas y ninguna ruta lleva ~.
  const clave = relativa.toLowerCase();
  const ext = path.extname(resolved).toLowerCase();
  // Las partes sueltas no son paginas: solo existen dentro de otras. Y nada
  // oculto (.env, .git, .algo) ni de un tipo que no este en la lista.
  if (clave.startsWith('partes/') || clave.includes('~') || clave.split('/').some((parte) => parte.startsWith('.')) || !MIME_TYPES[ext]) {
    sendNotFound(res);
    return;
  }

  const privado = PRIVADOS.has(clave);
  if (privado) {
    const user = getUserFromRequest(req);
    if (!puedeVer(PRIVADOS.get(clave), user)) {
      if (ext === '.html') {
        // Igual que hacian los scripts de cada pagina: sin sesion, a entrar y
        // volver; con un rol que no entra, al inicio.
        const destino = user ? '/' : `/entrar?next=${encodeURIComponent(req.url || requestPath)}`;
        res.writeHead(302, { Location: destino, 'Cache-Control': 'no-store' }).end();
      } else {
        sendNotFound(res, { 'Cache-Control': 'no-store' });
      }
      return;
    }
  }

  fs.stat(resolved, (err, stats) => {
    if (err || !stats.isFile()) {
      sendNotFound(res);
      return;
    }

    if (ext === '.html') {
      sendPage(res, relativa, privado);
      return;
    }
    // Fuera de produccion nada se cachea: si no, el navegador sigue mostrando
    // CSS/JS viejos hasta una hora despues de cada cambio. En produccion, un
    // CSS o JS con su sello (?v=, npm run assets:stamp) se guarda un año: el
    // sello cambia cuando cambia el archivo, asi que nunca queda uno viejo, y
    // el celular deja de preguntar por los 16 CSS en cada pagina. Lo demas
    // (fotos, iconos), una hora. Un script privado se guarda solo en el
    // navegador de quien lo pidio, nunca en Cloudflare. Las letras de fonts/
    // llevan la version en el nombre: tambien se guardan un año.
    const sellado = /[?&]v=[\w-]+/.test(req.url || '') || relativa.startsWith('fonts/');
    const alcance = privado ? 'private' : 'public';
    let cache = 'no-cache';
    if (config.isProd) cache = sellado ? `${alcance}, max-age=31536000, immutable` : `${alcance}, max-age=3600`;
    const cabeceras = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': cache,
      'Accept-Ranges': 'bytes',
    };
    // Un video se pide por partes (Range): Safari en el iPhone no reproduce uno
    // que no se pueda pedir asi, y adelantarlo pide solo su pedazo. Un pedido
    // de varios pedazos a la vez recibe el archivo entero.
    const rango = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (rango && (rango[1] || rango[2])) {
      const ultimo = stats.size - 1;
      const inicio = rango[1] ? Number(rango[1]) : Math.max(stats.size - Number(rango[2]), 0);
      const fin = rango[1] && rango[2] ? Math.min(Number(rango[2]), ultimo) : ultimo;
      if (inicio > fin || inicio > ultimo) {
        res.writeHead(416, { 'Content-Range': `bytes */${stats.size}` }).end();
        return;
      }
      res.writeHead(206, { ...cabeceras, 'Content-Range': `bytes ${inicio}-${fin}/${stats.size}`, 'Content-Length': fin - inicio + 1 });
      fs.createReadStream(resolved, { start: inicio, end: fin }).pipe(res);
      return;
    }
    res.writeHead(200, { ...cabeceras, 'Content-Length': stats.size });
    fs.createReadStream(resolved).pipe(res);
  });
}

module.exports = { serveStatic, PUBLIC_ROOT };
