// El contenido real de Champion, en un solo lugar: el proximo evento (12 Horas
// Running), el festival ya realizado, la categoria Open y la nota del
// festival, con los datos que dio la organizacion y nada inventado. Lo que no
// se sabe todavia (lugar y precio de 12 Horas Running) queda "por confirmar"
// y sus inscripciones cerradas.
//
// Lo usan dos comandos:
// - npm run contenido (cargar-contenido.js): en produccion, a nombre de una
//   cuenta de organizador que ya exista. No crea cuentas.
// - npm run seed (seed-test-users.js): en desarrollo, a nombre de la cuenta de
//   prueba del organizador.
const db = require('../db');
const { loadDoc, saveDoc, normalizar } = require('../utils/categories');

// Mismo formato que datetime('now') de SQLite.
const sqlDate = (iso) => new Date(iso).toISOString().replace('T', ' ').slice(0, 19);

// Foto real de la edicion 2026 (public/images).
const FESTIVAL_PHOTO = 'images/festival-2026.webp';

// La categoria de 12 Horas Running: equipos de 5 (3 hombres y 2 mujeres, como dice el
// afiche), 30 equipos. El cupo de la subcategoria cuenta equipos. Azul, el
// color de la marca: el dueño no quiere amarillos.
const CAT_OPEN = {
  id: 'cat_run12open', name: 'Open', description: 'Equipos de 5: 3 hombres y 2 mujeres, por relevos.', color: 'azul',
  mode: 'equipos', team_size: 5, men: 3, women: 2,
  subcategories: [
    { id: 'sub_run12mixtos', name: 'Equipos mixtos', branch: 'mixta', age_min: null, age_max: null, capacity: 30 },
  ],
};

// Los eventos, con lo que se sabe. 12 Horas Running va de 7:00 p. m. a
// 7:00 a. m. (lo dio el dueño). La hora del festival no se sabe: se guarda al
// mediodia y con time_confirmed = 0 la web dice "Hora por confirmar".
const EVENTS = [
  {
    key: 'run12',
    title: '12 Horas Running',
    category: 'running',
    // Sabado 12 de diciembre, 7:00 p. m. en Colombia (UTC-5).
    starts_at: '2026-12-13T00:00:00.000Z',
    time_confirmed: 1,
    location: 'Lugar por confirmar',
    capacity: 150,
    price_cents: 0,
    // Anunciado: el precio y la apertura de inscripciones vienen despues.
    registration_open: 0,
    // El logo 2026 del evento (original en media-original/).
    image_url: 'images/12-horas-running-2026.webp',
    includes: null,
    description: 'Doce horas de carrera por relevos, de 7:00 p. m. del sábado a 7:00 a. m. del domingo. Equipos de 5 atletas: en la pista corre uno a la vez y gana el equipo que sume más kilómetros. 30 equipos, 150 atletas en total.',
    created_at: '2026-10-01T15:00:00.000Z',
  },
  {
    key: 'fest25',
    title: 'Champion Fitness Festival 2026',
    category: 'funcional',
    starts_at: '2026-10-04T17:00:00.000Z',
    time_confirmed: 0,
    location: 'Saravena, Arauca',
    capacity: null,
    price_cents: 0,
    registration_open: 0,
    image_url: FESTIVAL_PHOTO,
    includes: 'Kit de atleta\nHidratación',
    description: 'La primera carrera híbrida de la región, con 100 atletas.',
    created_at: '2026-08-15T15:00:00.000Z',
  },
];

const POSTS = [
  {
    title: 'Así fue el Champion Fitness Festival 2026',
    excerpt: 'La primera carrera híbrida de la región reunió a 100 atletas.',
    body: 'El 4 de octubre corrimos la primera carrera híbrida de la región, con 100 atletas. Cada uno recibió su kit de atleta e hidratación.\n\nLo que sigue es 12 Horas Running: doce horas de relevos por equipos, el sábado 12 de diciembre.',
    image_url: FESTIVAL_PHOTO,
    created_at: '2026-10-06T15:00:00.000Z',
  },
];

const findEvent = db.prepare('SELECT id FROM events WHERE organizer_id = ? AND title = ?');
const findPost = db.prepare('SELECT id FROM posts WHERE author_id = ? AND title = ?');
const ownEvents = db.prepare('SELECT id FROM events WHERE organizer_id = ?');
const insertEvent = db.prepare(
  `INSERT INTO events (organizer_id, title, description, location, starts_at, price_cents, currency, capacity, category,
                       status, image_url, includes, registration_open, time_confirmed, created_at)
   VALUES (@organizer_id, @title, @description, @location, @starts_at, @price_cents, 'cop', @capacity, @category,
           'published', @image_url, @includes, @registration_open, @time_confirmed, @created_at)`
);
const insertPost = db.prepare(
  `INSERT INTO posts (author_id, title, excerpt, body, image_url, status, created_at)
   VALUES (@author_id, @title, @excerpt, @body, @image_url, 'published', @created_at)`
);

// Carga el contenido a nombre de organizerId. Lo que ya existe (mismo titulo
// y mismo dueño) no se repite ni se pisa: si el organizador ya lo edito, sus
// cambios se quedan. Devuelve que se creo y que ya estaba.
const cargarContenidoReal = db.transaction((organizerId) => {
  const creados = [];
  const yaEstaban = [];

  const eventIds = {};
  for (const { key, created_at: creado, ...ev } of EVENTS) {
    const existe = findEvent.get(organizerId, ev.title);
    if (existe) {
      eventIds[key] = existe.id;
      yaEstaban.push(`evento «${ev.title}»`);
    } else {
      eventIds[key] = insertEvent.run({ ...ev, organizer_id: organizerId, created_at: sqlDate(creado) }).lastInsertRowid;
      creados.push(`evento «${ev.title}»`);
    }
  }

  // La categoria Open, asignada a 12 Horas Running, sin tocar las demas
  // categorias que el organizador ya tenga.
  const doc = loadDoc(organizerId);
  let open = doc.categories.find((c) => c.id === CAT_OPEN.id || c.name === CAT_OPEN.name);
  if (open) {
    yaEstaban.push(`categoría «${CAT_OPEN.name}»`);
  } else {
    open = CAT_OPEN;
    doc.categories.push(CAT_OPEN);
    creados.push(`categoría «${CAT_OPEN.name}»`);
  }
  const run12 = String(eventIds.run12);
  doc.assignments[run12] = [...new Set([...(doc.assignments[run12] || []), open.id])];
  const propios = new Set(ownEvents.all(organizerId).map((e) => String(e.id)));
  saveDoc(organizerId, normalizar({ ...doc, updated_at: new Date().toISOString() }, { eventosPropios: propios }));

  for (const post of POSTS) {
    if (findPost.get(organizerId, post.title)) {
      yaEstaban.push(`novedad «${post.title}»`);
    } else {
      insertPost.run({ ...post, author_id: organizerId, created_at: sqlDate(post.created_at) });
      creados.push(`novedad «${post.title}»`);
    }
  }

  return { creados, yaEstaban };
});

module.exports = { cargarContenidoReal, sqlDate, EVENTS, POSTS };
