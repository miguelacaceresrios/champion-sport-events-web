// Los dias que escribe la organizacion (AAAA-MM-DD) son dias de Colombia, vea
// quien vea la pagina: el cierre de inscripciones de un evento y hasta cuando
// se ve una novedad (D73).
const ZONA = 'America/Bogota';

const diaEnColombia = (fecha = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(fecha);

function esDiaReal(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
}

// El dia de cierre cuenta completo. Sin fecha, las inscripciones siguen hasta
// que empiece el evento.
function inscripcionesCerradas(evento, ahora = new Date()) {
  return Boolean(evento.inscripciones_hasta) && diaEnColombia(ahora) > evento.inscripciones_hasta;
}

module.exports = { ZONA, diaEnColombia, esDiaReal, inscripcionesCerradas };
