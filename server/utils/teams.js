// Equipos y parejas como una sala de juego: el capitan crea el equipo, paga la
// plaza completa y recibe un codigo; sus compañeros piden entrar con ese codigo
// desde su propia cuenta y el capitan los acepta (D67). Cada integrante tiene
// su inscripcion (documento, talla, contacto de emergencia, deslinde), pero no
// paga nada.
const crypto = require('node:crypto');
const db = require('../db');
const { RESERVATION_WINDOW, EN_PROCESO_SQL, compositionRule } = require('./categories');
const { AppError } = require('./errors');

// Sin 0/O ni 1/I/L: el codigo se dicta por telefono o se copia de un chat.
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LARGO_CODIGO = 6;

// Integrante que cuenta: ya pago, tiene el pago a medias desde hace menos de
// 30 minutos o tiene un pago en proceso en Mercado Pago (la misma regla del
// cupo del evento, D52). Si el capitan abandona el pago y nadie mas entro, el
// equipo se apaga solo y su nombre queda libre.
const ACTIVA = `(r.status = 'paid' OR (r.status = 'pending' AND (r.created_at > datetime('now', @ventana) OR r.mp_status IN ${EN_PROCESO_SQL})))`;

const existeCodigo = db.prepare('SELECT 1 FROM teams WHERE code = ?');
const equipoPorCodigo = db.prepare('SELECT * FROM teams WHERE event_id = ? AND code = ?');
const equipoPorId = db.prepare('SELECT * FROM teams WHERE id = ?');
const capitanPago = db.prepare("SELECT poliza_cents FROM registrations WHERE team_id = ? AND user_id = ? AND status = 'paid'");
const pidiendoEntrada = db.prepare(
  `SELECT tr.id, users.name, users.gender FROM team_requests tr JOIN users ON users.id = tr.user_id
   WHERE tr.team_id = ? ORDER BY tr.created_at, tr.id`
);
const insertarEquipo = db.prepare(
  `INSERT INTO teams (event_id, captain_id, name, code, division_id, division_label, size)
   VALUES (@event_id, @captain_id, @name, @code, @division_id, @division_label, @size)`
);
const actualizarEquipo = db.prepare(
  'UPDATE teams SET name = @name, division_id = @division_id, division_label = @division_label, size = @size WHERE id = @id'
);
// El nombre va copiado en la inscripcion de cada integrante (lista, CSV).
const renombrarInscripciones = db.prepare('UPDATE registrations SET team_name = ? WHERE team_id = ?');
const contarActivos = db.prepare(
  `SELECT COUNT(*) AS n FROM registrations r
   WHERE r.team_id = @team_id AND r.user_id != @excluir AND ${ACTIVA}`
);
const listarIntegrantes = db.prepare(
  `SELECT r.user_id, r.status, users.name, users.gender FROM registrations r JOIN users ON users.id = r.user_id
   WHERE r.team_id = @team_id AND ${ACTIVA}
   ORDER BY r.created_at`
);
// Otro equipo vivo del evento con el mismo nombre.
const nombreOcupado = db.prepare(
  `SELECT 1 FROM registrations r
   WHERE r.event_id = @event_id AND r.user_id != @user_id
     AND r.team_id IS NOT NULL AND r.team_id != @team_id
     AND lower(trim(r.team_name)) = lower(@name) AND ${ACTIVA}
   LIMIT 1`
);

function normalizarCodigo(valor) {
  const code = typeof valor === 'string' ? valor.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
  return code.length === LARGO_CODIGO ? code : '';
}

function codigoNuevo() {
  for (let intento = 0; intento < 20; intento += 1) {
    const code = Array.from({ length: LARGO_CODIGO }, () => ALFABETO[crypto.randomInt(ALFABETO.length)]).join('');
    if (!existeCodigo.get(code)) return code;
  }
  throw new Error('No se pudo generar un código de equipo libre.');
}

// El equipo existe de verdad cuando su capitan pago: antes el codigo no sirve.
function pagado(team) {
  return Boolean(capitanPago.get(team.id, team.captain_id));
}

function integrantesActivos(teamId, excluirUserId = 0) {
  return contarActivos.get({ team_id: teamId, excluir: excluirUserId, ventana: RESERVATION_WINDOW }).n;
}

function nombreEnUso(eventId, userId, teamId, name) {
  return Boolean(nombreOcupado.get({ event_id: eventId, user_id: userId, team_id: teamId || 0, name, ventana: RESERVATION_WINDOW }));
}

