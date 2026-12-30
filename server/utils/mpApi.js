// Una sola puerta a la API de Mercado Pago. Con que cuenta se habla lo decide quien
// llama: la de Champion o la de un organizador (server/utils/cobros.js).
const config = require('../config');

async function llamarApi(metodo, ruta, { token, cuerpo, cabeceras = {} } = {}) {
  const res = await fetch(`${config.mercadopago.api}${ruta}`, {
    method: metodo,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...cabeceras,
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const datos = await res.json().catch(() => null);
  if (!res.ok) {
    // El detalle va al registro del servidor, nunca al atleta.
    const error = new Error(`Mercado Pago respondio ${res.status}: ${datos?.message || datos?.error || 'sin detalle'}`);
    error.status = res.status;
    error.codigo = datos?.error;
    throw error;
  }
  return datos;
}

module.exports = { llamarApi };
