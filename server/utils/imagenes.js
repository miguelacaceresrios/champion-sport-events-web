// Las fotos que se suben desde el panel: la de un evento (D47) y la de una
// novedad (D55). Llegan achicadas por el navegador; aqui solo se mira que de
// verdad sean una imagen, por su contenido y no por lo que dice el nombre.
const crypto = require('node:crypto');

const IMAGEN_MAX_BYTES = 3 * 1024 * 1024;
const PNG_FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TIPOS_IMAGEN = [
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', (b) => b.subarray(0, 8).equals(PNG_FIRMA)],
  ['image/webp', (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP'],
];

// El tipo de la imagen, o null si el archivo no es JPG, PNG ni WebP.
function tipoDeImagen(archivo) {
  const tipo = TIPOS_IMAGEN.find(([, es]) => es(archivo));
  return tipo ? tipo[0] : null;
}

// Va en la direccion de la imagen (?v=<huella>): cambia con cada foto, asi que
// se guarda en cache un año sin servir nunca una vieja.
function huellaDe(archivo) {
  return crypto.createHash('sha256').update(archivo).digest('hex').slice(0, 10);
}

module.exports = { IMAGEN_MAX_BYTES, tipoDeImagen, huellaDe };