function crearEquipo({ eventId, captainId, name, divisionId, divisionLabel, size }) {
  const result = insertarEquipo.run({
    event_id: eventId, captain_id: captainId, name, code: codigoNuevo(),
    division_id: divisionId, division_label: divisionLabel, size,
  });
  return equipoPorId.get(result.lastInsertRowid);
}

function actualizarDatosEquipo(team, { name, divisionId, divisionLabel, size }) {
  actualizarEquipo.run({ id: team.id, name, division_id: divisionId, division_label: divisionLabel, size });
  if (name !== team.name) renombrarInscripciones.run(name, team.id);
}

// "Camila R.": lo unico de una persona que ve quien todavia no esta en el
// equipo.
function nombreCorto(nombre) {
  const [primero = '', segundo = ''] = String(nombre || '').trim().split(/\s+/);
  return segundo ? `${primero} ${segundo.charAt(0)}.` : primero;
}

function integrantes(team) {
  return listarIntegrantes
    .all({ team_id: team.id, ventana: RESERVATION_WINDOW })
    .map((m) => ({ name: m.name, paid: m.status === 'paid', captain: m.user_id === team.captain_id, user_id: m.user_id, gender: m.gender }))
    .sort((a, b) => Number(b.captain) - Number(a.captain));
}

// Lo que ve quien abre una invitacion, antes de unirse: el equipo, cuantos
// van y el nombre de pila del capitan. Nada de datos de contacto.
function vistaPrevia(team) {
  const miembros = integrantes(team);
  const capitan = miembros.find((m) => m.captain);
  return {
    name: team.name,
    division_id: team.division_id,
    division_label: team.division_label,
    size: team.size,
    members: miembros.length,
    captain: capitan ? nombreCorto(capitan.name) : null,
    active: pagado(team),
    full: miembros.length >= team.size,
  };
}

const organizadorDe = db.prepare('SELECT organizer_id FROM events WHERE id = ?');

// El numero de cada equipo en su evento (01, 02...), por orden de creacion,
// contando los equipos con alguien inscrito. Es el mismo en Mi cuenta y en
// Inscritos, y de el sale el color del cartel.
const equiposDelEvento = db.prepare(
  `SELECT DISTINCT team_id FROM registrations
   WHERE event_id = ? AND team_id IS NOT NULL AND status != 'cancelled'
   ORDER BY team_id`
);
function numerosDelEvento(eventId) {
  return new Map(equiposDelEvento.all(eventId).map((r, i) => [r.team_id, String(i + 1).padStart(2, '0')]));
}

// Cuantos hombres y mujeres van, y la regla de la categoria si tiene una
// ("3 hombres y 2 mujeres"). Quien marco "otro" o "prefiero no decir" cuenta
// aparte. La regla se cumple al entrar (checkComposicion, D81).
function composicion(team, miembros) {
  const evento = organizadorDe.get(team.event_id);
  return {
    hombres: miembros.filter((m) => m.gender === 'masculino').length,
    mujeres: miembros.filter((m) => m.gender === 'femenino').length,
    otros: miembros.filter((m) => m.gender !== 'masculino' && m.gender !== 'femenino').length,
    regla: evento ? compositionRule(evento.organizer_id, team.division_id) : null,
  };
}

// La sala vista desde dentro (Mi cuenta): quienes estan y como va la
// composicion. El codigo y las solicitudes son solo del capitan, y el codigo
// sale cuando ya pago (D67).
function salaDe(teamId, userId) {
  const team = equipoPorId.get(teamId);
  if (!team) return null;
  const miembros = integrantes(team);
  const capitan = team.captain_id === userId;
  return {
    name: team.name,
    number: numerosDelEvento(team.event_id).get(team.id) || null,
    code: capitan && pagado(team) ? team.code : null,
    size: team.size,
    is_captain: capitan,
    con_poliza: capitanPago.get(team.id, team.captain_id)?.poliza_cents > 0,
    requests: capitan ? pidiendoEntrada.all(team.id) : [],
    members: miembros.map(({ name, paid, captain, user_id: id }) => ({ name, paid, captain, me: id === userId })),
    composition: composicion(team, miembros),
  };
}

