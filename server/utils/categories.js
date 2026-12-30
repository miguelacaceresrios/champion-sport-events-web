// Categorias de competencia de cada organizador.
//
// Las arma en su panel (public/js/categorias.js), las asigna a sus eventos y
// quien se inscribe a uno de esos eventos elige la suya. Se guardan como un
// documento JSON por organizador (tabla organizer_categories): el editor manda
// el documento entero en cada cambio y aqui se reconstruye campo por campo,
// con los mismos topes que public/js/categorias-store.js. Si cambian alla,
// cambiar aqui.
//
// Forma del documento:
//   {
//     version: 1,
//     categories: [{
//       id, name, description, color, mode, team_size,
//       men, women,   (regla opcional de composicion del equipo o la pareja)
//       subcategories: [{ id, name, branch, age_min, age_max, capacity }]
//     }],
//     assignments: { "<id de evento>": ["<id de categoria>", ...] },
//     updated_at
//   }
const crypto = require('node:crypto');
const db = require('../db');

const VERSION = 1;
const MAX_CATEGORIAS = 80;
const MAX_SUBCATEGORIAS = 120;
const MAX_NOMBRE = 80;
const MAX_DESCRIPCION = 300;
const MAX_EQUIPO = 60;

const COLORES = ['azul', 'verde', 'ambar', 'rojo', 'morado', 'turquesa', 'rosa', 'gris'];
const RAMAS = { abierta: 'Abierta', femenina: 'Femenina', masculina: 'Masculina', mixta: 'Mixta' };
const MODALIDADES = { individual: 'Individual', parejas: 'Parejas', equipos: 'Equipos' };

// Un checkout a medias tambien ocupa cupo, pero solo por un rato (igual que
// en payments.js).
const RESERVATION_WINDOW = '-30 minutes';
// Un pago que Mercado Pago tiene en proceso (PSE, transferencia o una tarjeta
// en revision) puede aprobarse despues: mientras tanto la inscripcion guarda
// su cupo aunque pasen los 30 minutos (D52). EN_PROCESO_SQL va dentro de las
// consultas que cuentan cupos y equipos.
const MP_EN_PROCESO = ['pending', 'in_process', 'authorized'];
const EN_PROCESO_SQL = `(${MP_EN_PROCESO.map((s) => `'${s}'`).join(', ')})`;

const ID_RE = /^(cat|sub)_[a-z0-9]{6,40}$/;

function nuevoId(prefijo) {
  return `${prefijo}_${crypto.randomBytes(8).toString('hex')}`;
}

function texto(valor, max) {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ').slice(0, max) : '';
}

// Entero en rango o null. Un campo vacio es "sin limite", no cero.
function entero(valor, min, max) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

// Los ids los pone el navegador. Uno con mala forma o repetido se cambia por
// uno nuevo: dos subcategorias con el mismo id mezclarian sus inscritos.
function idValido(valor, prefijo, usados) {
  const id = typeof valor === 'string' && ID_RE.test(valor) && valor.startsWith(`${prefijo}_`) && !usados.has(valor)
    ? valor
    : nuevoId(prefijo);
  usados.add(id);
  return id;
}

function limpiarSub(sub, usados) {
  const s = sub && typeof sub === 'object' ? sub : {};
  return {
    id: idValido(s.id, 'sub', usados),
    name: texto(s.name, MAX_NOMBRE),
    // Object.hasOwn y no RAMAS[x]: con "constructor" o "__proto__" la
    // busqueda encontraba algo del prototipo y el valor se guardaba tal cual.
    branch: Object.hasOwn(RAMAS, s.branch) ? s.branch : 'abierta',
    age_min: entero(s.age_min, 0, 120),
    age_max: entero(s.age_max, 0, 120),
    capacity: entero(s.capacity, 1, 100000),
  };
}

