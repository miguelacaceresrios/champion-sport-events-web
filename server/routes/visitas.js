// Cuantas visitas tiene la web y de donde llegan (D79). Es una suma por dia, pagina y
// origen: sin cookies, sin IP y sin nada que diga quien entro, asi que no hay que
// pedir permiso ni cargar scripts de otros. La cuenta la manda js/nav.js una vez por
// pagina en cada visita; quien organiza no se cuenta a si mismo.
const db = require('../db');
const { readJsonBody } = require('../utils/http');
const { rateLimit } = require('../utils/rateLimit');
const { diaEnColombia } = require('../utils/fechas');

const sumar = db.prepare(
  `INSERT INTO visitas (dia, ruta, origen, n) VALUES (?, ?, ?, 1)
   ON CONFLICT(dia, ruta, origen) DO UPDATE SET n = n + 1`
);
const eventoPublico = db.prepare("SELECT title FROM events WHERE id = ? AND status = 'published'");
const novedadPublica = db.prepare("SELECT title FROM posts WHERE id = ? AND status = 'published'");
const desde = db.prepare('SELECT dia, ruta, origen, n FROM visitas WHERE dia >= ? ORDER BY dia');
const delEvento = db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM visitas WHERE ruta = ? AND dia >= ?');
const primerDia = db.prepare('SELECT MIN(dia) AS dia FROM visitas');
// Quien empezo a inscribirse por su cuenta (no lo agrego la organizacion, no es un
// integrante) desde un dia, y cuantos de esos pagaron. Las fechas de la base van en
// UTC: la medianoche de Colombia son las 5 a. m.
const inscripcionesDesde = db.prepare(
  `SELECT COUNT(*) AS empezaron, COALESCE(SUM(r.status = 'paid'), 0) AS pagaron
   FROM registrations r LEFT JOIN teams t ON t.id = r.team_id
   WHERE r.created_at >= @desde AND r.registrado_por IS NULL AND (r.team_id IS NULL OR t.captain_id = r.user_id)`
);

const FIJAS = { '/': 'Portada', '/eventos': 'Eventos', '/novedades': 'Novedades', '/organizadores': 'Organizadores' };
const DIAS = 30;
const ORIGENES = [
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)google\.[a-z.]+$/, 'Google'],
];

// Los enlaces que se comparten desde el panel dicen de donde son (D82): WhatsApp no
// manda de que sitio viene, y sin esto todo salia como "Directo".
const ENLACES = {
  whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok',
  afiche: 'Afiche', correo: 'Correo', compartido: 'Compartido',
};

// Solo un nombre de la lista: lo que manda el navegador no se guarda tal cual.
function origenDe(referente, enlace) {
  if (typeof enlace === 'string' && Object.hasOwn(ENLACES, enlace)) return ENLACES[enlace];
  const host = typeof referente === 'string' ? referente.trim().toLowerCase() : '';
  if (!host) return 'Directo';
  return ORIGENES.find(([patron]) => patron.test(host))?.[1] || 'Otro';
}

// El nombre de una pagina publica, o null si no es una que se cuente.
function nombreDe(ruta) {
  if (typeof ruta !== 'string') return null;
  if (FIJAS[ruta]) return FIJAS[ruta];
  const m = /^\/(eventos|novedades)\/([1-9]\d{0,9})$/.exec(ruta);
  if (!m) return null;
  return (m[1] === 'eventos' ? eventoPublico : novedadPublica).get(Number(m[2]))?.title || null;
}

async function contar(req, res, ctx) {
  const { ruta, referente, origen } = await readJsonBody(req);
  const organiza = ctx.user && ctx.user.role !== 'cliente';
  if (!organiza && nombreDe(ruta)) sumar.run(diaEnColombia(), ruta, origenDe(referente, origen));
  // Sin cuerpo: nadie lo lee, y sin leerlo el navegador deja la peticion abierta.
  res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
}

const haceDias = (n) => diaEnColombia(new Date(Date.now() - n * 86400000));
const sumarDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

// El dia en que se empezo a contar (D79): antes no hay datos, y mostrar esos dias en
// cero hacia creer que nadie habia entrado (D84).
const empiezaAContar = () => primerDia.get().dia || null;
const ordenar = (mapa, tope) => [...mapa].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, tope);

// Para Admin > Resumen: los ultimos 30 dias, o desde que se empezo a contar si es
// mas reciente, con los dias sin visitas en cero. Y el recorrido (D84): cuantas veces
// se llego a la portada, a la lista de eventos, a la pagina de un evento, y cuantos
// empezaron a inscribirse y pagaron en esos dias.
function resumenDeVisitas() {
  const contando = empiezaAContar();
  if (!contando) return { total: 0, desde: null, contando_desde: null, serie: [], origenes: [], paginas: [], recorrido: null };
  const hace30 = haceDias(DIAS - 1);
  const inicio = contando > hace30 ? contando : hace30;
  const porDia = new Map(Array.from({ length: diasEntre(inicio, haceDias(0)) + 1 }, (_, i) => [sumarDias(inicio, i), 0]));
  const porOrigen = new Map();
  const porPagina = new Map();
  const porEvento = new Map();
  let portada = 0;
  let lista = 0;
  for (const { dia, ruta, origen, n } of desde.all(inicio)) {
    porDia.set(dia, (porDia.get(dia) || 0) + n);
    porOrigen.set(origen, (porOrigen.get(origen) || 0) + n);
    if (ruta === '/') portada += n;
    if (ruta === '/eventos') lista += n;
    // Una pagina que ya no existe no se lista, pero sus visitas siguen en el total.
    const nombre = nombreDe(ruta);
    if (nombre) porPagina.set(nombre, (porPagina.get(nombre) || 0) + n);
    if (nombre && /^\/eventos\/\d+$/.test(ruta)) porEvento.set(nombre, (porEvento.get(nombre) || 0) + n);
  }
  const eventos = ordenar(porEvento, 3);
  const inscripciones = inscripcionesDesde.get({ desde: `${inicio} 05:00:00` });
  return {
    total: [...porDia.values()].reduce((suma, n) => suma + n, 0),
    desde: inicio,
    contando_desde: contando,
    serie: [...porDia].map(([label, value]) => ({ label, value })),
    origenes: ordenar(porOrigen, 6),
    paginas: ordenar(porPagina, 8),
    recorrido: {
      portada,
      lista,
      evento: [...porEvento.values()].reduce((suma, n) => suma + n, 0),
      mas_visto: eventos[0] || null,
      empezaron: inscripciones.empezaron,
      pagaron: inscripciones.pagaron,
    },
  };
}

const visitasDelEvento = (eventoId) => delEvento.get(`/eventos/${eventoId}`, haceDias(DIAS - 1)).n;

function registerRoutes(router) {
  router.post('/api/visita', rateLimit('visita', { max: 600, windowMs: 10 * 60_000 }, contar));
}

module.exports = { registerRoutes, resumenDeVisitas, visitasDelEvento, ENLACES, empiezaAContar };
