// Partes compartidas de las paginas. La cabeza (letras, iconos, tema y CSS),
// el encabezado y el pie viven una sola vez en public/partes/; cada pagina
// tiene una marca donde van:
//
//   <!-- parte: cabeza -->
//   <!-- parte: encabezado activo=/eventos -->
//   <!-- parte: pie -->
//
// y el servidor la reemplaza al servirla. Antes estaban copiadas en las 17
// paginas: cambiar el menu era editar 17 archivos y siempre quedaba alguno
// distinto. "activo" marca el enlace del menu de la seccion en la que se esta
// (aria-current="page").
//
// Los scripts (api.js, nav.js y los de cada pagina) siguen en cada pagina a
// proposito: abierta con Live Server, sin este servidor, api.js tiene que
// estar para llevar a la persona a localhost:3000.
const fs = require('node:fs');
const path = require('node:path');

const config = require('./config');
const { textoLegal, textoDeRed, textoDePortada } = require('./utils/ajustes');
const { comisionPorAtletaCents } = require('./utils/cobros');

const PUBLIC_ROOT = path.join(__dirname, '..', 'public');
const DIR_PARTES = path.join(PUBLIC_ROOT, 'partes');
const MARCA = /<!-- parte: ([a-z-]+)(?: activo=([\w./-]+))? -->/g;
// Los datos de privacidad y terminos que se llenan en Admin > Ajustes (D69).
const DATO_LEGAL = /\{\{legal:([a-z_]+)\}\}/g;
// Los enlaces de las redes, que tambien se llenan ahi (D73).
const DATO_RED = /\{\{red:([a-z]+)\}\}/g;
// Los textos de la portada (D81).
const DATO_PORTADA = /\{\{portada:([a-z0-9_]+)\}\}/g;
// Lo que cobra Champion por atleta (D88): "$ 4.000", o solo el numero para las cuentas.
const DATO_COMISION = /\{\{cobro:comision(_numero)?\}\}/g;
function comision(marca, soloNumero) {
  const valor = comisionPorAtletaCents() / 100;
  return soloNumero ? String(valor) : `$ ${valor.toLocaleString('es-CO')}`;
}

// En produccion las partes no cambian sin reiniciar: se leen una vez. En
// desarrollo se leen siempre, para ver el cambio al recargar.
const guardadas = new Map();
function leerParte(nombre) {
  if (guardadas.has(nombre)) return guardadas.get(nombre);
  const texto = fs.readFileSync(path.join(DIR_PARTES, `${nombre}.html`), 'utf8').replace(/\r?\n$/, '');
  if (config.isProd) guardadas.set(nombre, texto);
  return texto;
}

// Siempre con una funcion como reemplazo: un "$&" dentro de una parte no debe
// interpretarse como patron. Los datos van despues de las partes: el pie trae
// las redes, y aunque la parte se guarde, un cambio se ve al recargar.
function armarPagina(html) {
  const conPartes = html.replace(MARCA, (marca, nombre, activo) => {
    const parte = leerParte(nombre);
    if (!activo) return parte;
    const enlace = `<a href="${activo}">`;
    if (!parte.includes(enlace)) throw new Error(`La parte "${nombre}" no tiene un enlace a ${activo}.`);
    return parte.replace(enlace, () => `<a href="${activo}" aria-current="page">`);
  });
  return conPartes
    .replace(DATO_RED, (marca, clave) => textoDeRed(clave))
    .replace(DATO_LEGAL, (marca, clave) => textoLegal(clave))
    .replace(DATO_PORTADA, (marca, clave) => textoDePortada(clave))
    .replace(DATO_COMISION, comision);
}

// Lee una pagina de public/ y la devuelve con sus partes puestas.
function leerPagina(archivo, alTerminar) {
  fs.readFile(path.join(PUBLIC_ROOT, archivo), 'utf8', (err, html) => {
    if (err) {
      alTerminar(err);
      return;
    }
    let armada;
    try {
      armada = armarPagina(html);
    } catch (e) {
      alTerminar(e);
      return;
    }
    alTerminar(null, armada);
  });
}

module.exports = { armarPagina, leerPagina, PUBLIC_ROOT, DIR_PARTES };
