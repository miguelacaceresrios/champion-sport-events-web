// Lo que leen WhatsApp, Instagram, Facebook y Google, que no ejecutan
// JavaScript: la vista previa de cada evento y de cada novedad, robots.txt y
// sitemap.xml.
//
// La pagina de un evento se arma en el navegador, asi que sin esto todos los
// enlaces compartidos salian como "Evento — Champion Sport Events". Aqui el
// servidor escribe en el <head> el titulo, la fecha, el lugar y la imagen de
// ese evento; el resto del HTML llega igual que siempre.
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');
const config = require('./config');
const { serveStatic } = require('./static');
const { leerPagina } = require('./paginas');
const rutas = require('./rutas');
const { tamanoDeEquipo } = require('./utils/categories');
const { inscripcionesCerradas } = require('./utils/fechas');
const { enlaceDeRed } = require('./utils/ajustes');

const SITIO = 'Champion Sport Events';
// Sin imagen propia, el icono de la marca (cuadrado: tarjeta pequeña). Las paginas
// fijas llevan una foto real: con el icono, WhatsApp mostraba un cuadrito.
const IMAGEN_MARCA = 'images/icono-512.png';
const IMAGEN_PORTADA = 'images/compartir/portada.jpg';

const eventoPorId = db.prepare(
  `SELECT id, title, description, location, starts_at, ends_at, image_url, status, time_confirmed,
          registration_open, inscripciones_hasta, price_cents, currency, organizer_id, capacity,
          (SELECT COALESCE(SUM(spots), 0) FROM registrations r WHERE r.event_id = events.id AND r.status = 'paid') AS pagados
   FROM events WHERE id = ? AND status != 'draft'`
);
const novedadPorId = db.prepare(
  "SELECT id, title, excerpt, body, image_url, created_at FROM posts WHERE id = ? AND status = 'published'"
);
const eventosPublicos = db.prepare("SELECT id FROM events WHERE status = 'published' ORDER BY starts_at");
const novedadesPublicas = db.prepare("SELECT id FROM posts WHERE status = 'published' ORDER BY created_at DESC");

// WhatsApp no siempre muestra la vista previa si la imagen es .webp. Las
// fotos del sitio (images/<nombre>.webp) tienen una copia en JPG solo para
// compartir en images/compartir/<nombre>.jpg; si no la hay, va la original.
// Las imagenes por enlace (https://...) quedan como las puso el organizador.
const CARPETA_COMPARTIR = path.join(__dirname, '..', 'public', 'images', 'compartir');
function imagenParaCompartir(imagen) {
  const m = /^\/?images\/([\w-]+)\.webp$/i.exec(imagen || '');
  if (m && fs.existsSync(path.join(CARPETA_COMPARTIR, `${m[1]}.jpg`))) return `images/compartir/${m[1]}.jpg`;
  return imagen;
}

const BASE = config.appUrl.replace(/\/+$/, '');
const absoluta = (ruta) => (/^https:\/\//i.test(ruta) ? ruta : `${BASE}/${String(ruta).replace(/^\/+/, '')}`);

function escaparHtml(texto) {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Una o dos frases: lo que cabe debajo del titulo en la vista previa.
function recortar(texto, largo = 160) {
  const limpio = String(texto || '').replace(/\s+/g, ' ').trim();
  if (limpio.length <= largo) return limpio;
  return `${limpio.slice(0, largo - 1).replace(/\s+\S*$/, '')}…`;
}

// La fecha en hora de Colombia, que es donde son los eventos.
const formatoFecha = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota',
});
const formatoHora = new Intl.DateTimeFormat('es-CO', {
  hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota',
});

function datosEvento(id) {
  const e = eventoPorId.get(id);
  if (!e) return null;
  const inicio = new Date(e.starts_at);
  const cuando = e.time_confirmed === 0
    ? `${formatoFecha.format(inicio)} · hora por confirmar`
    : `${formatoFecha.format(inicio)}, ${formatoHora.format(inicio)}${e.ends_at ? ` a ${formatoHora.format(new Date(e.ends_at))}` : ''}`;
  const partes = [cuando, e.location].filter(Boolean).join(' · ');
  const url = `${BASE}${rutas.rutaDe('event.html', e.id)}`;
  // Un cancelado ya no se anuncia: el enlace viejo se comparte sin nombre ni afiche.
  if (e.status === 'cancelled') {
    return { titulo: 'Evento no disponible', descripcion: `Este evento ya no está disponible. Mira las próximas fechas en ${SITIO}.`, imagen: IMAGEN_PORTADA, url };
  }
  return {
    titulo: e.title,
    descripcion: recortar(e.description ? `${partes}. ${e.description}` : `${partes}. Inscríbete en ${SITIO}.`),
    imagen: e.image_url,
    url,
    estructurado: eventoEstructurado(e, url),
  };
}

