// Lo que la organizacion cambia sola, sin tocar el codigo (D69): los datos que
// salen en la politica de privacidad y los terminos, sus redes (D73) y los
// ajustes de la camiseta de cada evento. Se leen en cada uso: un cambio se ve al
// recargar.
const db = require('../db');

const leerClave = db.prepare('SELECT valor FROM ajustes WHERE clave = ?');
const escribirClave = db.prepare(
  `INSERT INTO ajustes (clave, valor, updated_at) VALUES (?, ?, datetime('now'))
   ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, updated_at = excluded.updated_at`
);

const leer = (clave) => leerClave.get(clave)?.valor ?? '';
const guardar = (clave, valor) => escribirClave.run(clave, valor);

// Los datos de los textos legales. En las paginas van como {{legal:clave}}. Sin
// llenar, el dato no sale (D96): el aviso de lo que falta va en Admin > Resumen.
const DATOS_LEGALES = [
  { clave: 'nit', etiqueta: 'NIT', largo: 40 },
  { clave: 'domicilio', etiqueta: 'Dirección y ciudad', largo: 200 },
  { clave: 'correo', etiqueta: 'Correo de contacto', largo: 120 },
  { clave: 'telefono', etiqueta: 'Teléfono', largo: 40 },
  { clave: 'vigencia', etiqueta: 'Vigente desde', ayuda: 'La fecha desde la que rigen los textos. Por ejemplo: 1 de noviembre de 2026.', largo: 60 },
  {
    clave: 'cambios',
    etiqueta: 'Devoluciones y cambios',
    ayuda: 'Una o dos frases: si se permite ceder el cupo, devolver una parte o pasar a otra fecha, y hasta cuándo. No puede quitar el retracto.',
    largo: 500,
    opcional: true,
  },
  {
    clave: 'autorizacion_menores',
    etiqueta: 'Cómo se entrega la autorización de un menor',
    ayuda: 'Por ejemplo: La autorización se entrega firmada el día del evento.',
    largo: 300,
    opcional: true,
  },
];

const clavesLegales = (clave) => `legal:${clave}`;

function datosLegales() {
  return DATOS_LEGALES.map((d) => ({ ...d, valor: leer(clavesLegales(d.clave)) }));
}

const datoLegal = (clave) => leer(clavesLegales(clave));

function guardarDatosLegales(valores) {
  for (const d of DATOS_LEGALES) guardar(clavesLegales(d.clave), valores[d.clave]);
}

const escapar = (texto) => String(texto).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

// Las piezas que se arman con varios datos, solo con los que esten llenos.
const PIEZAS_LEGALES = {
  // Las filas de "quien responde": sin llenar, la fila no sale.
  ficha: (v) => [['NIT', v('nit')], ['Dirección', v('domicilio')],
    ['Correo', v('correo') && `<a href="mailto:${v('correo')}">${v('correo')}</a>`], ['Teléfono', v('telefono')]]
    .filter(([, valor]) => valor).map(([titulo, valor]) => `<div><dt>${titulo}</dt><dd>${valor}</dd></div>`).join(''),
  desde: (v) => (v('vigencia') ? `<p class="legal-fecha">Vigente desde el ${v('vigencia')}</p>` : ''),
  // Siempre hay a donde escribir: sin correo, el formulario con radicado.
  escribir: (v) => (v('correo') ? `escribe a <a href="mailto:${v('correo')}">${v('correo')}</a>` : 'escríbenos en <a href="/quejas">Quejas y reclamos</a>'),
};

// Lo que va en la pagina en lugar de {{legal:clave}}.
function textoLegal(clave) {
  const valor = (c) => escapar(leer(clavesLegales(c)));
  return Object.hasOwn(PIEZAS_LEGALES, clave) ? PIEZAS_LEGALES[clave](valor) : valor(clave);
}

// Las redes de la organizacion (D73): salen en el pie, en la pagina de cada
// evento y en los correos. En las paginas van como {{red:clave}}. Vacia, queda
// la de siempre: un enlace de la web nunca queda roto.
const DATOS_REDES = [
  { clave: 'instagram', etiqueta: 'Instagram', defecto: 'https://www.instagram.com/championfitnessfestival/' },
  { clave: 'facebook', etiqueta: 'Facebook', defecto: 'https://www.facebook.com/p/Champion-Fit-Fest-61557245431726/' },
  { clave: 'tiktok', etiqueta: 'TikTok', defecto: 'https://www.tiktok.com/@championsportevents' },
];

const claveDeRed = (clave) => `red:${clave}`;

function datosRedes() {
  return DATOS_REDES.map((d) => ({ ...d, valor: leer(claveDeRed(d.clave)) }));
}

function guardarDatosRedes(valores) {
  for (const d of DATOS_REDES) guardar(claveDeRed(d.clave), valores[d.clave]);
}

const enlaceDeRed = (clave) => leer(claveDeRed(clave)) || DATOS_REDES.find((d) => d.clave === clave)?.defecto || '';

