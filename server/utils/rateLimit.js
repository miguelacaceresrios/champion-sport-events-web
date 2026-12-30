// Limitador simple en memoria por IP + accion, pensado para un unico proceso
// Node. Si algun dia se corre en varias instancias hay que moverlo a un store
// compartido: cada proceso lleva su propia cuenta.
const config = require('../config');
const { AppError } = require('./errors');

const attempts = new Map();

function clientIp(req) {
  const hops = config.trustProxyHops;
  if (hops > 0) {
    const chain = String(req.headers['x-forwarded-for'] || '')
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    if (chain.length >= hops) return chain[chain.length - hops];
  }
  return req.socket.remoteAddress || 'unknown';
}

// Cada entrada guarda su propia ventana: la limpieza de abajo borra solo las
// que ya vencieron.
function isRateLimited(key, { max = 10, windowMs = 60_000 } = {}) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.start > windowMs) {
    attempts.set(key, { start: now, count: 1, windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}

// Fallos por cuenta (no por IP): el limite de login por IP no frena a quien
// prueba contraseñas contra una misma cuenta desde muchas IP. Se cuentan los
// fallos y no los intentos, para que entrar bien no gaste el cupo.
function fallosVigentes(key, windowMs) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.start > windowMs) return 0;
  return entry.count;
}

function sumarFallo(key, windowMs) {
  isRateLimited(key, { max: Number.POSITIVE_INFINITY, windowMs });
}

function olvidarFallos(key) {
  attempts.delete(key);
}

// Envuelve un handler y corta antes de ejecutarlo si se paso del limite.
function rateLimit(action, options, handler) {
  return (req, res, ctx) => {
    if (isRateLimited(`${action}:${clientIp(req)}`, options)) {
      throw new AppError(429, 'Demasiadas peticiones. Espera un momento e inténtalo de nuevo.');
    }
    return handler(req, res, ctx);
  };
}

// Antes borraba todo lo de mas de 10 minutos, aunque la ventana fuera de una
// hora: "15 cuentas por hora" en la practica eran 15 cada 10 minutos.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of attempts) {
    if (now - entry.start > entry.windowMs) attempts.delete(key);
  }
}, 5 * 60_000).unref();

module.exports = { isRateLimited, rateLimit, clientIp, fallosVigentes, sumarFallo, olvidarFallos };
