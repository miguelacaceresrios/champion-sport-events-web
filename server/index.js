const http = require('node:http');
const { URL } = require('node:url');

const config = require('./config');
const { programarCopias } = require('./utils/copias');
const { programarRecordatorios } = require('./utils/avisos');
const { programarRevisionDePagos } = require('./utils/mercadopago');
const Router = require('./router');
const { serveStatic } = require('./static');
const seo = require('./seo');
const rutas = require('./rutas');
const { sendError } = require('./utils/http');
const { AppError, isExposable } = require('./utils/errors');
const { getUserFromRequest } = require('./utils/session');
const { registrarError } = require('./utils/errorLog');
const alertas = require('./utils/alertas');

const authRoutes = require('./routes/auth');
const eventRoutes = require('./routes/events');
const paymentRoutes = require('./routes/payments');
const adminRoutes = require('./routes/admin');
const postRoutes = require('./routes/posts');
const categoryRoutes = require('./routes/categories');
const camisetaRoutes = require('./routes/camisetas');
const patrocinadorRoutes = require('./routes/patrocinadores');
const quejaRoutes = require('./routes/quejas');
const interesadoRoutes = require('./routes/interesados');
const visitaRoutes = require('./routes/visitas');
const inscritoRoutes = require('./routes/inscritos');
const numeroRoutes = require('./routes/numeros');
const cobroRoutes = require('./routes/cobros');
const resultadoRoutes = require('./routes/resultados');

const router = new Router();
authRoutes.registerRoutes(router);
eventRoutes.registerRoutes(router);
paymentRoutes.registerRoutes(router);
adminRoutes.registerRoutes(router);
postRoutes.registerRoutes(router);
categoryRoutes.registerRoutes(router);
camisetaRoutes.registerRoutes(router);
patrocinadorRoutes.registerRoutes(router);
quejaRoutes.registerRoutes(router);
interesadoRoutes.registerRoutes(router);
visitaRoutes.registerRoutes(router);
inscritoRoutes.registerRoutes(router);
resultadoRoutes.registerRoutes(router);
numeroRoutes.registerRoutes(router);
cobroRoutes.registerRoutes(router);

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; frame-src https://www.tiktok.com https://www.youtube-nocookie.com https://www.instagram.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  if (config.isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

// Defensa CSRF ademas de la cookie SameSite=Lax: una peticion que cambia datos
// y trae un Origin de otro sitio se corta. Sin Origin se deja pasar (clientes que
// no son navegador); los navegadores lo mandan siempre en un POST.
const APP_ORIGIN = new URL(config.appUrl).origin;
// Mercado Pago llama desde sus servidores. Su aviso no se cree: el pago se
// consulta a su API antes de tocar nada (server/utils/mercadopago.js).
const CSRF_EXEMPT = new Set(['/api/webhooks/mercadopago']);

function isTrustedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (origin === APP_ORIGIN) return true;
  const host = req.headers.host;
  return Boolean(host) && (origin === `http://${host}` || origin === `https://${host}`);
}

function parsePathname(req) {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    return { url, pathname: decodeURIComponent(url.pathname) };
  } catch {
    throw new AppError(400, 'La dirección solicitada no es válida.');
  }
}

// Solo viaja al cliente el mensaje de los errores que lanzamos a proposito.
// Cualquier otro fallo se registra en el servidor y se responde en generico.
function handleFailure(err, req, res, pathname) {
  if (isExposable(err)) {
    if (!res.headersSent) sendError(res, err.statusCode, err.message);
    return;
  }
  registrarError(`${req.method} ${pathname}`, err);
  if (!res.headersSent) {
    sendError(res, 500, 'Ocurrió un error procesando la solicitud. Inténtalo de nuevo.');
  }
}

