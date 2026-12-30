const { AppError } = require('./errors');

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

// no-store: las respuestas de la API traen datos personales (perfil, lista de
// inscritos). Sin esto el navegador podia mostrarlas desde su cache con el
// boton "atras" despues de cerrar sesion.
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let received = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > maxBytes) {
        reject(new AppError(413, 'El contenido enviado es demasiado grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      let datos;
      try {
        datos = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        reject(new AppError(400, 'El cuerpo de la petición no es JSON válido.'));
        return;
      }
      // Todas las rutas esperan un objeto. Un "null" o un numero terminaban en
      // un TypeError (500) al leerle los campos.
      if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
        reject(new AppError(400, 'El cuerpo de la petición tiene que ser un objeto JSON.'));
        return;
      }
      resolve(datos);
    });
    req.on('error', reject);
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let received = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > MAX_BODY_BYTES) {
        reject(new AppError(413, 'El contenido enviado es demasiado grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

module.exports = { sendJson, sendError, readJsonBody, readRawBody };
