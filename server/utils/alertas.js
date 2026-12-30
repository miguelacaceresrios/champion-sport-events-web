// Avisos de fallas por correo (D81). Lo que antes solo quedaba en el registro del
// servidor (un error de la web, un pago que no cuadra, un correo que no sale, la
// copia diaria) le llega a quien cuida la web, al correo de Admin > Ajustes.
//
// Uno por tipo de falla cada hora, contado en la base y no en memoria: si algo
// falla en bucle, o el servidor se reinicia una y otra vez, no llegan cien correos.
// Si el aviso mismo no sale, queda solo en la consola: nunca otro aviso por eso.
const config = require('../config');
const { leerAjuste, guardarAjuste } = require('./ajustes');

const HORA = 60 * 60_000;
const TIPOS = {
  servidor: 'Error en la web',
  pagos: 'Pagos',
  correo: 'Correos',
  copia: 'Copia de la base',
  caida: 'La web se reinició',
};

const correoDeAvisos = () => leerAjuste('avisos:correo');

// correo.js se pide al usarlo: correo.js lee errorLog.js, que llega aqui.
function enviarAviso(para, datos) {
  const { enviarCorreo, correoDeFalla } = require('./correo');
  return enviarCorreo({ para, ...correoDeFalla(datos, config.appUrl) });
}

// tipo: una de TIPOS. donde: que estaba haciendo la web. detalle: el error.
function avisar(tipo, donde, detalle) {
  const para = correoDeAvisos();
  if (!para) return false;
  const clave = `aviso-enviado:${tipo}`;
  if (Date.now() - (Number(leerAjuste(clave)) || 0) < HORA) return false;
  guardarAjuste(clave, String(Date.now()));
  enviarAviso(para, { tipo: TIPOS[tipo] || tipo, donde, detalle: String(detalle || '').slice(0, 500), cuando: new Date() })
    .catch((err) => console.error(`[alertas] no salio el aviso de ${tipo}: ${err.message}`));
  return true;
}

// Para el .catch de un correo que no salio: queda en la consola y llega el aviso.
const falloDeCorreo = (que) => (err) => {
  console.error(`[correo] ${que}: ${err.message}`);
  avisar('correo', `Correo: ${que}`, err.message);
};

// Una excepcion no capturada apaga el proceso al instante: el correo no alcanzaria a
// salir. Se anota en la base y sale cuando la web vuelve a arrancar.
function anotarCaida(err) {
  try {
    guardarAjuste('aviso-pendiente:caida', JSON.stringify({ en: new Date().toISOString(), detalle: err?.message || String(err) }));
  } catch {
    // Si la base tampoco responde, queda lo de la consola.
  }
}

function avisarSiSeCayo() {
  const pendiente = leerAjuste('aviso-pendiente:caida');
  if (!pendiente) return;
  guardarAjuste('aviso-pendiente:caida', '');
  let datos = {};
  try {
    datos = JSON.parse(pendiente);
  } catch {
    // Queda el aviso sin detalle.
  }
  avisar('caida', `Se apagó por una falla${datos.en ? ` el ${new Date(datos.en).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}` : ''} y volvió a arrancar sola.`, datos.detalle);
}

// Al guardar el correo en Ajustes: uno de prueba, sin esperar la hora.
function avisoDePrueba(para) {
  return enviarAviso(para, {
    tipo: 'Prueba',
    donde: 'Admin > Ajustes',
    detalle: 'Desde ahora los avisos de fallas de la web llegan a este correo.',
    cuando: new Date(),
  });
}

module.exports = { avisar, falloDeCorreo, anotarCaida, avisarSiSeCayo, avisoDePrueba, correoDeAvisos };
