// A que cuenta de Mercado Pago le cae la plata de cada evento (D30, D88).
//
// - Eventos de Champion: a la cuenta de Champion, sin comision, como siempre (D49).
// - Eventos de un organizador de afuera (users.cobro_propio = 1): el cobro se abre con
//   la cuenta de ese organizador, que la conecta una vez desde el Panel, y Mercado
//   Pago separa la comision de Champion (marketplace_fee) en el mismo pago. La plata
//   ajena nunca pasa por Champion.
//
// Conectar es OAuth: el organizador entra a Mercado Pago, autoriza y vuelve con un
// codigo que el servidor cambia por un token. Su clave nunca llega aqui. El token deja
// cobrar y devolver a su nombre: se guarda cifrado con MP_CLAVE_CIFRADO, que vive en
// .env, asi que una copia de la base sola no sirve para usarlo.
const crypto = require('node:crypto');
const db = require('../db');
const config = require('../config');
const alertas = require('./alertas');
const { AppError } = require('./errors');
const { leerAjuste, guardarAjuste } = require('./ajustes');
const { llamarApi } = require('./mpApi');

const DIA_MS = 86_400_000;
const CONEXION_MS = 15 * 60_000;
const RENOVAR_ANTES_MS = 30 * DIA_MS;

// --- La comision ------------------------------------------------------------------
const COMISION_DEFECTO_PESOS = 4000;
const COMISION_MAXIMA_PESOS = 100_000;

function comisionPorAtletaCents() {
  const guardada = leerAjuste('cobro:comision');
  return (guardada === '' ? COMISION_DEFECTO_PESOS : Number(guardada)) * 100;
}

function guardarComision(texto) {
  const limpio = String(texto ?? '').trim();
  // "4.000" es como se escribe aqui: el punto separa miles.
  if (!/^(\d{1,6}|\d{1,3}\.\d{3})$/.test(limpio)) throw new AppError(400, 'Escribe la comisión en pesos, sin decimales. Por ejemplo: 4000.');
  const pesos = Number(limpio.replace('.', ''));
  if (pesos > COMISION_MAXIMA_PESOS) throw new AppError(400, 'Esa comisión es demasiado alta. Revisa los ceros.');
  guardarAjuste('cobro:comision', String(pesos));
}

// Por debajo del doble de la comision, entre ella y la tarifa de Mercado Pago el
// organizador se queda con casi nada, o Mercado Pago rechaza el cobro.
const precioMinimoCents = () => comisionPorAtletaCents() * 2;

// --- Cifrado de los tokens ----------------------------------------------------------
// AES-256-GCM. El id de la cuenta va como dato autenticado: un token copiado a la fila
// de otra cuenta no se puede abrir.
function cifrar(texto, cuentaMp) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.reparto.clave, iv).setAAD(Buffer.from(cuentaMp));
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), datos]).toString('base64');
}