// Colombia no cambia de hora: siempre UTC-5.
const COLOMBIA_MS = 5 * 60 * 60_000;

// Datos estructurados de schema.org/Event: con esto Google puede mostrar el
// evento con su fecha y su lugar en los resultados y en su buscador de
// eventos. Solo datos reales del evento: sin hora confirmada va solo el dia,
// y el precio solo si las inscripciones estan abiertas (28 de octubre).
// "Pista atlética Simón Bolívar, Saravena, Arauca": el lugar, la ciudad y el
// departamento, que es como los pide Google. Si no viene asi, va entero.
function direccionDe(lugar) {
  const partes = String(lugar || 'Por confirmar').split(',').map((p) => p.trim()).filter(Boolean);
  if (partes.length < 2) return { '@type': 'PostalAddress', addressLocality: partes[0], addressCountry: 'CO' };
  return {
    '@type': 'PostalAddress',
    ...(partes.length > 2 ? { streetAddress: partes.slice(0, -2).join(', ') } : {}),
    addressLocality: partes.at(-2),
    addressRegion: partes.at(-1),
    addressCountry: 'CO',
  };
}

function eventoEstructurado(e, url) {
  const local = new Date(Date.parse(e.starts_at) - COLOMBIA_MS).toISOString();
  const dato = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: e.title,
    startDate: e.time_confirmed === 0 ? local.slice(0, 10) : `${local.slice(0, 19)}-05:00`,
    ...(e.ends_at && e.time_confirmed !== 0
      ? { endDate: `${new Date(Date.parse(e.ends_at) - COLOMBIA_MS).toISOString().slice(0, 19)}-05:00` }
      : {}),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: e.location || 'Por confirmar',
      address: direccionDe(e.location),
    },
    organizer: { '@type': 'Organization', name: SITIO, url: `${BASE}/` },
    url,
  };
  if (e.description) dato.description = e.description;
  if (e.image_url) dato.image = [absoluta(imagenParaCompartir(e.image_url))];
  if (e.registration_open === 1 && !inscripcionesCerradas(e)) {
    dato.offers = {
      '@type': 'Offer',
      price: String(Math.round((e.price_cents * (tamanoDeEquipo(e) || 1)) / 100)),
      priceCurrency: String(e.currency || 'cop').toUpperCase(),
      availability: e.capacity && e.pagados >= e.capacity ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock',
      url,
    };
  }
  return dato;
}

// Un bloque de datos para buscadores. No se ejecuta (no es JavaScript), y un
// "<" del titulo va escapado para que nada pueda cerrar la etiqueta.
function bloqueEstructurado(dato) {
  const json = JSON.stringify(dato).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}

function datosNovedad(id) {
  const p = novedadPorId.get(id);
  if (!p) return null;
  return {
    titulo: p.title,
    descripcion: recortar(p.excerpt || p.body),
    imagen: p.image_url,
    url: `${BASE}${rutas.rutaDe('post.html', p.id)}`,
    tipo: 'article',
  };
}

// Cambia el <title> y las etiquetas de descripcion del HTML de la pagina.
// Siempre con una funcion como reemplazo: un "$&" en el titulo de un evento
// no debe interpretarse como patron.
function conVistaPrevia(html, { titulo, descripcion, imagen, url, tipo = 'website', estructurado = null }) {
  const img = imagen ? absoluta(imagenParaCompartir(imagen)) : absoluta(IMAGEN_MARCA);
  const etiquetas = [
    `<meta name="description" content="${escaparHtml(descripcion)}">`,
    `<meta property="og:type" content="${tipo}">`,
    `<meta property="og:site_name" content="${SITIO}">`,
    `<meta property="og:locale" content="es_CO">`,
    `<meta property="og:title" content="${escaparHtml(titulo)}">`,
    `<meta property="og:description" content="${escaparHtml(descripcion)}">`,
    `<meta property="og:url" content="${escaparHtml(url)}">`,
    `<meta property="og:image" content="${escaparHtml(img)}">`,
    `<meta name="twitter:card" content="${imagen ? 'summary_large_image' : 'summary'}">`,
    `<link rel="canonical" href="${escaparHtml(url)}">`,
  ].join('\n  ');
  return html
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escaparHtml(titulo)} — ${SITIO}</title>`)
    .replace(/^[ \t]*<meta (?:property="og:[^"]*"|name="twitter:[^"]*")[^>]*>\r?\n/gm, () => '')
    .replace(/<meta name="description"[^>]*>/, () => etiquetas)
    .replace('</head>', () => (estructurado ? `  ${bloqueEstructurado(estructurado)}\n</head>` : '</head>'));
}

// Quienes somos, para Google: el nombre, el logo y las redes oficiales. Van solo en la
// portada, que es la pagina de la organizacion.
function organizacionEstructurada() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITIO,
    url: `${BASE}/`,
    logo: absoluta(IMAGEN_MARCA),
    sameAs: ['instagram', 'facebook', 'tiktok'].map(enlaceDeRed).filter(Boolean),
  };
}

// Las paginas publicas fijas ya traen su titulo y descripcion; solo les falta
// la imagen y la direccion, que tienen que ser absolutas. La canonica le dice
// a Google cual es la direccion oficial de la pagina.
function conImagenDeMarca(html, url, { estructurado = null } = {}) {
  const etiquetas = [
    `<meta property="og:url" content="${escaparHtml(url)}">`,
    `<link rel="canonical" href="${escaparHtml(url)}">`,
    `<meta property="og:image" content="${escaparHtml(absoluta(IMAGEN_PORTADA))}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
  ].join('\n  ');
  return html
    .replace(/(<meta property="og:description"[^>]*>)/, (etiqueta) => `${etiqueta}\n  ${etiquetas}`)
    .replace('</head>', () => (estructurado ? `  ${bloqueEstructurado(estructurado)}\n</head>` : '</head>'));
}

