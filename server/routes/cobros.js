// Panel > Cobros: el organizador de afuera conecta la cuenta de Mercado Pago donde le
// cae la plata de sus eventos (D88). Lo de fondo vive en utils/cobros.js.
const db = require('../db');
const cobros = require('../utils/cobros');
const { sendJson, readJsonBody } = require('../utils/http');
const { requireEmpresa, requireRoot } = require('../middleware/requireAuth');
const { rateLimit } = require('../utils/rateLimit');
const { AppError } = require('../utils/errors');

// Lo que ha entrado a la cuenta del organizador por la web, y lo que se separo.
const recaudo = db.prepare(
  `SELECT COALESCE(SUM(cobrado), 0) AS cobrado_cents, COALESCE(SUM(comision), 0) AS comision_cents FROM (
     SELECT r.amount_cents + r.poliza_cents AS cobrado, r.comision_cents AS comision
     FROM registrations r JOIN events e ON e.id = r.event_id
     WHERE e.organizer_id = @id AND r.status = 'paid' AND r.mp_cuenta_id IS NOT NULL
     UNION ALL
     SELECT o.amount_cents, 0 FROM shirt_orders o JOIN events e ON e.id = o.event_id
     WHERE e.organizer_id = @id AND o.status = 'paid' AND o.mp_cuenta_id IS NOT NULL)`
);

function soloDeAfuera(ctx) {
  if (!cobros.esDeAfuera(ctx.user.id)) throw new AppError(403, 'Los eventos de esta cuenta se cobran en la de Champion.');
}

function estado(req, res, ctx) {
  if (!cobros.esDeAfuera(ctx.user.id)) {
    sendJson(res, 200, { propio: false });
    return;
  }
  sendJson(res, 200, { propio: true, ...cobros.estadoDe(ctx.user.id), recaudo: recaudo.get({ id: ctx.user.id }) });
}

function conectar(req, res, ctx) {
  soloDeAfuera(ctx);
  sendJson(res, 200, { url: cobros.empezarConexion(ctx.user.id) });
}

function desconectar(req, res, ctx) {
  soloDeAfuera(ctx);
  cobros.desconectar(ctx.user.id);
  console.log(`[cobros] ${new Date().toISOString()} usuario=${ctx.user.id} desconecto su cuenta`);
  sendJson(res, 200, { ok: true });
}

// Aqui llega el navegador desde Mercado Pago: pase lo que pase, sigue al Panel, que
// dice como quedo. Nunca se queda mirando un JSON.
async function vuelta(req, res, ctx) {
  if (!ctx.user) {
    res.writeHead(302, { Location: '/entrar?next=/panel', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
    return;
  }
  let resultado = 'error';
  if (cobros.esDeAfuera(ctx.user.id)) {
    try {
      resultado = await cobros.terminarConexion({
        userId: ctx.user.id,
        estado: String(ctx.url.searchParams.get('state') || ''),
        codigo: ctx.url.searchParams.get('code'),
      });
    } catch (err) {
      console.error(`[cobros] conectar la cuenta del usuario ${ctx.user.id}: ${err.message}`);
    }
  }
  console.log(`[cobros] ${new Date().toISOString()} usuario=${ctx.user.id} conectar: ${resultado}`);
  // Sin referente: la direccion de donde viene trae el codigo.
  res.writeHead(302, { Location: `/panel?cobro=${resultado}#cobros`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
}

// --- Admin --------------------------------------------------------------------------
const datosComision = () => ({
  datos: [{
    clave: 'comision',
    etiqueta: 'Comisión por atleta, en pesos',
    ayuda: 'Se separa sola en cada pago de un evento de afuera; un equipo de 5 paga 5. El cambio vale para los pagos que se abran desde ahora.',
    largo: 7,
    valor: String(cobros.comisionPorAtletaCents() / 100),
  }],
});

async function guardarComision(req, res) {
  cobros.guardarComision((await readJsonBody(req)).comision);
  sendJson(res, 200, datosComision());
}

const organizador = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'empresa'");
const ponerCobro = db.prepare('UPDATE users SET cobro_propio = ? WHERE id = ?');

async function cambiarCobro(req, res, ctx) {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id) || !organizador.get(id)) throw new AppError(404, 'No encontramos ese organizador.');
  const { propio } = await readJsonBody(req);
  if (typeof propio !== 'boolean') throw new AppError(400, 'Falta indicar a quién le cae la plata.');
  ponerCobro.run(propio ? 1 : 0, id);
  console.log(`[admin] ${new Date().toISOString()} admin=${ctx.user.id} usuario=${id} cobro_propio=${propio}`);
  sendJson(res, 200, { ok: true });
}

function registerRoutes(router) {
  const cambiar = (nombre, handler) => rateLimit(nombre, { max: 30, windowMs: 60 * 60_000 }, handler);
  router.get('/api/cobros', requireEmpresa(estado));
  router.post('/api/cobros/conectar', cambiar('conectar-cobro', requireEmpresa(conectar)));
  router.post('/api/cobros/desconectar', cambiar('conectar-cobro', requireEmpresa(desconectar)));
  router.get('/api/cobros/vuelta', cambiar('vuelta-cobro', vuelta));
  router.get('/api/admin/comision', requireRoot((req, res) => sendJson(res, 200, datosComision())));
  router.put('/api/admin/comision', requireRoot(guardarComision));
  router.post('/api/admin/users/:id/cobro', requireRoot(cambiarCobro));
}

module.exports = { registerRoutes };
