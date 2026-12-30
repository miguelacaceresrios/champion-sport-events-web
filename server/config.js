// Punto unico donde se lee process.env. El resto del servidor importa de aqui,
// asi no hay variables de entorno leidas a mano repartidas por el codigo.
const isProd = process.env.NODE_ENV === 'production';

// Sin estas variables en produccion el sitio no sabe su propia direccion ni
// como llamar a la cookie de sesion. Mejor no arrancar.
const REQUIRED_IN_PROD = ['APP_URL', 'SESSION_COOKIE_NAME'];

// Mercado Pago, Checkout Pro (D49, docs/pagos.md). MP_ACCESS_TOKEN es el
// Access Token de la aplicacion (Mercado Pago Developers > Tus integraciones);
// MP_WEBHOOK_SECRET, la clave secreta de sus notificaciones. Sin el token (o
// con el de ejemplo de .env.example) el cobro en linea queda apagado y un
// evento de pago responde que todavia no esta habilitado.
const mpToken = process.env.MP_ACCESS_TOKEN || '';
const mpActivo = Boolean(mpToken) && !/x{6,}/i.test(mpToken);

// El reparto con organizadores de afuera (D88, server/utils/cobros.js): el numero y la
// clave de la misma aplicacion, y la que cifra los permisos de cada organizador. Sin
// las tres (y sin el cobro de Champion) nadie puede conectar su cuenta.
const claveCifrado = process.env.MP_CLAVE_CIFRADO || '';
const claveCifradoValida = /^[0-9a-f]{64}$/i.test(claveCifrado);
const repartoActivo = mpActivo && claveCifradoValida
  && /^\d+$/.test(process.env.MP_CLIENT_ID || '') && Boolean(process.env.MP_CLIENT_SECRET);

// Correo por la API de Brevo (server/utils/correo.js): recuperar la
// contrasena y, mas adelante, los avisos de pago. Sin las dos variables no se
// envia nada (en desarrollo se escribe en data/logs/correos-dev.log).
const correoActivo = Boolean(process.env.BREVO_API_KEY && process.env.CORREO_REMITENTE && !/x{6,}/i.test(process.env.BREVO_API_KEY));

if (isProd) {
  const missing = REQUIRED_IN_PROD.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    console.error(`[config] Faltan variables obligatorias en produccion: ${missing.join(', ')}`);
    process.exit(1);
  }

  if (!mpActivo) {
    console.warn('[config] Sin MP_ACCESS_TOKEN: el cobro con Mercado Pago esta apagado (los eventos gratis funcionan igual).');
  } else if (mpToken.startsWith('TEST-')) {
    console.warn('[config] Mercado Pago con credenciales de PRUEBA: ningun pago es real.');
  }

  if (process.env.MP_CLIENT_ID && !repartoActivo) {
    console.warn('[config] El reparto con organizadores esta apagado: revisa MP_CLIENT_ID, MP_CLIENT_SECRET y MP_CLAVE_CIFRADO (64 letras y numeros).');
  }

  if (!correoActivo) {
    console.warn('[config] Sin BREVO_API_KEY o CORREO_REMITENTE: la recuperacion de contrasena por correo esta apagada.');
  }

  if (!process.env.APP_URL.startsWith('https://')) {
    console.warn('[config] APP_URL no es https: en produccion la cookie de sesión es Secure y el login no funcionara por http.');
  }
}

// Detras de un proxy o de un hosting (nginx, Render, Railway...) todas las
// peticiones llegan desde la IP del proxy y el rate limiting seria global para
// todo el sitio. TRUST_PROXY es cuantos proxies de confianza hay delante; con 1
// se toma la ultima IP de X-Forwarded-For, que es la que ese proxy anadio.
// Nunca se toma la primera: esa la escribe el cliente y se puede falsificar.
const trustProxyHops = Math.max(0, Number.parseInt(process.env.TRUST_PROXY || '0', 10) || 0);

function conPrefijoHost(nombre) {
  return isProd && !nombre.startsWith('__Host-') ? `__Host-${nombre}` : nombre;
}

const config = {
  isProd,
  trustProxyHops,
  port: Number(process.env.PORT) || 3000,
  // Con HOST=127.0.0.1 el sitio solo responde dentro de la maquina: cloudflared
  // llega igual, pero nadie de la misma red puede entrar directo al puerto sin
  // HTTPS ni falsificar X-Forwarded-For. Sin HOST escucha en todas las
  // interfaces (lo que necesita un hosting que pone su propio proxy).
  host: process.env.HOST || undefined,
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  // En produccion la cookie lleva el prefijo __Host-: el navegador solo la
  // acepta con Secure, Path=/ y sin Domain, asi que ningun subdominio (demo.,
  // o un servicio externo en otro subdominio) puede plantar o pisar la sesion.
  sessionCookieName: conPrefijoHost(process.env.SESSION_COOKIE_NAME || 'champion_session'),
  sessionDurationMs: 1000 * 60 * 60 * 24 * 7,
  // Moneda de los eventos. Se guarda en centavos: un evento de $60.000 COP
  // son 6.000.000 de centavos (a Mercado Pago se le mandan pesos).
  currency: (process.env.CURRENCY || 'cop').toLowerCase(),
  mercadopago: {
    activo: mpActivo,
    accessToken: mpToken,
    webhookSecret: process.env.MP_WEBHOOK_SECRET || '',
    // Las credenciales de prueba viejas empiezan con TEST-: pagan en el
    // entorno de pruebas (sandbox_init_point).
    prueba: mpToken.startsWith('TEST-'),
    // Las pruebas ponen aqui un Mercado Pago de mentira. En produccion no se puede.
    api: (!isProd && process.env.MP_API_URL) || 'https://api.mercadopago.com',
  },
  reparto: {
    activo: repartoActivo,
    clientId: process.env.MP_CLIENT_ID || '',
    clientSecret: process.env.MP_CLIENT_SECRET || '',
    clave: claveCifradoValida ? Buffer.from(claveCifrado, 'hex') : null,
    autorizar: 'https://auth.mercadopago.com/authorization',
  },
  correo: {
    activo: correoActivo,
    brevoKey: process.env.BREVO_API_KEY,
    remitente: process.env.CORREO_REMITENTE,
    nombre: 'Champion Sport Events',
  },
  // Copias de la base (server/utils/copias.js, D57): cuantas se guardan y,
  // si se pone, una carpeta de afuera (Google Drive) a la que va cada una, cifrada.
  copias: {
    guardar: Number(process.env.BACKUP_KEEP) || 14,
    fuera: process.env.BACKUP_COPIA_DIR || '',
    clave: process.env.BACKUP_CLAVE || '',
  },
};

module.exports = config;