// Las paginas que se comparten: las publicas fijas llevan la imagen de la
// marca; un evento y una novedad, su titulo, descripcion e imagen.
const DATOS_DE = {
  'event.html': datosEvento,
  'post.html': datosNovedad,
};
const FIJAS = new Set(['home.html', 'events.html', 'novedades.html', 'organizadores.html', 'quejas.html']);

// La pagina con sus partes compartidas (server/paginas.js) y despues la
// vista previa.
function responderHtml(req, res, archivo, transformar, estado = 200) {
  leerPagina(archivo, (err, html) => {
    if (err) {
      serveStatic(req, res, archivo);
      return;
    }
    res.writeHead(estado, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(transformar(html));
  });
}

// true si la peticion era una de las paginas que se comparten y ya se
// respondio; false para que siga al servidor de archivos. pagina viene de
// server/rutas.js: { archivo, id }.
function servirConVistaPrevia(req, res, pathname, pagina) {
  const archivo = `/${pagina.archivo}`;
  if (FIJAS.has(pagina.archivo)) {
    const estructurado = pagina.archivo === 'home.html' ? organizacionEstructurada() : null;
    responderHtml(req, res, archivo, (html) => conImagenDeMarca(html, `${BASE}${pathname}`, { estructurado }));
    return true;
  }
  const datosDe = DATOS_DE[pagina.archivo];
  const datos = datosDe && pagina.id ? datosDe(pagina.id) : null;
  // Sin datos (no existe o no es publico), la misma pagina con 404: ella muestra
  // "no encontrado" y los buscadores no la guardan.
  if (datosDe && !datos) {
    responderHtml(req, res, archivo, (html) => html, 404);
    return true;
  }
  if (!datos) return false;
  responderHtml(req, res, archivo, (html) => conVistaPrevia(html, datos));
  return true;
}

// --- Buscadores --------------------------------------------------------------

// Las paginas privadas (paneles, cuenta, pagos) no tienen nada que indexar.
function robots(res) {
  const texto = [
    'User-agent: *',
    'Disallow: /api/',
    'Disallow: /mi-cuenta',
    'Disallow: /panel',
    'Disallow: /admin',
    'Disallow: /inscritos/',
    'Disallow: /pago/',
    'Disallow: /patrocinadores/',
    'Disallow: /recuperar',
    '',
    `Sitemap: ${BASE}/sitemap.xml`,
    '',
  ].join('\n');
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  res.end(texto);
}

const escaparXml = (t) => escaparHtml(t);

// Las paginas publicas fijas, cada evento publicado y cada novedad.
function sitemap(res) {
  const urls = [
    { loc: `${BASE}/` },
    { loc: `${BASE}/eventos` },
    { loc: `${BASE}/novedades` },
    { loc: `${BASE}/organizadores` },
    ...eventosPublicos.all().map((e) => ({ loc: `${BASE}${rutas.rutaDe('event.html', e.id)}` })),
    ...novedadesPublicas.all().map((p) => ({ loc: `${BASE}${rutas.rutaDe('post.html', p.id)}` })),
    { loc: `${BASE}/privacidad` },
    { loc: `${BASE}/terminos` },
    { loc: `${BASE}/quejas` },
  ];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => `  <url><loc>${escaparXml(u.loc)}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  res.end(xml);
}

module.exports = { servirConVistaPrevia, robots, sitemap, conVistaPrevia };
