// Las copias que salen del PC van cifradas (D94): llevan nombres, documentos y
// telefonos de los atletas. AES-256-GCM, que ademas detecta un archivo dañado o
// cambiado. La clave es BACKUP_CLAVE (.env) y hay que guardarla tambien fuera del
// PC: sin ella la copia no se abre.
//
// El archivo: marca (8 bytes) + iv (12) + sello (16) + la base cifrada.
const crypto = require('node:crypto');

const MARCA = Buffer.from('CHAMPC01');
const CABEZA = MARCA.length + 12 + 16;

function claveDe(texto) {
  const limpia = String(texto || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(limpia)) throw new Error('BACKUP_CLAVE falta o no sirve: son 64 caracteres hexadecimales.');
  return Buffer.from(limpia, 'hex');
}

function cifrar(datos, clave) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', claveDe(clave), iv);
  c.setAAD(MARCA);
  const cuerpo = Buffer.concat([c.update(datos), c.final()]);
  return Buffer.concat([MARCA, iv, c.getAuthTag(), cuerpo]);
}

function descifrar(archivo, clave) {
  const llave = claveDe(clave);
  if (archivo.length <= CABEZA || !archivo.subarray(0, MARCA.length).equals(MARCA)) throw new Error('El archivo no es una copia cifrada de Champion.');
  const d = crypto.createDecipheriv('aes-256-gcm', llave, archivo.subarray(8, 20));
  d.setAAD(MARCA);
  d.setAuthTag(archivo.subarray(20, CABEZA));
  try {
    return Buffer.concat([d.update(archivo.subarray(CABEZA)), d.final()]);
  } catch {
    throw new Error('No se pudo abrir la copia: la clave no es la de esta copia o el archivo está dañado.');
  }
}

module.exports = { cifrar, descifrar };