function limpiarCategoria(cat, indice, usados) {
  const c = cat && typeof cat === 'object' ? cat : {};
  const subs = Array.isArray(c.subcategories) ? c.subcategories.slice(0, MAX_SUBCATEGORIAS) : [];
  return {
    id: idValido(c.id, 'cat', usados),
    name: texto(c.name, MAX_NOMBRE),
    description: texto(c.description, MAX_DESCRIPCION),
    color: COLORES.includes(c.color) ? c.color : COLORES[indice % COLORES.length],
    mode: Object.hasOwn(MODALIDADES, c.mode) ? c.mode : 'individual',
    team_size: entero(c.team_size, 2, 50) || 4,
    // "3 hombres y 2 mujeres": se muestra en la sala y en la lista del
    // organizador, sin bloquear a nadie. null = sin regla.
    men: entero(c.men, 0, 50),
    women: entero(c.women, 0, 50),
    subcategories: subs.map((s) => limpiarSub(s, usados)),
  };
}

// eventosPropios: ids (texto) de los eventos del organizador. Una asignacion a
// un evento ajeno se descarta: si no, cualquiera podia colgarle sus categorias
// al formulario de inscripcion de otro.
function normalizar(datos, { eventosPropios = null } = {}) {
  const d = datos && typeof datos === 'object' ? datos : {};
  const usados = new Set();
  const categories = (Array.isArray(d.categories) ? d.categories : [])
    .slice(0, MAX_CATEGORIAS)
    .map((c, i) => limpiarCategoria(c, i, usados));
  const ids = new Set(categories.map((c) => c.id));
  const assignments = {};
  if (d.assignments && typeof d.assignments === 'object') {
    for (const [evento, lista] of Object.entries(d.assignments)) {
      if (!/^\d+$/.test(evento) || !Array.isArray(lista)) continue;
      if (eventosPropios && !eventosPropios.has(evento)) continue;
      const validos = [...new Set(lista.filter((id) => ids.has(id)))];
      if (validos.length) assignments[evento] = validos;
    }
  }
  return {
    version: VERSION,
    categories,
    assignments,
    updated_at: typeof d.updated_at === 'string' ? d.updated_at.slice(0, 40) : null,
  };
}