function descifrar(cifrado, cuentaMp) {
  const b = Buffer.from(cifrado, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', config.reparto.clave, b.subarray(0, 12), { authTagLength: 16 })
    .setAAD(Buffer.from(cuentaMp)).setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

// --- Las cuentas --------------------------------------------------------------------
const cobraPropio = db.prepare("SELECT cobro_propio FROM users WHERE id = ? AND role = 'empresa'");
const cuentaPorId = db.prepare('SELECT * FROM mp_cuentas WHERE id = ?');
const cuentaPorMp = db.prepare('SELECT * FROM mp_cuentas WHERE mp_user_id = ?');
const cuentaActiva = db.prepare('SELECT * FROM mp_cuentas WHERE user_id = ? AND activa = 1');
const apagarCuentas = db.prepare('UPDATE mp_cuentas SET activa = 0 WHERE user_id = ?');
const guardarCuenta = db.prepare(
  `INSERT INTO mp_cuentas (user_id, mp_user_id, nombre, access_token, refresh_token, vence_at)
   VALUES (@user_id, @mp_user_id, @nombre, @access_token, @refresh_token, @vence_at)
   ON CONFLICT(mp_user_id) DO UPDATE SET
     nombre = excluded.nombre, access_token = excluded.access_token, refresh_token = excluded.refresh_token,
     vence_at = excluded.vence_at, activa = 1, caida_at = NULL, conectada_at = datetime('now')`
);
const guardarTokens = db.prepare(
  'UPDATE mp_cuentas SET access_token = @access_token, refresh_token = @refresh_token, vence_at = @vence_at, caida_at = NULL WHERE id = @id'
);
const marcarCaida = db.prepare("UPDATE mp_cuentas SET caida_at = datetime('now') WHERE id = ? AND caida_at IS NULL");
const porRenovar = db.prepare('SELECT id FROM mp_cuentas WHERE caida_at IS NULL AND vence_at < ?');

const esDeAfuera = (organizadorId) => cobraPropio.get(organizadorId)?.cobro_propio === 1;
const cuentaDeCollector = (collectorId) => (collectorId == null ? undefined : cuentaPorMp.get(String(collectorId)));

// De una respuesta de /oauth/token a lo que se guarda.
function tokensCifrados(r, cuentaMp, refreshAnterior = null) {
  const refresh = r.refresh_token || refreshAnterior;
  return {
    access_token: cifrar(r.access_token, cuentaMp),
    refresh_token: refresh ? cifrar(refresh, cuentaMp) : null,
    vence_at: new Date(Date.now() + (Number(r.expires_in) || 180 * 86400) * 1000).toISOString(),
  };
}

const credenciales = () => ({ client_id: config.reparto.clientId, client_secret: config.reparto.clientSecret });

// Dos cobros al tiempo no renuevan dos veces: cada renovacion cambia tambien el
// refresh_token, y la segunda usaria uno viejo.
const renovando = new Map();

function renovar(cuentaId) {
  if (!renovando.has(cuentaId)) {
    renovando.set(cuentaId, renovarAhora(cuentaId).finally(() => renovando.delete(cuentaId)));
  }
  return renovando.get(cuentaId);
}

async function renovarAhora(cuentaId) {
  const cuenta = cuentaPorId.get(cuentaId);
  if (!cuenta.refresh_token) {
    caer(cuenta, 'no se puede renovar sola');
    throw new Error(`la cuenta ${cuentaId} no se puede renovar`);
  }
  const refresh = descifrar(cuenta.refresh_token, cuenta.mp_user_id);
  let r;
  try {
    r = await llamarApi('POST', '/oauth/token', { cuerpo: { ...credenciales(), grant_type: 'refresh_token', refresh_token: refresh } });
  } catch (err) {
    // invalid_grant: el organizador quito el permiso en Mercado Pago. Lo demas (sin
    // internet, nuestras credenciales) no es culpa de su cuenta y se reintenta.
    if (err.codigo === 'invalid_grant') caer(cuenta, 'Mercado Pago ya no acepta su permiso');
    throw err;
  }
  guardarTokens.run({ id: cuenta.id, ...tokensCifrados(r, cuenta.mp_user_id, refresh) });
  return r.access_token;
}

function caer(cuenta, motivo) {
  if (!marcarCaida.run(cuenta.id).changes) return;
  console.error(`[cobros] la cuenta ${cuenta.id} dejo de servir: ${motivo}`);
  alertas.avisar('pagos', `La cuenta de Mercado Pago de ${cuenta.nombre || 'un organizador'} se desconectó`,
    `${motivo}. Sus eventos no reciben inscripciones hasta que la conecte de nuevo en Panel > Cobros.`);
}

// Habla con Mercado Pago con la cuenta de un organizador, o con la de Champion si
// cuentaId es null.
async function llamarComo(cuentaId, metodo, ruta, cuerpo, cabeceras) {
  if (!cuentaId) return llamarApi(metodo, ruta, { token: config.mercadopago.accessToken, cuerpo, cabeceras });
  if (!config.reparto.activo) throw new Error('el reparto no esta configurado');
  const cuenta = cuentaPorId.get(cuentaId);
  if (!cuenta) throw new Error(`no existe la cuenta de cobro ${cuentaId}`);
  const token = new Date(cuenta.vence_at) <= new Date() ? await renovar(cuentaId) : descifrar(cuenta.access_token, cuenta.mp_user_id);
  try {
    return await llamarApi(metodo, ruta, { token, cuerpo, cabeceras });
  } catch (err) {
    if (err.status !== 401) throw err;
    return llamarApi(metodo, ruta, { token: await renovar(cuentaId), cuerpo, cabeceras });
  }
}

// Los permisos duran seis meses: se renuevan un mes antes, sin que nadie haga nada.
async function renovarLasQueVencen() {
  if (!config.reparto.activo) return;
  for (const { id } of porRenovar.all(new Date(Date.now() + RENOVAR_ANTES_MS).toISOString())) {
    await renovar(id).catch((err) => console.error(`[cobros] renovar la cuenta ${id}: ${err.message}`));
  }
}

// --- A donde va el cobro de un evento -------------------------------------------------
// { cuentaId, comisionPorAtleta }. Sin una cuenta que sirva no se cobra: cobrarle a la
// de Champion dejaria plata ajena en nuestras manos.
function destinoDe(evento) {
  if (!esDeAfuera(evento.organizer_id)) return { cuentaId: null, comisionPorAtleta: 0 };
  const cuenta = cuentaActiva.get(evento.organizer_id);
  if (!config.reparto.activo || !cuenta || cuenta.caida_at) {
    throw new AppError(503, 'Este evento todavía no puede recibir pagos. Escríbele a la organización.');
  }
  return { cuentaId: cuenta.id, comisionPorAtleta: comisionPorAtletaCents() };
}

// Al publicar o editar: un evento de afuera no abre inscripciones que despues no se
// puedan cobrar. abriendo es false si ya estaban abiertas: corregir un texto no se
// traba porque la cuenta se cayo.
function revisarEvento({ organizadorId, precioCents, abiertas, abriendo }) {
  if (!abiertas || !esDeAfuera(organizadorId)) return;
  if (precioCents < precioMinimoCents()) {
    throw new AppError(400, `Para abrir inscripciones, el precio por atleta tiene que ser de $${(precioMinimoCents() / 100).toLocaleString('es-CO')} o más.`);
  }
  const cuenta = cuentaActiva.get(organizadorId);
  if (abriendo && (!cuenta || cuenta.caida_at)) {
    throw new AppError(409, 'Primero conecta tu cuenta de Mercado Pago en Cobros. Mientras tanto, publica el evento con las inscripciones cerradas.');
  }
}

// --- Conectar -------------------------------------------------------------------------
const huella = (texto) => crypto.createHash('sha256').update(texto).digest('hex');
const guardarConexion = db.prepare('INSERT INTO mp_conexiones (estado_hash, user_id, verificador, vence_at) VALUES (?, ?, ?, ?)');
// Borrar y leer en un paso: el mismo regreso no sirve dos veces.
const usarConexion = db.prepare('DELETE FROM mp_conexiones WHERE estado_hash = ? RETURNING user_id, verificador, vence_at');
const limpiarConexiones = db.prepare('DELETE FROM mp_conexiones WHERE vence_at < ? OR user_id = ?');

const direccionDeVuelta = () => `${config.appUrl.replace(/\/+$/, '')}/api/cobros/vuelta`;

function empezarConexion(userId) {
  if (!config.reparto.activo) throw new AppError(503, 'Conectar cuentas de Mercado Pago todavía no está habilitado. Escríbele a Champion.');
  const estado = crypto.randomBytes(32).toString('base64url');
  // PKCE: aunque alguien intercepte el codigo de regreso, sin esto no lo puede usar.
  const verificador = crypto.randomBytes(48).toString('base64url');
  limpiarConexiones.run(new Date().toISOString(), userId);
  guardarConexion.run(huella(estado), userId, verificador, new Date(Date.now() + CONEXION_MS).toISOString());
  return `${config.reparto.autorizar}?${new URLSearchParams({
    client_id: config.reparto.clientId,
    response_type: 'code',
    platform_id: 'mp',
    state: estado,
    redirect_uri: direccionDeVuelta(),
    code_challenge: crypto.createHash('sha256').update(verificador).digest('base64url'),
    code_challenge_method: 'S256',
  })}`;
}

const activar = db.transaction((cuenta) => {
  apagarCuentas.run(cuenta.user_id);
  guardarCuenta.run(cuenta);
});

// Quien vuelve tiene que ser quien empezo: si no, un enlace armado por otro dejaria la
// cuenta del otro cobrando los eventos de este organizador.
async function terminarConexion({ userId, estado, codigo }) {
  const conexion = usarConexion.get(huella(estado));
  if (!conexion || conexion.user_id !== userId || new Date(conexion.vence_at) < new Date()) return 'vencida';
  if (!codigo) return 'cancelada';
  const r = await llamarApi('POST', '/oauth/token', {
    cuerpo: {
      ...credenciales(),
      grant_type: 'authorization_code',
      code: codigo,
      redirect_uri: direccionDeVuelta(),
      code_verifier: conexion.verificador,
    },
  });
  const cuentaMp = String(r?.user_id ?? '');
  if (!r?.access_token || !/^\d+$/.test(cuentaMp)) throw new Error('Mercado Pago no devolvio la cuenta');
  // El token de Champion termina en el numero de su cuenta. Un cobro no puede separar
  // comision para la misma cuenta que lo recibe.
  if (config.mercadopago.accessToken.endsWith(`-${cuentaMp}`)) return 'de-champion';
  const existente = cuentaPorMp.get(cuentaMp);
  if (existente && existente.user_id !== userId) return 'de-otro';
  const yo = await llamarApi('GET', '/users/me', { token: r.access_token }).catch(() => null);
  activar({
    user_id: userId,
    mp_user_id: cuentaMp,
    nombre: yo ? [yo.first_name, yo.last_name].filter(Boolean).join(' ') || yo.nickname || null : null,
    ...tokensCifrados(r, cuentaMp),
  });
  return 'conectada';
}

// Deja de recibir cobros nuevos. Los tokens se quedan: sin ellos no se podrian
// confirmar ni devolver los pagos que ya entraron a esa cuenta.
const desconectar = (userId) => { apagarCuentas.run(userId); };

// Lo que ve el organizador en Cobros. Nunca salen los tokens.
function estadoDe(userId) {
  const cuenta = cuentaActiva.get(userId);
  return {
    disponible: config.reparto.activo,
    comision_cents: comisionPorAtletaCents(),
    precio_minimo_cents: precioMinimoCents(),
    cuenta: cuenta ? { nombre: cuenta.nombre, conectada_at: cuenta.conectada_at, caida: Boolean(cuenta.caida_at) } : null,
  };
}

module.exports = {
  COMISION_DEFECTO_PESOS, comisionPorAtletaCents, guardarComision,
  esDeAfuera, cuentaPorId: (id) => cuentaPorId.get(id), cuentaDeCollector, destinoDe, revisarEvento,
  llamarComo, renovar, renovarLasQueVencen,
  empezarConexion, terminarConexion, desconectar, estadoDe,
};
