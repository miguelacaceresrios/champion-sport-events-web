const { sendError } = require('../utils/http');
const { esDeAfuera } = require('../utils/cobros');

function requireAuth(handler) {
  return (req, res, ctx) => {
    if (!ctx.user) {
      sendError(res, 401, 'Debes iniciar sesión.');
      return;
    }
    return handler(req, res, ctx);
  };
}

// root siempre tiene acceso, ademas del/los rol(es) indicados.
function requireRole(roles, handler) {
  const allowed = new Set([...roles, 'root']);
  return requireAuth((req, res, ctx) => {
    if (!allowed.has(ctx.user.role)) {
      sendError(res, 403, 'No tienes permisos para esta acción.');
      return;
    }
    return handler(req, res, ctx);
  });
}

function requireEmpresa(handler) {
  return requireRole(['empresa'], handler);
}

// Lo que sale en la web de Champion y no en un evento (novedades, patrocinadores): un
// organizador de afuera (D88) no lo publica.
function requireChampion(handler) {
  return requireEmpresa((req, res, ctx) => {
    if (esDeAfuera(ctx.user.id)) {
      sendError(res, 403, 'Las novedades y los patrocinadores de la web los publica Champion.');
      return;
    }
    return handler(req, res, ctx);
  });
}

function requireRoot(handler) {
  return requireRole(['root'], handler);
}

module.exports = { requireAuth, requireRole, requireEmpresa, requireChampion, requireRoot };
