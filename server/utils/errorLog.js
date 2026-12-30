// Registro de errores en un archivo. Lo que sale por la consola se pierde al
// reiniciar el servidor; aqui queda una linea JSON por fallo en
// data/logs/errores.log (o en LOG_DIR). Al pasar de 5 MB el archivo se
// renombra a errores.log.1 y se empieza otro: nunca ocupa mas de 10 MB.
//
// Solo se guarda donde fallo y el error. Nada del cuerpo de la peticion ni de
// la sesion: ahi van contraseñas, documentos y datos de salud.
const fs = require('node:fs');
const path = require('node:path');

const DIR = process.env.LOG_DIR || path.join(__dirname, '..', '..', 'data', 'logs');
const ARCHIVO = path.join(DIR, 'errores.log');
const MAXIMO = 5 * 1024 * 1024;

function rotarSiHaceFalta() {
  try {
    if (fs.statSync(ARCHIVO).size > MAXIMO) fs.renameSync(ARCHIVO, `${ARCHIVO}.1`);
  } catch {
    // Todavia no existe: nada que rotar.
  }
}

function registrarError(donde, err) {
  console.error(`[error] ${donde}`, err);
  try {
    fs.mkdirSync(DIR, { recursive: true });
    rotarSiHaceFalta();
    const linea = {
      fecha: new Date().toISOString(),
      donde,
      mensaje: err && err.message ? err.message : String(err),
      pila: err && err.stack ? err.stack.split('\n').slice(0, 12).join('\n') : undefined,
    };
    fs.appendFileSync(ARCHIVO, `${JSON.stringify(linea)}\n`);
  } catch (e) {
    // Si el disco falla, que al menos quede en la consola.
    console.error('[error] No se pudo escribir el registro de errores:', e.message);
  }
  // Y el aviso por correo (D81). Se pide aqui y no arriba: alertas.js llega a correo.js,
  // que lee este archivo. La excepcion no capturada la avisa index.js al volver a arrancar.
  if (donde === 'excepción no capturada') return;
  try {
    require('./alertas').avisar(donde === 'copia diaria' ? 'copia' : 'servidor', donde, err && err.message ? err.message : String(err));
  } catch (e) {
    console.error('[error] No se pudo mandar el aviso:', e.message);
  }
}

module.exports = { registrarError, ARCHIVO_ERRORES: ARCHIVO, DIR_REGISTROS: DIR };