// Lo que va en la pagina en lugar de {{red:clave}}.
const textoDeRed = (clave) => escapar(enlaceDeRed(clave));

// Los textos de la portada (D81). En la pagina van como {{portada:clave}}. Vacio,
// vuelve el de siempre; el formulario muestra el que se ve hoy.
const DATOS_PORTADA = [
  { clave: 'titulo', etiqueta: 'Título grande', defecto: 'Tu próximo evento empieza aquí', largo: 80 },
  {
    clave: 'bajada',
    etiqueta: 'Texto debajo del título',
    defecto: 'Fechas, cupos y precios en un solo lugar. Te inscribes, pagas en línea y tu lugar queda confirmado al instante.',
    largo: 250,
  },
  { clave: 'proximos', etiqueta: 'Debajo de «Próximos eventos»', defecto: 'Escoge tu próximo evento y asegura tu cupo.', largo: 160 },
  { clave: 'pasos_titulo', etiqueta: 'Título de «Cómo funciona»', defecto: 'Tres pasos y estás en la línea de salida', largo: 80 },
  {
    clave: 'pasos_bajada',
    etiqueta: 'Texto de «Cómo funciona»',
    defecto: 'Sin papeles ni filas para inscribirte. Todo se hace aquí, desde el celular, en un par de minutos.',
    largo: 250,
  },
  { clave: 'paso1_titulo', etiqueta: 'Paso 1', defecto: 'Crea tu cuenta', largo: 40 },
  {
    clave: 'paso1_texto',
    etiqueta: 'Texto del paso 1',
    defecto: 'Tu nombre, correo, teléfono y tu documento. Si ya tienes cuenta, inicia sesión y te saltas este paso.',
    largo: 250,
  },
  { clave: 'paso2_titulo', etiqueta: 'Paso 2', defecto: 'Llena tu ficha', largo: 40 },
  { clave: 'paso2_texto', etiqueta: 'Texto del paso 2', defecto: 'Eliges el evento, tu categoría y un contacto de emergencia.', largo: 250 },
  { clave: 'paso3_titulo', etiqueta: 'Paso 3', defecto: 'Paga y listo', largo: 40 },
  {
    clave: 'paso3_texto',
    etiqueta: 'Texto del paso 3',
    defecto: 'Cuando tu pago queda confirmado, el cupo es tuyo. Lo ves cuando quieras en Mi cuenta.',
    largo: 250,
  },
];

const claveDePortada = (clave) => `portada:${clave}`;

function datosPortada() {
  return DATOS_PORTADA.map((d) => ({ ...d, valor: leer(claveDePortada(d.clave)) || d.defecto }));
}

// Lo que queda igual al de siempre no se guarda: si despues cambia el de siempre, se ve.
function guardarDatosPortada(valores) {
  for (const d of DATOS_PORTADA) guardar(claveDePortada(d.clave), valores[d.clave] === d.defecto ? '' : valores[d.clave]);
}

const textoDePortada = (clave) => escapar(leer(claveDePortada(clave)) || DATOS_PORTADA.find((d) => d.clave === clave)?.defecto || '');

// A donde llegan los avisos de fallas de la web (D81, utils/alertas.js).
const DATOS_AVISOS = [{
  clave: 'correo',
  etiqueta: 'Correo que recibe los avisos',
  ayuda: 'Si alguien quiere montar su evento, un pago no cuadra, un correo no sale o algo falla en la web, llega un aviso aquí. De las fallas, máximo uno por hora de cada tipo. Al guardar llega uno de prueba.',
  largo: 120,
}];

function datosAvisos() {
  return DATOS_AVISOS.map((d) => ({ ...d, valor: leer(`avisos:${d.clave}`) }));
}

function guardarDatosAvisos(valores) {
  for (const d of DATOS_AVISOS) guardar(`avisos:${d.clave}`, valores[d.clave]);
}

// Los ajustes de la camiseta de un evento: si recibe pedidos, las tallas
// agotadas y el precio de cada modelo si se cambio.
function ajustesDeCamiseta(eventoId) {
  try {
    return { cerrada: false, agotadas: {}, precios: {}, ...JSON.parse(leer(`camiseta:${eventoId}`) || '{}') };
  } catch {
    return { cerrada: false, agotadas: {}, precios: {} };
  }
}

function guardarAjustesDeCamiseta(eventoId, ajustes) {
  guardar(`camiseta:${eventoId}`, JSON.stringify(ajustes));
}

module.exports = {
  leerAjuste: leer, guardarAjuste: guardar,
  DATOS_LEGALES, datosLegales, datoLegal, guardarDatosLegales, textoLegal,
  DATOS_REDES, datosRedes, guardarDatosRedes, enlaceDeRed, textoDeRed,
  DATOS_PORTADA, datosPortada, guardarDatosPortada, textoDePortada,
  DATOS_AVISOS, datosAvisos, guardarDatosAvisos,
  ajustesDeCamiseta, guardarAjustesDeCamiseta,
};
