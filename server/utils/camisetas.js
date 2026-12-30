// La camiseta oficial de un evento, que se compra aparte de la inscripcion
// (D66). Desde D81 los modelos se crean desde Inscritos, cada uno con su foto de
// frente y de espalda dentro de la base (tablas camiseta_modelos y camiseta_fotos):
// antes vivian escritos aqui y solo existia la de 12 Horas Running. Si recibe
// pedidos y las tallas agotadas siguen en los ajustes del evento (D69).
const fs = require('node:fs');
const path = require('node:path');
const db = require('../db');
const { ajustesDeCamiseta, leerAjuste, guardarAjuste } = require('./ajustes');
const { huellaDe } = require('./imagenes');

const MAX_POR_PEDIDO = 5;
const MAX_MODELOS = 6;
const TALLAS = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const COLOR_DEFECTO = '#4db5f2';

const filasDelEvento = db.prepare('SELECT * FROM camiseta_modelos WHERE event_id = ? ORDER BY orden, id');
const fotosDe = db.prepare('SELECT lado, ancho, alto, huella FROM camiseta_fotos WHERE modelo_id = ?');
const nombrePorClave = db.prepare('SELECT nombre FROM camiseta_modelos WHERE event_id = ? AND clave = ?');

function conFotos(fila) {
  const fotos = Object.fromEntries(fotosDe.all(fila.id).map((f) => [
    f.lado, { src: `/camisetas/${fila.id}/${f.lado}?v=${f.huella}`, ancho: f.ancho, alto: f.alto },
  ]));
  return {
    // id es la clave que guarda cada pedido (shirt_orders.model): no cambia.
    id: fila.clave,
    modelo_id: fila.id,
    nombre: fila.nombre,
    detalle: fila.detalle,
    color: fila.color,
    precio_cents: fila.precio_cents,
    tallas: JSON.parse(fila.tallas),
    frente: fotos.frente || null,
    espalda: fotos.espalda || null,
  };
}

// Los modelos del evento con sus tallas agotadas, o null si no vende camiseta.
// todos: tambien los que todavia no tienen las dos fotos (para el panel).
function modelosDe(evento, { todos = false } = {}) {
  if (!evento) return null;
  const { agotadas } = ajustesDeCamiseta(evento.id);
  const modelos = filasDelEvento.all(evento.id)
    .map(conFotos)
    .filter((m) => todos || (m.frente && m.espalda))
    .map((m) => ({ ...m, agotadas: agotadas[m.id] || [] }));
  return modelos.length ? modelos : null;
}

// Si hoy se puede pedir: tiene modelos, el evento no ha empezado y la
// organizacion no cerro los pedidos.
function camisetaAbierta(evento) {
  return Boolean(modelosDe(evento)) && new Date(evento.starts_at) > new Date() && !ajustesDeCamiseta(evento.id).cerrada;
}

function nombreDeModelo(eventoId, clave) {
  return nombrePorClave.get(eventoId, clave)?.nombre || clave;
}

// --- La camiseta de 12 Horas Running pasa a la base, una sola vez -----------------
// Con sus fotos de public/images/camisetas y el precio que le hubieran puesto desde
// Inscritos. Si despues la borran, no vuelve.
const MIGRACION = 'migracion:camisetas-12-horas';
const CAMISETAS_12_HORAS = [
  { clave: 'larga', nombre: 'Larga', detalle: 'Camiseta azul cian', color: '#4db5f2', precio_cents: 6000000,
    frente: ['12h-larga-frente.webp', 713, 853], espalda: ['12h-larga-espalda.webp', 657, 852] },
  { clave: 'corta', nombre: 'Corta', detalle: 'Esqueleto azul', color: '#2f7cf0', precio_cents: 5000000,
    frente: ['12h-corta-frente.webp', 753, 829], espalda: ['12h-corta-espalda.webp', 713, 843] },
];

const insertarModelo = db.prepare(
  `INSERT INTO camiseta_modelos (event_id, clave, nombre, detalle, color, precio_cents, tallas, orden)
   VALUES (@event_id, @clave, @nombre, @detalle, @color, @precio_cents, @tallas, @orden)`
);
const guardarFoto = db.prepare(
  `INSERT INTO camiseta_fotos (modelo_id, lado, mime, data, ancho, alto, huella) VALUES (@modelo_id, @lado, @mime, @data, @ancho, @alto, @huella)
   ON CONFLICT(modelo_id, lado) DO UPDATE SET mime = excluded.mime, data = excluded.data, ancho = excluded.ancho,
     alto = excluded.alto, huella = excluded.huella`
);

function migrar12Horas() {
  if (leerAjuste(MIGRACION)) return;
  const dir = path.join(__dirname, '..', '..', 'public', 'images', 'camisetas');
  const evento = db.prepare("SELECT id FROM events WHERE title = '12 Horas Running' ORDER BY id").get();
  db.transaction(() => {
    if (evento && !filasDelEvento.all(evento.id).length) {
      const { precios = {} } = ajustesDeCamiseta(evento.id);
      for (const [orden, m] of CAMISETAS_12_HORAS.entries()) {
        const { lastInsertRowid: modeloId } = insertarModelo.run({
          event_id: evento.id, clave: m.clave, nombre: m.nombre, detalle: m.detalle, color: m.color,
          precio_cents: precios[m.clave] ?? m.precio_cents, tallas: JSON.stringify(['S', 'M', 'L', 'XL']), orden,
        });
        for (const lado of ['frente', 'espalda']) {
          const [archivo, ancho, alto] = m[lado];
          const data = fs.readFileSync(path.join(dir, archivo));
          guardarFoto.run({ modelo_id: modeloId, lado, mime: 'image/webp', data, ancho, alto, huella: huellaDe(data) });
        }
      }
    }
    guardarAjuste(MIGRACION, '1');
  })();
}
migrar12Horas();

module.exports = {
  modelosDe, nombreDeModelo, camisetaAbierta, insertarModelo, guardarFoto,
  MAX_POR_PEDIDO, MAX_MODELOS, TALLAS, COLOR_DEFECTO,
};