const selectDoc = db.prepare('SELECT data FROM organizer_categories WHERE organizer_id = ?');
const upsertDoc = db.prepare(
  `INSERT INTO organizer_categories (organizer_id, data, updated_at)
   VALUES (?, ?, datetime('now'))
   ON CONFLICT(organizer_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
);
// n son personas y equipos son equipos distintos: en una categoria por
// equipos el cupo cuenta equipos. Los "pagados" no cuentan los pagos a medias: son
// lo que se le muestra al publico, igual que el cupo del evento (D78).
const countTaken = db.prepare(
  `SELECT division_id, COUNT(*) AS n, COUNT(DISTINCT team_id) AS equipos,
          COUNT(CASE WHEN status = 'paid' THEN 1 END) AS n_pagados,
          COUNT(DISTINCT CASE WHEN status = 'paid' THEN team_id END) AS equipos_pagados
   FROM registrations
   WHERE event_id = ? AND division_id IS NOT NULL AND user_id != ?
     AND (status = 'paid' OR (status = 'pending' AND (created_at > datetime('now', ?) OR mp_status IN ${EN_PROCESO_SQL})))
   GROUP BY division_id`
);

function loadDoc(organizerId) {
  const row = selectDoc.get(organizerId);
  if (!row) return normalizar(null);
  try {
    return normalizar(JSON.parse(row.data));
  } catch {
    return normalizar(null);
  }
}

function saveDoc(organizerId, doc) {
  upsertDoc.run(organizerId, JSON.stringify(doc));
}

// Lo que ve quien se inscribe: las categorias asignadas al evento, con sus
// subcategorias y cuantos cupos van tomados en cada una. Las que no tienen
// nombre son borradores del organizador y no salen.
// La regla de composicion de la categoria a la que pertenece una division
// (la categoria misma o una de sus subcategorias), o null si no tiene.
function compositionRule(organizerId, divisionId) {
  if (!divisionId) return null;
  const cat = loadDoc(organizerId).categories.find((c) => c.id === divisionId || c.subcategories.some((s) => s.id === divisionId));
  if (!cat || cat.mode === 'individual' || (cat.men === null && cat.women === null)) return null;
  return { men: cat.men, women: cat.women };
}

// Si todo el evento es por equipos del mismo tamaño, ese tamaño: el precio que
// se muestra es el de la plaza completa, que paga el capitan (D67). Si no, null.
function tamanoDeEquipo(event) {
  const cats = eventDivisions(event);
  if (!cats.length || cats.some((c) => c.mode === 'individual')) return null;
  const tamanos = new Set(cats.map((c) => (c.mode === 'parejas' ? 2 : c.team_size)));
  return tamanos.size === 1 ? [...tamanos][0] : null;
}

function eventDivisions(event, { excludeUserId = 0 } = {}) {
  const doc = loadDoc(event.organizer_id);
  const ids = doc.assignments[String(event.id)] || [];
  const filas = new Map(countTaken.all(event.id, excludeUserId, RESERVATION_WINDOW).map((r) => [r.division_id, r]));
  const tomados = (id, mode) => {
    const fila = filas.get(id);
    if (!fila) return 0;
    return mode === 'individual' ? fila.n : fila.equipos;
  };
  const pagados = (id, mode) => {
    const fila = filas.get(id);
    if (!fila) return 0;
    return mode === 'individual' ? fila.n_pagados : fila.equipos_pagados;
  };
  return ids
    .map((id) => doc.categories.find((c) => c.id === id))
    .filter((c) => c && c.name)
    .map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      mode: c.mode,
      team_size: c.team_size,
      men: c.men,
      women: c.women,
      taken: tomados(c.id, c.mode),
      subcategories: c.subcategories
        .filter((s) => s.name)
        .map((s) => ({ ...s, taken: tomados(s.id, c.mode), pagados: pagados(s.id, c.mode) })),
    }));
}

// La opcion que eligio la persona: una subcategoria o, si la categoria no
// tiene subcategorias, la categoria entera.
function resolveDivision(divisions, id) {
  if (typeof id !== 'string' || !id) return null;
  for (const cat of divisions) {
    if (!cat.subcategories.length && cat.id === id) {
      return { id: cat.id, label: cat.name, mode: cat.mode, team_size: cat.team_size, capacity: null, taken: cat.taken };
    }
    const sub = cat.subcategories.find((s) => s.id === id);
    if (sub) {
      return {
        id: sub.id, label: `${cat.name} · ${sub.name}`, mode: cat.mode, team_size: cat.team_size, capacity: sub.capacity, taken: sub.taken,
        age_min: sub.age_min ?? null, age_max: sub.age_max ?? null,
      };
    }
  }
  return null;
}

// La edad que alguien tiene el dia del evento, en hora de Colombia (UTC-5,
// sin cambio de hora): un evento a las 7 p. m. del 12 de diciembre ya es 13
// en UTC, y un cumpleanos del 13 no cuenta todavia.
function edadEl(birthDate, iso) {
  const [a, m, d] = String(birthDate).split('-').map(Number);
  const dia = new Date(Date.parse(iso) - 5 * 3_600_000);
  let edad = dia.getUTCFullYear() - a;
  if (dia.getUTCMonth() + 1 < m || (dia.getUTCMonth() + 1 === m && dia.getUTCDate() < d)) edad -= 1;
  return edad;
}

// "de 15 a 17 años", "de 18 años o más", "hasta 17 años".
function rangoDeEdad({ age_min: min, age_max: max }) {
  if (min != null && max != null) return `de ${min} a ${max} años`;
  if (min != null) return `de ${min} años o más`;
  return `hasta ${max} años`;
}

// Nombre de equipo o pareja: texto libre corto, sin saltos de linea.
function cleanTeamName(valor) {
  return texto(valor, MAX_EQUIPO + 1);
}

module.exports = {
  tamanoDeEquipo,
  MAX_EQUIPO,
  RESERVATION_WINDOW,
  MP_EN_PROCESO,
  EN_PROCESO_SQL,
  normalizar,
  loadDoc,
  saveDoc,
  eventDivisions,
  compositionRule,
  resolveDivision,
  cleanTeamName,
  edadEl,
  rangoDeEdad,
};