// --- La composicion se cumple (D81) -------------------------------------------
// Hasta el 4 de noviembre de 2026 "3 hombres y 2 mujeres" solo se mostraba (D13).
// Desde D81 nadie entra si con esa persona el equipo ya no puede cuadrar (Art. 8 del
// reglamento de 12 Horas): un cuarto hombre o una tercera mujer no entran. Quien marco
// "otro" o "prefiero no decir" ocupa un puesto que no es de hombre ni de mujer, y si
// la regla llena el equipo (3 + 2 = 5) no hay puesto para esa persona.
const personaDe = db.prepare('SELECT name, gender FROM users WHERE id = ?');
const GENERO_TEXTO = { otro: 'Otro', prefiero_no_decir: 'Prefiero no decir' };
const cuantos = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function textoDeRegla(r) {
  return [
    r.men != null ? cuantos(r.men, 'hombre', 'hombres') : null,
    r.women != null ? cuantos(r.women, 'mujer', 'mujeres') : null,
  ].filter(Boolean).join(' y ');
}

// Si entra alguien de ese genero a un equipo con esos generos: null si cabe; si no,
// el puesto que le falta ('hombres', 'mujeres' u 'otro') y cuantos admite la regla.
function sinPuesto(regla, size, generos, genero) {
  const todos = [...generos, genero];
  const h = todos.filter((g) => g === 'masculino').length;
  const m = todos.filter((g) => g === 'femenino').length;
  const maxH = regla.men ?? size - (regla.women ?? 0);
  const maxM = regla.women ?? size - (regla.men ?? 0);
  if (genero === 'masculino') return h > maxH ? { falta: 'hombres', max: maxH } : null;
  if (genero === 'femenino') return m > maxM ? { falta: 'mujeres', max: maxM } : null;
  const faltan = Math.max((regla.men ?? 0) - h, 0) + Math.max((regla.women ?? 0) - m, 0);
  return faltan > size - todos.length ? { falta: 'otro' } : null;
}

// generos: los de quienes ya estan en el equipo ([] al crearlo). deOtro: lo hace el
// capitan o la organizacion, y el mensaje habla de esa persona y no de "tu".
function checkComposicion({ organizerId, divisionId, divisionLabel, size, teamName, generos, userId, deOtro = false }) {
  const regla = compositionRule(organizerId, divisionId);
  if (!regla) return;
  const persona = personaDe.get(userId) || {};
  const problema = sinPuesto(regla, size, generos, persona.gender || null);
  if (!problema) return;
  const categoria = `«${divisionLabel}» es de equipos de ${textoDeRegla(regla)}`;
  if (problema.falta === 'otro') {
    const dice = GENERO_TEXTO[persona.gender] ? `dice «${GENERO_TEXTO[persona.gender]}»` : 'no dice si es hombre o mujer';
    throw new AppError(409, deOtro
      ? `${categoria}, y en la cuenta de ${persona.name} el género ${dice}.`
      : `${categoria}, y en Mi cuenta tu género ${dice}. Si es un error, cámbialo ahí.`);
  }
  const lleno = problema.falta === 'hombres' ? cuantos(problema.max, 'hombre', 'hombres') : cuantos(problema.max, 'mujer', 'mujeres');
  throw new AppError(409, teamName && generos.length
    ? `${categoria}, y ${teamName} ya tiene ${lleno}.`
    : `${categoria}.`);
}

const generosDe = (team) => integrantes(team).map((m) => m.gender || null);

// --- Despues de inscribirse, el equipo no cambia ---------------------------
// Ni el nombre ni los integrantes: nadie se sale ni se cambia de equipo
// (docs/decisiones.md D50, Art. 12 del reglamento de 12 Horas Running). El
// capitan corrige el nombre solo mientras su pago sigue pendiente, al
// reintentar la inscripcion. Los cambios de antes de esta regla quedaron en
// team_changes y el organizador los sigue viendo en Inscritos.
const cambiosDelEvento = db.prepare(
  `SELECT c.team_id, c.kind, c.detail, c.created_at, users.name
   FROM team_changes c LEFT JOIN users ON users.id = c.user_id
   WHERE c.event_id = ?
   ORDER BY c.created_at DESC, c.id DESC`
);

// Para Inscritos: los cambios de cada equipo, el mas nuevo primero.
function cambiosPorEquipo(eventId) {
  const porEquipo = new Map();
  for (const c of cambiosDelEvento.all(eventId)) {
    if (!porEquipo.has(c.team_id)) porEquipo.set(c.team_id, []);
    porEquipo.get(c.team_id).push({ kind: c.kind, detail: c.detail, at: c.created_at, name: c.name || null });
  }
  return porEquipo;
}

module.exports = {
  LARGO_CODIGO,
  normalizarCodigo,
  equipoPorCodigo,
  equipoPorId,
  pagado,
  integrantesActivos,
  nombreEnUso,
  crearEquipo,
  actualizarDatosEquipo,
  vistaPrevia,
  salaDe,
  checkComposicion,
  generosDe,
  numerosDelEvento,
  cambiosPorEquipo,
};
