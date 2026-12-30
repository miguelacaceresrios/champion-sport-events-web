const path = require('node:path');
const fs = require('node:fs');
const Database = require('better-sqlite3');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// DB_ARCHIVO: solo para las pruebas que trabajan sobre una copia (reparto-smoke).
const db = new Database(process.env.DB_ARCHIVO || path.join(dataDir, 'champion.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
// Lo que se borra (un comprobante, una cuenta, una inscripcion cancelada) se
// sobrescribe con ceros en el archivo. Sin esto los datos personales seguian
// legibles en las paginas libres de la base y en sus copias.
db.pragma('secure_delete = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'cliente' CHECK (role IN ('root', 'cliente', 'empresa')),
    phone TEXT,
    birth_date TEXT,
    gender TEXT,
    city TEXT,
    disabled_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    starts_at TEXT NOT NULL,
    price_cents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'cop',
    capacity INTEGER,
    category TEXT NOT NULL DEFAULT 'otro',
    includes TEXT,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'cancelled')),
    image_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled')),
    amount_cents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'cop',
    stripe_session_id TEXT,
    shirt_size TEXT,
    emergency_name TEXT,
    emergency_phone TEXT,
    medical_notes TEXT,
    waiver_accepted_at TEXT,
    paid_at TEXT,
    proof_filename TEXT,
    proof_mime TEXT,
    proof_data BLOB,
    proof_uploaded_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (event_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    excerpt TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Enlaces de recuperacion de contrasena. Se guarda solo el hash del token:
     una copia de la base no sirve para entrar a ninguna cuenta. */
  CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Categorias de competencia de cada organizador: un documento JSON con sus
     categorias, subcategorias y a que eventos las asigna (ver
     server/utils/categories.js). Antes vivian en el navegador y quien se
     inscribia nunca las veia. */
  CREATE TABLE IF NOT EXISTS organizer_categories (
    organizer_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Equipos (y parejas) como una sala: el capitan lo crea al inscribirse y
     recibe un codigo; sus compañeros entran con ese codigo desde su propia
     cuenta y cada uno paga su entrada. size es el tamaño al crearlo, para
     que un cambio posterior en la categoria no deje equipos pasados de cupo.
     division_id y division_label se copian a la inscripcion de cada
     integrante, igual que el nombre. */
  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    captain_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    division_id TEXT,
    division_label TEXT,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_teams_event ON teams(event_id);
  CREATE INDEX IF NOT EXISTS idx_password_resets_expires ON password_resets(expires_at);
  CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at);
  CREATE INDEX IF NOT EXISTS idx_events_starts_at ON events(starts_at);
  CREATE INDEX IF NOT EXISTS idx_registrations_user ON registrations(user_id);
  CREATE INDEX IF NOT EXISTS idx_registrations_event ON registrations(event_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`);

// Migra bases creadas antes de estas columnas. Tabla y definicion van
// interpoladas (PRAGMA y ALTER no aceptan parametros), asi que aqui solo deben
// entrar literales escritos en este archivo, nunca datos de un usuario.
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (cols.some((c) => c.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  return true;
}

ensureColumn('users', 'phone', 'phone TEXT');
ensureColumn('users', 'birth_date', 'birth_date TEXT');
ensureColumn('users', 'gender', 'gender TEXT');
ensureColumn('users', 'city', 'city TEXT');
ensureColumn('users', 'disabled_at', 'disabled_at TEXT');
ensureColumn('users', 'privacy_accepted_at', 'privacy_accepted_at TEXT');
// Documento de identidad y aceptacion de los terminos (public/terminos.html).
ensureColumn('users', 'document_type', 'document_type TEXT');
ensureColumn('users', 'document_number', 'document_number TEXT');
ensureColumn('users', 'terms_accepted_at', 'terms_accepted_at TEXT');
ensureColumn('events', 'image_url', 'image_url TEXT');
ensureColumn('events', 'category', "category TEXT NOT NULL DEFAULT 'otro'");
ensureColumn('events', 'includes', 'includes TEXT');
// Un evento se puede anunciar antes de tener hora o de abrir inscripciones
// (12 Horas Running): la web dice 'Hora por confirmar' e 'Inscripciones muy pronto'.
ensureColumn('events', 'registration_open', 'registration_open INTEGER NOT NULL DEFAULT 1');
ensureColumn('events', 'time_confirmed', 'time_confirmed INTEGER NOT NULL DEFAULT 1');
// Album de fotos del evento (Google Fotos, Drive...). El QR del panel apunta a
// /fotos/<id>, que redirige aqui: se puede cambiar el album sin reimprimir.
ensureColumn('events', 'photos_url', 'photos_url TEXT');
// Talla por inscripcion: ya no se escribe. Desde el 28 de octubre la talla es
// un dato opcional de la cuenta (users.shirt_size, mas abajo).
ensureColumn('registrations', 'shirt_size', 'shirt_size TEXT');
ensureColumn('registrations', 'emergency_name', 'emergency_name TEXT');
ensureColumn('registrations', 'emergency_phone', 'emergency_phone TEXT');
ensureColumn('registrations', 'medical_notes', 'medical_notes TEXT');
ensureColumn('registrations', 'waiver_accepted_at', 'waiver_accepted_at TEXT');
ensureColumn('registrations', 'paid_at', 'paid_at TEXT');
ensureColumn('registrations', 'proof_filename', 'proof_filename TEXT');
ensureColumn('registrations', 'proof_mime', 'proof_mime TEXT');
ensureColumn('registrations', 'proof_data', 'proof_data BLOB');
ensureColumn('registrations', 'proof_uploaded_at', 'proof_uploaded_at TEXT');
// La categoria que eligio la persona. division_label es una copia del nombre
// al momento de inscribirse: si despues el organizador la renombra o la
// borra, la lista de inscritos sigue diciendo en que se inscribio cada uno.
ensureColumn('registrations', 'division_id', 'division_id TEXT');
ensureColumn('registrations', 'division_label', 'division_label TEXT');
ensureColumn('registrations', 'team_name', 'team_name TEXT');
// El equipo al que pertenece (tabla teams). Las inscripciones por equipo de
// antes de las salas solo tienen team_name: cada una era un equipo entero.
ensureColumn('registrations', 'team_id', 'team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_registrations_team ON registrations(team_id)');

// Entrega de kits el dia del evento: cuando se le entrego a cada inscrito
// (null mientras no lo recoja).
ensureColumn('registrations', 'kit_delivered_at', 'kit_delivered_at TEXT');

// El reglamento de cada evento (un PDF que sube el organizador), dentro de la
// base como los comprobantes: viaja con las copias y no depende de una
// carpeta del servidor. Si el evento tiene reglamento, inscribirse pide
// aceptarlo y la inscripcion guarda cuando (rules_accepted_at).
db.exec(`
  CREATE TABLE IF NOT EXISTS event_rules (
    event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    data BLOB NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
ensureColumn('registrations', 'rules_accepted_at', 'rules_accepted_at TEXT');
// Una novedad que viene de una red (Instagram, TikTok, YouTube) o de la pagina
// de un negocio (D55): la ficha de Novedades abre ese enlace. Su foto, subida
// desde el panel o traida del enlace, vive dentro de la base como la de los
// eventos y se lee en /novedades/<id>/imagen.
ensureColumn('posts', 'link_url', 'link_url TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS post_images (
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
// El cobro de Mercado Pago de cada inscripcion (D49): la preferencia que se
// abrio y el pago que la cubrio. stripe_session_id queda de antes, sin uso.
ensureColumn('registrations', 'mp_preference_id', 'mp_preference_id TEXT');
ensureColumn('registrations', 'mp_payment_id', 'mp_payment_id TEXT');
// El estado del ultimo pago de Mercado Pago de la inscripcion (D52). Mientras
// esta en proceso (PSE, transferencia o tarjeta en revision) guarda el cupo y
// no deja pagar de nuevo.
ensureColumn('registrations', 'mp_status', 'mp_status TEXT');
// Cuantos cupos ocupa la inscripcion (D67): 1 por persona; el capitan que paga
// el equipo completo ocupa todos sus puestos y sus compañeros, ninguno.
ensureColumn('registrations', 'spots', 'spots INTEGER NOT NULL DEFAULT 1');
// Lo que la organizacion quiere repetir en los recordatorios: hora de llegada,
// donde se recoge el kit (D69).
ensureColumn('events', 'recordatorio_nota', 'recordatorio_nota TEXT');
// La poliza deportista opcional de cada equipo (D71): cuanto vale y que cubre en
// el evento (0: no se ofrece), y cuanto se cobro en la inscripcion del capitan.
// amount_cents sigue siendo solo la plaza: el total es la suma de los dos.
ensureColumn('events', 'poliza_cents', 'poliza_cents INTEGER NOT NULL DEFAULT 0');
ensureColumn('events', 'poliza_cubre', 'poliza_cubre TEXT');
ensureColumn('registrations', 'poliza_cents', 'poliza_cents INTEGER NOT NULL DEFAULT 0');
// Cuando salio cada recordatorio por correo (D63): una semana antes y la
// vispera. Marcado, no se vuelve a mandar.
ensureColumn('registrations', 'recordatorio_semana_at', 'recordatorio_semana_at TEXT');
ensureColumn('registrations', 'recordatorio_manana_at', 'recordatorio_manana_at TEXT');
// Hasta que dia se reciben inscripciones (AAAA-MM-DD, vacio: hasta que empiece
// el evento) y si el evento manda recordatorios (D73).
ensureColumn('events', 'inscripciones_hasta', 'inscripciones_hasta TEXT');
ensureColumn('events', 'recordatorios', 'recordatorios INTEGER NOT NULL DEFAULT 1');
// Hasta que hora va el evento (D81), opcional: 12 Horas Running corre de 7 p. m. a
// 7 a. m. del dia siguiente. ISO, como starts_at.
ensureColumn('events', 'ends_at', 'ends_at TEXT');
// Cada persona decide si le llegan los recordatorios, en Mi cuenta > Ajustes (D77).
ensureColumn('users', 'recordatorios', 'recordatorios INTEGER NOT NULL DEFAULT 1');
// Novedades que hacen de aviso (D73): una etiqueta en vez de la fecha, el evento
// al que llevan, el dia despues del cual se esconden y desde cuando van primero
// (la ultima que se puso primero va adelante).
ensureColumn('posts', 'etiqueta', 'etiqueta TEXT');
ensureColumn('posts', 'evento_id', 'evento_id INTEGER REFERENCES events(id) ON DELETE SET NULL');
ensureColumn('posts', 'hasta', 'hasta TEXT');
ensureColumn('posts', 'destacada_at', 'destacada_at TEXT');

// La imagen de un evento cuando el organizador la sube desde el celular o el
// computador (D47), dentro de la base como el reglamento. Llega achicada por
// el navegador (JPEG de hasta 1600 px). Se lee en /eventos/<id>/imagen.
db.exec(`
  CREATE TABLE IF NOT EXISTS event_images (
    event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// De cuando los equipos se podian cambiar con espera (D35): cuando se renombro
// el equipo por ultima vez y cuando se salio o se cambio cada persona. Desde
// D50 el equipo no cambia y nadie las escribe; quedan por los datos de antes.
ensureColumn('teams', 'name_changed_at', 'name_changed_at TEXT');
ensureColumn('registrations', 'team_moved_at', 'team_moved_at TEXT');

// La talla de camiseta es un dato opcional que cada persona agrega en Mi
// cuenta, no una pregunta de cada inscripcion. Al crear la columna se trae
// la de su inscripcion mas reciente, una sola vez: si despues alguien la
// borra, no vuelve.
if (ensureColumn('users', 'shirt_size', 'shirt_size TEXT')) {
  db.exec(`
    UPDATE users SET shirt_size = (
      SELECT r.shirt_size FROM registrations r
      WHERE r.user_id = users.id AND r.shirt_size IS NOT NULL
      ORDER BY r.created_at DESC, r.id DESC LIMIT 1
    )
  `);
}

// Lo que paso en cada equipo despues de armarlo (nombre, salidas, entradas,
// capitania), para que la organizacion lo vea en Inscritos. De la persona se
// guarda solo el id: si borra su cuenta, su nombre no queda aqui.
db.exec(`
  CREATE TABLE IF NOT EXISTS team_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('nombre', 'nuevo', 'entrada', 'salida', 'capitan')),
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_team_changes_team ON team_changes(team_id);
`);

// Quien pide entrar a un equipo con el codigo (D67). No es una inscripcion
// hasta que el capitan la acepta: no ocupa cupo ni cuenta en ninguna lista.
db.exec(`
  CREATE TABLE IF NOT EXISTS team_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emergency_name TEXT NOT NULL,
    emergency_phone TEXT NOT NULL,
    medical_notes TEXT,
    rules_accepted_at TEXT,
    waiver_accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (event_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_team_requests_team ON team_requests(team_id);
`);

// Lo que la organizacion cambia sola, sin tocar el codigo (D69).
db.exec(`
  CREATE TABLE IF NOT EXISTS ajustes (
    clave TEXT PRIMARY KEY,
    valor TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Pedidos de la camiseta oficial de un evento (D66): aparte de la inscripcion.
db.exec(`
  CREATE TABLE IF NOT EXISTS shirt_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    size TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled')),
    mp_preference_id TEXT,
    mp_payment_id TEXT,
    mp_status TEXT,
    paid_at TEXT,
    delivered_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_shirt_orders_event ON shirt_orders(event_id, status);
  CREATE INDEX IF NOT EXISTS idx_shirt_orders_user ON shirt_orders(user_id);
`);

// Los modelos de la camiseta oficial de cada evento (D81). Antes vivian escritos en
// server/utils/camisetas.js. clave es lo que guarda cada pedido (shirt_orders.model) y
// no cambia. Las fotos van dentro de la base, como la imagen del evento; ancho y alto
// le dicen a la vitrina su tamaño antes de cargarlas.
db.exec(`
  CREATE TABLE IF NOT EXISTS camiseta_modelos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    clave TEXT NOT NULL,
    nombre TEXT NOT NULL,
    detalle TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#4db5f2',
    precio_cents INTEGER NOT NULL,
    tallas TEXT NOT NULL,
    orden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (event_id, clave)
  );
  CREATE TABLE IF NOT EXISTS camiseta_fotos (
    modelo_id INTEGER NOT NULL REFERENCES camiseta_modelos(id) ON DELETE CASCADE,
    lado TEXT NOT NULL CHECK (lado IN ('frente', 'espalda')),
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    ancho INTEGER NOT NULL,
    alto INTEGER NOT NULL,
    huella TEXT NOT NULL,
    PRIMARY KEY (modelo_id, lado)
  );
`);

// Los patrocinadores (D73, D78) son de la web: salen en la portada. El logo va
// dentro de la base, como las fotos de los eventos, y huella es la que lleva su
// direccion. clics cuenta las veces que llevaron a alguien a su enlace. event_id y
// toda_la_web quedan de cuando se conectaban con eventos, sin uso.
db.exec(`
  CREATE TABLE IF NOT EXISTS patrocinadores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
    nombre TEXT NOT NULL,
    enlace TEXT,
    mime TEXT NOT NULL,
    logo BLOB NOT NULL,
    huella TEXT NOT NULL,
    visible INTEGER NOT NULL DEFAULT 1,
    orden INTEGER NOT NULL DEFAULT 0,
    clics INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_patrocinadores_evento ON patrocinadores(event_id);
`);

db.exec('DROP TABLE IF EXISTS patrocinador_eventos');

// Lo que la organizacion agrega a mano (D79): quien la registro y como se pago.
// Sin registrado_por es una inscripcion normal; metodo_pago es 'efectivo',
// 'transferencia' o 'cortesia', y vacio en Mercado Pago o en quien entra a un equipo.
ensureColumn('registrations', 'metodo_pago', 'metodo_pago TEXT');
ensureColumn('registrations', 'registrado_por', 'registrado_por INTEGER REFERENCES users(id) ON DELETE SET NULL');

// Cuando salio el correo para terminar un pago que quedo a medias o rechazado (D81):
// uno solo por inscripcion y por pedido de camiseta.
ensureColumn('registrations', 'aviso_pago_at', 'aviso_pago_at TEXT');
ensureColumn('shirt_orders', 'aviso_pago_at', 'aviso_pago_at TEXT');

// Los correos que la organizacion les escribe a los inscritos de un evento (D81): que
// dijo, quien y a cuantas personas les llego.
db.exec(`
  CREATE TABLE IF NOT EXISTS mensajes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    autor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    asunto TEXT NOT NULL,
    mensaje TEXT NOT NULL,
    personas INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_mensajes_evento ON mensajes(event_id, created_at);
`);

// Peticiones, quejas y reclamos (D79): cada una con su radicado, para dejar rastro.
db.exec(`
  CREATE TABLE IF NOT EXISTS quejas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    radicado TEXT NOT NULL UNIQUE,
    tipo TEXT NOT NULL CHECK (tipo IN ('peticion', 'queja', 'reclamo', 'retracto')),
    nombre TEXT NOT NULL,
    correo TEXT NOT NULL,
    telefono TEXT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    evento_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
    mensaje TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'respondida')),
    respuesta TEXT,
    respondida_at TEXT,
    respondida_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_quejas_estado ON quejas(estado, created_at);
  CREATE INDEX IF NOT EXISTS idx_quejas_usuario ON quejas(user_id);
`);

// Quien quiere montar su evento con Champion (D89): lo escribe en /organizadores.
db.exec(`
  CREATE TABLE IF NOT EXISTS interesados (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    telefono TEXT NOT NULL,
    evento TEXT NOT NULL,
    cuando TEXT,
    personas TEXT,
    atendido_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// La cuenta que se le creo a un interesado y desde cuando tiene clave: con eso se sabe en
// que va cada organizador (D102, utils/cuentas.js).
ensureColumn('interesados', 'user_id', 'user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
ensureColumn('users', 'clave_puesta_at', 'clave_puesta_at TEXT');
// El correo de cada venta a quien organiza (D102): lo ya vendido no se avisa de nuevo.
if (!db.prepare('PRAGMA table_info(registrations)').all().some((c) => c.name === 'aviso_venta_at')) {
  db.exec('ALTER TABLE registrations ADD COLUMN aviso_venta_at TEXT');
  db.exec("UPDATE registrations SET aviso_venta_at = '2000-01-01 00:00:00' WHERE status = 'paid'");
}

// Los resultados de cada evento (D98, server/routes/resultados.js). nombre_marca es lo que
// se midio, con el titulo que traia la tabla: Tiempo, Puntos, Kilometros...
db.exec(`
  CREATE TABLE IF NOT EXISTS resultados_hojas (
    event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
    nombre_marca TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS resultados (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    orden INTEGER NOT NULL,
    puesto TEXT,
    nombre TEXT NOT NULL,
    equipo TEXT,
    categoria TEXT,
    marca TEXT,
    PRIMARY KEY (event_id, orden)
  ) WITHOUT ROWID;
`);

// Las visitas (D79): una suma por dia, pagina y origen. Sin nada de quien entro.
db.exec(`
  CREATE TABLE IF NOT EXISTS visitas (
    dia TEXT NOT NULL,
    ruta TEXT NOT NULL,
    origen TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (dia, ruta, origen)
  ) WITHOUT ROWID;
`);

// El aviso de 12 Horas Running vivia en public/js/avisos.js: pasa una sola vez a
// las Novedades, a nombre de quien organiza el evento, para que se pueda cambiar
// desde el panel (D73). Si despues lo borran, no vuelve.
const AVISO_12_HORAS = 'migracion:aviso-12-horas';
if (!db.prepare('SELECT 1 FROM ajustes WHERE clave = ?').get(AVISO_12_HORAS)) {
  const evento = db.prepare("SELECT id, organizer_id FROM events WHERE lower(trim(title)) = '12 horas running' AND status = 'published'").get();
  if (evento) {
    const texto = 'Equipos de 5 (3 hombres y 2 mujeres), un atleta a la vez en pista. Gana el equipo con más kilómetros. $160.000 por persona, hasta el 12 de diciembre.';
    db.transaction(() => {
      db.prepare(
        `INSERT INTO posts (author_id, title, excerpt, body, image_url, etiqueta, evento_id, hasta, destacada_at)
         VALUES (?, '12 Horas Running · Relevos', ?, ?, 'images/novedades/12-horas-running-relevos.webp',
                 'Inscripciones abiertas', ?, '2026-12-12', datetime('now'))`
      ).run(evento.organizer_id, texto, texto, evento.id);
      db.prepare("INSERT INTO ajustes (clave, valor) VALUES (?, '1')").run(AVISO_12_HORAS);
    })();
  }
}

// El reparto con organizadores de afuera (D88, server/utils/cobros.js). cobro_propio = 1:
// la plata de sus eventos cae en su cuenta y Champion recibe una comision por atleta.
// En 0 (los de Champion y todos los de antes) se cobra en la cuenta de Champion.
ensureColumn('users', 'cobro_propio', 'cobro_propio INTEGER NOT NULL DEFAULT 0');
// Las cuentas de Mercado Pago conectadas, con sus permisos cifrados. Una que se
// desconecta queda con activa = 0: hace falta para devolver lo que ya cobro.
db.exec(`
  CREATE TABLE IF NOT EXISTS mp_cuentas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mp_user_id TEXT NOT NULL UNIQUE,
    nombre TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    vence_at TEXT NOT NULL,
    activa INTEGER NOT NULL DEFAULT 1,
    caida_at TEXT,
    conectada_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_mp_cuentas_activa ON mp_cuentas(user_id) WHERE activa = 1;
  CREATE TABLE IF NOT EXISTS mp_conexiones (
    estado_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    verificador TEXT NOT NULL,
    vence_at TEXT NOT NULL
  );
`);
// En que cuenta se cobro cada pago (vacio: la de Champion) y cuanta comision llevaba.
ensureColumn('registrations', 'mp_cuenta_id', 'mp_cuenta_id INTEGER REFERENCES mp_cuentas(id)');
ensureColumn('registrations', 'comision_cents', 'comision_cents INTEGER NOT NULL DEFAULT 0');
ensureColumn('shirt_orders', 'mp_cuenta_id', 'mp_cuenta_id INTEGER REFERENCES mp_cuentas(id)');

module.exports = db;
