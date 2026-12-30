// El admin entra al Panel como la organizacion (D76): ve sus eventos, novedades,
// categorias y patrocinadores, y lo que publica queda a nombre de ella. Antes
// veia un panel vacio, y lo que editaba ahi (una categoria suelta, por ejemplo)
// no llegaba a ningun evento. Con varios organizadores es el de Champion con mas
// eventos, nunca uno de afuera (D88) aunque publique mas; los demas se ven en
// Admin > Eventos.
const db = require('../db');

const conMasEventos = db.prepare(
  `SELECT events.organizer_id AS id
   FROM events JOIN users ON users.id = events.organizer_id
   WHERE users.role = 'empresa' AND users.cobro_propio = 0
   GROUP BY events.organizer_id
   ORDER BY COUNT(*) DESC, events.organizer_id
   LIMIT 1`
);

function organizacionDe(user) {
  if (user.role !== 'root') return user.id;
  return conMasEventos.get()?.id ?? user.id;
}

module.exports = { organizacionDe };
