// Error cuyo mensaje SI se le puede mostrar al usuario final.
//
// Todo lo que no sea un AppError (fallos de Mercado Pago, de SQLite, bugs nuestros)
// se responde en generico: antes el mensaje interno viajaba tal cual al cliente
// y filtraba detalles de la infraestructura.
class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.expose = true;
  }
}

function isExposable(err) {
  return Boolean(err) && err.expose === true && Number.isInteger(err.statusCode);
}

module.exports = { AppError, isExposable };