const server = http.createServer((req, res) => {
  setSecurityHeaders(res);

  let pathname;
  try {
    const parsed = parsePathname(req);
    const { url } = parsed;
    pathname = parsed.pathname;

    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method Not Allowed');
        return;
      }
      // Enlace corto del QR de fotos de un evento: /fotos/12 lleva al album.
      const fotos = pathname.match(/^\/fotos\/(\d+)\/?$/);
      if (fotos) {
        eventRoutes.redirectToPhotos(res, Number(fotos[1]));
        return;
      }
      // La imagen que subio el organizador: /eventos/12/imagen?v=<huella>.
      const imagen = pathname.match(/^\/eventos\/([1-9]\d{0,9})\/imagen$/);
      if (imagen) {
        eventRoutes.servirImagen(res, Number(imagen[1]));
        return;
      }
      // La foto de una novedad (D55): /novedades/12/imagen?v=<huella>.
      const fotoNovedad = pathname.match(/^\/novedades\/([1-9]\d{0,9})\/imagen$/);
      if (fotoNovedad) {
        postRoutes.servirImagen(res, Number(fotoNovedad[1]));
        return;
      }
      // El logo de un patrocinador y el clic en el (D73).
      const patrocinador = pathname.match(/^\/patrocinadores\/([1-9]\d{0,9})\/(logo|ir)$/);
      if (patrocinador) {
        if (patrocinador[2] === 'logo') patrocinadorRoutes.servirLogo(res, Number(patrocinador[1]));
        else patrocinadorRoutes.irAlEnlace(req, res, Number(patrocinador[1]));
        return;
      }
      // Las fotos de la camiseta oficial (D81): /camisetas/5/frente?v=<huella>.
      const fotoCamiseta = pathname.match(/^\/camisetas\/([1-9]\d{0,9})\/(frente|espalda)$/);
      if (fotoCamiseta) {
        camisetaRoutes.servirFoto(res, Number(fotoCamiseta[1]), fotoCamiseta[2]);
        return;
      }
      // El reglamento del evento (PDF): /eventos/12/reglamento.
      const reglamento = pathname.match(/^\/eventos\/([1-9]\d{0,9})\/reglamento$/);
      if (reglamento) {
        eventRoutes.servirReglamento(res, Number(reglamento[1]));
        return;
      }
      if (pathname === '/robots.txt') {
        seo.robots(res);
        return;
      }
      if (pathname === '/sitemap.xml') {
        seo.sitemap(res);
        return;
      }
      // Una sola direccion para el sitio: www. y demo. van a la principal.
      const aPrincipal = rutas.redireccionDeHost(req.headers.host, req.url);
      if (aPrincipal) {
        res.writeHead(301, { Location: aPrincipal, 'Cache-Control': 'public, max-age=3600' }).end();
        return;
      }
      // Direcciones sin ".html" (server/rutas.js). Las viejas redirigen.
      const nueva = rutas.redireccionDe(pathname, url.searchParams);
      if (nueva) {
        res.writeHead(301, { Location: nueva, 'Cache-Control': 'public, max-age=3600' }).end();
        return;
      }
      const pagina = rutas.paginaDe(pathname);
      // La pagina de un evento o de una novedad, con su vista previa para
      // WhatsApp e Instagram ya escrita en el HTML.
      if (pagina && seo.servirConVistaPrevia(req, res, pathname, pagina)) return;
      serveStatic(req, res, pagina ? `/${pagina.archivo}` : pathname);
      return;
    }

    const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
    if (isWrite && !CSRF_EXEMPT.has(pathname) && !isTrustedOrigin(req)) {
      sendError(res, 403, 'Origen de la petición no permitido.');
      return;
    }

    const match = router.match(req.method, pathname);
    if (!match) {
      sendError(res, 404, 'Ruta no encontrada.');
      return;
    }

    const user = getUserFromRequest(req);
    const ctx = { params: match.params, user, url };

    Promise.resolve(match.handler(req, res, ctx)).catch((err) => {
      handleFailure(err, req, res, pathname);
    });
  } catch (err) {
    handleFailure(err, req, res, pathname || req.url);
  }
});

// Un fallo fuera de una peticion (un timer, una promesa sin catch) tambien
// queda registrado. Despues de una excepcion no capturada el proceso queda en
// un estado desconocido: se registra y se sale para que el hosting lo
// reinicie.
process.on('unhandledRejection', (err) => registrarError('promesa sin manejar', err));
process.on('uncaughtException', (err) => {
  registrarError('excepción no capturada', err);
  alertas.anotarCaida(err);
  process.exit(1);
});

// Una conexion que manda las cabeceras de a poco (slowloris) ocupa el servidor
// sin hacer nada. Node espera 60 s por las cabeceras y 5 min por la peticion;
// aqui 20 s y 2 min, que alcanzan para subir un comprobante de 5 MB por datos
// moviles.
server.headersTimeout = 20_000;
server.requestTimeout = 120_000;

server.listen(config.port, config.host, () => {
  console.log(`Champion Sport Events escuchando en http://localhost:${config.port}`);
});

// En produccion, una copia de la base cada dia sin que nadie la pida (D57) y
// los recordatorios por correo antes de cada evento (D63).
if (config.isProd) {
  alertas.avisarSiSeCayo();
  programarCopias();
  programarRecordatorios();
  programarRevisionDePagos();
}
